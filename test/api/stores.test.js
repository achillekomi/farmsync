// Harvests in store: stores are plots of kind 'store'; transfers, losses with a cause,
// counts of one store; products that spoil; yield per hectare; kilos per work day.
import { describe, it, expect } from 'vitest';
import { admin, push, mut, uuid, farmTeam, catalogId } from './helpers.js';
import { stockLevel } from '../../shared/stock.js';
import { byStore, spoilAlerts, storeLossAlerts, cycleYield, harvestChecks } from '../../shared/stores.js';
import { taskState } from '../../shared/worktasks.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

function dOf(rows) {
  const tables = ['farms', 'items', 'units', 'plots', 'stock_movements', 'harvests', 'sales', 'town_trips', 'egg_collections', 'broods', 'crops', 'crop_cycles', 'work_tasks', 'attendance', 'workers', 'attachments', 'farm_members'];
  const d = { rows: {}, byId: {} };
  for (const t of tables) {
    d.rows[t] = rows[t] || [];
    d.byId[t] = new Map(d.rows[t].map((r) => [r.id, r]));
  }
  return d;
}

describe('stores on the server', () => {
  it('a store column needs a plot of kind store; a transfer names two stores; only a loss has a cause', async () => {
    const a = await admin();
    const { farm_id, manager, owner } = await farmTeam(a);
    const grain = await catalogId('items', farm_id, 'Maïs grain');
    const s1 = uuid();
    const s2 = uuid();
    const field = uuid();
    expect(codes(await push(manager, [mut('plots', uuid(), { farm_id, name: 'X', kind: 'store' })]))).toEqual(['forbidden']);
    expect(
      (await push(owner, [mut('plots', s1, { farm_id, name: 'Grenier', kind: 'store' }), mut('plots', s2, { farm_id, name: 'Magasin Lomé', kind: 'store' }), mut('plots', field, { farm_id, name: 'Champ A', kind: 'field' })])).body
        .rejected
    ).toEqual([]);
    const mv = (f) => mut('stock_movements', uuid(), { farm_id, date: '2026-12-01', item_id: grain, quantity: 100, ...f });
    const r = await push(manager, [
      mv({ type: 'entry', store_id: s1 }),
      mv({ type: 'entry', store_id: field }),
      mv({ type: 'transfer', store_id: s1, to_store_id: s2, quantity: 40 }),
      mv({ type: 'transfer', store_id: s1, to_store_id: s1 }),
      mv({ type: 'exit', to_store_id: s2 }),
      mv({ type: 'loss', store_id: s2, loss_cause: 'weevils', quantity: 5 }),
      mv({ type: 'exit', loss_cause: 'rats' }),
    ]);
    expect(codes(r)).toEqual(['not_a_store', 'transfer_stores', 'transfer_only', 'loss_cause_only']);
  });
});

