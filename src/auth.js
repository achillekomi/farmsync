// Authentication: PBKDF2 secrets, HS256 tokens, sign-in with lockout, and the
// middleware that loads the person and their farm roles on every request.
// Web Crypto only.

import { profileOf, phoneCandidates } from '../shared/countries.js';
import { json, fail, readJson, bumpSeq, CUR_SEQ, selectIn } from './http.js';
import { parseIdentifier, normalizeEmail, normalizePhone, secretError, secretCode, isId } from '../shared/validate.js';
import { LANGS } from '../shared/tables.js';

const enc = new TextEncoder();
const PBKDF2_ITERATIONS = 100000; // Workers' maximum for PBKDF2
export const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days: survives long offline periods
export const TOKEN_RENEW_BEFORE_MS = 7 * 24 * 3600 * 1000;

// Lockout: after LIMIT failures, refuse for the lock duration, which doubles after
// each new lock (up to a day). A quiet day, counted from the end of the last lock,
// resets the doubling: otherwise someone could wait out each one-day lock and start
// again from 15 minutes.
const ACCOUNT_LIMIT = 5;
const IP_LIMIT = 30; // many phones share an IP behind mobile carriers
const FIRST_LOCK_MS = 15 * 60 * 1000;
const MAX_LOCK_MS = 24 * 3600 * 1000;
const QUIET_RESET_MS = 24 * 3600 * 1000;

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hashSecret(secret, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}

export async function verifySecret(secret, hash, salt) {
  const { hash: candidate } = await hashSecret(secret, salt);
  return safeEqual(candidate, hash);
}

// constant-time string compare
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

