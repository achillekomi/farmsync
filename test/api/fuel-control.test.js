// Fuel control of the water pumping: the generator described once per farm, each run's
// hours (times or hour meter), the other uses and the counts of the can; what the owner
// alone sees (litres per hour, alert ratio) and the shared calculation (fuelControl).
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, uuid, ofTable, farmTeam, catalogId } from './helpers.js';
import { fuelControl, fuelStock, runHours, timeHours, pumpings } from '../../shared/fieldwork.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

describe('fuel control: records', () => {
  it('runs give times or the meter, both ends; other uses need hours; a count needs litres', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const plot = await catalogId('plots', farm_id, 'Champ 1');
    const fuel = (f) => mut('fuel_log', uuid(), { farm_id, date: '2026-11-28', ...f });
    const r = await push(manager, [
      fuel({ operation: 'pumping', plot_id: plot, start_time: '07:00', end_time: '09:30', pumping_hours: 2.5, litres: 3 }),
      fuel({ operation: 'pumping', tanks_filled: 2, meter_start: 120.5, meter_end: 122, pumping_hours: 1.5 }),
      fuel({ operation: 'other_use', meter_start: 122, meter_end: 123, pumping_hours: 1, note: 'Lumière' }),
      fuel({ operation: 'fuel_count', litres: 6.5 }),
      fuel({ operation: 'fuel_count', litres: 0 }),
      fuel({ operation: 'pumping', start_time: '07:00', end_time: '08:00' }), // no tank, no plot
      fuel({ operation: 'pumping', tanks_filled: 1, start_time: '07:00' }),
      fuel({ operation: 'pumping', tanks_filled: 1, meter_start: 10 }),
      fuel({ operation: 'pumping', tanks_filled: 1, meter_start: 10, meter_end: 9 }),
      fuel({ operation: 'pumping', tanks_filled: 1, meter_start: 10, meter_end: 40 }),
      fuel({ operation: 'other_use', note: 'Lumière' }),
      fuel({ operation: 'fuel_count' }),
      fuel({ operation: 'fuel_count', litres: 5, pumping_hours: 1 }),
      fuel({ operation: 'other_use', pumping_hours: 1, tanks_filled: 2 }),
      fuel({ operation: 'pumping', tanks_filled: 1, start_time: '7h', end_time: '08:00' }),
    ]);
    expect(codes(r)).toEqual(['tanks_required', 'both_times', 'both_meters', 'meter_order', 'meter_order', 'hours_required', 'litres_required', 'not_a_run', 'not_a_pumping', 'invalid']);
    expect(r.body.applied.length).toBe(5);
  });

  it('the owner describes the generator; the manager never receives the litres per hour', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const fields = { generator_model: 'Honda GX160', generator_fuel: 'petrol', generator_kva: 3, pump_power_kw: 1.5, generator_l_per_hour: 1.2, pump_flow_m3_per_hour: 3, hour_meter: 1, fuel_gap_alert_ratio: 0.15 };
    expect((await push(owner, [mut('farms', farm_id, fields)])).body.rejected).toEqual([]);
    expect(codes(await push(owner, [mut('farms', farm_id, { generator_fuel: 'kerosene' })]))).toEqual(['invalid']);
    expect(codes(await push(manager, [mut('farms', farm_id, { generator_l_per_hour: 3 })]))).toEqual(['forbidden']);
    expect(ofTable((await pullAll(owner)).rows, 'farms')[0]).toMatchObject(fields);
    for (const who of [manager, viewer]) {
      const seen = ofTable((await pullAll(who)).rows, 'farms')[0];
      expect(seen).toMatchObject({ generator_model: 'Honda GX160', hour_meter: 1, pump_flow_m3_per_hour: 3 });
      expect('generator_l_per_hour' in seen || 'fuel_gap_alert_ratio' in seen).toBe(false);
    }
  });
});

// ---------- calculations ----------

