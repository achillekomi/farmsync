// Sync protocol
//
// PUSH  POST /api/sync/push  { mutations: [{ id, table, row_id, fields, ts }] }
//   Each mutation is a partial patch (only the fields the user changed).
//   The server merges patches field by field, so concurrent edits to different
//   fields of the same row both survive. Same field: the last one to reach the server wins.
//   Every accepted change gets a new global `seq` number.
//
// PULL  GET /api/sync/pull?since=<seq>
//   Returns every row in the user's scope with seq > since, paginated.
//   Workers only ever receive their own farm's data.

import { publicUser, signToken, TOKEN_RENEW_BEFORE_MS } from './auth.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_MUTATIONS = 200;
const PULL_PAGE = 500;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BACKDATE_MS = 90 * 24 * 3600 * 1000;
const APPLIED_TTL_MS = 180 * 24 * 3600 * 1000; // idempotency records older than this are pruned

// Columns a client is allowed to write. Everything else (seq, created_by,
// updated_at, uploaded...) is set by the server only.
export const TABLES = {
  farms: { cols: ['name', 'location', 'deleted'], required: ['name'] },
  tasks: {
    cols: ['farm_id', 'title', 'notes', 'status', 'priority', 'due_date', 'assigned_to', 'deleted'],
    required: ['farm_id', 'title'],
  },
  comments: { cols: ['task_id', 'farm_id', 'body', 'deleted'], required: ['task_id', 'farm_id', 'body'] },
  attachments: {
    cols: ['task_id', 'farm_id', 'name', 'mime', 'size', 'width', 'height', 'deleted'],
    required: ['task_id', 'farm_id', 'name', 'mime', 'size'],
  },
};

// Every check is type-strict: a value that passes here is always bindable in D1.
const isId = (v) => typeof v === 'string' && ID_RE.test(v);
const str = (v, min, max) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const optStr = (v, max) => v === null || (typeof v === 'string' && v.length <= max);
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const optInt = (v, max) => v === null || int(v, 0, max);

function validate(table, f) {
  const has = (k) => k in f;
  if (has('deleted') && f.deleted !== 0 && f.deleted !== 1) return 'Invalid deleted flag';
  for (const k of ['farm_id', 'task_id']) if (has(k) && !isId(f[k])) return `Invalid ${k}`;
  switch (table) {
    case 'farms':
      if (has('name') && !str(f.name, 1, 120)) return 'Farm name must be 1–120 characters';
      if (has('location') && !optStr(f.location, 120)) return 'Location is too long';
      break;
    case 'tasks':
      if (has('title') && !str(f.title, 1, 200)) return 'Title must be 1–200 characters';
      if (has('notes') && !optStr(f.notes, 5000)) return 'Notes are too long';
      if (has('status') && !['open', 'doing', 'done'].includes(f.status)) return 'Invalid status';
      if (has('priority') && !['low', 'normal', 'high'].includes(f.priority)) return 'Invalid priority';
      if (has('due_date') && f.due_date !== null && !(typeof f.due_date === 'string' && DATE_RE.test(f.due_date))) return 'Invalid due date';
      if (has('assigned_to') && f.assigned_to !== null && !isId(f.assigned_to)) return 'Invalid assignee';
      break;
    case 'comments':
      if (has('body') && !str(f.body, 1, 2000)) return 'Comment must be 1–2000 characters';
      break;
    case 'attachments':
      if (has('name') && !str(f.name, 1, 200)) return 'Invalid file name';
      if (has('mime') && !str(f.mime, 1, 100)) return 'Invalid file type';
      if (has('size') && !int(f.size, 1, MAX_FILE_BYTES)) return 'File must be between 1 byte and 10 MB';
      if (has('width') && !optInt(f.width, 20000)) return 'Invalid width';
      if (has('height') && !optInt(f.height, 20000)) return 'Invalid height';
      break;
  }
  return null;
}

