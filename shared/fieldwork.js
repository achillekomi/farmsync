// Crops, rain, water pumping and fuel, staff: calculations shared by the phone (screens)
// and the Worker (the Sunday report). Pure functions over plain rows: what was harvested,
// the fuel left, the rain since sowing and the wages due are never stored.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { addDays, daysBetween } from './livestock.js';
import { toKg } from './stock.js';
import { dueDates } from './money.js';
import { attendanceCost } from './worktasks.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const round = (n, p = 100) => Math.round(n * p) / p;
// How many earlier pumpings make "the usual" (fuel per tank, days between pumpings).
const USUAL_OF = 10;
// A farm's usual-use alert ratio when the owner set none (30 % above usual).
const DEFAULT_RATIO = 0.3;

// ---------- rain ----------

// Rainy days and millimetres between two dates (both included).
export function rainBetween(d, farmId, from, to) {
  const days = rowsOf(d, 'rainfall', farmId).filter((r) => r.date >= from && r.date <= to);
  const withMm = days.filter((r) => r.mm != null);
  return { days: days.length, mm: withMm.length ? round(withMm.reduce((n, r) => n + r.mm, 0), 10) : null };
}

// ---------- crops ----------

export const harvestsOf = (d, cycleId) =>
  (d.rows.harvests || []).filter((h) => h.cycle_id === cycleId).sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));

// Where a crop cycle stands on `day`: expected first harvest, what was harvested (kg,
// and the quantities in units with no weight), rain since sowing, and "late" when the
// expected date passed with nothing harvested.
export function cycleState(d, cycle, day) {
  const crop = d.byId.crops?.get(cycle.crop_id) || null;
  const expected = crop?.days_to_first_harvest != null ? addDays(cycle.sowing_date, crop.days_to_first_harvest) : null;
  const harvests = harvestsOf(d, cycle.id);
  let kg = 0;
  const other = new Map();
  for (const h of harvests) {
    const k = toKg(d, h.unit_id, h.quantity);
    if (k !== null) kg += k;
    else other.set(h.unit_id, (other.get(h.unit_id) || 0) + h.quantity);
  }
  const rain = rainBetween(d, cycle.farm_id, cycle.sowing_date, day);
  const open = cycle.status === 'in_progress';
  return {
    crop,
    expected,
    daysToHarvest: expected && open ? daysBetween(day, expected) : null,
    harvests,
    kg: round(kg),
    other: [...other].map(([unitId, quantity]) => ({ unitId, quantity: round(quantity) })),
    rain,
    age: daysBetween(cycle.sowing_date, day),
    late: open && !!expected && expected < day && !harvests.length,
  };
}

// ---------- water and fuel ----------

const fuelRows = (d, farmId) => rowsOf(d, 'fuel_log', farmId).sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));
const isRun = (r) => r.operation === 'pumping' || r.operation === 'other_use';
// The share above the expected fuel that raises an alert when the owner set none (15 %).
export const DEFAULT_FUEL_GAP = 0.15;

// Hours between two times of day (HH:MM); a run past midnight ends the next day.
export function timeHours(start, end) {
  const m = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  let mins = m(end) - m(start);
  if (mins < 0) mins += 24 * 60;
  return round(mins / 60);
}

// How long a run of the generator lasted: the hour meter first, then the start and end
// times, then the hours typed.
export function runHours(r) {
  if (r.meter_start != null && r.meter_end != null) return round(r.meter_end - r.meter_start);
  if (r.start_time && r.end_time) return timeHours(r.start_time, r.end_time);
  return r.pumping_hours ?? null;
}

// The fuel a run should have used: hours x the generator's litres per hour (the owner's
// setting; null on the manager's phone, which doesn't receive it).
const expectedOf = (farm, r) => {
  const h = runHours(r);
  return farm.generator_l_per_hour > 0 && h != null ? round(h * farm.generator_l_per_hour, 10) : null;
};
// The fuel a run used: what was declared, else what it should have used.
const usedOf = (farm, r) => r.litres ?? expectedOf(farm, r) ?? 0;

