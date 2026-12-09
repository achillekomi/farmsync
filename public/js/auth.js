// Sign-in that works without a connection.
//
// People sign in with an e-mail or a phone number, and a password or a PIN.
// The first sign-in on a phone must be online. On success the phone stores a PBKDF2
// verifier of the secret (own random salt, never the secret itself), the session
// token and the profile. Later, with no network, the same person can sign in
// against that verifier. After 5 wrong offline attempts, an online sign-in is required.

import { get, put, del, getAll, count, getMeta, setMeta, resetData, discardLocal } from './db.js';
import { apiPost, apiGet, apiPatch, request, isSimulatedOffline, OfflineError, ApiError, setTokenProvider } from './api.js';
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
      const r = await apiPost('/api/auth/login', { identifier: key, secret }, { timeout: 12000 });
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

// ---------- sign-in with the fingerprint (passkeys, src/passkeys.js) ----------
// An option each person turns on, on each phone, in Compte. The PIN or password keeps
// working. The phone remembers which passkeys it holds (meta 'passkeys': credential id,
// person, public key), so the fingerprint also works offline: the phone then checks the
// signature itself, like it checks the PIN against its verifier, and opens the session
// it already has for that person.

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const passkeyError = (code, message) => Object.assign(new Error(message), { code });

export const localPasskeys = async () => (await getMeta('passkeys')) || [];

// A fingerprint reader (or face, or the phone's own lock) the browser can use.
export async function passkeySupported() {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    return false;
  }
}

// Online, signed in. Asks the phone for a new passkey and gives its public key to the server.
export async function enablePasskey(label) {
  const me = session?.user;
  if (!me) throw passkeyError('session_expired', 'Sign in again');
  const { challenge } = await apiPost('/api/auth/passkey/challenge', { purpose: 'register' }, { timeout: 12000 });
  let cred;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        challenge: unb64u(challenge),
        rp: { id: location.hostname, name: document.title || 'FarmSync' },
        user: { id: new TextEncoder().encode(me.id), name: me.phone || me.email || me.name, displayName: me.name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        excludeCredentials: (await localPasskeys()).filter((p) => p.userId === me.id).map((p) => ({ type: 'public-key', id: unb64u(p.id) })),
        attestation: 'none',
        timeout: 60000,
      },
    });
  } catch (e) {
    throw passkeyError(e?.name === 'InvalidStateError' ? 'passkey_exists' : 'passkey_cancelled', 'Fingerprint not recorded');
  }
  const res = cred?.response;
  const spki = res?.getPublicKey?.();
  const alg = res?.getPublicKeyAlgorithm?.();
  if (!spki || !res.getAuthenticatorData) throw passkeyError('passkey_unsupported', 'This phone can’t do it');
  const body = {
    id: cred.id,
    alg,
    publicKey: b64u(spki),
    clientDataJSON: b64u(res.clientDataJSON),
    authenticatorData: b64u(res.getAuthenticatorData()),
    label,
  };
  await apiPost('/api/auth/passkey/register', body, { timeout: 12000 });
  const key = parseIdentifier(me.phone || me.email || '')?.value || null;
  const list = (await localPasskeys()).filter((p) => p.id !== cred.id);
  await setMeta('passkeys', [...list, { id: cred.id, userId: me.id, key, alg, publicKey: body.publicKey, name: me.name }]);
}

// Turns it off on this phone (and on the server when it can be reached).
export async function disablePasskey(userId) {
  const list = await localPasskeys();
  for (const p of list.filter((x) => x.userId === userId)) {
    try {
      await request('DELETE', `/api/auth/passkeys/${p.id}`, { timeout: 12000 });
    } catch (e) {
      if (e instanceof OfflineError) throw e; // keep it until the server knows
    }
  }
  await setMeta('passkeys', list.filter((x) => x.userId !== userId));
}

// The phone checks the signature itself (offline): ECDSA P-256 arrives as DER.
function derToRaw(der) {
  let i = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2;
  const part = () => {
    const len = der[i + 1];
    let v = der.slice(i + 2, i + 2 + len);
    i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    const out = new Uint8Array(32);
    out.set(v.slice(-32), 32 - Math.min(32, v.length));
    return out;
  };
  return new Uint8Array([...part(), ...part()]);
}
async function checkLocally(p, res, challenge) {
  const cd = JSON.parse(new TextDecoder().decode(res.clientDataJSON));
  if (cd.type !== 'webauthn.get' || cd.challenge !== challenge || cd.origin !== location.origin) return false;
  const ad = new Uint8Array(res.authenticatorData);
  if (!(ad[32] & 0x04)) return false;
  const data = new Uint8Array([...ad, ...new Uint8Array(await crypto.subtle.digest('SHA-256', res.clientDataJSON))]);
  const sig = new Uint8Array(res.signature);
  try {
    if (p.alg === -7) {
      const k = await crypto.subtle.importKey('spki', unb64u(p.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, derToRaw(sig), data);
    }
    const k = await crypto.subtle.importKey('spki', unb64u(p.publicKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, sig, data);
  } catch {
    return false;
  }
}

export async function signInWithPasskey() {
  const list = await localPasskeys();
  if (!list.length) throw passkeyError('passkey_none', 'No fingerprint sign-in on this phone');
  let challenge = null;
  let online = !isSimulatedOffline();
  if (online) {
    try {
      ({ challenge } = await apiPost('/api/auth/passkey/challenge', { purpose: 'login' }, { timeout: 8000 }));
    } catch (e) {
      if (!(e instanceof OfflineError)) throw e;
      online = false;
    }
  }
  if (!online) challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
  let cred;
  try {
    cred = await navigator.credentials.get({
      publicKey: {
        challenge: unb64u(challenge),
        rpId: location.hostname,
        allowCredentials: list.map((p) => ({ type: 'public-key', id: unb64u(p.id) })),
        userVerification: 'required',
        timeout: 60000,
      },
    });
  } catch {
    throw passkeyError('passkey_cancelled', 'Fingerprint not recognised');
  }
  const p = list.find((x) => x.id === cred?.id);
  if (!p) throw passkeyError('passkey_failed', 'Fingerprint not recognised');
  const res = cred.response;
  if (online) {
    const body = {
      id: cred.id,
      clientDataJSON: b64u(res.clientDataJSON),
      authenticatorData: b64u(res.authenticatorData),
      signature: b64u(res.signature),
    };
    try {
      const r = await apiPost('/api/auth/passkey/login', body, { timeout: 12000 });
      await establish(r, null, null);
      await updateSession(r); // the new session also for the offline sign-in of this person
      return { offline: false };
    } catch (e) {
      // Revoked (code reset by the owner) or account turned off: forget it on this phone.
      if (e instanceof ApiError && (e.code === 'passkey_revoked' || e.status === 403)) {
        await setMeta('passkeys', list.filter((x) => x.id !== p.id));
        if (e.status === 403) await forget(p.userId, p.key);
      }
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  // No network: the session this phone already holds for that person, like the offline PIN.
  if (!(await checkLocally(p, res, challenge))) throw passkeyError('passkey_failed', 'Fingerprint not recognised');
  const c = (p.key && (await get('creds', p.key))) || (await getAll('creds')).find((x) => x.user?.id === p.userId);
  if (!c) throw passkeyError('first_online', 'The first sign-in on this phone needs an internet connection.');
  await establish({ token: c.token, user: c.user, scope: c.scope }, null, null);
  return { offline: true };
}
