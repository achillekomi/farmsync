// Sign-in that works without a connection.
//
// The first sign-in on a phone must be online. On success the phone stores
// a PBKDF2 verifier of the password (never the password itself) plus the
// session token. Later, with no network, the same person can sign in by
// checking the password against that verifier.

import { get, put, del, count, getMeta, setMeta, resetData, discardLocal } from './db.js';
import { apiPost, apiGet, isOnline, OfflineError, ApiError, setTokenProvider } from './api.js';
import { unsentFileIds } from './files.js';

let session = null; // { token, user }
setTokenProvider(() => session?.token || null);

export const getSession = () => session;
export const currentUser = () => session?.user || null;
export const isAdmin = () => session?.user?.role === 'admin';
const scopeOf = (u) => (u.role === 'admin' ? 'admin' : `farm:${u.farm_id}`);

export async function loadSession() {
  session = (await getMeta('session')) || null;
  return session;
}

async function localHash(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Work that exists only on this phone: queued changes and file bytes not yet uploaded.
export async function unsentWork() {
  return { changes: await count('outbox'), files: (await unsentFileIds()).length };
}

async function establish(token, user, password) {
  const scope = scopeOf(user);
  const current = await getMeta('scope');
  if (current && current !== scope) {
    const w = await unsentWork();
    if (w.changes || w.files)
      throw new Error('This phone has unsent changes from another account. Sign in with that account while online to send them first.');
    await resetData();
  }
  await setMeta('scope', scope);
  session = { token, user };
  await setMeta('session', session);
  if (password) {
    const salt = randomHex(16);
    await put('creds', { email: user.email, salt, hash: await localHash(password, salt), token, user });
  }
}

export async function checkSetup() {
  return apiGet('/api/auth/status');
}

export async function setup(name, email, password, setup_code) {
  const r = await apiPost('/api/auth/setup', { name, email, password, setup_code });
  await establish(r.token, r.user, password);
}

export async function signIn(email, password) {
  email = email.trim().toLowerCase();
  if (isOnline()) {
    try {
      const r = await apiPost('/api/auth/login', { email, password });
      await establish(r.token, r.user, password);
      return { offline: false };
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) await del('creds', email); // disabled: no more offline access
      if (e instanceof ApiError && e.status === 401) {
        // The server refused a password this phone still accepts offline: it was
        // changed elsewhere, so the old one must stop working here too.
        const c = await get('creds', email);
        if (c && (await localHash(password, c.salt)) === c.hash) await del('creds', email);
      }
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  const c = await get('creds', email);
  if (!c) throw new Error('The first sign-in on this phone needs an internet connection.');
  if ((await localHash(password, c.salt)) !== c.hash) throw new Error('Email or password is incorrect');
  await establish(c.token, c.user, null);
  return { offline: true };
}

// Called by sync when the server hands out a renewed token or updated profile.
export async function updateSession({ token, user }) {
  if (!session) return;
  session = { token: token || session.token, user: user ? { ...session.user, ...user } : session.user };
  await setMeta('session', session);
  const c = await get('creds', session.user.email);
  if (c) await put('creds', { ...c, token: session.token, user: session.user });
}

// Online only. The server signs out this person's other phones.
export async function changePassword(current, password) {
  const r = await apiPost('/api/auth/password', { current, password });
  await establish(r.token, r.user, password);
}

// Signing out needs everything sent first, so the next person on a shared phone
// never loses or inherits someone else's work. `discard: true` is the explicit way
// out when that work can't be sent (account turned off, change the server keeps refusing).
export async function signOut({ discard = false } = {}) {
  const w = await unsentWork();
  if ((w.changes || w.files) && !discard) {
    const e = new Error('You have unsent work. Sync before signing out.');
    e.unsent = w;
    throw e;
  }
  if (discard) await discardLocal();
  session = null;
  await setMeta('session', null);
}
