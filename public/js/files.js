// Photos and files.
// - Photos are resized and re-encoded on the phone before they are stored,
//   so a 4 MB camera photo typically becomes 150–400 KB.
// - Bytes live in the "blobs" store. Unsent files are pinned and never evicted;
//   files already on the server form a cache capped at CACHE_LIMIT.

import { get, put, del, getAll, tx, req } from './db.js';
import { request, isOnline } from './api.js';
import { TABLES } from '../shared/tables.js';

// The registry table holding file details (attachments).
export const FILE_TABLE = Object.keys(TABLES).find((t) => TABLES[t].files);

export const MAX_FILE = 10 * 1024 * 1024;
const MAX_SIDE = 1600;
const QUALITY = 0.72;
const CACHE_LIMIT = 60 * 1024 * 1024;

export async function prepareFile(file) {
  if (file.type.startsWith('image/') && file.type !== 'image/gif' && file.type !== 'image/svg+xml') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale);
      const h = Math.round(bmp.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', QUALITY));
      // Keep the original when re-encoding doesn't make it smaller.
      if (blob && blob.size < file.size && blob.size <= MAX_FILE) {
        const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
        return { blob, name, mime: 'image/jpeg', width: w, height: h };
      }
    } catch {
      /* format the browser can't decode (e.g. HEIC): keep the original */
    }
  }
  if (file.size > MAX_FILE) throw Object.assign(new Error('Files must be 10 MB or smaller'), { code: 'file_too_large' });
  return { blob: file, name: file.name, mime: file.type || 'application/octet-stream', width: null, height: null };
}

export const storeBlob = (id, blob, pinned) => put('blobs', { id, blob, size: blob.size, pinned, usedAt: Date.now() });

const urls = new Map();
function objectUrl(id, blob) {
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob));
  return urls.get(id);
}

export async function localUrl(id) {
  const b = await get('blobs', id);
  return b ? objectUrl(id, b.blob) : null;
}

// Fetch a file from the server on demand and keep it in the cache.
export async function downloadFile(att) {
  if (!att.uploaded || !isOnline()) return null;
  const res = await request('GET', `/api/files/${att.id}`, { raw: true, timeout: 120000 });
  const blob = await res.blob();
  await storeBlob(att.id, blob, false);
  evictCache();
  return objectUrl(att.id, blob);
}

// Files whose bytes exist only on this phone: the attachment isn't on the server
// yet and its pinned blob is here. This is what "unsent files" means everywhere
// (the badge, and the checks before signing out or wiping local data).
export function unsentFileIds() {
  return tx([FILE_TABLE, 'blobs'], 'readonly', async (t) => {
    const out = [];
    for (const a of await req(t.objectStore(FILE_TABLE).getAll())) {
      if (a.uploaded) continue;
      const b = await req(t.objectStore('blobs').get(a.id));
      if (b?.pinned) out.push(a.id);
    }
    return out;
  });
}

// Forget a cached object URL after its blob was deleted.
export function revokeUrl(id) {
  if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
  urls.delete(id);
}

export async function unpinBlob(id) {
  const b = await get('blobs', id);
  if (b) await put('blobs', { ...b, pinned: false, usedAt: Date.now() });
}

export async function evictCache() {
  const all = (await getAll('blobs')).filter((b) => !b.pinned).sort((a, b) => a.usedAt - b.usedAt);
  let total = all.reduce((s, b) => s + b.size, 0);
  for (const b of all) {
    if (total <= CACHE_LIMIT) break;
    await del('blobs', b.id);
    if (urls.has(b.id)) URL.revokeObjectURL(urls.get(b.id));
    urls.delete(b.id);
    total -= b.size;
  }
}

export async function cacheStats() {
  const all = await getAll('blobs');
  const pinned = all.filter((b) => b.pinned);
  return {
    cachedBytes: all.filter((b) => !b.pinned).reduce((s, b) => s + b.size, 0),
    pendingBytes: pinned.reduce((s, b) => s + b.size, 0),
    pendingCount: pinned.length,
  };
}

export function clearCache() {
  return tx(['blobs'], 'readwrite', async (t) => {
    const s = t.objectStore('blobs');
    for (const b of await req(s.getAll())) {
      if (!b.pinned) {
        s.delete(b.id);
        if (urls.has(b.id)) URL.revokeObjectURL(urls.get(b.id));
        urls.delete(b.id);
      }
    }
  });
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
