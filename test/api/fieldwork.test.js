// Crops, rain, pumping and fuel, staff attendance and pay; and the shared calculations
// (shared/fieldwork.js), with harvests and sales in the stock and wages in the accounts.
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, speciesId, catalogId } from './helpers.js';
import { cycleState, rainBetween, fuelStock, pumpings, workerState } from '../../shared/fieldwork.js';
import { stockLevel } from '../../shared/stock.js';
import { balances, chargeState } from '../../shared/money.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

describe('crops and rain', () => {
  it('cycles: a code per farm, a crop, a sowing date; harvests need a cycle; one rain row a day', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const maize = await catalogId('crops', farm_id, 'Maïs');
    const grain = await catalogId('items', farm_id, 'Maïs grain');
    const cycle = uuid();
    const r = await push(manager, [
      mut('crop_cycles', cycle, { farm_id, code: 'MAIS-2026-1', crop_id: maize, sowing_date: '2026-08-01', area_m2: 2500 }),
      mut('crop_cycles', uuid(), { farm_id, code: 'mais-2026-1 ', crop_id: maize, sowing_date: '2026-08-02' }),
      mut('crop_cycles', uuid(), { farm_id, code: 'MAIS-X', sowing_date: '2026-08-02' }),
      mut('crop_cycles', uuid(), { farm_id, code: 'MAIS-Y', crop_id: maize, sowing_date: '2026-08-02', status: 'growing' }),
      mut('harvests', uuid(), { farm_id, date: '2026-11-20', cycle_id: cycle, item_id: grain, quantity: 120 }),
      mut('harvests', uuid(), { farm_id, date: '2026-11-20', item_id: grain, quantity: 120 }),
      mut('harvests', uuid(), { farm_id, date: '2026-11-20', cycle_id: uuid(), item_id: grain, quantity: 120 }),
      mut('rainfall', uuid(), { farm_id, date: '2026-11-21', strength: 'strong', mm: 32 }),
      mut('rainfall', uuid(), { farm_id, date: '2026-11-21', strength: 'light' }),
      mut('rainfall', uuid(), { farm_id, date: '2026-11-22', strength: 'drizzle' }),
    ]);
    expect(codes(r)).toEqual(['cycle_code_taken', 'invalid', 'invalid', 'invalid', 'no_ref', 'rain_day_taken', 'invalid']);
    // The manager can't change the status; the owner can, and deleting the cycle takes its harvests.
    expect(codes(await push(manager, [mut('crop_cycles', cycle, { status: 'harvested' })]))).toEqual(['forbidden']);
    const { owner } = { owner: await person(a, { farm_id, role: 'owner' }) };
    expect((await push(owner, [mut('crop_cycles', cycle, { status: 'harvested' })])).body.rejected).toEqual([]);
    expect((await push(owner, [del('crop_cycles', cycle)])).body.rejected).toEqual([]);
    const pulled = (await pullAll(owner)).rows;
    expect(ofTable(pulled, 'harvests')).toEqual([]);
  });
});

describe('pumping and fuel', () => {
  it('a purchase needs litres, a price and an account; a pumping needs tanks', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const fuel = (f) => mut('fuel_log', uuid(), { farm_id, date: '2026-11-28', ...f });
    const r = await push(manager, [
      fuel({ operation: 'fuel_purchase', litres: 20, purchase_cost: 14000, account_id: cash }),
      fuel({ operation: 'fuel_purchase', litres: 20, account_id: cash }),
      fuel({ operation: 'fuel_purchase', purchase_cost: 14000, account_id: cash }),
      fuel({ operation: 'fuel_purchase', litres: 20, purchase_cost: 14000 }),
      fuel({ operation: 'pumping', litres: 4, pumping_hours: 2 }),
      fuel({ operation: 'pumping', litres: 4, pumping_hours: 2, tanks_filled: 3 }),
      fuel({ operation: 'pumping', tanks_filled: 3, pumping_hours: 30 }),
      fuel({ operation: 'refill', litres: 4 }),
    ]);
    expect(codes(r)).toEqual(['cost_required', 'litres_required', 'account_required', 'tanks_required', 'invalid', 'invalid']);
    expect(r.body.applied.length).toBe(2);
  });
});

