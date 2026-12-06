// Sync engine.
//
// Local writes:  mutate() updates the local row AND appends a patch to the
//                outbox in one transaction. Several edits to the same row
//                before a sync are merged into one patch (less data to send).
// Sync cycle:    1. push the outbox (gzip, up to 100 changes per request)
//                2. upload pending photo/file bytes
//                3. pull upstream changes since our cursor, page by page
// Triggers:      app start, back online, app brought to foreground, 3 s after
//                any local change, every 2 minutes, "Sync now" button.
//                Failures retry with exponential backoff (10 s → 5 min).

import { tx, req, getAll, get, put, count, getMeta, setMeta, resetData, DATA_STORES } from './db.js';
import { apiGet, apiPost, apiPatch, request, isOnline, isSimulatedOffline, OfflineError, ApiError, setSimulateOffline, getClockSkew, setClockSkew } from './api.js';
import { TABLES, childrenOf, refCols } from '../shared/tables.js';
import { currentUser, updateSession } from './auth.js';
import { unpinBlob, unsentFileIds, revokeUrl, FILE_TABLE } from './files.js';

const inflight = new Set();
const listeners = new Set();
const state = { syncing: false, pending: 0, uploads: 0, lastSync: null, error: null, authRequired: false, online: navigator.onLine };

export const syncState = () => ({ ...state, online: isOnline() });
export const onChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));
const emit = (kind) => listeners.forEach((fn) => fn(kind));

export const uuid = () => crypto.randomUUID();

async function refreshCounts() {
  state.pending = await count('outbox');
  // Only files whose bytes are on this phone; other people's unsent photos aren't ours to send.
  state.uploads = (await unsentFileIds()).length;
}

export async function pendingRowIds() {
  return new Set((await getAll('outbox')).map((e) => e.row_id));
}

// Stores a transaction needs to delete a row of `table` with everything below it.
function cascadeStores(table, out = new Set()) {
  out.add(table);
  if (TABLES[table]?.files) out.add('blobs');
  for (const c of childrenOf(table)) if (!out.has(c)) cascadeStores(c, out);
  return out;
}

// A deleted row takes its children (and their file bytes) with it, as on the server.
// Runs inside the caller's transaction, which must include cascadeStores(table).
async function dropRow(t, table, id, dropped) {
  t.objectStore(table).delete(id);
  if (TABLES[table]?.files) t.objectStore('blobs').delete(id), dropped.push(id);
  for (const child of childrenOf(table)) {
    const p = TABLES[child].parent;
    for (const row of await req(t.objectStore(child).index(p.col).getAll(id)))
      if (!p.tables || row[p.tableCol] === table) await dropRow(t, child, row.id, dropped);
  }
}

// ---------- local writes ----------
// opts.reason: why a row is deleted (the server keeps it in the history).
export async function mutate(table, rowId, fields, opts = {}) {
  const now = Date.now();
  const me = currentUser();
  const gone = fields.deleted === 1;
  const dropped = []; // blobs deleted with their attachment
  const stores = gone ? cascadeStores(table) : new Set([table]);
  stores.add('outbox');
  await tx([...stores], 'readwrite', async (t) => {
    const store = t.objectStore(table);
    const current = await req(store.get(rowId));
    if (gone) await dropRow(t, table, rowId, dropped);
    else
      store.put({
        // A new row shows the server's defaults (e.g. an error report is "open") at once;
        // only the fields the person set are sent.
        ...(current || { ...TABLES[table].defaults, created_at: now, created_by: me.id, seq: 0, deleted: 0, ...(TABLES[table].files ? { uploaded: 0 } : {}) }),
        ...fields,
        id: rowId,
        updated_at: now,
      });

    const outbox = t.objectStore('outbox');
    const entries = await req(outbox.index('row').getAll([table, rowId]));
    // Only merge into a patch that has never been sent: a sent one may
    // already be applied on the server and would be skipped as a duplicate.
    let open = entries.find((e) => !e.attempted && !inflight.has(e.n));
    // Nor when the patch points to a row written after it (a brood's hatch and the
    // chicks' batch): merged, it would reach the server before that row exists.
    for (const [c, ref] of refCols(table)) {
      if (!open || !fields[c]) continue;
      const after = await req(outbox.index('row').getAll([ref, fields[c]]));
      if (after.some((e) => e.n > open.n)) open = null;
    }
    const reason = opts.reason ? { reason: opts.reason } : {};
    if (open) outbox.put({ ...open, ...reason, fields: { ...open.fields, ...fields } });
    else outbox.add({ id: uuid(), table, row_id: rowId, fields, ts: now, ...reason });
  });
  dropped.forEach(revokeUrl);
  await refreshCounts();
  emit('data');
  emit('status');
  scheduleSync(3000);
  navigator.serviceWorker?.ready.then((r) => r.sync?.register('farmsync')).catch(() => {});
}

// ---------- push ----------
const MAX_BATCH = 100;
const MAX_REFUSED = 50;
let batchSize = MAX_BATCH;