function authorize(user, table, existing, merged, fields, state) {
  const admin = user.role === 'admin';
  // A deleted task's comments, files and stored bytes are gone, so nothing comes back.
  if (existing?.deleted && fields.deleted === 0) return 'Deleted items cannot be restored';

  if (table === 'farms') {
    if (!admin) return 'Only admins can manage farms';
    if (fields.deleted === 1 && existing && !existing.deleted) {
      if (state.farmTasks.get(existing.id)?.size) return 'Delete this farm\u2019s tasks first';
      if (state.farmsWithWorkers.has(existing.id)) return 'Move or turn off this farm\u2019s workers first';
    }
    return null;
  }

  if (table === 'tasks') {
    if (existing && 'farm_id' in fields && fields.farm_id !== existing.farm_id) return 'Tasks cannot move between farms';
    const farm = state.farms.get(merged.farm_id);
    if (!farm || farm.deleted) return 'Farm not found';
    if (!admin) {
      if (merged.farm_id !== user.farm_id) return 'This task belongs to another farm';
      if (fields.deleted === 1) return 'Only admins can delete tasks';
    }
    return null;
  }

  // comments & attachments hang off a task
  if (existing && 'task_id' in fields && fields.task_id !== existing.task_id) return 'Items cannot move between tasks';
  const task = state.tasks.get(merged.task_id);
  if (!task || task.deleted) return 'Task not found';
  if (merged.farm_id !== task.farm_id) return 'Farm does not match the task';
  if (!admin && task.farm_id !== user.farm_id) return 'This task belongs to another farm';
  if (existing && !admin && existing.created_by !== user.id) return 'You can only change your own items';
  // The stored bytes are checked against these details, so they are fixed once created.
  if (table === 'attachments' && existing)
    for (const k of Object.keys(fields)) if (k !== 'deleted' && fields[k] !== existing[k]) return 'Files cannot be changed after they are added';
  return null;
}

