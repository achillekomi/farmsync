// Vaccines, care and the vet: what they cost and where that cost goes. Each franc is
// counted once:
// - a health product bought into the stock is paid from an account (the stock entry) and
//   becomes a cost when it is used on a batch or an animal, at its average price;
// - the money paid for a care (the cost of an event) or a visit (its fee) leaves the
//   account chosen and is a cost of the batch or animal at once;
// - an expense of the cash book can also be for one batch or one animal.
// The same thing noted twice (a care's cost and the same amount in the cash book) is an
// alert for the owner.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { averageCost, stockUnit, inStockUnit, stockLevel } from './stock.js';
import { addDays } from './livestock.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);

export const isVet = (item) => item?.type === 'vet_product';
// Cash book categories of health spending ("Vaccins et soins", "Vétérinaire"…).
export const VET_CATEGORY = /vaccin|soin|v[ée]t[ée]rin|sant[ée]|m[ée]dic|care|vet|health/i;
// Same amount within this many days: maybe the same thing noted twice.
export const DOUBLE_DAYS = 3;

// The batch or animal a row is about, or null.
export const targetOf = (d, row) => (row?.batch_id ? d.byId.batches?.get(row.batch_id) : row?.animal_id ? d.byId.animals?.get(row.animal_id) : null) || null;

// What a health product taken out of the stock cost (F, rounded), or null when its price
// or its unit is unknown. `cache` keeps the average price of each item.
export function vetUseCost(d, m, cache = new Map()) {
  const item = d.byId.items?.get(m.item_id);
  if (!isVet(item)) return null;
  if (!cache.has(item.id)) cache.set(item.id, averageCost(d, item));
  const per = cache.get(item.id);
  const q = inStockUnit(d, stockUnit(d, item), m);
  return per === null || q === null ? null : Math.round(q * per);
}

// Health products given to batches and animals: [{ movement, target, cost }].
export function vetUses(d, farmId) {
  const cache = new Map();
  const out = [];
  for (const m of rowsOf(d, 'stock_movements', farmId)) {
    if (m.type !== 'exit' || !(m.batch_id || m.animal_id)) continue;
    const cost = vetUseCost(d, m, cache);
    if (cost !== null) out.push({ movement: m, target: targetOf(d, m), cost });
  }
  return out;
}

// The activity a visit's fee belongs to: the species of the batch or animal seen, the
// species chosen, else the farm.
export function visitSpecies(d, v) {
  const target = targetOf(d, v);
  return target?.species_id || v.species_id || null;
}

// Money that left an account outside the cash book for the animals and the stock: a
// care's cost, heads bought later, a visit's fee, a product bought into the stock.
// [{ table, row, date, amount, account_id, kind: 'care' | 'animals' | 'vet' | 'stock' | 'machine' }]
export function otherPayments(d, farmId) {
  const out = [];
  for (const e of rowsOf(d, 'livestock_events', farmId)) if (e.cost && e.account_id) out.push({ table: 'livestock_events', row: e, date: e.date, amount: e.cost, account_id: e.account_id, kind: e.type === 'purchase' ? 'animals' : 'care' });
  for (const v of rowsOf(d, 'vet_visits', farmId)) if (v.fee && v.account_id) out.push({ table: 'vet_visits', row: v, date: v.date, amount: v.fee, account_id: v.account_id, kind: 'vet' });
  for (const m of rowsOf(d, 'stock_movements', farmId)) if (m.type === 'entry' && m.total_cost && m.account_id) out.push({ table: 'stock_movements', row: m, date: m.date, amount: m.total_cost, account_id: m.account_id, kind: 'stock' });
  // A machine's repair, service or fuel (shared/machines.js).
  for (const e of rowsOf(d, 'machine_events', farmId)) if (e.cost && e.account_id) out.push({ table: 'machine_events', row: e, date: e.date, amount: e.cost, account_id: e.account_id, kind: 'machine' });
  return out;
}

const dayNum = (s) => Date.parse(`${s}T00:00:00Z`) / 86400000;