async function push() {
  for (;;) {
    const batch = (await getAll('outbox')).slice(0, batchSize);
    if (!batch.length) return;
    await tx(['outbox'], 'readwrite', (t) => {
      for (const e of batch) if (!e.attempted) t.objectStore('outbox').put({ ...e, attempted: true });
    });
    batch.forEach((e) => inflight.add(e.n));
    const dropped = [];
    try {
      let res;
      try {
        res = await apiPost(
          '/api/sync/push',
          { mutations: batch.map(({ id, table, row_id, fields, ts, reason }) => ({ id, table, row_id, fields, ts, reason })) },
          { gzip: true }
        );
      } catch (e) {
        // The server choked on this batch. Retry it in halves: a single bad change ends
        // up alone, where the server can refuse just that one instead of the whole queue.
        // Nothing is ever dropped here; a lone change that still fails is retried later.
        if (e instanceof ApiError && (e.status >= 500 || e.status === 413) && batch.length > 1) {
          batchSize = Math.max(1, batch.length >> 1);
          continue;
        }
        throw e;
      }
      batchSize = Math.min(MAX_BATCH, batchSize * 2);
      await tx([...DATA_STORES, 'outbox', 'blobs', 'meta'], 'readwrite', async (t) => {
        for (const e of batch) t.objectStore('outbox').delete(e.n);
        // What the server refused is kept on the phone (Account), with what was typed,
        // so a refused sale or event is never lost without a trace.
        if (res.rejected.length) {
          const sent = new Map(batch.map((e) => [e.id, e]));
          const kept = (await req(t.objectStore('meta').get('refused')))?.value || [];
          for (const r of res.rejected) {
            const e = sent.get(r.id);
            if (e && !TABLES[e.table]?.files) kept.unshift({ at: Date.now(), user: currentUser()?.id, ts: e.ts, table: e.table, code: r.code, reason: r.reason, details: r.details, fields: e.fields });
          }
          t.objectStore('meta').put({ key: 'refused', value: kept.slice(0, MAX_REFUSED) });
        }
        // Server refused a change: put the server's version back locally.
        for (const r of res.rejected) {
          if (!DATA_STORES.includes(r.table) || !r.row_id) continue;
          if (r.row && !r.row.deleted) t.objectStore(r.table).put(r.row);
          else {
            t.objectStore(r.table).delete(r.row_id);
            // A refused file will never upload: don't keep its bytes pinned.
            if (TABLES[r.table]?.files) t.objectStore('blobs').delete(r.row_id), dropped.push(r.row_id);
          }
        }
      });
      dropped.forEach(revokeUrl);
      if (res.rejected.length) emit({ rejected: res.rejected.map((r) => ({ code: r.code, reason: r.reason, table: r.table, details: r.details })) });
    } finally {
      batch.forEach((e) => inflight.delete(e.n));
    }
  }
}

// ---------- file uploads ----------
// Statuses that mean the server will never accept this file (it was deleted, isn't
// ours, or doesn't match its details). Anything else is worth retrying.
const UPLOAD_REFUSED = [400, 403, 404, 411, 413];

async function uploadFiles() {
  const pendingRows = await pendingRowIds();
  // Bytes go up only after the attachment's details are on the server.
  const ids = (await unsentFileIds()).filter((id) => !pendingRows.has(id));
  let failed = 0;
  for (const id of ids) {
    const b = await get('blobs', id);
    if (!b) continue;
    try {
      await request('PUT', `/api/files/${id}`, { body: b.blob, timeout: 120000 });
    } catch (e) {
      if (!(e instanceof ApiError) || e.status === 401) throw e; // offline or signed out: stop here
      if (UPLOAD_REFUSED.includes(e.status)) {
        await unpinBlob(id); // stop holding it as unsent; it stays viewable here until evicted
        emit({ rejected: [{ code: 'file_refused', reason: e.message, table: FILE_TABLE }] });
      } else failed++; // server trouble: keep it pinned and try again
      continue;
    }
    const cur = await get(FILE_TABLE, id);
    if (cur) await put(FILE_TABLE, { ...cur, uploaded: 1 });
    await unpinBlob(id);
    emit('data');
  }
  return failed;
}

// ---------- pull ----------
// Rows for a table this version of the app doesn't know yet (the server was updated
// before the phone) are skipped, so everything else keeps syncing. The phone remembers
// from which cursor it skipped them, and which tables, and pulls again from there once
// an update of the app knows one of them (meta 'skipped' = { since, tables }).
async function applyRows(rows, since, cursor) {
  const dropped = [];
  await tx([...DATA_STORES, 'outbox', 'meta', 'blobs'], 'readwrite', async (t) => {
    // Unsent local edits stay on top of what the server sends.
    const pending = new Map();
    for (const e of await req(t.objectStore('outbox').getAll())) {
      const k = `${e.table}|${e.row_id}`;
      pending.set(k, { ...(pending.get(k) || {}), ...e.fields });
    }
    const unknown = new Set();
    for (const { _t, ...row } of rows) {
      if (!DATA_STORES.includes(_t)) {
        unknown.add(_t);
        continue;
      }
      const store = t.objectStore(_t);
      const local = pending.get(`${_t}|${row.id}`);
      const merged = local ? { ...row, ...local } : row;
      if (merged.deleted) await dropRow(t, _t, row.id, dropped);
      else store.put(merged);
    }
    if (unknown.size) {
      const prev = (await req(t.objectStore('meta').get('skipped')))?.value;
      const value = prev
        ? { since: Math.min(prev.since, since), tables: [...new Set([...prev.tables, ...unknown])] }
        : { since, tables: [...unknown] };
      t.objectStore('meta').put({ key: 'skipped', value });
    }
    t.objectStore('meta').put({ key: 'cursor', value: cursor });
  });
  dropped.forEach(revokeUrl);
}

