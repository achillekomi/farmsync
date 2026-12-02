// Crops, rain, water pumping and fuel, staff: calculations shared by the phone (screens)
// and the Worker (the Sunday report). Pure functions over plain rows: what was harvested,
// the fuel left, the rain since sowing and the wages due are never stored.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { addDays, daysBetween } from './livestock.js';
import { toKg } from './stock.js';
import { dueDates } from './money.js';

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

// Fuel bought minus fuel used, and the average price of a litre.
export function fuelStock(d, farm) {
  let bought = 0;
  let used = 0;
  let cost = 0;
  for (const f of fuelRows(d, farm.id)) {
    if (f.operation === 'fuel_purchase') {
      bought += f.litres || 0;
      cost += f.purchase_cost || 0;
    } else used += f.litres || 0;
  }
  const left = round(bought - used, 10);
  const pricePerLitre = bought > 0 ? Math.round(cost / bought) : null;
  const usesFuel = !farm.pump_type || farm.pump_type === 'generator';
  const low = usesFuel && farm.fuel_alert_threshold_l != null && left < farm.fuel_alert_threshold_l;
  return { bought: round(bought, 10), used: round(used, 10), left, pricePerLitre, low, usesFuel };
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
    const perTank = p.litres > 0 && p.tanks_filled > 0 ? round(p.litres / p.tanks_filled) : null;
    const perHour = p.litres > 0 && p.pumping_hours > 0 ? round(p.litres / p.pumping_hours) : null;
    const gap = out.length ? daysBetween(out[out.length - 1].row.date, p.date) : null;
    const tanks = prev.map((x) => x.perTank).filter((x) => x !== null);
    const gaps = prev.map((x) => x.gap).filter((x) => x !== null);
    const usualPerTank = tanks.length >= 2 ? tanks.reduce((n, x) => n + x, 0) / tanks.length : null;
    const usualGap = gaps.length >= 2 ? gaps.reduce((n, x) => n + x, 0) / gaps.length : null;
    out.push({
      row: p,
      water: farm.tank_capacity_l ? p.tanks_filled * farm.tank_capacity_l : null,
      perTank,
      perHour,
      gap,
      cost: p.litres > 0 && pricePerLitre !== null ? Math.round(p.litres * pricePerLitre) : null,
      usualPerTank: usualPerTank === null ? null : round(usualPerTank),
      fuelAlert: perTank !== null && usualPerTank !== null && perTank > usualPerTank * (1 + ratio),
      gapAlert: gap !== null && usualGap !== null && gap > usualGap * (1 + ratio),
    });
  }
  return out;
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
  const attendanceCost = Math.round(daysWorked * (worker.daily_rate || 0));
  const charges = (d.rows.fixed_charges || []).filter((c) => c.worker_id === worker.id);
  const chargeIds = new Set(charges.map((c) => c.id));
  const monthlyDue = charges.reduce((n, c) => n + dueDates(c, day).length * c.amount_per_month, 0);
  const payments = (d.rows.payments || []).filter((p) => p.worker_id === worker.id && p.date <= day);
  const viaCharges = [...(d.rows.cash_entries || []), ...(d.rows.owner_expenses || [])].filter((r) => chargeIds.has(r.fixed_charge_id) && r.date <= day && (!r.direction || r.direction === 'out'));
  const paid = [...payments, ...viaCharges].reduce((n, p) => n + p.amount, 0);
  const due = (worker.opening_amount_due || 0) + attendanceCost + monthlyDue;
  const lastDay = days.map((a) => a.date).sort().pop() || null;
  return { daysWorked, attendanceCost, monthlyDue, hasCharges: charges.length > 0, paid, due, left: due - paid, lastDay, payments };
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
    cur.cost += Math.round((a.days || 0) * (w?.daily_rate || 0));
    out.set(key, cur);
  }
  return out;
}

export { addDays };