const F = 'farm-1';
function farmData(rows) {
  const all = { plots: [], fuel_log: [], ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
let n = 0;
const row = (date, f) => ({ id: `r${++n}`, farm_id: F, date, created_at: n, ...f });

describe('fuel control: calculations', () => {
  it('hours from the meter, else the times (past midnight too), else the hours typed', () => {
    expect(timeHours('07:00', '09:30')).toBe(2.5);
    expect(timeHours('22:00', '01:00')).toBe(3);
    expect(runHours({ meter_start: 100, meter_end: 101.5, start_time: '07:00', end_time: '12:00', pumping_hours: 4 })).toBe(1.5);
    expect(runHours({ start_time: '07:00', end_time: '08:15', pumping_hours: 4 })).toBe(1.25);
    expect(runHours({ pumping_hours: 4 })).toBe(4);
    expect(runHours({})).toBe(null);
  });

  it('expected fuel, runs declared too high, meter gaps, counts, should remain, cost of water', () => {
    const farm = { id: F, pump_type: 'generator', tank_capacity_l: 1000, generator_l_per_hour: 1, pump_flow_m3_per_hour: 3, fuel_gap_alert_ratio: 0.15 };
    const d = farmData({
      plots: [{ id: 'champ', farm_id: F, name: 'Champ 1', kind: 'field' }],
      fuel_log: [
        row('2026-11-20', { operation: 'fuel_count', litres: 2 }),
        row('2026-11-20', { operation: 'fuel_purchase', litres: 20, purchase_cost: 14000 }),
        row('2026-11-21', { operation: 'pumping', tanks_filled: 2, meter_start: 100, meter_end: 102, litres: 2 }),
        row('2026-11-22', { operation: 'pumping', plot_id: 'champ', meter_start: 102, meter_end: 104, litres: 3 }), // 3 L for 2 expected
        row('2026-11-24', { operation: 'other_use', meter_start: 106, meter_end: 107, litres: 1 }), // 2 h nobody wrote
        row('2026-11-25', { operation: 'fuel_count', litres: 10 }), // 2 + 20 − 10 = 12 used for 5 expected
        row('2026-11-26', { operation: 'fuel_purchase', litres: 10, purchase_cost: 7000 }),
        row('2026-11-27', { operation: 'pumping', plot_id: 'champ', start_time: '07:00', end_time: '10:00' }),
        row('2026-11-28', { operation: 'pumping', tanks_filled: 1 }), // no hours: not counted
      ],
    });
    const fc = fuelControl(d, farm, '2026-11-30');
    expect(fc.over.map((r) => [r.row.date, r.expected, r.declared, r.gapPct])).toEqual([['2026-11-22', 2, 3, 50]]);
    expect(fc.meterGaps.map((g) => [g.row.date, g.kind, g.hours, g.litres])).toEqual([['2026-11-24', 'unrecorded', 2, 2]]);
    expect(fc.periods).toHaveLength(1);
    expect(fc.periods[0]).toMatchObject({ bought: 20, expected: 5, used: 12, gap: 7, gapPct: 140, alert: true, hours: 5 });
    // Since the count of the 25th: 10 + 10 bought − 3 expected = 17; one run has no hours.
    expect(fc.current).toMatchObject({ countDate: '2026-11-25', base: 10, bought: 10, expected: 3, shouldRemain: 17, missing: 1 });
    // Price 700 F a litre. Water: 2 tanks (2 m³), 2 h × 3 m³, 3 h × 3 m³, 1 tank (1 m³) = 18 m³.
    // Fuel: 2 + 3 + 3 (expected) + 0 = 8 L = 5 600 F.
    expect(fc.month).toMatchObject({ litres: 8, m3: 18, cost: 5600, costPerM3: 311 });
    expect(fc.month.plots).toEqual([{ plotId: 'champ', hours: 5, litres: 6, cost: 4200, water: 15000 }]);
    // The can: the count replaces what was left; runs without declared litres use the expected.
    expect(fuelStock(d, farm).left).toBe(17);
    expect(pumpings(d, farm).find((p) => p.row.date === '2026-11-27')).toMatchObject({ hours: 3, expected: 3, water: 9000, cost: 2100 });
  });

  it('without the litres per hour (the manager’s phone): nothing expected, no alert', () => {
    const farm = { id: F, pump_type: 'generator' };
    const d = farmData({
      fuel_log: [
        row('2026-11-20', { operation: 'fuel_count', litres: 2 }),
        row('2026-11-21', { operation: 'pumping', tanks_filled: 2, start_time: '07:00', end_time: '09:00', litres: 9 }),
        row('2026-11-25', { operation: 'fuel_count', litres: 0 }),
      ],
    });
    const fc = fuelControl(d, farm, '2026-11-30');
    expect(fc.lph).toBe(null);
    expect(fc.over).toEqual([]);
    expect(fc.periods[0]).toMatchObject({ used: 2, expected: null, alert: false });
    expect(fc.current.shouldRemain).toBe(null);
    expect(fuelStock(d, farm).left).toBe(0);
  });
});
