// A batch changes henhouse: the whole batch, or part of it into a new batch. Who may
// record it, what is checked, and how the headcount and the building follow.
import { describe, it, expect } from 'vitest';
import { env, admin, person, push, mut, del, uuid, farmTeam, speciesId, batch } from './helpers.js';
import { headcount, headcountOn, plotOf } from '../../shared/livestock.js';
import { SYNCED_TABLES } from '../../shared/tables.js';

const codes = (r) => r.body.rejected.map((x) => x.code);
async function setup() {
  const a = await admin();
  const team = await farmTeam(a);
  const [p1, p2] = [uuid(), uuid()];
  const sp = await speciesId(team.farm_id, 'Pondeuse');
  const b = uuid();
  const r = await push(team.owner, [
    mut('plots', p1, { farm_id: team.farm_id, name: 'Poulailler A', kind: 'building' }),
    mut('plots', p2, { farm_id: team.farm_id, name: 'Poulailler B', kind: 'building' }),
    mut('batches', b, batch(team.farm_id, sp, { plot_id: p1, initial_headcount: 500 })),
  ]);
  expect(r.body.rejected).toEqual([]);
  return { a, team, p1, p2, sp, b };
}

describe('batch moves', () => {
  it('a manager moves the whole batch, or part of it into a new batch', async () => {
    const { team, p2, sp, b } = await setup();
    const part = uuid();
    const r = await push(team.manager, [
      mut('batch_moves', uuid(), { farm_id: team.farm_id, batch_id: b, date: '2026-11-20', to_plot_id: p2 }),
      mut('batches', part, batch(team.farm_id, sp, { plot_id: p2, arrival_date: '2026-11-25', initial_headcount: 200 })),
      mut('batch_moves', uuid(), { farm_id: team.farm_id, batch_id: b, date: '2026-11-25', to_plot_id: p2, heads: 200, new_batch_id: part }),
    ]);
    expect(r.body.rejected).toEqual([]);
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM batch_moves WHERE batch_id = ? AND created_by = ?').bind(b, team.manager.user.id).first();
    expect(n.n).toBe(2);
  });

  it('checks the part, the dates, the farm; a viewer and another farm can’t move', async () => {
    const { a, team, p2, b } = await setup();
    const other = await farmTeam(a);
    const viewer = await person(a, { farm_id: team.farm_id, role: 'viewer' });
    const move = (extra = {}) => mut('batch_moves', uuid(), { farm_id: team.farm_id, batch_id: b, date: '2026-11-20', to_plot_id: p2, ...extra });
    const r = await push(team.manager, [
      move({ heads: 10 }),
      move({ heads: 10, new_batch_id: b }),
      move({ date: '2099-01-01' }),
      move({ to_plot_id: null }),
      move({ heads: 0 }),
    ]);
    expect(codes(r)).toEqual(['move_needs_batch', 'move_same_batch', 'future_date', 'invalid', 'invalid']);
    expect(codes(await push(viewer, [move()]))).toEqual(['forbidden']);
    expect(codes(await push(other.manager, [move()]))).toEqual(['forbidden']);
    // Saved, the manager can't change or delete it (an error is reported instead); the owner can.
    const id = uuid();
    expect((await push(team.manager, [mut('batch_moves', id, { farm_id: team.farm_id, batch_id: b, date: '2026-11-20', to_plot_id: p2 })])).body.rejected).toEqual([]);
    expect(codes(await push(team.manager, [mut('batch_moves', id, { date: '2026-11-21' }), del('batch_moves', id)]))).toEqual(['forbidden', 'forbidden']);
    expect((await push(team.owner, [mut('batch_moves', id, { date: '2026-11-21' })])).body.rejected).toEqual([]);
  });

  it('the building follows the last whole move; a part leaves the headcount', () => {
    const rows = { ...Object.fromEntries(SYNCED_TABLES.map((x) => [x, []])) };
    rows.batches = [{ id: 'L', farm_id: 'F', code: 'PO-1', arrival_date: '2026-06-01', initial_headcount: 500, plot_id: 'A' }];
    rows.batch_moves = [
      { id: 'm1', batch_id: 'L', date: '2026-11-10', to_plot_id: 'B' },
      { id: 'm2', batch_id: 'L', date: '2026-11-20', to_plot_id: 'C', heads: 200, new_batch_id: 'L2' },
    ];
    const d = { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
    const L = rows.batches[0];
    expect(plotOf(d, L)).toBe('B');
    expect(headcount(d, L)).toBe(300);
    expect(headcountOn(d, L, '2026-11-19')).toBe(500);
    expect(headcountOn(d, L, '2026-11-20')).toBe(300);
    expect(plotOf(d, { ...L, id: 'X' })).toBe('A');
  });
});
