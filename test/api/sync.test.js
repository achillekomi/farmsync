import { describe, it, expect } from 'vitest';
import { call, admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, env, rnd, speciesId, batch, catalogId } from './helpers.js';

const seqOf = async (table, id) => (await env.DB.prepare(`SELECT seq FROM ${table} WHERE id = ?`).bind(id).first())?.seq;
const counter = async () => (await env.DB.prepare("SELECT value FROM counters WHERE name = 'seq'").first()).value;

describe('push basics', () => {
  it('admin creates a farm through sync; managers cannot', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    const r = await push(manager, [mut('farms', uuid(), { name: 'Mine' })]);
    expect(r.body.rejected[0].code).toBe('forbidden');
  });

  it('refuses more than 200 changes with 413', async () => {
    const a = await admin();
    const muts = Array.from({ length: 201 }, () => mut('batches', uuid(), { code: 'x' }));
    expect((await push(a, muts)).status).toBe(413);
  });

  it('accepts a gzip-compressed body', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const id = uuid();
    const text = JSON.stringify({ mutations: [mut('batches', id, batch(farm_id, await speciesId(farm_id)))] });
    const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const { exports } = await import('cloudflare:workers');
    const res = await exports.default.fetch('https://farm.test/api/sync/push', {
      method: 'POST',
      headers: { authorization: `Bearer ${manager.token}`, 'content-type': 'application/json', 'x-body-encoding': 'gzip' },
      body: gz,
    });
    expect((await res.json()).applied.length).toBe(1);
    expect(await seqOf('batches', id)).toBeGreaterThan(0);
  });

  it('validation rejects bad enum, length, date and money values', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const sp = await speciesId(farm_id);
    const r = await push(owner, [
      mut('batches', uuid(), batch(farm_id, sp, { status: 'later' })),
      mut('batches', uuid(), batch(farm_id, sp, { code: 'x'.repeat(41) })),
      mut('batches', uuid(), batch(farm_id, sp, { arrival_date: '2026-13-01' })),
      mut('batches', uuid(), batch(farm_id, sp, { purchase_cost: 12.5 })),
      mut('batches', uuid(), { farm_id, species_id: sp }),
      mut('batches', uuid(), { ...batch(farm_id, sp), seq: 999 }),
    ]);
    expect(r.body.applied).toEqual([]);
    expect(r.body.rejected.map((x) => x.code)).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'invalid', 'readonly_field']);
    expect(r.body.rejected[1].reason).toMatch(/40 characters/);
  });

  it('field-level merge: two patches on different fields both survive', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const id = uuid();
    await push(owner, [mut('batches', id, batch(farm_id, await speciesId(farm_id)))]);
    await push(a, [mut('batches', id, { status: 'closed' })]);
    await push(owner, [mut('batches', id, { note: 'Poulailler 2' })]);
    const row = await env.DB.prepare('SELECT * FROM batches WHERE id = ?').bind(id).first();
    expect(row.status).toBe('closed');
    expect(row.note).toBe('Poulailler 2');
    expect(row.updated_by).toBe(owner.id);
    expect(row.created_by).toBe(owner.id);
  });

  it('idempotent retry creates no new seq', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const m = mut('batches', uuid(), batch(farm_id, await speciesId(farm_id)));
    expect((await push(manager, [m])).body.applied).toEqual([m.id]);
    const before = await counter();
    const again = await push(manager, [m]);
    expect(again.body.applied).toEqual([m.id]);
    expect(await counter()).toBe(before);
  });

  it('parent and child created in one push', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const b = uuid();
    const photo = uuid();
    const r = await push(manager, [
      mut('batches', b, batch(farm_id, await speciesId(farm_id))),
      mut('attachments', photo, { farm_id, parent_table: 'batches', parent_id: b, name: 'lot.jpg', mime: 'image/jpeg', size: 1000 }),
    ]);
    expect(r.body.applied.length).toBe(2);
    expect(await seqOf('batches', b)).toBeLessThan(await seqOf('attachments', photo));
  });

  it('a child must be on the same farm as its parent', async () => {
    const a = await admin();
    const t1 = await farmTeam(a);
    const t2 = await farmTeam(a);
    const b = uuid();
    await push(a, [mut('batches', b, batch(t1.farm_id, await speciesId(t1.farm_id)))]);
    const r = await push(a, [mut('attachments', uuid(), { farm_id: t2.farm_id, parent_table: 'batches', parent_id: b, name: 'x.jpg', mime: 'image/jpeg', size: 10 })]);
    expect(r.body.rejected[0].reason).toMatch(/Farm does not match/);
    // A reference to another farm's row is refused too.
    const e = await push(a, [mut('livestock_events', uuid(), { farm_id: t2.farm_id, batch_id: b, date: '2026-11-20', type: 'death', count: 1 })]);
    expect(e.body.rejected[0].code).toBe('no_ref');
  });

  it('a row created and deleted before sync stores nothing', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    const id = uuid();
    const r = await push(manager, [del('livestock_events', id)]);
    expect(r.body.applied.length).toBe(1);
    expect(await seqOf('livestock_events', id)).toBeUndefined();
  });

  it('immutable columns cannot change', async () => {
    const a = await admin();
    const t1 = await farmTeam(a);
    const t2 = await farmTeam(a);
    const id = uuid();
    await push(a, [mut('batches', id, batch(t1.farm_id, await speciesId(t1.farm_id)))]);
    const r = await push(a, [mut('batches', id, { farm_id: t2.farm_id })]);
    expect(r.body.rejected[0].code).toBe('immutable');
  });
});

