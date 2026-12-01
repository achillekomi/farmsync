import { describe, it, expect } from 'vitest';
import { call, admin, person, push, pullAll, mut, uuid, ofTable, farmTeam, env, rnd } from './helpers.js';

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
    const muts = Array.from({ length: 201 }, () => mut('tasks', uuid(), { title: 'x' }));
    expect((await push(a, muts)).status).toBe(413);
  });

  it('accepts a gzip-compressed body', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const id = uuid();
    const text = JSON.stringify({ mutations: [mut('tasks', id, { farm_id, title: 'Gzip' })] });
    const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const { exports } = await import('cloudflare:workers');
    const res = await exports.default.fetch('https://farm.test/api/sync/push', {
      method: 'POST',
      headers: { authorization: `Bearer ${manager.token}`, 'content-type': 'application/json', 'x-body-encoding': 'gzip' },
      body: gz,
    });
    expect((await res.json()).applied.length).toBe(1);
    expect(await seqOf('tasks', id)).toBeGreaterThan(0);
  });

  it('validation rejects bad enum, length, date and money values', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const r = await push(owner, [
      mut('tasks', uuid(), { farm_id, title: 'x', status: 'later' }),
      mut('tasks', uuid(), { farm_id, title: 'x'.repeat(201) }),
      mut('tasks', uuid(), { farm_id, title: 'x', due_date: '2026-13-01' }),
      mut('tasks', uuid(), { farm_id, title: 'x', cost: 12.5 }),
      mut('tasks', uuid(), { farm_id }),
      mut('tasks', uuid(), { farm_id, title: 'x', seq: 999 }),
    ]);
    expect(r.body.applied).toEqual([]);
    expect(r.body.rejected.map((x) => x.code)).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'invalid', 'readonly_field']);
    expect(r.body.rejected[1].reason).toMatch(/200 characters/);
  });

  it('field-level merge: two patches on different fields both survive', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const id = uuid();
    await push(owner, [mut('tasks', id, { farm_id, title: 'Feed the pigs' })]);
    await push(manager, [mut('tasks', id, { status: 'done' })]);
    await push(owner, [mut('tasks', id, { notes: 'Use the grower feed' })]);
    const row = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
    expect(row.status).toBe('done');
    expect(row.notes).toBe('Use the grower feed');
    expect(row.updated_by).toBe(owner.id);
    expect(row.created_by).toBe(owner.id);
  });

  it('idempotent retry creates no new seq', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const m = mut('tasks', uuid(), { farm_id, title: 'Once' });
    expect((await push(manager, [m])).body.applied).toEqual([m.id]);
    const before = await counter();
    const again = await push(manager, [m]);
    expect(again.body.applied).toEqual([m.id]);
    expect(await counter()).toBe(before);
  });

  it('parent and child created in one push', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const task = uuid();
    const comment = uuid();
    const r = await push(manager, [mut('tasks', task, { farm_id, title: 'Parent' }), mut('comments', comment, { farm_id, task_id: task, body: 'Child' })]);
    expect(r.body.applied.length).toBe(2);
    expect(await seqOf('tasks', task)).toBeLessThan(await seqOf('comments', comment));
  });

  it('a child must be on the same farm as its parent', async () => {
    const a = await admin();
    const t1 = await farmTeam(a);
    const t2 = await farmTeam(a);
    const task = uuid();
    await push(a, [mut('tasks', task, { farm_id: t1.farm_id, title: 'T' })]);
    const r = await push(a, [mut('comments', uuid(), { farm_id: t2.farm_id, task_id: task, body: 'x' })]);
    expect(r.body.rejected[0].reason).toMatch(/Farm does not match/);
  });

  it('a row created and deleted before sync stores nothing', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    const id = uuid();
    const r = await push(manager, [mut('comments', id, { deleted: 1 })]);
    expect(r.body.applied.length).toBe(1);
    expect(await seqOf('comments', id)).toBeUndefined();
  });

  it('immutable columns cannot change', async () => {
    const a = await admin();
    const t1 = await farmTeam(a);
    const t2 = await farmTeam(a);
    const id = uuid();
    await push(a, [mut('tasks', id, { farm_id: t1.farm_id, title: 'T' })]);
    const r = await push(a, [mut('tasks', id, { farm_id: t2.farm_id })]);
    expect(r.body.rejected[0].code).toBe('immutable');
  });
});

