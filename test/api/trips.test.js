// Eggs taken to town by the owner: the trip leaves the stock, the sales in town point to
// it, the unsold part comes back, what broke is noted, the transport is counted; what is
// missing is an alert. Who may record what.
import { describe, it, expect } from 'vitest';
import { admin, push, mut, uuid, farmTeam, catalogId, pullAll, ofTable } from './helpers.js';
import { stockLevel, tripBalance, tripAlerts } from '../../shared/stock.js';
import { alertsOf } from '../../shared/report.js';
import { SYNCED_TABLES } from '../../shared/tables.js';
import { translator } from '../../src/cron.js';

const codes = (r) => r.body.rejected.map((x) => x.code);
const F = 'F';
function data(extra = {}) {
  const rows = {
    ...Object.fromEntries(SYNCED_TABLES.map((x) => [x, []])),
    units: [{ id: 'tray', farm_id: F, name: 'plateau', kg_equivalent: 1.8 }],
    items: [{ id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product', usual_unit_id: 'tray', reference_price: 2000 }],
    stock_movements: [{ id: 'm0', farm_id: F, item_id: 'eggs', type: 'opening_inventory', date: '2026-11-01', quantity: 50, unit_id: 'tray' }],
    ...extra,
  };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const trip = (o = {}) => ({ id: 'T', farm_id: F, item_id: 'eggs', unit_id: 'tray', date: '2026-11-20', quantity: 20, ...o });
const sale = (id, quantity, unit_price, o = {}) => ({ id, farm_id: F, item_id: 'eggs', unit_id: 'tray', date: '2026-11-20', quantity, unit_price, paid_now: quantity * unit_price, ...o });

describe('trips to town', () => {
  it('the trip leaves the stock, its sales don’t leave it twice, the unsold part comes back', () => {
    const d = data({
      town_trips: [trip({ back_date: '2026-11-21', returned: 2, broken: 1 })],
      sales: [sale('s1', 10, 2500, { trip_id: 'T' }), sale('s2', 6, 2600, { trip_id: 'T' }), sale('s3', 5, 2000, { date: '2026-11-10' })],
      cash_entries: [{ id: 'c1', farm_id: F, trip_id: 'T', direction: 'out', amount: 3000, date: '2026-11-20' }],
      owner_expenses: [{ id: 'o1', farm_id: F, trip_id: 'T', amount: 2000, date: '2026-11-20' }],
    });
    const item = d.rows.items[0];
    // 50 − 5 sold at the farm − 20 to town + 2 back = 27 trays (in kg: × 1.8).
    expect(stockLevel(d, item).usual).toBe(27);
    expect(stockLevel(d, item, '2026-11-20').usual).toBe(25);
    const b = tripBalance(d, d.rows.town_trips[0]);
    expect(b).toMatchObject({ out: 20, sold: 16, broken: 1, returned: 2, missing: 1, amount: 25000 + 15600, transport: 5000 });
    expect(b.net).toBe(35600);
    // At the farm (2 000 F a tray): the 16 sold, the broken one and the missing one.
    expect(b.farmPrice).toBe(2000);
    expect(b.farmValue).toBe(36000);
    expect(b.gain).toBe(-400);
  });

  it('alerts: something missing once back, or still open after a week', () => {
    const d = data({ town_trips: [trip({ back_date: '2026-11-21', returned: 0, broken: 0 }), trip({ id: 'T2', date: '2026-11-25' })], sales: [sale('s1', 18, 2500, { trip_id: 'T' })] });
    const farm = { id: F, name: 'Ferme' };
    expect(tripAlerts(d, F, '2026-11-30').map((x) => x.kind)).toEqual(['missing']);
    expect(tripAlerts(d, F, '2026-12-02').map((x) => [x.trip.id, x.kind])).toEqual([['T', 'missing'], ['T2', 'open']]);
    const texts = alertsOf(d, farm, '2026-12-02', translator('fr')).map((a) => a.text);
    expect(texts).toContain('Œufs sortis pour la ville le 20/11/2026 : il en manque 2 (plateau)');
  });

  it('the manager takes eggs out; the owner sells in town, records the return and the transport', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const eggs = await catalogId('items', farm_id, 'Œufs');
    const tray = await catalogId('units', farm_id, 'plateau (30 œufs)');
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const transport = await catalogId('categories', farm_id, 'Transport');
    const id = uuid();
    const r = await push(manager, [mut('town_trips', id, { farm_id, date: '2026-11-20', item_id: eggs, unit_id: tray, quantity: 20, note: 'Kossi, marché' })]);
    expect(r.body.rejected).toEqual([]);
    // Not more back than left, a return needs its date and comes after the trip.
    const bad = await push(owner, [
      mut('town_trips', id, { back_date: '2026-11-21', returned: 15, broken: 6 }),
      mut('town_trips', id, { returned: 2 }),
      mut('town_trips', id, { back_date: '2026-11-19', returned: 2 }),
    ]);
    expect(codes(bad)).toEqual(['trip_more_back', 'trip_back_date', 'trip_back_before']);
    // The manager can't record the return (only the owner corrects a record).
    expect(codes(await push(manager, [mut('town_trips', id, { back_date: '2026-11-21', returned: 2 })]))).toEqual(['forbidden']);
    const ok = await push(owner, [
      mut('sales', uuid(), { farm_id, date: '2026-11-20', item_id: eggs, unit_id: tray, quantity: 17, unit_price: 2500, paid_now: 42500, account_id: cash, trip_id: id }),
      mut('cash_entries', uuid(), { farm_id, date: '2026-11-20', account_id: cash, direction: 'out', category_id: transport, amount: 3000, trip_id: id }),
      mut('owner_expenses', uuid(), { farm_id, date: '2026-11-20', category_id: transport, amount: 1500, trip_id: id }),
      mut('town_trips', id, { back_date: '2026-11-21', returned: 2, broken: 1 }),
    ]);
    expect(ok.body.rejected).toEqual([]);
    expect(codes(await push(owner, [mut('cash_entries', uuid(), { farm_id, date: '2026-11-20', account_id: cash, direction: 'in', category_id: transport, amount: 1, trip_id: id })]))).toEqual(['trip_cost_out']);
    // Another farm's trip can't be used.
    const other = await farmTeam(a);
    const otherCash = await catalogId('money_accounts', other.farm_id, 'Caisse espèces');
    expect(codes(await push(other.owner, [mut('sales', uuid(), { farm_id: other.farm_id, date: '2026-11-20', item_id: await catalogId('items', other.farm_id, 'Œufs'), quantity: 1, unit_price: 2500, paid_now: 2500, account_id: otherCash, trip_id: id })]))).toEqual(['no_ref']);
    // The manager sees the trip (his stock needs it), not the owner's own expense.
    const mine = (await pullAll(manager)).rows;
    expect(ofTable(mine, 'town_trips').map((x) => x.id)).toContain(id);
    expect(ofTable(mine, 'owner_expenses').length).toBe(0);
  });
});