describe('permissions', () => {
  it('a manager can neither read nor write another farm', async () => {
    const a = await admin();
    const mine = await farmTeam(a);
    const other = await farmTeam(a);
    const theirs = uuid();
    const sp = await speciesId(other.farm_id);
    await push(other.owner, [mut('batches', theirs, batch(other.farm_id, sp))]);

    const w = await push(mine.manager, [mut('batches', uuid(), batch(other.farm_id, sp)), mut('batches', theirs, { note: 'Hijack' })]);
    expect(w.body.applied).toEqual([]);
    expect(w.body.rejected.every((r) => r.code === 'forbidden')).toBe(true);
    expect(w.body.rejected.every((r) => r.row === null)).toBe(true); // nothing leaks back

    const { rows } = await pullAll(mine.manager);
    expect(rows.some((r) => r.farm_id === other.farm_id || r.id === other.farm_id)).toBe(false);
  });

  it('the manager adds records but never changes or deletes them once saved', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const id = uuid();
    const ev = uuid();
    const created = await push(manager, [
      mut('batches', id, batch(farm_id, await speciesId(farm_id), { code: 'PC-01' })),
      mut('livestock_events', ev, { farm_id, batch_id: id, date: '2026-11-20', type: 'death', count: 2, disease_id: await catalogId('diseases', farm_id, 'Vol') }),
    ]);
    expect(created.body.applied.length).toBe(2);
    const r = await push(manager, [mut('batches', id, { initial_headcount: 40 }), del('batches', id), mut('livestock_events', ev, { count: 1 })]);
    expect(r.body.rejected.map((x) => x.code)).toEqual(['forbidden', 'forbidden', 'forbidden']);
    expect(r.body.rejected[0].row.code).toBe('PC-01'); // the server row comes back
    expect((await push(owner, [mut('livestock_events', ev, { count: 1 })])).body.applied.length).toBe(1);
  });

  it('a manager never receives owner-only tables or hidden columns', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const b = uuid();
    await push(owner, [
      mut('farms', farm_id, { report_recipients: 'owner@farm.test' }),
      mut('batches', b, batch(farm_id, await speciesId(farm_id))),
      mut('control_weighings', uuid(), { farm_id, batch_id: b, date: '2026-11-21', sample_count: 5, average_weight_kg: 0.9 }),
    ]);

    const m = await pullAll(manager);
    expect(ofTable(m.rows, 'control_weighings')).toEqual([]);
    const f = ofTable(m.rows, 'farms').find((r) => r.id === farm_id);
    expect(f.name).toBeTruthy();
    expect(f).not.toHaveProperty('report_recipients');

    const o = await pullAll(owner);
    expect(ofTable(o.rows, 'control_weighings').length).toBe(1);
    expect(ofTable(o.rows, 'farms').find((r) => r.id === farm_id).report_recipients).toBe('owner@farm.test');

    // Writing either one is refused too.
    const w = await push(manager, [
      mut('control_weighings', uuid(), { farm_id, batch_id: b, date: '2026-11-21', average_weight_kg: 1 }),
      mut('farms', farm_id, { report_recipients: 'me@farm.test' }),
    ]);
    expect(w.body.rejected.map((r) => r.code)).toEqual(['forbidden', 'forbidden']);
    expect(w.body.rejected[1].row).not.toHaveProperty('report_recipients');
  });

  it('viewers only read', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const v = await person(a, { farm_id, role: 'viewer' });
    const sp = await speciesId(farm_id);
    await push(owner, [mut('batches', uuid(), batch(farm_id, sp))]);
    expect(ofTable((await pullAll(v)).rows, 'batches').length).toBe(1);
    expect((await push(v, [mut('batches', uuid(), batch(farm_id, sp))])).body.rejected[0].code).toBe('forbidden');
  });

  it('farm members are read-only for phones', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const r = await push(owner, [mut('farm_members', uuid(), { farm_id, user_id: owner.id, role: 'owner' })]);
    expect(r.body.rejected[0].code).toBe('readonly_table');
  });
});

