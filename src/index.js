import { hashPassword, verifyPassword, signToken, verifyToken, publicUser, safeEqual } from './auth.js';
import { handlePush, handlePull, MAX_FILE_BYTES, bumpSeq, CUR_SEQ } from './sync.js';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const fail = (status, error) => json({ error }, status);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Largest JSON body accepted, measured after decompression. A full push of 200
// changes with maximum-length notes in a multi-byte script stays well under this.
const MAX_BODY_BYTES = 8 * 1024 * 1024;

// Request bodies may be gzip-compressed by the client to save mobile data.
// The body is read with a hard cap so a small compressed request can't expand
// into something huge.
async function readJson(req) {
  if (!req.body) throw new HttpError(400, 'Request body is missing');
  let body;
  try {
    const stream = req.headers.get('x-body-encoding') === 'gzip' ? req.body.pipeThrough(new DecompressionStream('gzip')) : req.body;
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'Request is too large');
      }
      chunks.push(value);
    }
    body = JSON.parse(await new Blob(chunks).text());
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Request body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request body must be a JSON object');
  return body;
}

async function authenticate(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  const payload = await verifyToken(token, env.AUTH_SECRET);
  if (!payload) return { error: fail(401, 'Session expired. Sign in again.') };
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(payload.sub).first();
  // Disabling a user, or changing their password, bumps token_version and revokes every token they hold.
  if (!user || !user.active || user.token_version !== payload.tv) return { error: fail(401, 'Session expired. Sign in again.') };
  return { user, payload };
}

const passwordError = (p) => (typeof p !== 'string' || p.length < 8 || p.length > 200 ? 'Password must be 8–200 characters' : null);
const liveFarm = (env, id) =>
  typeof id === 'string' && ID_RE.test(id) ? env.DB.prepare('SELECT id FROM farms WHERE id = ? AND deleted = 0').bind(id).first() : null;

// `first` creates the very first admin, and only if the users table is still empty
// (checked inside the INSERT itself, so two simultaneous setups can't both win).
async function createUser(env, { name, email, password, role, farm_id }, first = false) {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) return 'Name must be 1–80 characters';
  if (typeof email !== 'string' || email.length > 200 || !EMAIL_RE.test(email)) return 'Enter a valid email address';
  if (passwordError(password)) return passwordError(password);
  if (!['admin', 'worker'].includes(role)) return 'Role must be admin or worker';
  if (role === 'worker' && !(await liveFarm(env, farm_id))) return 'Pick a farm for this worker (farms must be synced first)';
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email.toLowerCase()).first();
  if (exists) return first ? 'Setup is already done. Sign in instead.' : 'A user with this email already exists';
  const { hash, salt } = await hashPassword(password);
  const id = crypto.randomUUID();
  const [, ins] = await env.DB.batch([
    bumpSeq(env.DB),
    env.DB.prepare(
      `INSERT INTO users (id, email, name, role, farm_id, pw_hash, pw_salt, created_at, seq)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ${CUR_SEQ}${first ? ' WHERE NOT EXISTS (SELECT 1 FROM users)' : ''}`
    ).bind(id, email.toLowerCase(), name.trim(), role, role === 'worker' ? farm_id : null, hash, salt, Date.now()),
  ]);
  if (!ins.meta.changes) return 'Setup is already done. Sign in instead.';
  return { id };
}

// Used to spend the same time on a login for an unknown email as for a known one.
const DUMMY = { hash: '0'.repeat(64), salt: '0'.repeat(32) };

