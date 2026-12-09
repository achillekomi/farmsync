// Sign-in that works without a connection.
//
// People sign in with an e-mail or a phone number, and a password or a PIN.
// The first sign-in on a phone must be online. On success the phone stores a PBKDF2
// verifier of the secret (own random salt, never the secret itself), the session
// token and the profile. Later, with no network, the same person can sign in
// against that verifier. After 5 wrong offline attempts, an online sign-in is required.

import { get, put, del, getAll, count, getMeta, setMeta, resetData, discardLocal } from './db.js';
import { apiPost, apiGet, apiPatch, isSimulatedOffline, OfflineError, ApiError, setTokenProvider } from './api.js';
import { unsentFileIds } from './files.js';
import { parseIdentifier } from '../shared/validate.js';

const OFFLINE_ATTEMPTS = 5;

let session = null; // { token, user, scope }
setTokenProvider(() => session?.token || null);

export const getSession = () => session;
export const currentUser = () => session?.user || null;
export const isAdmin = () => session?.user?.is_admin === 1;
// The role on a farm: 'admin' everywhere for platform admins.
export const roleOn = (farmId) => (isAdmin() ? 'admin' : session?.user?.farms?.find((f) => f.farm_id === farmId)?.role || null);

export async function loadSession() {
  session = (await getMeta('session')) || null;
  return session;
}

async function localHash(secret, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

// Work that exists only on this phone: queued changes and file bytes not yet uploaded.
export async function unsentWork() {
  return { changes: await count('outbox'), files: (await unsentFileIds()).length };
}

// Drops every offline verifier of one person (account turned off, secret changed elsewhere).
async function forget(userId, key) {
  if (key) await del('creds', key);
  for (const c of await getAll('creds')) if (c.user?.id === userId) await del('creds', c.key);
}

// `scope` describes which farms and roles this phone holds data for. When a person
// with a different scope signs in, the synced copy is wiped first (never unsent work).
async function establish({ token, user, scope }, key, secret) {
  const current = await getMeta('scope');
  if (current && current !== scope) {
    const w = await unsentWork();
    if (w.changes || w.files) {
      const e = new Error('This phone has unsent work from another account. Sign in with that account while online to send it first.');
      e.code = 'unsent_other_account';
      throw e;
    }
    await resetData();
  }
  await setMeta('scope', scope);
  session = { token, user, scope };
  await setMeta('session', session);
  if (secret && key) {
    const salt = randomHex(16);
    await put('creds', { key, salt, hash: await localHash(secret, salt), fails: 0, token, user, scope });
  }
}

export const checkSetup = () => apiGet('/api/auth/status', { timeout: 8000 });

export async function setup({ name, email, phone, password, setup_code }) {
  const r = await apiPost('/api/auth/setup', { name, email, phone, password, setup_code });
  await establish(r, parseIdentifier(email)?.value, password);
}

const badCredentials = () => Object.assign(new Error('Phone, e-mail or code is incorrect'), { code: 'bad_credentials' });

export async function signIn(identifier, secret) {
  const ident = parseIdentifier(identifier);
  if (!ident) throw Object.assign(new Error('Enter your phone number or e-mail address'), { code: 'need_identifier' });
  const key = ident.value;
  // Try the server first even when navigator.onLine says offline: it is often wrong.
  if (!isSimulatedOffline()) {
    try {
      const r = await apiPost('/api/auth/login', { identifier: key, typed: identifier, secret }, { timeout: 12000 });
      await establish(r, key, secret);
      return { offline: false };
    } catch (e) {
      const c = await get('creds', key);
      if (e instanceof ApiError && e.status === 403) await forget(c?.user?.id, key); // turned off: no more offline access
      if (e instanceof ApiError && e.status === 401 && c && (await localHash(secret, c.salt)) === c.hash) {
        // The server refused a secret this phone still accepts offline: it was
        // changed elsewhere, so the old one must stop working here too.
        await forget(c.user?.id, key);
      }
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  const c = await get('creds', key);
  if (!c) throw Object.assign(new Error('The first sign-in on this phone needs an internet connection.'), { code: 'first_online' });
  if (c.fails >= OFFLINE_ATTEMPTS) throw Object.assign(new Error('Too many wrong attempts. Connect to the internet to sign in.'), { code: 'offline_locked' });
  if ((await localHash(secret, c.salt)) !== c.hash) {
    await put('creds', { ...c, fails: (c.fails || 0) + 1 });
    throw badCredentials();
  }
  if (c.fails) await put('creds', { ...c, fails: 0 });
  await establish({ token: c.token, user: c.user, scope: c.scope }, null, null);
  return { offline: true };
}

// Called by sync when the server hands out a renewed token or an updated profile.
export async function updateSession({ token, user }) {
  if (!session) return;
  session = { ...session, token: token || session.token, user: user ? { ...session.user, ...user } : session.user };
  await setMeta('session', session);
  for (const c of await getAll('creds'))
    if (c.user?.id === session.user.id) await put('creds', { ...c, token: session.token, user: session.user });
}

// Online only. The server signs out this person's other phones.
export async function changeSecret(current, secret, secret_kind) {
  const r = await apiPost('/api/auth/secret', { current, secret, secret_kind });
  const keys = [session?.user?.email, session?.user?.phone].filter(Boolean);
  for (const k of keys) await establish(r, k, secret);
  if (!keys.length) await establish(r, null, null);
}

// Language choice: kept on the phone at once, saved to the profile when online.
export async function setLanguage(lang) {
  if (!session) return;
  await updateSession({ user: { lang } });
  try {
    await apiPatch('/api/auth/me', { lang });
  } catch (e) {
    if (!(e instanceof OfflineError)) throw e;
    await setMeta('langPending', lang);
  }
}

// Signing out needs everything sent first, so the next person on a shared phone
// never loses or inherits someone else's work. `discard: true` is the explicit way
// out when that work can't be sent (account turned off, change the server keeps refusing).
export async function signOut({ discard = false } = {}) {
  const w = await unsentWork();
  if ((w.changes || w.files) && !discard) {
    const e = new Error('You have unsent work. Sync before signing out.');
    e.code = 'unsent_work';
    e.unsent = w;
    throw e;
  }
  if (discard) await discardLocal();
  session = null;
  await setMeta('session', null);
}