describe('stores: shared calculations', () => {
  const units = [{ id: 'sac', kg_equivalent: 50 }];
  const item = { id: 'i', farm_id: 'f', name: 'Maïs grain', type: 'harvest', keeps_days: null };
  const m = (id, type, f) => ({ id, farm_id: 'f', item_id: 'i', type, ...f });

  it('lots move with transfers, removals take the oldest, a count corrects one store only', () => {
    const rows = {
      items: [item],
      units,
      plots: [{ id: 'g', name: 'Grenier', kind: 'store' }, { id: 'l', name: 'Lomé', kind: 'store' }],
      harvests: [{ id: 'h1', farm_id: 'f', item_id: 'i', date: '2026-11-01', quantity: 10, unit_id: 'sac', store_id: 'g' }],
      stock_movements: [
        m('t1', 'transfer', { date: '2026-11-05', quantity: 4, unit_id: 'sac', store_id: 'g', to_store_id: 'l' }),
        m('x1', 'exit', { date: '2026-11-06', quantity: 50 }), // no store: the oldest lot
        m('c1', 'count', { date: '2026-11-10', quantity: 150, store_id: 'l' }),
        m('lo', 'loss', { date: '2026-11-20', quantity: 30, store_id: 'g', loss_cause: 'weevils' }),
      ],
    };
    const d = dOf(rows);
    const lv = stockLevel(d, item, '2026-11-30');
    // 500 kg harvested, 200 kg moved to Lomé, 50 kg out of the oldest lot (the granary's),
    // Lomé counted at 150 instead of 200, 30 kg lost in the granary.
    expect(lv.level).toBe(370);
    expect(Object.fromEntries(lv.stores)).toEqual({ g: 220, l: 150 });
    expect(lv.counts[0]).toMatchObject({ store: 'l', before: 200, counted: 150, gap: -50, alert: true });
    expect(byStore(d, item, '2026-11-30').map((s) => [s.store.name, s.qty])).toEqual([['Grenier', 220], ['Lomé', 150]]);
    expect(storeLossAlerts(d, 'f', '2026-11-30')).toMatchObject([{ code: 'store_loss', storeId: 'g', lost: 30, pct: 12 }]);
  });

  it('a product that keeps a few days warns before it spoils', () => {
    const plantain = { ...item, id: 'p', name: 'Plantain', keeps_days: 7 };
    const rows = {
      items: [plantain],
      units,
      harvests: [
        { id: 'h1', farm_id: 'f', item_id: 'p', date: '2026-12-01', quantity: 40 },
        { id: 'h2', farm_id: 'f', item_id: 'p', date: '2026-12-05', quantity: 20 },
      ],
      stock_movements: [{ id: 's', farm_id: 'f', item_id: 'p', type: 'exit', date: '2026-12-06', quantity: 15 }],
    };
    const d = dOf(rows);
    expect(spoilAlerts(d, 'f', '2026-12-04')).toEqual([]);
    expect(spoilAlerts(d, 'f', '2026-12-06')).toMatchObject([{ code: 'spoils_soon', qty: 25, until: '2026-12-08', left: 2 }]);
    expect(spoilAlerts(d, 'f', '2026-12-10').map((a) => [a.code, a.qty])).toEqual([['spoiled', 25], ['spoils_soon', 20]]);
  });

  it('yield per hectare against the expected; harvests without photo; kilos per work day', () => {
    const rows = {
      units,
      crops: [{ id: 'maize', farm_id: 'f', name: 'Maïs', yield_kg_per_ha: 1500 }],
      crop_cycles: [{ id: 'c', farm_id: 'f', crop_id: 'maize', area_m2: 5000, status: 'harvested', sowing_date: '2026-08-01', code: 'MAIS-1' }],
      harvests: [{ id: 'h', farm_id: 'f', cycle_id: 'c', item_id: 'i', date: '2026-11-20', quantity: 8, unit_id: 'sac', created_by: 'u' }],
    };
    const d = dOf(rows);
    expect(cycleYield(d, rows.crop_cycles[0])).toMatchObject({ kg: 400, perHa: 800, expected: 1500, low: true, pct: 53 });
    expect(harvestChecks(d, 'f', '2026-11-01').map((a) => a.code)).toEqual(['harvest_no_photo', 'low_yield']);

    const w = { id: 'w', farm_id: 'f', daily_rate: 2000 };
    const task = (id, date, review) => ({ id, farm_id: 'f', date, title: 'Récolte maïs', crop_id: 'maize', review });
    const day = (id, task_id, days) => ({ id, farm_id: 'f', worker_id: 'w', task_id, days, date: '2026-11-01' });
    const harv = (id, task_id, q) => ({ id, farm_id: 'f', cycle_id: 'c', item_id: 'i', date: '2026-11-01', quantity: q, unit_id: 'sac', task_id });
    const d2 = dOf({
      units,
      workers: [w],
      work_tasks: [task('t1', '2026-10-01', 'approved'), task('t2', '2026-11-20', null)],
      attendance: [day('a1', 't1', 1), day('a2', 't2', 1), day('a3', 't2', 1)],
      harvests: [harv('h1', 't1', 4), harv('h2', 't2', 4)],
    });
    const st = taskState(d2, d2.byId.work_tasks.get('t2'));
    expect(st.harvest).toMatchObject({ kg: 200, days: 2, perDay: 100, usual: 200 });
    expect(st.flags.map((f) => f.code)).toContain('harvest_per_day_low');
  });
});