describe('staff', () => {
  it('attendance: a day or a half day, never more than a day for one worker; pay needs an account', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const owner = await person(a, { farm_id, role: 'owner' });
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const w = uuid();
    expect(codes(await push(manager, [mut('workers', w, { farm_id, name: 'Yao', role: 'worker', pay_type: 'daily', daily_rate: 2000 })]))).toEqual(['forbidden']);
    expect((await push(owner, [mut('workers', w, { farm_id, name: 'Yao', role: 'worker', pay_type: 'daily', daily_rate: 2000 })])).body.rejected).toEqual([]);
    const day = (f) => mut('attendance', uuid(), { farm_id, date: '2026-11-27', worker_id: w, days: 1, task: 'Sarclage', ...f });
    const r = await push(manager, [
      day({ days: 0.5, crop_id: await catalogId('crops', farm_id, 'Maïs') }),
      day({ days: 0.5, species_id: await speciesId(farm_id) }),
      day({ days: 0.5 }), // a third half day the same date
      day({ date: '2026-11-28', days: 0.75 }),
      day({ date: '2026-11-28', days: 1, species_id: await speciesId(farm_id), crop_id: await catalogId('crops', farm_id, 'Maïs') }),
      day({ date: '2026-11-28', worker_id: null }),
      mut('payments', uuid(), { farm_id, date: '2026-11-28', worker_id: w, amount: 1500, account_id: cash, advance: 1 }),
      mut('payments', uuid(), { farm_id, date: '2026-11-28', worker_id: w, amount: 1500 }),
    ]);
    expect(codes(r)).toEqual(['already_present', 'half_or_full', 'one_activity', 'invalid', 'invalid']);
    expect(r.body.applied.length).toBe(3);
    // A viewer reads, never writes.
    expect(ofTable((await pullAll(viewer)).rows, 'attendance').length).toBe(2);
    expect(codes(await push(viewer, [day({ date: '2026-11-29' })]))).toEqual(['forbidden']);
  });
});

// ---------- calculations ----------