// D1 allows at most 100 bound parameters per statement.
async function selectByIds(db, table, ids, col = 'id', extra = '', what = '*') {
  const out = [];
  const list = [...ids];
  for (let i = 0; i < list.length; i += 90) {
    const chunk = list.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT ${what} FROM ${table} WHERE ${col} IN (${chunk.map(() => '?').join(',')})${extra}`)
      .bind(...chunk)
      .all();
    out.push(...results);
  }
  return out;
}

const NEXT_SEQ = "UPDATE counters SET value = value + 1 WHERE name = 'seq'";
const CUR_SEQ = "(SELECT value FROM counters WHERE name = 'seq')";
export const bumpSeq = (db) => db.prepare(NEXT_SEQ);
export { CUR_SEQ };

// Rows are only ever echoed back to someone allowed to read them.
function visible(user, table, row) {
  if (!row) return null;
  if (user.role === 'admin') return row;
  return (table === 'farms' ? row.id : row.farm_id) === user.farm_id ? row : null;
}

// created_at is when the person did it on their phone (shown in the UI), not when
// it reached the server. It is display-only: ordering and sync use `seq`. A clock
// that is ahead, or more than MAX_BACKDATE_MS behind, is replaced by server time.
const clampTs = (ts, now) => (Number.isInteger(ts) && ts <= now && ts >= now - MAX_BACKDATE_MS ? ts : now);

// Errors D1 raises for one specific bad statement (as opposed to an outage).
const isDataError = (err) => /SQLITE_CONSTRAINT|D1_TYPE_ERROR/.test(`${err?.message} ${err?.cause?.message}`);

export async function handlePush(body, env, user) {
  const all = Array.isArray(body?.mutations) ? body.mutations : [];
  if (all.length > MAX_MUTATIONS) return { status: 413, body: { error: `Send at most ${MAX_MUTATIONS} changes per request` } };

  const muts = all.filter(
    (m) => m && isId(m.id) && typeof m.table === 'string' && Object.hasOwn(TABLES, m.table) && isId(m.row_id) && m.fields && typeof m.fields === 'object' && !Array.isArray(m.fields)
  );
  const malformed = all.filter((m) => !muts.includes(m)).map((m) => ({ id: typeof m?.id === 'string' ? m.id : null, reason: 'Malformed change' }));

  // 1. idempotency: skip mutations we already applied (retries after a dropped connection)
  const already = new Set((await selectByIds(env.DB, 'applied_mutations', muts.map((m) => m.id))).map((r) => r.id));

  // 2. load current server state for every row touched (plus parent tasks/farms needed for permission checks)
  const want = { farms: new Set(), tasks: new Set(), comments: new Set(), attachments: new Set() };
  const delTasks = new Set();
  const delFarms = new Set();
  for (const m of muts) {
    want[m.table].add(m.row_id);
    if (isId(m.fields.task_id)) want.tasks.add(m.fields.task_id);
    if (isId(m.fields.farm_id)) want.farms.add(m.fields.farm_id);
    if (m.fields.deleted === 1 && m.table === 'tasks') delTasks.add(m.row_id);
    if (m.fields.deleted === 1 && m.table === 'farms') delFarms.add(m.row_id);
  }
  const state = {};
  for (const t of ['comments', 'attachments']) {
    state[t] = new Map((await selectByIds(env.DB, t, want[t])).map((r) => [r.id, r]));
    // Deleting a task deletes what hangs off it, so load its live children too.
    for (const r of await selectByIds(env.DB, t, delTasks, 'task_id', ' AND deleted = 0')) if (!state[t].has(r.id)) state[t].set(r.id, r);
    for (const r of state[t].values()) want.tasks.add(r.task_id);
  }
  state.tasks = new Map((await selectByIds(env.DB, 'tasks', want.tasks)).map((r) => [r.id, r]));
  for (const r of state.tasks.values()) want.farms.add(r.farm_id);
  state.farms = new Map((await selectByIds(env.DB, 'farms', want.farms)).map((r) => [r.id, r]));
  // A farm can only be deleted once it has no live tasks and no active workers.
  // farmTasks is kept current below, so "delete the tasks, then the farm" works in one push.
  state.farmTasks = new Map([...delFarms].map((id) => [id, new Set()]));
  for (const r of await selectByIds(env.DB, 'tasks', delFarms, 'farm_id', ' AND deleted = 0', 'id, farm_id')) state.farmTasks.get(r.farm_id).add(r.id);
  state.farmsWithWorkers = new Set(
    (await selectByIds(env.DB, 'users', delFarms, 'farm_id', " AND active = 1 AND role = 'worker'", 'DISTINCT farm_id')).map((r) => r.farm_id)
  );

  // 3. validate, authorize and build one atomic batch
  const now = Date.now();
  const stmts = [];
  const applied = [];
  const rejected = [...malformed];
  const fresh = []; // mutations in this batch that write something
  const goneFiles = []; // R2 keys of attachments deleted by this batch
  const touch = (table, id) => {
    stmts.push(env.DB.prepare(NEXT_SEQ));
    stmts.push(env.DB.prepare(`UPDATE ${table} SET deleted = 1, updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(user.id, now, id));
  };

  for (const m of muts) {
    if (already.has(m.id)) {
      applied.push(m.id);
      continue;
    }
    const def = TABLES[m.table];
    const fields = {};
    for (const c of def.cols) if (Object.hasOwn(m.fields, c)) fields[c] = m.fields[c] === undefined ? null : m.fields[c];
    const existing = state[m.table].get(m.row_id) || null;
    const merged = { ...(existing || {}), ...fields };

    let reason = validate(m.table, fields);
    if (!reason && !existing) {
      const missing = def.required.find((c) => merged[c] === undefined || merged[c] === null || merged[c] === '');
      if (missing) reason = `Missing ${missing}`;
    }
    if (!reason) reason = authorize(user, m.table, existing, merged, fields, state);
    if (reason) {
      rejected.push({ id: m.id, reason, table: m.table, row_id: m.row_id, row: visible(user, m.table, existing) });
      continue;
    }

    const cols = Object.keys(fields);
    stmts.push(env.DB.prepare(NEXT_SEQ));
    if (existing) {
      const sets = cols.map((c) => `${c} = ?`).join(', ');
      stmts.push(
        env.DB.prepare(
          `UPDATE ${m.table} SET ${sets}${sets ? ', ' : ''}updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`
        ).bind(...cols.map((c) => fields[c]), user.id, now, m.row_id)
      );
    } else {
      const names = ['id', ...cols, 'created_by', 'created_at', 'updated_by', 'updated_at'];
      stmts.push(
        env.DB.prepare(
          `INSERT INTO ${m.table} (${names.join(', ')}, seq) VALUES (${names.map(() => '?').join(', ')}, ${CUR_SEQ})`
        ).bind(m.row_id, ...cols.map((c) => fields[c]), user.id, clampTs(m.ts, now), user.id, now)
      );
    }
    stmts.push(env.DB.prepare('INSERT INTO applied_mutations (id, applied_at) VALUES (?, ?)').bind(m.id, now));

    const deleting = fields.deleted === 1 && !existing?.deleted;
    if (m.table === 'tasks') {
      // Cascade: each child gets its own seq so the tombstone reaches every phone.
      if (deleting)
        for (const t of ['comments', 'attachments'])
          for (const r of state[t].values()) {
            if (r.task_id !== m.row_id || r.deleted) continue;
            touch(t, r.id);
            state[t].set(r.id, { ...r, deleted: 1 });
            if (t === 'attachments') goneFiles.push(`att/${r.id}`);
          }
      const live = state.farmTasks.get(merged.farm_id);
      if (live) merged.deleted ? live.delete(m.row_id) : live.add(m.row_id);
    }
    if (m.table === 'attachments' && deleting) goneFiles.push(`att/${m.row_id}`);

    state[m.table].set(m.row_id, { ...merged, id: m.row_id, created_by: existing ? existing.created_by : user.id });
    applied.push(m.id);
    fresh.push({ m, existing });
  }

  if (stmts.length) {
    try {
      await env.DB.batch(stmts); // all-or-nothing transaction
    } catch (err) {
      // One change on its own that the database itself refuses is rejected, so it
      // can't block the phone's queue forever. (The phone retries a failed batch in
      // smaller pieces until the bad change is alone.) Anything else, including any
      // error we don't recognise, stays a 500 and the phone keeps its changes.
      if (fresh.length !== 1 || !isDataError(err)) throw err;
      console.error('Rejected change', fresh[0].m.id, err);
      const { m, existing } = fresh[0];
      applied.splice(applied.indexOf(m.id), 1);
      rejected.push({ id: m.id, reason: 'The server could not save this change', table: m.table, row_id: m.row_id, row: visible(user, m.table, existing) });
      return { status: 200, body: { applied, rejected } };
    }
  }

  // Best effort from here on: the change is committed, so nothing below may fail the push.
  if (goneFiles.length) await env.FILES.delete(goneFiles).catch((e) => console.error('R2 cleanup failed', e));
  if (Math.random() < 0.02)
    await env.DB.prepare('DELETE FROM applied_mutations WHERE applied_at < ?').bind(now - APPLIED_TTL_MS).run().catch(() => {});
  return { status: 200, body: { applied, rejected } };
}