// Fuel bought minus fuel used, and the average price of a litre. A count of the can
// replaces what was left by what was measured.
export function fuelStock(d, farm) {
  let bought = 0;
  let used = 0;
  let cost = 0;
  let left = 0;
  for (const f of fuelRows(d, farm.id)) {
    if (f.operation === 'fuel_purchase') {
      bought += f.litres || 0;
      cost += f.purchase_cost || 0;
      left += f.litres || 0;
    } else if (f.operation === 'fuel_count') left = f.litres || 0;
    else {
      used += usedOf(farm, f);
      left -= usedOf(farm, f);
    }
  }
  left = round(left, 10);
  const pricePerLitre = bought > 0 ? Math.round(cost / bought) : null;
  const usesFuel = !farm.pump_type || farm.pump_type === 'generator';
  const low = usesFuel && farm.fuel_alert_threshold_l != null && left < farm.fuel_alert_threshold_l;
  return { bought: round(bought, 10), used: round(used, 10), left, pricePerLitre, low, usesFuel };
}

// Water pumped by a pumping (litres): the tanks filled, else the hours at the pump's flow.
function waterOf(farm, r) {
  if (r.tanks_filled > 0 && farm.tank_capacity_l) return r.tanks_filled * farm.tank_capacity_l;
  const h = runHours(r);
  return h != null && farm.pump_flow_m3_per_hour > 0 ? Math.round(h * farm.pump_flow_m3_per_hour * 1000) : null;
}

// Every pumping with its numbers: water pumped, fuel per tank and per hour, days since
// the previous one, and the alerts when fuel per tank or the gap between pumpings is
// more than the farm's ratio above the usual (average of the previous ones).
export function pumpings(d, farm) {
  const ratio = farm.usage_alert_ratio ?? DEFAULT_RATIO;
  const { pricePerLitre } = fuelStock(d, farm);
  const out = [];
  for (const p of fuelRows(d, farm.id).filter((f) => f.operation === 'pumping')) {
    const prev = out.slice(-USUAL_OF);
    const hours = runHours(p);
    const perTank = p.litres > 0 && p.tanks_filled > 0 ? round(p.litres / p.tanks_filled) : null;
    const perHour = p.litres > 0 && hours > 0 ? round(p.litres / hours) : null;
    const gap = out.length ? daysBetween(out[out.length - 1].row.date, p.date) : null;
    const tanks = prev.map((x) => x.perTank).filter((x) => x !== null);
    const gaps = prev.map((x) => x.gap).filter((x) => x !== null);
    const usualPerTank = tanks.length >= 2 ? tanks.reduce((n, x) => n + x, 0) / tanks.length : null;
    const usualGap = gaps.length >= 2 ? gaps.reduce((n, x) => n + x, 0) / gaps.length : null;
    const litres = usedOf(farm, p);
    out.push({
      row: p,
      hours,
      water: waterOf(farm, p),
      perTank,
      perHour,
      gap,
      expected: expectedOf(farm, p),
      cost: litres > 0 && pricePerLitre !== null ? Math.round(litres * pricePerLitre) : null,
      usualPerTank: usualPerTank === null ? null : round(usualPerTank),
      fuelAlert: perTank !== null && usualPerTank !== null && perTank > usualPerTank * (1 + ratio),
      gapAlert: gap !== null && usualGap !== null && gap > usualGap * (1 + ratio),
    });
  }
  return out;
}

