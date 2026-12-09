// Sign-in with the fingerprint: WebAuthn passkeys, an option each person turns on in
// Compte (09/12/2026). The PIN or password always keeps working.
//
// No library: the phone sends the public key as SubjectPublicKeyInfo (the browser's
// getPublicKey()), so there is no CBOR to read; signatures are checked with Web Crypto.
// Attestation is not asked for ("none"): the person adding a passkey is already signed in.
//
//   POST   /api/auth/passkey/challenge   open: a signed, 2-minute, single-use challenge
//   POST   /api/auth/passkey/login       open: an assertion → a session, like a sign-in
//   POST   /api/auth/passkey/register    signed in: adds a passkey for this person
//   GET    /api/auth/passkeys            signed in: their passkeys
//   DELETE /api/auth/passkeys/<id>       signed in: removes one of theirs

import { json, fail, readJson } from './http.js';
import { b64url, fromB64url, hmacKey, session, clientIp, lockedUntil, recordFailure, lockedResponse, IP_LIMIT, ACCOUNT_LIMIT } from './auth.js';

const enc = new TextEncoder();
const CHALLENGE_TTL_MS = 2 * 60 * 1000;
const ALGS = { [-7]: 'ES256', [-257]: 'RS256' };
const MAX_PASSKEYS = 10; // per person: a few phones

const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const bytesEqual = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const fromB64 = (s, max = 4096) => {
  if (typeof s !== 'string' || !s || s.length > max || !/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    return fromB64url(s);
  } catch {
    return null;
  }
};

// ---------- challenges ----------
// random(16) | expiry(8, ms, big-endian) | HMAC(purpose | first 24 bytes)[0..16]

async function challengeMac(env, purpose, head) {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(env.AUTH_SECRET), new Uint8Array([...enc.encode(`passkey:${purpose}:`), ...head]));
  return new Uint8Array(mac).slice(0, 16);
}

export async function makeChallenge(env, purpose, now = Date.now()) {
  const head = new Uint8Array(24);
  head.set(crypto.getRandomValues(new Uint8Array(16)));
  new DataView(head.buffer).setBigUint64(16, BigInt(now + CHALLENGE_TTL_MS));
  return b64url(new Uint8Array([...head, ...(await challengeMac(env, purpose, head))]));
}

// Checks the challenge the phone signed, and spends it. Returns an error code or null.
async function spendChallenge(env, purpose, challenge, now) {
  const bytes = fromB64(challenge, 100);
  if (!bytes || bytes.length !== 40) return 'passkey_failed';
  const head = bytes.slice(0, 24);
  if (!bytesEqual(bytes.slice(24), await challengeMac(env, purpose, head))) return 'passkey_failed';
  const expires = Number(new DataView(head.buffer).getBigUint64(16));
  if (expires < now) return 'passkey_expired';
  const res = await env.DB.batch([
    env.DB.prepare('DELETE FROM passkey_challenges WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO passkey_challenges (id, expires_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').bind(challenge, expires),
  ]);
  return res[1].meta.changes === 1 ? null : 'passkey_failed';
}

// ---------- what the phone sent ----------

// clientDataJSON and authenticatorData, checked against this address. Returns
// { error } or { clientData, authData, counter }.
async function checkCommon(env, req, purpose, b, type, now) {
  const cdj = fromB64(b.clientDataJSON);
  const authData = fromB64(b.authenticatorData);
  if (!cdj || !authData || authData.length < 37) return { error: 'passkey_failed' };
  let cd;
  try {
    cd = JSON.parse(new TextDecoder().decode(cdj));
  } catch {
    return { error: 'passkey_failed' };
  }
  // The page that asked: this address. `wrangler dev` gives every request the first
  // route's address, so local runs name theirs in PASSKEY_DEV_ORIGINS (never in production).
  const allowed = [new URL(req.url).origin, ...String(env.PASSKEY_DEV_ORIGINS || '').split(',').filter(Boolean)];
  if (cd.type !== type || typeof cd.origin !== 'string' || !allowed.includes(cd.origin)) return { error: 'passkey_failed' };
  const url = new URL(cd.origin);
  const err = await spendChallenge(env, purpose, cd.challenge, now);
  if (err) return { error: err };
  // The phone signed for this address (rpId = host name), and checked the person (UV).
  if (!bytesEqual(authData.slice(0, 32), await sha256(enc.encode(url.hostname)))) return { error: 'passkey_failed' };
  const flags = authData[32];
  if (!(flags & 0x01) || !(flags & 0x04)) return { error: 'passkey_failed' };
  const counter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  return { cdj, authData, counter };
}

// WebAuthn ECDSA signatures are DER; Web Crypto wants r|s, 32 bytes each.
function derToRaw(der) {
  if (der[0] !== 0x30) return null;
  let i = 2;
  if (der[1] & 0x80) i = 2 + (der[1] & 0x7f);
  const part = () => {
    if (der[i] !== 0x02) return null;
    const len = der[i + 1];
    let v = der.slice(i + 2, i + 2 + len);
    i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) return null;
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = part();
  const s = part();
  return r && s ? new Uint8Array([...r, ...s]) : null;
}

async function importKey(spki, alg) {
  if (alg === -7) return crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (alg === -257) return crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  throw new Error('unsupported algorithm');
}