// The token carries only who and which session generation. Roles and farms are
// reloaded from the database on every request.
export async function signToken(user, secret) {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = b64url(enc.encode(JSON.stringify({ sub: user.id, tv: user.token_version, exp: Date.now() + TOKEN_TTL_MS })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(sig)}`;
}

export async function verifyToken(token, secret) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null; // not base64 / not JSON: just an invalid token
  }
}

// ---------- who is asking ----------

export async function loadMemberships(db, userId) {
  const { results } = await db.prepare('SELECT farm_id, role FROM farm_members WHERE user_id = ? AND deleted = 0').bind(userId).all();
  return results;
}

// Bumped when the rules of what a manager or a viewer may hold on their phone change,
// so every phone wipes its copy once and downloads again under the new rules.
// r2: the bank and the tontine are the owner's (shared/tables.js OWNER_ACCOUNT_KINDS).
export const SCOPE_RULES = 'r2';

// The farm a farm's own address is limited to (sepopo.efermes.com → SEPOPO's id), from
// the Worker variable FARM_HOSTS (wrangler.toml). Any other address (workers.dev) shows
// every farm of the person, as before. Even an admin sees and changes only that farm there,
// so nothing typed on one farm's address can land in another farm.
export function farmOfHost(env, host) {
  let map = env.FARM_HOSTS || {};
  if (typeof map === 'string') {
    try {
      map = JSON.parse(map);
    } catch {
      map = {};
    }
  }
  const id = map[String(host || '').toLowerCase()];
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

// The request context every authenticated route receives. `onlyFarm`: the farm of the
// address the request came to (farmOfHost), or null for every farm.
export function makeCtx(user, memberships, payload = null, onlyFarm = null) {
  const mine = onlyFarm ? memberships.filter((m) => m.farm_id === onlyFarm) : memberships;
  const roles = new Map(mine.map((m) => [m.farm_id, m.role]));
  const isAdmin = user.is_admin === 1;
  return {
    user,
    payload,
    isAdmin,
    onlyFarm,
    roles,
    // The role this person has on a farm ('admin' everywhere for platform admins, but
    // nothing outside the farm of the address).
    roleOn: (farmId) => (onlyFarm && farmId !== onlyFarm ? null : isAdmin ? 'admin' : roles.get(farmId) || null),
    // A stable description of what this phone may hold. When it changes, the phone
    // wipes its synced copy and downloads again (roles change hidden columns too).
    // SCOPE_RULES changes when what a role may hold changes (e.g. the owner's accounts).
    scopeKey: isAdmin
      ? `admin${onlyFarm ? `@${onlyFarm}` : ''}`
      : `${[...roles].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, r]) => `${f}:${r}`).join(',') || 'none'};${SCOPE_RULES}`,
  };
}

export async function authenticate(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  const payload = await verifyToken(token, env.AUTH_SECRET);
  const expired = fail(401, 'session_expired', 'Session expired. Sign in again.');
  if (!payload) return { error: expired };
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(payload.sub).first();
  // Disabling a user, or changing their secret, bumps token_version and revokes every token they hold.
  if (!user || !user.active || user.token_version !== payload.tv) return { error: expired };
  return { ctx: makeCtx(user, await loadMemberships(env.DB, user.id), payload, farmOfHost(env, new URL(req.url).hostname)) };
}

// What the phone may know about the signed-in person. Never the hash or salt.
export function profile(user, memberships) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    secret_kind: user.secret_kind,
    is_admin: user.is_admin,
    lang: user.lang,
    active: user.active,
    farms: memberships.map((m) => ({ farm_id: m.farm_id, role: m.role })),
  };
}

async function session(env, user) {
  const memberships = await loadMemberships(env.DB, user.id);
  const ctx = makeCtx(user, memberships);
  return { token: await signToken(user, env.AUTH_SECRET), user: profile(user, memberships), scope: ctx.scopeKey };
}

// ---------- lockout ----------

const clientIp = (req) => req.headers.get('cf-connecting-ip') || 'unknown';

async function lockedUntil(db, keys, now) {
  const { results } = await db
    .prepare(`SELECT MAX(locked_until) AS until FROM login_failures WHERE key IN (${keys.map(() => '?').join(',')})`)
    .bind(...keys)
    .all();
  const until = results[0]?.until || 0;
  return until > now ? until : 0;
}

function recordFailure(db, key, limit, now) {
  return [
    db
      .prepare(
        `INSERT INTO login_failures (key, failures, locked_until, next_lock_ms, updated_at) VALUES (?1, 1, 0, ?3, ?2)
         ON CONFLICT (key) DO UPDATE SET
           failures     = CASE WHEN MAX(updated_at, locked_until) < ?2 - ?4 THEN 1 ELSE failures + 1 END,
           next_lock_ms = CASE WHEN MAX(updated_at, locked_until) < ?2 - ?4 THEN ?3 ELSE next_lock_ms END,
           updated_at   = ?2`
      )
      .bind(key, now, FIRST_LOCK_MS, QUIET_RESET_MS),
    db
      .prepare(
        `UPDATE login_failures SET locked_until = ?2 + next_lock_ms, next_lock_ms = MIN(next_lock_ms * 2, ?4), failures = 0
         WHERE key = ?1 AND failures >= ?3`
      )
      .bind(key, now, limit, MAX_LOCK_MS),
  ];
}

const lockedResponse = (until, now) => {
  const minutes = Math.max(1, Math.ceil((until - now) / 60000));
  return fail(429, 'locked', `Too many wrong attempts. Try again in ${minutes} minutes.`, { retry_after_minutes: minutes });
};

// Used to spend the same time on an unknown identifier as on a known one.
const DUMMY = { hash: '0'.repeat(64), salt: '0'.repeat(32) };

// ---------- routes ----------

export async function authRoutes(req, env, path, method) {
  if (path === '/api/auth/status' && method === 'GET') {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    // On a farm's own address, the country code its phone numbers get (sign-in hint).
    const farmId = farmOfHost(env, new URL(req.url).hostname);
    const farm = farmId ? await env.DB.prepare('SELECT timezone FROM farms WHERE id = ? AND deleted = 0').bind(farmId).first() : null;
    return json({ needsSetup: row.n === 0, needsCode: row.n === 0 && !!env.SETUP_CODE, phoneCode: farm ? profileOf(farm).phone.code : null });
  }

  // The very first admin. Refused once any user exists (checked inside the INSERT,
  // so two simultaneous setups can't both win).
  if (path === '/api/auth/setup' && method === 'POST') {
    const b = await readJson(req);
    if (env.SETUP_CODE && !safeEqual(String(b.setup_code ?? ''), env.SETUP_CODE)) return fail(403, 'setup_code', 'Setup code is incorrect');
    const res = await insertUser(env, { ...b, is_admin: 1, secret_kind: 'password' }, null, true);
    if (res.error) return fail(res.status || 400, res.code, res.error);
    const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(res.id).first();
    return json(await session(env, user));
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const b = await readJson(req);
    const now = Date.now();
    const ipKey = `ip:${clientIp(req)}`;
    const ident = parseIdentifier(String(b.identifier ?? '').slice(0, 200));
    const secret = String(b.secret ?? '').slice(0, 200);
    let user = ident ? await env.DB.prepare(`SELECT * FROM users WHERE ${ident.kind} = ?`).bind(ident.value).first() : null;
    // A number typed without its country code: it can be a number of any known country
    // (shared/countries.js). One account among them: that one. Several: the country of
    // the farm's address, else the person types the code.
    const typed = String(b.typed ?? '').replace(/[\s().-]/g, '').slice(0, 30);
    if (ident?.kind === 'phone' && /^\d+$/.test(typed)) {
      const found = await selectIn(env.DB, 'SELECT * FROM users WHERE phone IN (?)', phoneCandidates(typed));
      if (found.length > 1) {
        const farmId = farmOfHost(env, new URL(req.url).hostname);
        const farm = farmId ? await env.DB.prepare('SELECT timezone FROM farms WHERE id = ?').bind(farmId).first() : null;
        const here = farm && found.find((u) => u.phone.startsWith(`+${profileOf(farm).phone.code}`));
        if (!here) return fail(409, 'phone_ambiguous', 'Several accounts have this number: type it with + and the country code');
        user = here;
      } else user = found[0] || user;
    }
    const keys = user ? [ipKey, `acct:${user.id}`] : [ipKey];

    const until = await lockedUntil(env.DB, keys, now);
    if (until) return lockedResponse(until, now);

    const ok = await verifySecret(secret, user ? user.secret_hash : DUMMY.hash, user ? user.secret_salt : DUMMY.salt);
    if (!user || !ok) {
      const stmts = recordFailure(env.DB, ipKey, IP_LIMIT, now);
      if (user) stmts.push(...recordFailure(env.DB, `acct:${user.id}`, ACCOUNT_LIMIT, now));
      await env.DB.batch(stmts);
      const after = await lockedUntil(env.DB, keys, now);
      if (after) return lockedResponse(after, now);
      return fail(401, 'bad_credentials', 'Phone, e-mail or code is incorrect');
    }
    if (!user.active) return fail(403, 'disabled', 'This account is turned off. Contact the farm owner.');
    await env.DB.prepare('DELETE FROM login_failures WHERE key = ?').bind(`acct:${user.id}`).run();
    return json(await session(env, user));
  }

  return null;
}

// Routes for the signed-in person's own account.
export async function selfRoutes(req, env, ctx, path, method) {
  // Change your own password or PIN. Every other session of this person is signed out.
  // Wrong current secrets count towards the same lock as sign-in, so a phone left
  // signed in can't be used to try every PIN.
  if (path === '/api/auth/secret' && method === 'POST') {
    const b = await readJson(req);
    const { user } = ctx;
    const now = Date.now();
    const acctKey = `acct:${user.id}`;
    const until = await lockedUntil(env.DB, [acctKey], now);
    if (until) return lockedResponse(until, now);
    if (!(await verifySecret(String(b.current ?? '').slice(0, 200), user.secret_hash, user.secret_salt))) {
      await env.DB.batch(recordFailure(env.DB, acctKey, ACCOUNT_LIMIT, now));
      const after = await lockedUntil(env.DB, [acctKey], now);
      if (after) return lockedResponse(after, now);
      return fail(403, 'bad_current', 'Current password or PIN is incorrect');
    }
    const kind = b.secret_kind ?? user.secret_kind;
    if (kind === 'pin' && (user.is_admin || [...ctx.roles.values()].includes('owner')))
      return fail(400, 'password_required', 'Owners and admins sign in with a password');
    const err = secretError(kind, b.secret);
    if (err) return fail(400, secretCode(err), err);
    const { hash, salt } = await hashSecret(b.secret);
    await env.DB.batch([
      bumpSeq(env.DB),
      env.DB.prepare(
        `UPDATE users SET secret_kind = ?, secret_hash = ?, secret_salt = ?, token_version = token_version + 1, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`
      ).bind(kind, hash, salt, Date.now(), user.id),
    ]);
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    return json(await session(env, fresh));
  }

  // Own language (and name). Online only; the phone keeps its choice locally meanwhile.
  if (path === '/api/auth/me' && method === 'PATCH') {
    const b = await readJson(req);
    const sets = [];
    const binds = [];
    if ('lang' in b) {
      if (b.lang !== null && !LANGS.includes(b.lang)) return fail(400, 'bad_lang', 'Unknown language');
      sets.push('lang = ?'), binds.push(b.lang);
    }
    if ('name' in b) {
      if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) return fail(400, 'bad_name', 'Name must be 1 to 80 characters');
      sets.push('name = ?'), binds.push(b.name.trim());
    }
    if (!sets.length) return fail(400, 'nothing', 'Nothing to change');
    await env.DB.batch([
      bumpSeq(env.DB),
      env.DB.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(...binds, Date.now(), ctx.user.id),
    ]);
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(ctx.user.id).first();
    return json({ user: profile(fresh, await loadMemberships(env.DB, fresh.id)) });
  }
  return null;
}

// ---------- creating people (setup and people management) ----------

// Checks and inserts one person. `first` = the setup screen: only while no user exists.
// Returns { id } or { error, code, status }.
export async function insertUser(env, b, createdBy, first = false) {
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 80) return { error: 'Name must be 1 to 80 characters', code: 'bad_name' };
  const email = b.email ? normalizeEmail(b.email) : null;
  if (b.email && !email) return { error: 'Enter a valid e-mail address', code: 'bad_email' };
  // A number typed without its country code gets the one of the person's farm.
  const farm = b.phone && isId(b.farm_id) ? await env.DB.prepare('SELECT timezone FROM farms WHERE id = ?').bind(b.farm_id).first() : null;
  const phone = b.phone ? normalizePhone(b.phone, farm ? profileOf(farm).phone.code : null) : null;
  if (b.phone && !phone) return { error: 'Enter a valid phone number', code: 'bad_phone' };
  if (!email && !phone) return { error: 'Enter an e-mail address or a phone number', code: 'need_identifier' };
  const kind = b.secret_kind === 'pin' ? 'pin' : 'password';
  if (kind === 'pin' && (b.is_admin || b.role === 'owner')) return { error: 'Owners and admins sign in with a password', code: 'password_required' };
  const err = secretError(kind, b.secret ?? b.password);
  if (err) return { error: err, code: secretCode(err) };

  const dup = await env.DB.prepare('SELECT email, phone FROM users WHERE email = ? OR phone = ?').bind(email, phone).first();
  if (dup && !first) return { error: dup.email && dup.email === email ? 'Someone already uses this e-mail address' : 'Someone already uses this phone number', code: 'duplicate', status: 409 };

  const { hash, salt } = await hashSecret(b.secret ?? b.password);
  const id = crypto.randomUUID();
  const now = Date.now();
  const [, ins] = await env.DB.batch([
    bumpSeq(env.DB),
    env.DB.prepare(
      `INSERT INTO users (id, name, email, phone, secret_kind, secret_hash, secret_salt, is_admin, lang, created_by, created_at, updated_at, seq)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${CUR_SEQ}${first ? ' WHERE NOT EXISTS (SELECT 1 FROM users)' : ''}`
    ).bind(id, name, email, phone, kind, hash, salt, b.is_admin ? 1 : 0, LANGS.includes(b.lang) ? b.lang : null, createdBy, now, now),
  ]);
  if (!ins.meta.changes) return { error: 'Setup is already done. Sign in instead.', code: 'setup_done', status: 409 };
  return { id };
}