// The owner's fuel control. Each run of the generator should use its hours x litres per
// hour: a run declared above that by more than the farm's ratio is flagged, and so are
// hour-meter hours nobody recorded. Between two counts of the can, the fuel really used
// (count before + bought − count after) is compared with what the runs should have used.
// Since the last count (or the start), "should remain" is what the can should hold.
// The last 30 days give the cost of a m³ of water and of each plot watered.
export function fuelControl(d, farm, day) {
  const lph = farm.generator_l_per_hour > 0 ? farm.generator_l_per_hour : null;
  const ratio = farm.fuel_gap_alert_ratio ?? DEFAULT_FUEL_GAP;
  const rows = fuelRows(d, farm.id);
  const runs = rows.filter(isRun).map((r) => {
    const hours = runHours(r);
    const expected = expectedOf(farm, r);
    const over = r.litres != null && expected !== null && r.litres > expected * (1 + ratio) && r.litres - expected >= 0.5;
    return { row: r, hours, expected, declared: r.litres ?? null, over, gapPct: over ? Math.round(((r.litres - expected) / expected) * 100) : null };
  });

  // Hour meter: each run should start where the previous one stopped.
  const meterGaps = [];
  let prev = null;
  for (const r of runs.filter((x) => x.row.meter_start != null)) {
    if (prev) {
      const diff = round(r.row.meter_start - prev.row.meter_end);
      if (diff > 0.1) meterGaps.push({ row: r.row, after: prev.row, hours: diff, kind: 'unrecorded', litres: lph ? round(diff * lph, 10) : null });
      else if (diff < -0.1) meterGaps.push({ row: r.row, after: prev.row, hours: -diff, kind: 'back', litres: null });
    }
    prev = r;
  }

  // Between counts, and since the last one.
  const between = (from, to) => {
    const part = rows.slice(from + 1, to);
    const bought = round(part.filter((r) => r.operation === 'fuel_purchase').reduce((n, r) => n + (r.litres || 0), 0), 10);
    const partRuns = part.filter(isRun);
    const missing = partRuns.filter((r) => expectedOf(farm, r) === null).length;
    const expected = lph ? round(partRuns.reduce((n, r) => n + (expectedOf(farm, r) || 0), 0), 10) : null;
    const hours = round(partRuns.reduce((n, r) => n + (runHours(r) || 0), 0));
    return { bought, expected, hours, missing, runs: partRuns.length };
  };
  const countAt = rows.map((r, i) => (r.operation === 'fuel_count' ? i : -1)).filter((i) => i >= 0);
  const periods = [];
  for (let k = 1; k < countAt.length; k++) {
    const a = rows[countAt[k - 1]];
    const b = rows[countAt[k]];
    const p = between(countAt[k - 1], countAt[k]);
    const used = round((a.litres || 0) + p.bought - (b.litres || 0), 10);
    const gap = p.expected !== null ? round(used - p.expected, 10) : null;
    const alert = gap !== null && !p.missing && used > p.expected * (1 + ratio) && gap >= 1;
    periods.push({ from: a, to: b, ...p, used, gap, gapPct: gap !== null && p.expected > 0 ? Math.round((gap / p.expected) * 100) : null, alert });
  }
  const last = countAt.length ? countAt[countAt.length - 1] : -1;
  const since = between(last, rows.length);
  const base = last >= 0 ? rows[last].litres || 0 : 0;
  const current = {
    countDate: last >= 0 ? rows[last].date : null,
    base,
    ...since,
    shouldRemain: since.expected !== null ? round(base + since.bought - since.expected, 10) : null,
  };

  // Cost of the water over the last 30 days.
  const { pricePerLitre } = fuelStock(d, farm);
  const from = addDays(day, -29);
  const plots = new Map();
  let litres = 0;
  let water = 0;
  let cost = 0;
  for (const r of rows.filter((x) => x.operation === 'pumping' && x.date >= from && x.date <= day)) {
    const l = usedOf(farm, r);
    const w = waterOf(farm, r);
    const c = pricePerLitre !== null ? Math.round(l * pricePerLitre) : 0;
    litres += l;
    cost += c;
    if (w) water += w;
    if (r.plot_id) {
      const p = plots.get(r.plot_id) || { plotId: r.plot_id, hours: 0, litres: 0, cost: 0, water: 0 };
      p.hours = round(p.hours + (runHours(r) || 0));
      p.litres = round(p.litres + l, 10);
      p.cost += c;
      p.water += w || 0;
      plots.set(r.plot_id, p);
    }
  }
  const month = {
    from,
    litres: round(litres, 10),
    m3: round(water / 1000, 10),
    cost: pricePerLitre !== null ? cost : null,
    costPerM3: pricePerLitre !== null && water > 0 ? Math.round(cost / (water / 1000)) : null,
    plots: [...plots.values()].sort((a, b) => b.cost - a.cost || b.hours - a.hours),
  };

  return { lph, ratio, runs, over: runs.filter((r) => r.over), meterGaps, periods, current, month, pricePerLitre };
}