async function pull() {
  let since = (await getMeta('cursor')) || 0;
  // The app was updated and now knows a table it skipped before: fetch again from there.
  const skipped = await getMeta('skipped');
  if (skipped && skipped.tables.some((name) => DATA_STORES.includes(name))) {
    since = Math.min(since, skipped.since);
    await setMeta('skipped', null);
  }
  for (;;) {
    const res = await apiGet(`/api/sync/pull?since=${since}`);
    await updateSession({ token: res.token, user: res.user });
    // Farms or roles changed on the server: start over with the new scope, since the
    // phone may now hold rows or columns it must no longer have, or lack some it needs.
    const scope = res.scope;
    if (scope !== (await getMeta('scope'))) {
      // The wipe below clears file bytes too, so nothing unsent may remain.
      if ((await count('outbox')) || (await unsentFileIds()).length)
        throw Object.assign(new Error('Your farms changed. Unsent work must be sent or discarded first (Account, Sign out).'), { code: 'scope_changed_unsent' });
      await resetData();
      await setMeta('scope', scope);
      since = 0;
      continue;
    }
    await applyRows(res.rows, since, res.cursor);
    if (res.rows.length) emit('data');
    since = res.cursor;
    if (!res.hasMore) break;
  }
}

// ---------- orchestration ----------
let timer = null;
let backoff = 10000;

export function scheduleSync(delay = 0) {
  clearTimeout(timer);
  timer = setTimeout(syncNow, delay);
}

export async function syncNow() {
  clearTimeout(timer);
  if (state.syncing || !currentUser() || state.authRequired) return;
  // Only the "simulate offline" switch stops a sync. navigator.onLine can stay on
  // "offline" while the network works; with no network the request fails fast.
  if (isSimulatedOffline()) {
    emit('status');
    return;
  }
  state.syncing = true;
  state.error = null;
  emit('status');
  try {
    await push();
    const failedUploads = await uploadFiles();
    await pull();
    // A language chosen while offline is saved to the profile now.
    const lang = await getMeta('langPending');
    if (lang) await apiPatch('/api/auth/me', { lang }).then(() => setMeta('langPending', null));
    state.lastSync = Date.now();
    await setMeta('lastSync', state.lastSync);
    await setMeta('clockSkew', getClockSkew()); // the warning stays when the app reopens offline
    if (failedUploads) throw Object.assign(new Error(`${failedUploads} file(s) could not be uploaded yet. Retrying soon.`), { code: 'uploads_failed', count: failedUploads });
    backoff = 10000;
  } catch (e) {
    // state.error = { code, message }: the UI translates the code, the message is a fallback.
    if (e instanceof ApiError && e.status === 401) {
      state.authRequired = true;
      state.error = { code: 'session_expired', message: 'Session expired. Sign in again to sync.' };
    } else {
      state.error = e instanceof OfflineError ? { code: 'offline', message: 'No connection. Changes are saved on this phone.' } : { code: e.code || 'sync_failed', message: e.message, count: e.count };
      scheduleSync(backoff);
      backoff = Math.min(backoff * 2, 300000);
    }
  } finally {
    state.syncing = false;
    await refreshCounts();
    emit('status');
  }
}

// The changes the server refused for the signed-in person, newest first.
export async function refusedChanges() {
  const me = currentUser()?.id;
  return ((await getMeta('refused')) || []).filter((r) => r.user === me);
}
export async function clearRefused() {
  const me = currentUser()?.id;
  await setMeta('refused', ((await getMeta('refused')) || []).filter((r) => r.user !== me));
}

export function resumeAfterReauth() {
  state.authRequired = false;
  state.error = null;
  syncNow();
}

export async function setOfflineSimulation(on) {
  setSimulateOffline(on);
  await setMeta('simulateOffline', on);
  emit('status');
  if (!on) syncNow();
}

let started = false;
export async function startSync() {
  setSimulateOffline(!!(await getMeta('simulateOffline')));
  state.lastSync = (await getMeta('lastSync')) || null;
  setClockSkew(await getMeta('clockSkew'));
  await refreshCounts();
  if (!started) {
    started = true;
    addEventListener('online', () => {
      emit('status');
      syncNow();
    });
    addEventListener('offline', () => emit('status'));
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
    setInterval(() => document.visibilityState === 'visible' && syncNow(), 120000);
    navigator.serviceWorker?.addEventListener('message', (e) => e.data === 'sync' && syncNow());
  }
  syncNow();
}

export function stopSync() {
  clearTimeout(timer);
  state.authRequired = false;
}
