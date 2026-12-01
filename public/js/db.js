// Minimal promise wrapper around IndexedDB. The app reads and writes only here;
// the network is never in the path of a user action.

const DB_NAME = 'farmsync';
const VERSION = 2;
export const DATA_STORES = ['farms', 'users', 'tasks', 'comments', 'attachments'];

let dbPromise;
export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        // Nothing was ever deployed with version 1: start from a clean schema.
        for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
        for (const name of DATA_STORES) {
          const os = db.createObjectStore(name, { keyPath: 'id' });
          if (name === 'tasks') os.createIndex('farm_id', 'farm_id');
          if (name === 'comments' || name === 'attachments') os.createIndex('task_id', 'task_id');
        }
        // pending local changes, in order
        db.createObjectStore('outbox', { keyPath: 'n', autoIncrement: true }).createIndex('row', ['table', 'row_id']);
        db.createObjectStore('blobs', { keyPath: 'id' }); // photo/file bytes
        db.createObjectStore('meta', { keyPath: 'key' }); // session, sync cursor, settings
        db.createObjectStore('creds', { keyPath: 'key' }); // offline sign-in verifiers, by normalised e-mail or phone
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
    t.objectStore('meta').delete('lastSync');
  });
}