// The last hour-meter reading, to start the next run from.
export function lastMeter(d, farm) {
  const r = fuelRows(d, farm.id).filter((x) => isRun(x) && x.meter_end != null).pop();
  return r ? r.meter_end : null;
}

// Days since the last pumping (null when there was none).
export function daysSincePumping(d, farm, day) {
  const last = fuelRows(d, farm.id).filter((f) => f.operation === 'pumping').pop();
  return last ? daysBetween(last.date, day) : null;
}

// ---------- staff ----------

// What a worker is owed on `day`: the opening amount, the days worked at the daily rate,
// the monthly salary due (from the owner's fixed charges, when the phone has them),
// minus what was paid (wages, advances, and cash paid against the worker's charges).
export function workerState(d, worker, day) {
  const days = (d.rows.attendance || []).filter((a) => a.worker_id === worker.id && a.date <= day);
  const daysWorked = days.reduce((n, a) => n + (a.days || 0), 0);
  // Days on a task count once the owner has approved it (shared/worktasks.js).
  const waiting = days.filter((a) => a.task_id && !d.byId.work_tasks?.get(a.task_id)?.review).reduce((n, a) => n + (a.days || 0), 0);
  const labourCost = days.reduce((n, a) => n + attendanceCost(d, a, worker), 0);
  const charges = (d.rows.fixed_charges || []).filter((c) => c.worker_id === worker.id);
  const chargeIds = new Set(charges.map((c) => c.id));
  const monthlyDue = charges.reduce((n, c) => n + dueDates(c, day).length * c.amount_per_month, 0);
  const payments = (d.rows.payments || []).filter((p) => p.worker_id === worker.id && p.date <= day);
  const viaCharges = [...(d.rows.cash_entries || []), ...(d.rows.owner_expenses || [])].filter((r) => chargeIds.has(r.fixed_charge_id) && r.date <= day && (!r.direction || r.direction === 'out'));
  const paid = [...payments, ...viaCharges].reduce((n, p) => n + p.amount, 0);
  const due = (worker.opening_amount_due || 0) + labourCost + monthlyDue;
  const lastDay = days.map((a) => a.date).sort().pop() || null;
  return { daysWorked, waiting, attendanceCost: labourCost, monthlyDue, hasCharges: charges.length > 0, paid, due, left: due - paid, lastDay, payments };
}

// Attendance of a day on a farm, for the "who worked today" list.
export const attendanceOn = (d, farmId, day) => rowsOf(d, 'attendance', farmId).filter((a) => a.date === day);

// Days worked per activity (species or crop) between two dates, for the report and margins.
export function labourByActivity(d, farmId, from, to) {
  const out = new Map();
  for (const a of rowsOf(d, 'attendance', farmId).filter((x) => x.date >= from && x.date <= to)) {
    const w = d.byId.workers?.get(a.worker_id);
    const key = a.species_id ? `species:${a.species_id}` : a.crop_id ? `crop:${a.crop_id}` : 'general';
    const cur = out.get(key) || { days: 0, cost: 0 };
    cur.days += a.days || 0;
    cur.cost += attendanceCost(d, a, w);
    out.set(key, cur);
  }
  return out;
}

export { addDays };