export async function handlePull(url, env, user, tokenPayload) {
  const since = Math.max(0, parseInt(url.searchParams.get('since'), 10) || 0);
  const admin = user.role === 'admin';
  // First sync: don't send tombstones, the device never had those rows.
  const live = since === 0 ? ' AND deleted = 0' : '';
  const scope = (col) => (admin ? '' : ` AND ${col} = ?3`);

  const q = (sql) =>
    admin ? env.DB.prepare(sql).bind(since, PULL_PAGE) : env.DB.prepare(sql).bind(since, PULL_PAGE, user.farm_id || '');
  const results = await env.DB.batch([
    q(`SELECT * FROM farms WHERE seq > ?1${live}${scope('id')} ORDER BY seq LIMIT ?2`),
    q(`SELECT * FROM tasks WHERE seq > ?1${live}${scope('farm_id')} ORDER BY seq LIMIT ?2`),
    q(`SELECT * FROM comments WHERE seq > ?1${live}${scope('farm_id')} ORDER BY seq LIMIT ?2`),
    q(`SELECT * FROM attachments WHERE seq > ?1${live}${scope('farm_id')} ORDER BY seq LIMIT ?2`),
    q(
      `SELECT id, name, role, farm_id, active, seq FROM users WHERE seq > ?1${
        admin ? '' : " AND (farm_id = ?3 OR role = 'admin')"
      } ORDER BY seq LIMIT ?2`
    ),
  ]);
  const names = ['farms', 'tasks', 'comments', 'attachments', 'users'];

  // Pagination across tables: only rows up to the smallest "last seq" of any
  // table that hit the page limit are guaranteed complete.
  let cutoff = Infinity;
  const rows = [];
  results.forEach((r, i) => {
    const list = r.results || [];
    if (list.length === PULL_PAGE) cutoff = Math.min(cutoff, list[list.length - 1].seq);
    for (const row of list) rows.push({ _t: names[i], ...row });
  });
  const page = rows.filter((r) => r.seq <= cutoff).sort((a, b) => a.seq - b.seq);
  const hasMore = cutoff !== Infinity;
  const cursor = hasMore ? cutoff : page.length ? page[page.length - 1].seq : since;

  const body = { rows: page, cursor, hasMore, user: publicUser(user) };
  if (tokenPayload.exp - Date.now() < TOKEN_RENEW_BEFORE_MS) body.token = await signToken(user, env.AUTH_SECRET);
  return body;
}