// Health spending maybe noted twice, between `from` and `to`: an expense of the cash book
// in a health category with the same amount, within DOUBLE_DAYS, as a care's cost, a
// visit's fee or a health product bought into the stock. [{ entry, other }]
export function vetDoubles(d, farmId, from, to) {
  const others = [
    ...rowsOf(d, 'livestock_events', farmId).filter((e) => e.cost && e.type !== 'purchase').map((e) => ({ table: 'livestock_events', row: e, amount: e.cost })),
    ...rowsOf(d, 'vet_visits', farmId).filter((v) => v.fee).map((v) => ({ table: 'vet_visits', row: v, amount: v.fee })),
    ...rowsOf(d, 'stock_movements', farmId).filter((m) => m.type === 'entry' && m.total_cost && isVet(d.byId.items?.get(m.item_id))).map((m) => ({ table: 'stock_movements', row: m, amount: m.total_cost })),
  ];
  const out = [];
  for (const c of [...rowsOf(d, 'cash_entries', farmId), ...rowsOf(d, 'owner_expenses', farmId)]) {
    if (c.direction === 'in' || c.date < from || c.date > to) continue;
    if (!VET_CATEGORY.test(d.byId.categories?.get(c.category_id)?.name || '')) continue;
    const other = others.find((o) => o.amount === c.amount && Math.abs(dayNum(o.row.date) - dayNum(c.date)) <= DOUBLE_DAYS);
    if (other) out.push({ entry: c, other });
  }
  return out.sort((a, b) => b.entry.date.localeCompare(a.entry.date));
}

// Visits with a fee and no photo (the bill, the prescription), between `from` and `to`.
export function visitsWithoutPhoto(d, farmId, from, to) {
  const withPhoto = new Set((d.rows.attachments || []).filter((a) => a.parent_table === 'vet_visits').map((a) => a.parent_id));
  return rowsOf(d, 'vet_visits', farmId).filter((v) => v.fee && v.date >= from && v.date <= to && !withPhoto.has(v.id));
}

// The visits of a batch or an animal, newest first.
export const visitsOf = (d, key, id) => (d.rows.vet_visits || []).filter((v) => v[key] === id).sort((a, b) => b.date.localeCompare(a.date));

// ---------- vaccine controls: the right dose, the expiry date, the opened vial ----------

// Under the dose expected by more than this share: an alert (a dose skipped or diluted).
export const DOSE_GAP = 0.05;
// A lot of a health product expiring within this many days: an alert.
export const EXPIRY_WARN_DAYS = 30;
export const CARE_TYPES = ['vaccine', 'deworming', 'care', 'illness'];
const r2 = (n) => Math.round(n * 100) / 100;

// The dose for one animal, in the product's usual unit: the health plan's, else the
// product's, else 1 when the product is counted in doses. null: unknown.
export function dosePerHead(d, item, plan = null) {
  if (plan?.dose_per_head) return plan.dose_per_head;
  if (item?.dose_per_head) return item.dose_per_head;
  const unit = item?.usual_unit_id ? d.byId.units?.get(item.usual_unit_id)?.name : '';
  return /^doses?$/i.test(String(unit || '').trim()) ? 1 : null;
}
// Heads treated by a care: the count given on a batch, one animal.
export const headsTreated = (e) => (e.animal_id ? 1 : e.count || null);
// The quantity a care should use (usual unit), or null.
export function expectedDose(d, e) {
  const item = d.byId.items?.get(e.product_id);
  const per = item ? dosePerHead(d, item, e.health_plan_id ? d.byId.health_plan?.get(e.health_plan_id) : null) : null;
  const heads = headsTreated(e);
  return per && heads ? r2(per * heads) : null;
}
// A quantity rounded up to whole vials (when the vial size is known).
export const wholeVials = (item, qty) => (item?.doses_per_vial ? Math.ceil(qty / item.doses_per_vial - 1e-9) * item.doses_per_vial : qty);
// A movement's quantity in the product's usual unit (null if it can't be converted).
export function inUsual(d, item, m) {
  const su = stockUnit(d, item);
  const q = inStockUnit(d, su, m);
  return q === null ? null : r2(su.kg ? q / su.perUsual : q);
}

