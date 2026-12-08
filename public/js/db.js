// Minimal promise wrapper around IndexedDB. The app reads and writes only here;
// the network is never in the path of a user action.

import { TABLES, SYNCED_TABLES } from '../shared/tables.js';

const DB_NAME = 'farmsync';
// Bump whenever the registry adds a table or an index (see CLAUDE.md).
const VERSION = 19;
// Synced data: one store per registry table, plus the read-only list of people.
export const DATA_STORES = [...SYNCED_TABLES, 'users'];

let dbPromise;
export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = (e) => {
        const db = r.result;
        const t = r.transaction;
        // Before version 3 nothing was ever deployed: start from a clean schema.
        if (e.oldVersion < 3) for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
        for (const name of DATA_STORES) {
          const os = db.objectStoreNames.contains(name) ? t.objectStore(name) : db.createObjectStore(name, { keyPath: 'id' });
          const wanted = TABLES[name]?.indexes || [];
          for (const idx of wanted) if (!os.indexNames.contains(idx)) os.createIndex(idx, idx);
        }
        // Tables the registry no longer has (the example tasks, comments and notes).
        const LOCAL = ['outbox', 'blobs', 'meta', 'creds'];
        for (const name of [...db.objectStoreNames]) if (!DATA_STORES.includes(name) && !LOCAL.includes(name)) db.deleteObjectStore(name);
        if (db.objectStoreNames.contains('outbox')) {
          const cur = t.objectStore('outbox').openCursor();
          cur.onsuccess = () => {
            const c = cur.result;
            if (!c) return;
            if (!TABLES[c.value.table]) c.delete();
            c.continue();
          };
        }
        const make = (name, opts, idx) => {
          if (db.objectStoreNames.contains(name)) return;
          const os = db.createObjectStore(name, opts);
          if (idx) os.createIndex(...idx);
        };
        make('outbox', { keyPath: 'n', autoIncrement: true }, ['row', ['table', 'row_id']]); // pending local changes, in order
        make('blobs', { keyPath: 'id' }); // photo and file bytes
        make('meta', { keyPath: 'key' }); // session, sync cursor, settings
        make('creds', { keyPath: 'key' }); // offline sign-in verifiers, by normalised e-mail or phone
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbPromise;
}

export const req = (r) =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

// Run fn inside one transaction; resolves with fn's return value once committed.
export async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve()
      .then(() => fn(t))
      .then(
        (v) => (result = v),
        (e) => {
          try { t.abort(); } catch {}
          reject(e);
        }
      );
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}

export const get = (store, key) => tx([store], 'readonly', (t) => req(t.objectStore(store).get(key)));
export const getAll = (store) => tx([store], 'readonly', (t) => req(t.objectStore(store).getAll()));
export const getByIndex = (store, index, value) =>
  tx([store], 'readonly', (t) => req(t.objectStore(store).index(index).getAll(value)));
export const put = (store, value) => tx([store], 'readwrite', (t) => req(t.objectStore(store).put(value)));
export const del = (store, key) => tx([store], 'readwrite', (t) => req(t.objectStore(store).delete(key)));
export const count = (store) => tx([store], 'readonly', (t) => req(t.objectStore(store).count()));

export async function getMeta(key) {
  const row = await get('meta', key);
  return row ? row.value : undefined;
}
export const setMeta = (key, value) => put('meta', { key, value });

// Wipe synced data (used when a user from another farm signs in on this phone).
// Callers must first check there is no unsent work: this clears file bytes too.
export function resetData() {
  return tx([...DATA_STORES, 'blobs', 'meta'], 'readwrite', async (t) => {
    for (const s of [...DATA_STORES, 'blobs']) t.objectStore(s).clear();
    t.objectStore('meta').delete('cursor');
    t.objectStore('meta').delete('skipped');
    t.objectStore('meta').delete('lastSync');
  });
}

// Throw away everything that hasn't reached the server (changes and file bytes)
// along with the synced copy, which contains those unsent edits. Only ever called
// after the person has explicitly confirmed. The next sign-in downloads a clean copy.
export function discardLocal() {
  return tx([...DATA_STORES, 'blobs', 'outbox', 'meta'], 'readwrite', (t) => {
    for (const s of [...DATA_STORES, 'blobs', 'outbox']) t.objectStore(s).clear();
    t.objectStore('meta').delete('cursor');
    t.objectStore('meta').delete('skipped');
    t.objectStore('meta').delete('lastSync');
  });
}