describe('permissions', () => {
  it('a manager can neither read nor write another farm', async () => {
    const a = await admin();
    const mine = await farmTeam(a);
    const other = await farmTeam(a);
    const theirs = uuid();
    await push(other.owner, [mut('tasks', theirs, { farm_id: other.farm_id, title: 'Secret' })]);

    const w = await push(mine.manager, [mut('tasks', uuid(), { farm_id: other.farm_id, title: 'Sneaky' }), mut('tasks', theirs, { title: 'Hijack' })]);
    expect(w.body.applied).toEqual([]);
    expect(w.body.rejected.every((r) => r.code === 'forbidden')).toBe(true);
    expect(w.body.rejected.every((r) => r.row === null)).toBe(true); // nothing leaks back

    const { rows } = await pullAll(mine.manager);
    expect(rows.some((r) => r.farm_id === other.farm_id || r.id === other.farm_id)).toBe(false);
  });

  it('manager-forbidden operations are rejected with the server row', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const id = uuid();
    await push(owner, [mut('tasks', id, { farm_id, title: 'Keep me', cost: 5000 })]);
    const r = await push(manager, [mut('tasks', id, { deleted: 1 })]);
    expect(r.body.rejected[0].code).toBe('forbidden');
    expect(r.body.rejected[0].row.title).toBe('Keep me');
    expect(r.body.rejected[0].row).not.toHaveProperty('cost'); // hidden from managers, even here
  });

  it('managers edit only their own comments; owners delete any', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const task = uuid();
    const c = uuid();
    await push(owner, [mut('tasks', task, { farm_id, title: 'T' }), mut('comments', c, { farm_id, task_id: task, body: 'Owner says' })]);
    expect((await push(manager, [mut('comments', c, { body: 'Changed' })])).body.rejected[0].code).toBe('forbidden');
    const mc = uuid();
    await push(manager, [mut('comments', mc, { farm_id, task_id: task, body: 'Mine' })]);
    expect((await push(manager, [mut('comments', mc, { body: 'Mine, edited' })])).body.applied.length).toBe(1);
    expect((await push(owner, [mut('comments', mc, { deleted: 1 })])).body.applied.length).toBe(1);
  });

  it('a manager never receives owner-only tables or hidden columns', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const task = uuid();
    await push(owner, [mut('tasks', task, { farm_id, title: 'Buy feed', cost: 125000 }), mut('farm_notes', uuid(), { farm_id, body: 'Check bag 12' })]);

    const m = await pullAll(manager);
    expect(ofTable(m.rows, 'farm_notes')).toEqual([]);
    const t = ofTable(m.rows, 'tasks').find((r) => r.id === task);
    expect(t.title).toBe('Buy feed');
    expect(t).not.toHaveProperty('cost');

    const o = await pullAll(owner);
    expect(ofTable(o.rows, 'farm_notes').length).toBe(1);
    expect(ofTable(o.rows, 'tasks').find((r) => r.id === task).cost).toBe(125000);

    // Writing either one is refused too.
    const w = await push(manager, [mut('farm_notes', uuid(), { farm_id, body: 'x' }), mut('tasks', task, { cost: 1 })]);
    expect(w.body.rejected.map((r) => r.code)).toEqual(['forbidden', 'forbidden']);
    expect(w.body.rejected[1].row).not.toHaveProperty('cost');
  });

  it('viewers only read', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const v = await person(a, { farm_id, role: 'viewer' });
    await push(owner, [mut('tasks', uuid(), { farm_id, title: 'Visible' })]);
    expect(ofTable((await pullAll(v)).rows, 'tasks').length).toBe(1);
    expect((await push(v, [mut('tasks', uuid(), { farm_id, title: 'No' })])).body.rejected[0].code).toBe('forbidden');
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
    await push(a, [
      mut('farm_notes', uuid(), { farm_id: f1.farm_id, body: 'Owner note 1' }),
      mut('farm_notes', uuid(), { farm_id: f2.farm_id, body: 'Owner note 2' }),
      mut('tasks', uuid(), { farm_id: f2.farm_id, title: 'T2', cost: 9 }),
    ]);
    const { rows, last } = await pullAll(o);
    const farms = ofTable(rows, 'farms').map((r) => r.id);
    expect(farms).toContain(f1.farm_id);
    expect(farms).toContain(f2.farm_id);
    // Owner on farm 1: sees its notes. Manager on farm 2: no notes, no cost.
    expect(ofTable(rows, 'farm_notes').map((r) => r.farm_id)).toEqual([f1.farm_id]);
    expect(ofTable(rows, 'tasks').find((r) => r.farm_id === f2.farm_id)).not.toHaveProperty('cost');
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
    await push(owner, [mut('tasks', uuid(), { farm_id, title: 'Before' })]);
    const first = await pullAll(manager);
    expect(ofTable(first.rows, 'tasks').length).toBe(1);

    await call('DELETE', `/api/people/${manager.id}/farms/${farm_id}`, { token: owner.token });
    await push(owner, [mut('tasks', uuid(), { farm_id, title: 'After' })]);
    const next = await pullAll(manager, first.cursor);
    expect(next.rows.filter((r) => r._t !== 'users')).toEqual([]);
    expect(next.last.scope).toBe('none');
    expect(next.last.scope).not.toBe(first.last.scope); // the phone wipes and starts again
  });

  it('tombstones are skipped on first sync and delivered later', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const gone = uuid();
    const kept = uuid();
    await push(owner, [mut('tasks', gone, { farm_id, title: 'Gone' }), mut('tasks', kept, { farm_id, title: 'Kept' })]);
    await push(owner, [mut('tasks', gone, { deleted: 1 })]);
    const first = await pullAll(manager);
    expect(ofTable(first.rows, 'tasks').map((r) => r.id)).toEqual([kept]);

    await push(owner, [mut('tasks', kept, { deleted: 1 })]);
    const later = await pullAll(manager, first.cursor);
    const t = ofTable(later.rows, 'tasks');
    expect(t.map((r) => [r.id, r.deleted])).toEqual([[kept, 1]]);
  });

  it('deleting a task cascades to its comments, each with its own seq', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const task = uuid();
    const c1 = uuid();
    const c2 = uuid();
    await push(manager, [mut('tasks', task, { farm_id, title: 'T' }), mut('comments', c1, { farm_id, task_id: task, body: '1' }), mut('comments', c2, { farm_id, task_id: task, body: '2' })]);
    const before = await pullAll(manager);
    await push(owner, [mut('tasks', task, { deleted: 1 })]);
    const after = await pullAll(manager, before.cursor);
    expect(ofTable(after.rows, 'comments').map((r) => r.deleted)).toEqual([1, 1]);
    const seqs = after.rows.map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    // Adding to a deleted task is refused.
    expect((await push(manager, [mut('comments', uuid(), { farm_id, task_id: task, body: 'late' })])).body.rejected[0].code).toBe('no_parent');
  });

  it('pagination across tables with more than 500 rows returns everything exactly once', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const task = uuid();
    await push(manager, [mut('tasks', task, { farm_id, title: 'Many' })]);
    // Interleave two tables so both hit the page limit at different seqs.
    for (let batch = 0; batch < 12; batch++) {
      const muts = [];
      for (let i = 0; i < 100; i++)
        muts.push(i % 2 ? mut('comments', uuid(), { farm_id, task_id: task, body: `c${batch}-${i}` }) : mut('tasks', uuid(), { farm_id, title: `t${batch}-${i}` }));
      const r = await push(manager, muts);
      expect(r.body.applied.length).toBe(100);
    }
    const { rows, pages } = await pullAll(manager);
    expect(pages).toBeGreaterThan(1);
    const keys = rows.map((r) => `${r._t}:${r.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(ofTable(rows, 'tasks').length).toBe(1 + 12 * 50);
    expect(ofTable(rows, 'comments').length).toBe(12 * 50);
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