// The cares with a product between `from` and `to`, by day and product (one opened vial
// can serve several batches the same day): the quantity expected (heads × dose), what
// left the stock for them, and the verdict.
// [{ date, item, events, expected, used, allowed, lost, kind: 'ok' | 'low' | 'high' | 'none' }]
// - low: less than expected (a dose skipped, diluted, or the rest taken away);
// - high: more than the whole vials needed;
// - none: nothing taken from the stock, for a product the stock follows;
// - lost: the rest of the opened vials (already out of the stock).
export function doseChecks(d, farmId, from, to) {
  const groups = new Map();
  for (const e of rowsOf(d, 'livestock_events', farmId)) {
    if (!CARE_TYPES.includes(e.type) || !e.product_id || e.date < from || e.date > to) continue;
    const expected = expectedDose(d, e);
    if (expected === null) continue;
    const key = `${e.date}|${e.product_id}`;
    if (!groups.has(key)) groups.set(key, { date: e.date, item: d.byId.items.get(e.product_id), events: [], expected: 0, used: 0 });
    const g = groups.get(key);
    g.events.push(e);
    g.expected += expected;
  }
  if (!groups.size) return [];
  const exits = new Map();
  for (const m of rowsOf(d, 'stock_movements', farmId)) if (m.event_id && m.type === 'exit') exits.set(m.event_id, [...(exits.get(m.event_id) || []), m]);
  const followed = new Set(rowsOf(d, 'stock_movements', farmId).map((m) => m.item_id));
  const out = [];
  for (const g of groups.values()) {
    for (const e of g.events) for (const m of exits.get(e.id) || []) g.used += inUsual(d, g.item, m) || 0;
    g.expected = r2(g.expected);
    g.used = r2(g.used);
    g.allowed = wholeVials(g.item, g.expected);
    g.lost = r2(Math.max(0, Math.min(g.used, g.allowed) - g.expected));
    g.kind = !g.used ? (followed.has(g.item.id) ? 'none' : null) : g.used < g.expected * (1 - DOSE_GAP) ? 'low' : g.used > g.allowed * (1 + DOSE_GAP) ? 'high' : 'ok';
    if (g.kind) out.push(g);
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// The lots of a health product still in stock on `day`, first used first: the stock
// leaves by the earliest expiry, so what is left is the latest. Entries without an
// expiry date count as used last. [{ movement, lot, expiry, left }] (usual unit);
// `extra`: quantity to add back (the level just before an exit).
export function lotsInStock(d, item, day, extra = 0) {
  let left = stockLevel(d, item, day).level;
  const su = stockUnit(d, item);
  left = (su.kg ? left / su.perUsual : left) + extra;
  const entries = rowsOf(d, 'stock_movements', item.farm_id)
    .filter((m) => m.item_id === item.id && ['entry', 'opening_inventory'].includes(m.type) && m.date <= day)
    .sort((a, b) => (b.expiry_date || '9999-12-31').localeCompare(a.expiry_date || '9999-12-31') || b.date.localeCompare(a.date));
  const out = [];
  for (const m of entries) {
    if (left <= 0) break;
    const q = Math.min(left, inUsual(d, item, m) || 0);
    if (q <= 0) continue;
    out.push({ movement: m, lot: m.lot_number || null, expiry: m.expiry_date || null, left: r2(q) });
    left -= q;
  }
  return out.reverse(); // earliest expiry first
}
// Is everything left of this product (with a known expiry) expired on `day`?
export function onlyExpired(d, item, day) {
  const lots = lotsInStock(d, item, day);
  return lots.length > 0 && lots.every((l) => l.expiry && l.expiry < day) ? lots : null;
}

// Lots of health products expired or expiring soon, still in stock on `day`.
// [{ item, lot, expiry, left, kind: 'expired' | 'soon' }]
export function expiryAlerts(d, farmId, day) {
  const out = [];
  for (const item of rowsOf(d, 'items', farmId).filter(isVet))
    for (const l of lotsInStock(d, item, day)) {
      if (!l.expiry || l.left <= 0) continue;
      if (l.expiry < day) out.push({ item, ...l, kind: 'expired' });
      else if (l.expiry <= addDays(day, EXPIRY_WARN_DAYS)) out.push({ item, ...l, kind: 'soon' });
    }
  return out.sort((a, b) => a.expiry.localeCompare(b.expiry));
}

// Health products given from an expired lot between `from` and `to`: the lot first in
// line just before the exit was past its date. [{ movement, item, lot, expiry }]
export function expiredUses(d, farmId, from, to) {
  const out = [];
  for (const m of rowsOf(d, 'stock_movements', farmId)) {
    if (m.type !== 'exit' || !(m.batch_id || m.animal_id) || m.date < from || m.date > to) continue;
    const item = d.byId.items?.get(m.item_id);
    if (!isVet(item)) continue;
    const first = lotsInStock(d, item, m.date, inUsual(d, item, m) || 0)[0];
    if (first?.expiry && first.expiry < m.date) out.push({ movement: m, item, lot: first.lot, expiry: first.expiry });
  }
  return out;
}