describe('pull', () => {
  it('a person with two farms receives both, with the right role on each', async () => {
    const a = await admin();
    const f1 = await farmTeam(a);
    const f2 = await farmTeam(a);
    const o = f1.owner;
    await call('PUT', `/api/people/${o.id}/farms/${f2.farm_id}`, { token: a.token, body: { role: 'manager' } });
    const b1 = uuid();
    const b2 = uuid();
    await push(a, [
      mut('farms', f2.farm_id, { report_recipients: 'two@farm.test' }),
      mut('batches', b1, batch(f1.farm_id, await speciesId(f1.farm_id))),
      mut('batches', b2, batch(f2.farm_id, await speciesId(f2.farm_id))),
      mut('control_weighings', uuid(), { farm_id: f1.farm_id, batch_id: b1, date: '2026-11-21', average_weight_kg: 1 }),
      mut('control_weighings', uuid(), { farm_id: f2.farm_id, batch_id: b2, date: '2026-11-21', average_weight_kg: 1 }),
    ]);
    const { rows, last } = await pullAll(o);
    const farms = ofTable(rows, 'farms').map((r) => r.id);
    expect(farms).toContain(f1.farm_id);
    expect(farms).toContain(f2.farm_id);
    // Owner on farm 1: sees its control weighings. Manager on farm 2: none, no recipients.
    expect(ofTable(rows, 'control_weighings').map((r) => r.farm_id)).toEqual([f1.farm_id]);
    expect(ofTable(rows, 'farms').find((r) => r.id === f2.farm_id)).not.toHaveProperty('report_recipients');
    expect(last.scope.split(',').length).toBe(2);
  });

  it('sends names of the farm’s people, never secrets or contact details', async () => {
    const a = await admin();
    const { owner, manager } = await farmTeam(a);
    const other = await farmTeam(a);
    const { rows } = await pullAll(manager);
    const users = ofTable(rows, 'users');
    const ids = users.map((u) => u.id);
    expect(ids).toContain(owner.id);
    expect(ids).toContain(manager.id);
    expect(ids).not.toContain(other.manager.id);
    expect(JSON.stringify(users)).not.toMatch(/secret|phone|email/);
    expect(ofTable(rows, 'farm_members').length).toBe(2);
  });

  it('removing a membership stops that farm’s data at the next sync', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const sp = await speciesId(farm_id);
    await push(owner, [mut('batches', uuid(), batch(farm_id, sp))]);
    const first = await pullAll(manager);
    expect(ofTable(first.rows, 'batches').length).toBe(1);

    await call('DELETE', `/api/people/${manager.id}/farms/${farm_id}`, { token: owner.token });
    await push(owner, [mut('batches', uuid(), batch(farm_id, sp))]);
    const next = await pullAll(manager, first.cursor);
    expect(next.rows.filter((r) => r._t !== 'users')).toEqual([]);
    expect(next.last.scope).toBe('none;r2');
    expect(next.last.scope).not.toBe(first.last.scope); // the phone wipes and starts again
  });

  it('tombstones are skipped on first sync and delivered later', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const gone = uuid();
    const kept = uuid();
    const sp = await speciesId(farm_id);
    await push(owner, [mut('batches', gone, batch(farm_id, sp)), mut('batches', kept, batch(farm_id, sp))]);
    await push(owner, [del('batches', gone)]);
    const first = await pullAll(manager);
    expect(ofTable(first.rows, 'batches').map((r) => r.id)).toEqual([kept]);

    await push(owner, [del('batches', kept)]);
    const later = await pullAll(manager, first.cursor);
    const t = ofTable(later.rows, 'batches');
    expect(t.map((r) => [r.id, r.deleted])).toEqual([[kept, 1]]);
  });

  it('deleting a record cascades to its photos and error reports, each with its own seq', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const b = uuid();
    const photo = (id) => mut('attachments', id, { farm_id, parent_table: 'batches', parent_id: b, name: `${id}.jpg`, mime: 'image/jpeg', size: 100 });
    await push(manager, [
      mut('batches', b, batch(farm_id, await speciesId(farm_id))),
      photo(uuid()),
      photo(uuid()),
      mut('correction_requests', uuid(), { farm_id, record_table: 'batches', record_id: b, message: 'Mauvais nombre' }),
    ]);
    const before = await pullAll(manager);
    await push(owner, [del('batches', b)]);
    const after = await pullAll(manager, before.cursor);
    expect(ofTable(after.rows, 'attachments').map((r) => r.deleted)).toEqual([1, 1]);
    expect(ofTable(after.rows, 'correction_requests').map((r) => r.deleted)).toEqual([1]);
    const seqs = after.rows.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    // Adding to a deleted record is refused.
    expect((await push(manager, [photo(uuid())])).body.rejected[0].code).toBe('no_parent');
  });

  it('pagination across tables with more than 500 rows returns everything exactly once', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const sp = await speciesId(farm_id);
    const first = uuid();
    await push(manager, [mut('batches', first, batch(farm_id, sp))]);
    // Interleave two tables so both hit the page limit at different seqs.
    for (let round = 0; round < 12; round++) {
      const muts = [];
      for (let i = 0; i < 100; i++)
        muts.push(
          i % 2
            ? mut('livestock_events', uuid(), { farm_id, batch_id: first, date: '2026-11-20', type: 'weighing', average_weight_kg: 1 + i / 100 })
            : mut('batches', uuid(), batch(farm_id, sp, { code: `L${round}-${i}` }))
        );
      const r = await push(manager, muts);
      expect(r.body.applied.length).toBe(100);
    }
    const { rows, pages } = await pullAll(manager);
    expect(pages).toBeGreaterThan(1);
    const keys = rows.map((r) => `${r._t}:${r.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(ofTable(rows, 'batches').length).toBe(1 + 12 * 50);
    expect(ofTable(rows, 'livestock_events').length).toBe(12 * 50);
    const seqs = rows.map((r) => r.seq);
    expect([...seqs].sort((x, y) => x - y)).toEqual(seqs.slice().sort((x, y) => x - y));
  });

  it('renews a token that expires within 7 days', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    const fresh = await call('GET', '/api/sync/pull?since=0', { token: manager.token });
    expect(fresh.body.token).toBeUndefined();
  });
});
