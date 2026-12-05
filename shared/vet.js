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

import { averageCost, stockUnit, inStockUnit } from './stock.js';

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
// [{ table, row, date, amount, account_id, kind: 'care' | 'animals' | 'vet' | 'stock' }]
export function otherPayments(d, farmId) {
  const out = [];
  for (const e of rowsOf(d, 'livestock_events', farmId)) if (e.cost && e.account_id) out.push({ table: 'livestock_events', row: e, date: e.date, amount: e.cost, account_id: e.account_id, kind: e.type === 'purchase' ? 'animals' : 'care' });
  for (const v of rowsOf(d, 'vet_visits', farmId)) if (v.fee && v.account_id) out.push({ table: 'vet_visits', row: v, date: v.date, amount: v.fee, account_id: v.account_id, kind: 'vet' });
  for (const m of rowsOf(d, 'stock_movements', farmId)) if (m.type === 'entry' && m.total_cost && m.account_id) out.push({ table: 'stock_movements', row: m, date: m.date, amount: m.total_cost, account_id: m.account_id, kind: 'stock' });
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