function farmData(rows) {
  const all = {
    crops: [], units: [], items: [], crop_cycles: [], harvests: [], rainfall: [], fuel_log: [], workers: [], attendance: [], payments: [],
    fixed_charges: [], cash_entries: [], owner_expenses: [], money_accounts: [], sales: [], repayments: [], investments: [], stock_movements: [],
    ...rows,
  };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const F = 'F';

describe('fieldwork calculations', () => {
  it('a cycle: expected harvest, kilos harvested, rain since sowing; harvests and sales move the stock', () => {
    const d = farmData({
      crops: [{ id: 'maize', name: 'Maïs', days_to_first_harvest: 105 }],
      units: [{ id: 'bassine', name: 'bassine', kg_equivalent: 15 }, { id: 'tas', name: 'tas', kg_equivalent: null }],
      items: [{ id: 'grain', farm_id: F, name: 'Maïs grain', type: 'harvest', usual_unit_id: null }],
      crop_cycles: [{ id: 'c', farm_id: F, code: 'MAIS-1', crop_id: 'maize', sowing_date: '2026-08-01', status: 'in_progress' }],
      harvests: [
        { id: 'h1', farm_id: F, cycle_id: 'c', item_id: 'grain', date: '2026-11-14', quantity: 10, unit_id: 'bassine' },
        { id: 'h2', farm_id: F, cycle_id: 'c', item_id: 'grain', date: '2026-11-20', quantity: 30, unit_id: null },
        { id: 'h3', farm_id: F, cycle_id: 'c', item_id: 'grain', date: '2026-11-21', quantity: 2, unit_id: 'tas' },
      ],
      rainfall: [
        { id: 'r0', farm_id: F, date: '2026-07-30', strength: 'strong', mm: 50 },
        { id: 'r1', farm_id: F, date: '2026-08-03', strength: 'strong', mm: 30 },
        { id: 'r2', farm_id: F, date: '2026-08-09', strength: 'light', mm: null },
        { id: 'r3', farm_id: F, date: '2026-09-01', strength: 'medium', mm: 12.5 },
      ],
      sales: [
        { id: 's', farm_id: F, item_id: 'grain', date: '2026-11-25', quantity: 50, unit_id: null, unit_price: 250, paid_now: 12500 },
        { id: 's2', farm_id: F, item_id: 'grain', batch_id: 'b', date: '2026-11-25', quantity: 1, unit_price: 1 }, // an animal sale: not stock
      ],
    });
    const st = cycleState(d, d.rows.crop_cycles[0], '2026-11-30');
    expect(st.expected).toBe('2026-11-14');
    expect(st.kg).toBe(180);
    expect(st.other).toEqual([{ unitId: 'tas', quantity: 2 }]);
    expect(st.rain).toEqual({ days: 3, mm: 42.5 });
    expect(st.late).toBe(false);
    expect(cycleState(d, { ...d.rows.crop_cycles[0], id: 'none' }, '2026-11-30').late).toBe(true);
    expect(rainBetween(d, F, '2026-08-01', '2026-08-31')).toEqual({ days: 2, mm: 30 });
    expect(stockLevel(d, d.rows.items[0]).level).toBe(130); // 180 harvested in kg − 50 sold; the heaps can't be weighed
    expect(stockLevel(d, d.rows.items[0]).skipped).toBe(1);
  });

  it('fuel: left, price per litre, fuel per tank and the alerts', () => {
    const farm = { id: F, pump_type: 'generator', tank_capacity_l: 1000, fuel_alert_threshold_l: 5, usage_alert_ratio: 0.3 };
    const pump = (id, date, litres, tanks) => ({ id, farm_id: F, date, operation: 'pumping', litres, tanks_filled: tanks, pumping_hours: 2 });
    const d = farmData({
      fuel_log: [
        { id: 'b', farm_id: F, date: '2026-11-01', operation: 'fuel_purchase', litres: 20, purchase_cost: 14000, account_id: 'cash' },
        pump('p1', '2026-11-02', 3, 3),
        pump('p2', '2026-11-05', 3, 3),
        pump('p3', '2026-11-08', 3.3, 3),
        pump('p4', '2026-11-20', 6, 3), // twice the usual fuel, and a long gap
      ],
      money_accounts: [{ id: 'cash', farm_id: F, name: 'Caisse', kind: 'cash', opening_balance: 20000 }],
    });
    expect(fuelStock(d, farm)).toMatchObject({ bought: 20, used: 15.3, left: 4.7, pricePerLitre: 700, low: true });
    const p = pumpings(d, farm);
    expect(p.map((x) => [x.perTank, x.gap, x.fuelAlert, x.gapAlert])).toEqual([
      [1, null, false, false],
      [1, 3, false, false],
      [1.1, 3, false, false],
      [2, 12, true, true],
    ]);
    expect(p[0]).toMatchObject({ water: 3000, perHour: 1.5, cost: 2100 });
    expect(fuelStock(d, { ...farm, pump_type: 'solar_pump' }).low).toBe(false);
    expect(balances(d, F)[0].balance).toBe(6000); // the purchase came out of the cash
  });

  it('wages: days at the daily rate, the monthly salary, paid and left; pay comes out of the account', () => {
    const yao = { id: 'yao', farm_id: F, name: 'Yao', pay_type: 'daily', daily_rate: 2000, opening_amount_due: 1000 };
    const guard = { id: 'guard', farm_id: F, name: 'Koffi', pay_type: 'monthly', daily_rate: null, opening_amount_due: 0 };
    const charge = { id: 'g', farm_id: F, name: 'Gardien', worker_id: 'guard', amount_per_month: 30000, payment_day: 5, start_date: '2026-10-01' };
    const d = farmData({
      workers: [yao, guard],
      fixed_charges: [charge],
      money_accounts: [{ id: 'cash', farm_id: F, name: 'Caisse', kind: 'cash', opening_balance: 100000 }],
      attendance: [
        { id: 'a1', farm_id: F, worker_id: 'yao', date: '2026-11-26', days: 1 },
        { id: 'a2', farm_id: F, worker_id: 'yao', date: '2026-11-27', days: 0.5 },
        { id: 'a3', farm_id: F, worker_id: 'yao', date: '2026-12-01', days: 1 },
      ],
      payments: [
        { id: 'p1', farm_id: F, worker_id: 'yao', date: '2026-11-28', amount: 2500, account_id: 'cash' },
        { id: 'p2', farm_id: F, worker_id: 'guard', date: '2026-10-05', amount: 30000, account_id: 'cash' },
      ],
    });
    expect(workerState(d, yao, '2026-11-30')).toMatchObject({ daysWorked: 1.5, attendanceCost: 3000, due: 4000, paid: 2500, left: 1500, lastDay: '2026-11-27' });
    expect(workerState(d, guard, '2026-11-30')).toMatchObject({ monthlyDue: 60000, paid: 30000, left: 30000, hasCharges: true });
    expect(chargeState(d, charge, '2026-11-30')).toMatchObject({ paid: 30000, left: 30000 });
    expect(balances(d, F)[0].balance).toBe(67500);
  });
});