async function api(req, env, url) {
  const path = url.pathname;
  const method = req.method;

  if (!env.AUTH_SECRET) return fail(500, 'AUTH_SECRET is not configured on the server');

  // ---- public auth routes ----
  if (path === '/api/auth/status' && method === 'GET') {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    return json({ needsSetup: row.n === 0, needsCode: row.n === 0 && !!env.SETUP_CODE });
  }

  if (path === '/api/auth/setup' && method === 'POST') {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    if (row.n > 0) return fail(409, 'Setup is already done. Sign in instead.');
    const b = await readJson(req);
    // Optional: with SETUP_CODE set, only someone who knows it can claim a fresh deployment.
    if (env.SETUP_CODE && !safeEqual(String(b.setup_code ?? ''), env.SETUP_CODE)) return fail(403, 'Setup code is incorrect');
    const res = await createUser(env, { ...b, role: 'admin' }, true);
    if (typeof res === 'string') return fail(res.startsWith('Setup is already') ? 409 : 400, res);
    const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(res.id).first();
    return json({ token: await signToken(user, env.AUTH_SECRET), user: publicUser(user) });
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const b = await readJson(req);
    const password = String(b.password ?? '').slice(0, 200);
    const user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(String(b.email ?? '').toLowerCase()).first();
    const ok = await verifyPassword(password, user ? user.pw_hash : DUMMY.hash, user ? user.pw_salt : DUMMY.salt);
    if (!user || !ok) return fail(401, 'Email or password is incorrect');
    if (!user.active) return fail(403, 'This account is disabled. Contact your admin.');
    return json({ token: await signToken(user, env.AUTH_SECRET), user: publicUser(user) });
  }

  // ---- authenticated routes ----
  const auth = await authenticate(req, env);
  if (auth.error) return auth.error;
  const { user, payload } = auth;

  // Change your own password. Every other session of this user is signed out.
  if (path === '/api/auth/password' && method === 'POST') {
    const b = await readJson(req);
    if (!(await verifyPassword(String(b.current ?? '').slice(0, 200), user.pw_hash, user.pw_salt))) return fail(403, 'Current password is incorrect');
    if (passwordError(b.password)) return fail(400, passwordError(b.password));
    const { hash, salt } = await hashPassword(b.password);
    await env.DB.prepare('UPDATE users SET pw_hash = ?, pw_salt = ?, token_version = token_version + 1 WHERE id = ?').bind(hash, salt, user.id).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    return json({ token: await signToken(fresh, env.AUTH_SECRET), user: publicUser(fresh) });
  }

  if (path === '/api/sync/push' && method === 'POST') {
    const res = await handlePush(await readJson(req), env, user);
    return json(res.body, res.status);
  }
  if (path === '/api/sync/pull' && method === 'GET') return json(await handlePull(url, env, user, payload));

  const fileMatch = path.match(/^\/api\/files\/([A-Za-z0-9-]{8,64})$/);
  if (fileMatch) {
    const id = fileMatch[1];
    const key = `att/${id}`;
    const row = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first();
    if (!row || row.deleted) return fail(404, 'File not found. Sync the attachment details first.');
    if (user.role !== 'admin' && row.farm_id !== user.farm_id) return fail(403, 'This file belongs to another farm');

    if (method === 'PUT') {
      if (row.created_by !== user.id) return fail(403, 'Only the person who added this file can upload it');
      // Write-once. A retry after a lost response succeeds without touching the stored bytes.
      if (row.uploaded) return json({ ok: true, already: true });
      const len = parseInt(req.headers.get('content-length'), 10);
      if (!len || len > MAX_FILE_BYTES) return fail(413, 'File must be between 1 byte and 10 MB');
      if (len !== row.size) return fail(400, 'File size does not match its details');
      const obj = await env.FILES.put(key, req.body, { httpMetadata: { contentType: row.mime } });
      if (obj.size !== row.size) {
        await env.FILES.delete(key);
        return fail(400, 'File size does not match its details');
      }
      await env.DB.batch([
        bumpSeq(env.DB),
        env.DB.prepare(`UPDATE attachments SET uploaded = 1, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(Date.now(), id),
      ]);
      return json({ ok: true });
    }
    if (method === 'GET') {
      const obj = await env.FILES.get(key);
      if (!obj) return fail(404, 'File has not been uploaded yet');
      // The type comes from the uploader, so the response is locked down: never
      // sniffed, never scriptable, and only raster images are displayable inline.
      const inline = /^image\/(jpeg|png|gif|webp|avif)$/.test(row.mime);
      return new Response(obj.body, {
        headers: {
          'content-type': row.mime,
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; sandbox",
          'content-disposition': inline ? 'inline' : 'attachment',
        },
      });
    }
  }

  // ---- admin routes (online only: password hashing happens on the server) ----
  if (path.startsWith('/api/admin/')) {
    if (user.role !== 'admin') return fail(403, 'Admins only');
    if (path === '/api/admin/users' && method === 'GET') {
      const { results } = await env.DB.prepare('SELECT * FROM users ORDER BY role, name').all();
      return json({ users: results.map(publicUser) });
    }
    if (path === '/api/admin/users' && method === 'POST') {
      const res = await createUser(env, await readJson(req));
      if (typeof res === 'string') return fail(400, res);
      return json(res, 201);
    }
    // PATCH accepts any of: { active: boolean, password: string, farm_id: string }
    const m = path.match(/^\/api\/admin\/users\/([A-Za-z0-9-]{8,64})$/);
    if (m && method === 'PATCH') {
      const b = await readJson(req);
      const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(m[1]).first();
      if (!target) return fail(404, 'User not found');
      const self = target.id === user.id;
      const sets = [];
      const binds = [];
      let revoke = false; // bumping token_version invalidates every session on every device

      if ('active' in b) {
        if (typeof b.active !== 'boolean') return fail(400, 'active must be true or false');
        if (self) return fail(400, 'You cannot disable your own account');
        sets.push('active = ?');
        binds.push(b.active ? 1 : 0);
        if (!b.active) revoke = true;
      }
      if ('password' in b) {
        if (self) return fail(400, 'Use Change password in Account for your own password');
        if (passwordError(b.password)) return fail(400, passwordError(b.password));
        const { hash, salt } = await hashPassword(b.password);
        sets.push('pw_hash = ?', 'pw_salt = ?');
        binds.push(hash, salt);
        revoke = true;
      }
      if ('farm_id' in b) {
        if (target.role !== 'worker') return fail(400, 'Only field workers belong to a farm');
        if (!(await liveFarm(env, b.farm_id))) return fail(400, 'Farm not found (farms must be synced first)');
        sets.push('farm_id = ?');
        binds.push(b.farm_id);
      }
      if (!sets.length) return fail(400, 'Nothing to change');
      if (revoke) sets.push('token_version = token_version + 1');
      await env.DB.batch([
        bumpSeq(env.DB),
        env.DB.prepare(`UPDATE users SET ${sets.join(', ')}, seq = ${CUR_SEQ} WHERE id = ?`).bind(...binds, target.id),
      ]);
      return json({ ok: true });
    }
  }

  return fail(404, 'Not found');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (err) {
        if (err instanceof HttpError) return fail(err.status, err.message);
        console.error(err);
        return fail(500, 'Server error. Try again.');
      }
    }
    return env.ASSETS.fetch(req);
  },
};
