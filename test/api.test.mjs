// End-to-end API tests. Starts a real local Worker (wrangler dev) on its own port
// with a throwaway database and bucket, then drives the HTTP API.
//   npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const STATE = '.wrangler/test-state';
const WRANGLER = 'node_modules/.bin/wrangler';
let server;

before(async () => {
  rmSync(STATE, { recursive: true, force: true });
  execFileSync(WRANGLER, ['d1', 'migrations', 'apply', 'farmsync-db', '--local', '--persist-to', STATE], { stdio: 'ignore' });
  server = spawn(
    WRANGLER,
    ['dev', '--port', String(PORT), '--persist-to', STATE, '--var', 'AUTH_SECRET:test-secret', '--var', 'SETUP_CODE:letmein'],
    { stdio: 'ignore' }
  );
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/auth/status`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('wrangler dev did not start');
});
after(() => server?.kill());

// ---------- helpers ----------
async function call(method, path, { token, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  let payload = raw;
  if (body !== undefined) {
    h['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers: h, body: payload });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, headers: res.headers };
}
const mut = (table, row_id, fields, extra = {}) => ({ id: randomUUID(), table, row_id, fields, ...extra });
async function push(token, ...mutations) {
  const r = await call('POST', '/api/sync/push', { token, body: { mutations } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
async function pullAll(token, since = 0) {
  const rows = [];
  for (;;) {
    const r = await call('GET', `/api/sync/pull?since=${since}`, { token });
    assert.equal(r.status, 200);
    rows.push(...r.data.rows);
    since = r.data.cursor;
    if (!r.data.hasMore) return { rows, cursor: since, user: r.data.user };
  }
}
const find = (rows, id) => rows.filter((r) => r.id === id).at(-1);
async function login(email, password) {
  const r = await call('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
}
async function addWorker(admin, name, farm_id) {
  const email = `${name}@test.example`;
  const r = await call('POST', '/api/admin/users', { token: admin, body: { name, email, password: 'password1', role: 'worker', farm_id } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { id: r.data.id, email, token: await login(email, 'password1') };
}

// Shared world, built by the first tests.
const F1 = randomUUID(), F2 = randomUUID(), T1 = randomUUID();
let admin, w1, w1b, w2;

// ---------- setup ----------
test('setup needs the setup code, and only works once', async () => {
  const st = await call('GET', '/api/auth/status');
  assert.deepEqual(st.data, { needsSetup: true, needsCode: true });
  const me = { name: 'Admin', email: 'admin@test.example', password: 'password1' };
  assert.equal((await call('POST', '/api/auth/setup', { body: me })).status, 403);
  // two simultaneous setups: exactly one wins
  const both = await Promise.all([
    call('POST', '/api/auth/setup', { body: { ...me, setup_code: 'letmein' } }),
    call('POST', '/api/auth/setup', { body: { ...me, email: 'other@test.example', setup_code: 'letmein' } }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  admin = both.find((r) => r.status === 200).data.token;
  assert.equal((await call('GET', '/api/admin/users', { token: admin })).data.users.length, 1);
  assert.equal((await call('GET', '/api/auth/status')).data.needsSetup, false);
});

test('farms, workers, and a task', async () => {
  const r = await push(admin, mut('farms', F1, { name: 'North' }), mut('farms', F2, { name: 'South' }), mut('tasks', T1, { farm_id: F1, title: 'Fix fence' }));
  assert.equal(r.applied.length, 3);
  w1 = await addWorker(admin, 'w1', F1);
  w1b = await addWorker(admin, 'w1b', F1);
  w2 = await addWorker(admin, 'w2', F2);
});

// ---------- sync rules ----------
test('field-level merge and idempotent retries', async () => {
  await push(w1.token, mut('tasks', T1, { status: 'doing' }));
  const m = mut('tasks', T1, { notes: 'bring wire' });
  await push(admin, m);
  const first = find((await pullAll(admin)).rows, T1);
  assert.equal(first.status, 'doing');
  assert.equal(first.notes, 'bring wire');
  const again = await push(admin, m); // retry of the same change
  assert.deepEqual(again.applied, [m.id]);
  assert.equal(find((await pullAll(admin)).rows, T1).seq, first.seq, 'retry must not apply twice');
});

test('workers are scoped to their farm, and refusals never leak rows', async () => {
  assert.equal(find((await pullAll(w2.token)).rows, T1), undefined);
  const r = await push(w2.token, mut('tasks', T1, { title: 'hijack' }), mut('farms', F1, { name: 'hijack' }));
  assert.equal(r.rejected.length, 2);
  for (const rej of r.rejected) assert.equal(rej.row, null, 'another farm’s row must not be returned');
  // the owner of the scope does get the server version back, to roll the phone back
  const own = await push(w1.token, mut('tasks', T1, { deleted: 1 }));
  assert.equal(own.rejected[0].reason, 'Only admins can delete tasks');
  assert.equal(own.rejected[0].row.title, 'Fix fence');
});

test('badly typed values are refused, not a server error', async () => {
  const r = await push(
    admin,
    mut('tasks', T1, { due_date: ['2025-01-01'] }),
    mut('tasks', T1, { assigned_to: ['aaaaaaaa'] }),
    mut('tasks', T1, { title: 5 }),
    { id: ['aaaaaaaa'], table: 'tasks', row_id: T1, fields: {} },
    { id: randomUUID(), table: '__proto__', row_id: T1, fields: {} }
  );
  assert.equal(r.applied.length, 0);
  assert.equal(r.rejected.length, 5);
});

test('created_at keeps the phone’s time when plausible, order falls back to seq', async () => {
  const now = Date.now();
  const [c1, c2, c3, c4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const c = (id, body, ts) => mut('comments', id, { task_id: T1, farm_id: F1, body }, { ts });
  await push(w1.token, c(c1, 'monday', now - 3 * 3600e3), c(c2, 'tuesday', now - 2 * 3600e3), c(c3, 'future clock', now + 86400e3), c(c4, 'no clock'));
  const rows = (await pullAll(w1.token)).rows;
  assert.equal(find(rows, c1).created_at, now - 3 * 3600e3);
  assert.equal(find(rows, c2).created_at, now - 2 * 3600e3);
  assert.ok(Math.abs(find(rows, c3).created_at - now) < 60e3, 'a clock ahead of the server is replaced');
  assert.equal(find(rows, c3).created_at, find(rows, c4).created_at);
  assert.ok(find(rows, c3).seq < find(rows, c4).seq, 'ties are ordered by seq');
});

// ---------- files ----------
const A1 = randomUUID();
const BYTES = 'hello';
const put = (token, id, body) => call('PUT', `/api/files/${id}`, { token, raw: body, headers: { 'content-type': 'text/html' } });

test('file upload: creator only, size-checked, write-once', async () => {
  await push(w1.token, mut('attachments', A1, { task_id: T1, farm_id: F1, name: 'a.html', mime: 'text/html', size: BYTES.length }));
  assert.equal((await put(w1b.token, A1, BYTES)).status, 403, 'a colleague cannot upload');
  assert.equal((await put(w2.token, A1, BYTES)).status, 403, 'another farm cannot upload');
  assert.equal((await put(w1.token, A1, 'too long!')).status, 400, 'size must match');
  assert.equal((await put(w1.token, A1, BYTES)).status, 200);
  const retry = await put(w1.token, A1, 'HELLO'); // same size, different bytes
  assert.equal(retry.status, 200);
  assert.equal(retry.data.already, true);
  const got = await call('GET', `/api/files/${A1}`, { token: w1b.token });
  assert.equal(got.data, BYTES, 'stored bytes are never overwritten');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(got.headers.get('content-disposition'), 'attachment');
  assert.match(got.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await call('GET', `/api/files/${A1}`, { token: w2.token })).status, 403);
  assert.equal(find((await pullAll(admin)).rows, A1).uploaded, 1);
});

test('attachment details are fixed once created', async () => {
  const r = await push(w1.token, mut('attachments', A1, { size: 999 }), mut('attachments', A1, { name: 'b.html' }), mut('attachments', A1, { size: null }));
  assert.equal(r.rejected.length, 3);
});

// ---------- deletes ----------
test('deleting a task cascades to comments, files and stored bytes', async () => {
  const T = randomUUID(), C = randomUUID(), A = randomUUID(), C2 = randomUUID();
  await push(admin, mut('tasks', T, { farm_id: F1, title: 'temp' }), mut('comments', C, { task_id: T, farm_id: F1, body: 'x' }), mut('attachments', A, { task_id: T, farm_id: F1, name: 'f', mime: 'text/plain', size: 5 }));
  assert.equal((await put(admin, A, BYTES)).status, 200);
  const before = await pullAll(w1.token);
  // a comment created in the same push as the delete is tombstoned too
  const r = await push(admin, mut('comments', C2, { task_id: T, farm_id: F1, body: 'late' }), mut('tasks', T, { deleted: 1 }));
  assert.equal(r.rejected.length, 0);
  const delta = (await pullAll(w1.token, before.cursor)).rows;
  for (const id of [T, C, A]) assert.equal(find(delta, id)?.deleted, 1, `tombstone for ${id}`);
  assert.equal(new Set(delta.map((x) => x.seq)).size, delta.length, 'every row has its own seq');
  assert.equal(find((await pullAll(admin, before.cursor)).rows, C2).deleted, 1);
  assert.equal((await call('GET', `/api/files/${A}`, { token: admin })).status, 404);
  const back = await push(admin, mut('tasks', T, { deleted: 0 }), mut('comments', randomUUID(), { task_id: T, farm_id: F1, body: 'ghost' }));
  assert.deepEqual(back.rejected.map((x) => x.reason), ['Deleted items cannot be restored', 'Task not found']);
});

test('a farm with tasks or workers cannot be deleted; an emptied one can, in one push', async () => {
  const withTasks = await push(admin, mut('farms', F1, { deleted: 1 }));
  assert.match(withTasks.rejected[0].reason, /tasks first/);
  const withWorkers = await push(admin, mut('farms', F2, { deleted: 1 }));
  assert.match(withWorkers.rejected[0].reason, /workers first/);
  const F3 = randomUUID(), T3 = randomUUID();
  await push(admin, mut('farms', F3, { name: 'Temp' }), mut('tasks', T3, { farm_id: F3, title: 't' }));
  assert.equal((await push(admin, mut('farms', F3, { deleted: 1 }))).rejected.length, 1);
  const ok = await push(admin, mut('tasks', T3, { deleted: 1 }), mut('farms', F3, { deleted: 1 }));
  assert.equal(ok.rejected.length, 0);
});

// ---------- accounts ----------
test('changing your password signs out old sessions', async () => {
  const bad = await call('POST', '/api/auth/password', { token: w2.token, body: { current: 'wrong', password: 'password2' } });
  assert.equal(bad.status, 403);
  const ok = await call('POST', '/api/auth/password', { token: w2.token, body: { current: 'password1', password: 'password2' } });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/sync/pull', { token: w2.token })).status, 401, 'old token is revoked');
  assert.equal((await call('GET', '/api/sync/pull', { token: ok.data.token })).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: w2.email, password: 'password1' } })).status, 401);
  w2.token = await login(w2.email, 'password2');
});

test('admin can reset a password, move a worker, and PATCH is strict', async () => {
  const p = (id, body) => call('PATCH', `/api/admin/users/${id}`, { token: admin, body });
  assert.equal((await p(w1.id, {})).status, 400, 'an empty body must not disable anyone');
  assert.equal((await p(w1.id, { active: 'no' })).status, 400);
  assert.equal((await p(randomUUID(), { active: false })).status, 404);
  assert.equal((await call('GET', '/api/sync/pull', { token: w1.token })).status, 200, 'still active');

  assert.equal((await p(w1.id, { password: 'short' })).status, 400);
  assert.equal((await p(w1.id, { password: 'resetpass1' })).status, 200);
  assert.equal((await call('GET', '/api/sync/pull', { token: w1.token })).status, 401);
  w1.token = await login(w1.email, 'resetpass1');

  assert.equal((await p(w1b.id, { farm_id: randomUUID() })).status, 400);
  assert.equal((await p(w1b.id, { farm_id: F2 })).status, 200);
  const moved = await pullAll(w1b.token);
  assert.equal(moved.user.farm_id, F2);
  assert.equal(find(moved.rows, T1), undefined, 'no longer sees the old farm');

  assert.equal((await p(w1b.id, { active: false })).status, 200);
  assert.equal((await call('GET', '/api/sync/pull', { token: w1b.token })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: w1b.email, password: 'password1' } })).status, 403);
});

// ---------- request bodies ----------
test('bodies are validated and capped after decompression', async () => {
  const post = (raw, headers = {}) => call('POST', '/api/auth/login', { raw, headers: { 'content-type': 'application/json', ...headers } });
  assert.equal((await post('{nope')).status, 400);
  assert.equal((await post('[1]')).status, 400);
  assert.equal((await post('not gzip', { 'x-body-encoding': 'gzip' })).status, 400);
  const bomb = gzipSync(Buffer.from(`{"email":"${'a'.repeat(9 * 1024 * 1024)}"}`));
  assert.ok(bomb.length < 64 * 1024);
  assert.equal((await post(bomb, { 'x-body-encoding': 'gzip' })).status, 413);
  const fine = gzipSync(Buffer.from(JSON.stringify({ email: 'admin@test.example', password: 'password1' })));
  assert.equal((await post(fine, { 'x-body-encoding': 'gzip' })).status, 200);
  assert.equal((await call('GET', '/api/sync/pull', { token: 'not.a.token' })).status, 401);
});
