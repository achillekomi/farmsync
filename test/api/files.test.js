import { describe, it, expect } from 'vitest';
import { exports } from 'cloudflare:workers';
import { admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, call, env, speciesId, batch, animal } from './helpers.js';

const bytes = (n) => new Uint8Array(n).map((_, i) => i % 251);

async function put(who, id, body, headers = {}) {
  const res = await exports.default.fetch(`https://farm.test/api/files/${id}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${who.token}`, 'content-type': 'image/jpeg', ...headers },
    body,
  });
  return { status: res.status, body: await res.json() };
}
async function get(who, id) {
  const res = await exports.default.fetch(`https://farm.test/api/files/${id}`, { headers: { authorization: `Bearer ${who.token}` } });
  return res;
}

async function batchWithFile(who, farm_id, size = 1000) {
  const task = uuid();
  const file = uuid();
  const r = await push(who, [
    mut('batches', task, batch(farm_id, await speciesId(farm_id))),
    mut('attachments', file, { farm_id, parent_table: 'batches', parent_id: task, name: 'bag.jpg', mime: 'image/jpeg', size, width: 800, height: 600 }),
  ]);
  expect(r.body.applied.length).toBe(2);
  return { task, file };
}

describe('files', () => {
  it('a photo of an owner-only record never reaches the manager, not even its details', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const cat = (await env.DB.prepare('SELECT id FROM categories WHERE farm_id = ? AND deleted = 0 LIMIT 1').bind(farm_id).first())?.id;
    const expense = uuid();
    const photo = uuid();
    const r = await push(owner, [
      mut('owner_expenses', expense, { farm_id, date: '2026-11-28', category_id: cat, amount: 5000 }),
      mut('attachments', photo, { farm_id, parent_table: 'owner_expenses', parent_id: expense, name: 'recu.jpg', mime: 'image/jpeg', size: 100 }),
    ]);
    expect(r.body.applied.length).toBe(2);
    expect(ofTable((await pullAll(owner)).rows, 'attachments').map((x) => x.id)).toContain(photo);
    expect(ofTable((await pullAll(manager)).rows, 'attachments').map((x) => x.id)).not.toContain(photo);
    expect((await get(manager, photo)).status).toBe(403);
  });

  it('refuses an upload before its details exist', async () => {
    const a = await admin();
    const r = await put(a, uuid(), bytes(10));
    expect(r.status).toBe(404);
  });

  it('upload sets uploaded with a new seq; others on the farm can download', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const { file } = await batchWithFile(manager, farm_id, 1000);
    const before = (await env.DB.prepare('SELECT seq, uploaded FROM attachments WHERE id = ?').bind(file).first());
    expect(before.uploaded).toBe(0);

    const up = await put(manager, file, bytes(1000));
    expect(up.status).toBe(200);
    const after = await env.DB.prepare('SELECT seq, uploaded FROM attachments WHERE id = ?').bind(file).first();
    expect(after.uploaded).toBe(1);
    expect(after.seq).toBeGreaterThan(before.seq);

    // A retry is harmless.
    expect((await put(manager, file, bytes(1000))).body.already).toBe(true);

    const res = await get(owner, file);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes(1000));
    const pulled = ofTable((await pullAll(owner)).rows, 'attachments').find((r) => r.id === file);
    expect(pulled.uploaded).toBe(1);
  });

  it('refuses a size that does not match, or above 10 MB, or from someone else', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const { file } = await batchWithFile(manager, farm_id, 1000);
    expect((await put(manager, file, bytes(999))).status).toBe(400);
    expect((await put(owner, file, bytes(1000))).status).toBe(403);
    const big = await push(manager, [mut('attachments', uuid(), { farm_id, parent_table: 'batches', parent_id: (await batchWithFile(manager, farm_id)).task, name: 'x', mime: 'image/jpeg', size: 10 * 1024 * 1024 + 1 })]);
    expect(big.body.rejected[0].code).toBe('invalid');
  });

  it('file access respects the farm', async () => {
    const a = await admin();
    const mine = await farmTeam(a);
    const other = await farmTeam(a);
    const { file } = await batchWithFile(mine.manager, mine.farm_id);
    await put(mine.manager, file, bytes(1000));
    expect((await get(other.manager, file)).status).toBe(403);
    expect((await put(other.manager, file, bytes(1000))).status).toBe(403);
    expect((await get(a, file)).status).toBe(200);
  });

  it('removing a membership stops file access', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const { file } = await batchWithFile(owner, farm_id);
    await put(owner, file, bytes(1000));
    expect((await get(manager, file)).status).toBe(200);
    await call('DELETE', `/api/people/${manager.id}/farms/${farm_id}`, { token: owner.token });
    expect((await get(manager, file)).status).toBe(403);
  });

  it('file details cannot change after they are added', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const { file } = await batchWithFile(manager, farm_id);
    const r = await push(manager, [mut('attachments', file, { size: 5 })]);
    expect(r.body.rejected[0].code).toBe('immutable');
    const u = await push(manager, [mut('attachments', file, { uploaded: 1 })]);
    expect(u.body.rejected[0].code).toBe('readonly_field');
  });

  it('deleting the parent deletes the file row and its bytes', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const { task, file } = await batchWithFile(manager, farm_id);
    await put(manager, file, bytes(1000));
    await push(owner, [del('batches', task)]);
    expect((await env.DB.prepare('SELECT deleted FROM attachments WHERE id = ?').bind(file).first()).deleted).toBe(1);
    expect(await env.FILES.get(`att/${file}`)).toBe(null);
    expect((await get(owner, file)).status).toBe(404);
  });

  it('the owner deletes only the photo of an animal; the animal stays, the history keeps it', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const goat = uuid();
    const photo = uuid();
    const r = await push(manager, [
      mut('animals', goat, animal(farm_id, await speciesId(farm_id, 'Porc'))),
      mut('attachments', photo, { farm_id, parent_table: 'animals', parent_id: goat, name: 'wrong.jpg', mime: 'image/jpeg', size: 1000 }),
    ]);
    expect(r.body.applied.length).toBe(2);
    await put(manager, photo, bytes(1000));

    // The manager never deletes a photo; nobody deletes one without saying why.
    expect((await push(manager, [del('attachments', photo)])).body.rejected[0].code).toBe('forbidden');
    expect((await push(owner, [mut('attachments', photo, { deleted: 1 })])).body.rejected[0].code).toBe('reason_required');

    expect((await push(owner, [del('attachments', photo, 'Photo d’un autre animal')])).body.applied.length).toBe(1);
    expect((await env.DB.prepare('SELECT deleted FROM attachments WHERE id = ?').bind(photo).first()).deleted).toBe(1);
    expect((await env.DB.prepare('SELECT deleted FROM animals WHERE id = ?').bind(goat).first()).deleted).toBe(0);
    expect(await env.FILES.get(`att/${photo}`)).toBe(null);

    // The history names the animal the photo belonged to, so its page can show it.
    const log = ofTable((await pullAll(owner)).rows, 'change_log').find((c) => c.row_id === photo);
    expect(log.op).toBe('delete');
    expect(log.reason).toBe('Photo d’un autre animal');
    expect(JSON.parse(log.changes)).toMatchObject({ parent_table: ['animals', null], parent_id: [goat, null] });
    // The admin can do it too.
    const second = uuid();
    await push(owner, [mut('attachments', second, { farm_id, parent_table: 'animals', parent_id: goat, name: 'b.jpg', mime: 'image/jpeg', size: 10 })]);
    expect((await push(a, [del('attachments', second)])).body.applied.length).toBe(1);
  });
});