async function verifySignature(spki, alg, signature, authData, cdj) {
  try {
    const key = await importKey(spki, alg);
    const data = new Uint8Array([...authData, ...(await sha256(cdj))]);
    if (alg === -7) {
      const raw = derToRaw(signature);
      return !!raw && (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, data));
    }
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data);
  } catch {
    return false;
  }
}

const listOf = async (env, userId) =>
  (await env.DB.prepare('SELECT id, label, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at').bind(userId).all()).results;

// ---------- routes ----------

export async function passkeyOpenRoutes(req, env, path, method) {
  if (path === '/api/auth/passkey/challenge' && method === 'POST') {
    const b = await readJson(req).catch(() => ({}));
    const purpose = b?.purpose === 'register' ? 'register' : 'login';
    return json({ challenge: await makeChallenge(env, purpose) });
  }

  if (path === '/api/auth/passkey/login' && method === 'POST') {
    const b = (await readJson(req)) || {};
    const now = Date.now();
    const ipKey = `ip:${clientIp(req)}`;
    const id = typeof b.id === 'string' && b.id.length <= 1400 ? b.id : '';
    const pk = id ? await env.DB.prepare('SELECT * FROM passkeys WHERE id = ?').bind(id).first() : null;
    const user = pk ? await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(pk.user_id).first() : null;
    const keys = user ? [ipKey, `acct:${user.id}`] : [ipKey];
    const until = await lockedUntil(env.DB, keys, now);
    if (until) return lockedResponse(until, now);

    const refuse = async (status, code, message) => {
      const stmts = recordFailure(env.DB, ipKey, IP_LIMIT, now);
      if (user && code === 'passkey_failed') stmts.push(...recordFailure(env.DB, `acct:${user.id}`, ACCOUNT_LIMIT, now));
      await env.DB.batch(stmts);
      return fail(status, code, message);
    };
    // Unknown on the server, or made before a reset of the person's code: the phone forgets it.
    if (!pk || !user || pk.token_version !== user.token_version)
      return refuse(401, 'passkey_revoked', 'This fingerprint sign-in is no longer valid. Sign in with your code, then turn it on again.');
    if (!user.active) return fail(403, 'disabled', 'This account is turned off. Contact the farm owner.');

    const c = await checkCommon(env, req, 'login', b, 'webauthn.get', now);
    if (c.error) return refuse(401, c.error, 'Fingerprint sign-in failed. Try again or use your code.');
    const signature = fromB64(b.signature);
    if (!signature || !(await verifySignature(fromB64url(pk.public_key), pk.alg, signature, c.authData, c.cdj)))
      return refuse(401, 'passkey_failed', 'Fingerprint sign-in failed. Try again or use your code.');
    // A counter that goes back means a copied key (phones that keep 0 never count).
    if (c.counter !== 0 && c.counter <= pk.sign_count) return refuse(401, 'passkey_failed', 'Fingerprint sign-in failed. Try again or use your code.');

    await env.DB.batch([
      env.DB.prepare('UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?').bind(c.counter, now, pk.id),
      env.DB.prepare('DELETE FROM login_failures WHERE key = ?').bind(`acct:${user.id}`),
    ]);
    return json(await session(env, user));
  }
  return null;
}

export async function passkeyRoutes(req, env, ctx, path, method) {
  if (path === '/api/auth/passkey/register' && method === 'POST') {
    const b = (await readJson(req)) || {};
    const now = Date.now();
    const alg = Number(b.alg);
    if (!ALGS[alg]) return fail(400, 'passkey_unsupported', 'This phone offers no supported key type');
    const id = typeof b.id === 'string' && /^[A-Za-z0-9_-]{16,1400}$/.test(b.id) ? b.id : null;
    const spki = fromB64(b.publicKey);
    if (!id || !spki) return fail(400, 'passkey_failed', 'Fingerprint sign-in could not be turned on');
    try {
      await importKey(spki, alg);
    } catch {
      return fail(400, 'passkey_failed', 'Fingerprint sign-in could not be turned on');
    }
    const c = await checkCommon(env, req, 'register', b, 'webauthn.create', now);
    if (c.error) return fail(400, c.error, 'Fingerprint sign-in could not be turned on');
    const mine = await listOf(env, ctx.user.id);
    if (mine.length >= MAX_PASSKEYS) return fail(400, 'passkey_too_many', 'Too many fingerprint sign-ins: remove an old one first');
    const label = typeof b.label === 'string' ? b.label.trim().slice(0, 80) : '';
    const res = await env.DB.prepare(
      'INSERT INTO passkeys (id, user_id, public_key, alg, sign_count, token_version, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING'
    )
      .bind(id, ctx.user.id, b64url(spki), alg, c.counter, ctx.user.token_version, label || null, now)
      .run();
    if (!res.meta.changes) return fail(409, 'passkey_failed', 'Fingerprint sign-in could not be turned on');
    return json({ id, passkeys: await listOf(env, ctx.user.id) }, 201);
  }

  if (path === '/api/auth/passkeys' && method === 'GET') return json({ passkeys: await listOf(env, ctx.user.id) });

  const del = path.match(/^\/api\/auth\/passkeys\/([A-Za-z0-9_-]{1,1400})$/);
  if (del && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').bind(del[1], ctx.user.id).run();
    return json({ passkeys: await listOf(env, ctx.user.id) });
  }
  return null;
}
