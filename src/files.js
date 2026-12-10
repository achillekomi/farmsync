// Photo and file bytes in R2, under att/<id>. The metadata is a normal synced row of a
// registry table marked `files: true` (attachments); bytes are accepted only once that
// row is on the server, and only from the person who added it.

import { json, fail, bumpSeq, CUR_SEQ } from './http.js';
import { TABLES, can, seesOwnerAccounts } from '../shared/tables.js';
import { visibleRow, OWNER_ACCOUNTS_SQL } from './sync.js';
import { isWeighingPhoto, readScalePhoto } from './scale.js';
import { isGroupPhoto, countGroupPhoto } from './people.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TABLE = Object.keys(TABLES).find((t) => TABLES[t].files);
// Only raster images are shown inline; anything else downloads.
const INLINE = /^image\/(jpeg|png|gif|webp|avif)$/;

// A photo of a record that went through the owner's accounts (a sale paid into the
// bank) is the owner's, like the record's amount.
async function isOwnersRecord(env, role, table, id) {
  const rule = TABLES[table].onOwnerAccount;
  if (seesOwnerAccounts(role) || !rule) return false;
  return !!(await env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND ${rule.col} IN (${OWNER_ACCOUNTS_SQL})`).bind(id).first());
}

export async function fileRoutes(req, env, ctx, path, method) {
  const m = path.match(/^\/api\/files\/([A-Za-z0-9-]{8,64})$/);
  if (!m) return null;
  const id = m[1];
  const key = `att/${id}`;
  const row = await env.DB.prepare(`SELECT * FROM ${FILE_TABLE} WHERE id = ?`).bind(id).first();
  if (!row || row.deleted) return fail(404, 'file_not_found', 'File not found. Sync the file details first.');

  // Same rules as the pull: the role on the file's farm must read files and the record they belong to.
  const role = ctx.roleOn(row.farm_id);
  const parentTable = TABLES[FILE_TABLE].parent.tables.includes(row.parent_table) ? row.parent_table : null;
  if (!visibleRow(ctx, FILE_TABLE, row) || !parentTable || !can(parentTable, role, 'read') || (await isOwnersRecord(env, role, parentTable, row.parent_id)))
    return fail(403, 'forbidden', 'This file belongs to a farm you don’t have access to');

  if (method === 'PUT') {
    if (row.created_by !== ctx.user.id) return fail(403, 'not_uploader', 'Only the person who added this file can upload it');
    // Write-once. A retry after a lost response succeeds without touching the stored bytes.
    if (row.uploaded) return json({ ok: true, already: true });
    // R2 needs a known length for a streamed body, and it must match the details.
    const len = parseInt(req.headers.get('content-length'), 10);
    if (!len) return fail(411, 'length_required', 'File size is missing');
    if (len > MAX_FILE_BYTES) return fail(413, 'file_too_large', 'Files must be 10 MB or smaller');
    if (len !== row.size) return fail(400, 'size_mismatch', 'File size does not match its details');
    const obj = await env.FILES.put(key, req.body, { httpMetadata: { contentType: row.mime } });
    if (obj.size !== row.size) {
      await env.FILES.delete(key);
      return fail(400, 'size_mismatch', 'File size does not match its details');
    }
    await env.DB.batch([
      bumpSeq(env.DB),
      env.DB.prepare(`UPDATE ${FILE_TABLE} SET uploaded = 1, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(Date.now(), id),
    ]);
    // A photo of the scale on a weighing: read the weight after answering the phone
    // (the scheduled job retries what fails).
    if (await isWeighingPhoto(env, row)) ctx.later(readScalePhoto(env, row));
    // A photo of the day labourers: count the people on it.
    else if (isGroupPhoto(row)) ctx.later(countGroupPhoto(env, row));
    return json({ ok: true });
  }

  if (method === 'GET') {
    const obj = await env.FILES.get(key);
    if (!obj) return fail(404, 'not_uploaded', 'File has not been uploaded yet');
    // The type comes from the uploader, so the response is locked down: never sniffed,
    // never scriptable, and only raster images are displayable inline.
    return new Response(obj.body, {
      headers: {
        'content-type': row.mime,
        'content-length': String(obj.size),
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'content-disposition': INLINE.test(row.mime) ? 'inline' : 'attachment',
      },
    });
  }
  return fail(405, 'method', 'Method not allowed');
}
