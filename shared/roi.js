// What FarmSync brings a farm against what it costs, month by month since the farm
// started with it (the owner's dashboard). Pure functions over plain rows, like the
// other shared calculations.
//
// The method is kept simple and honest (owner's choice, 04/12/2026):
// - the "before" figures are the owner's own, declared once in the farm settings;
// - money is counted only for what the app makes visible and the farm can act on:
//   eggs and feed found missing at a count (or written off), laying hens dying, and old
//   customer debts collected;
// - eggs and feed are counted only between two stock counts made with the app, against
//   the losses before over the same number of days: no count, no gain (an unchecked
//   stock would look like a stock with no losses), and the first count only sets the
//   reference (what it finds missing may have gone before the app);
// - the laying rate is shown but never turned into money: it depends mostly on the
//   hens' age.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { stockLevel, stockUnit, eggItem, isFeed, toKg, movementsOf, BAG_KG } from './stock.js';
import { headcountOn, daysBetween, addDays } from './livestock.js';
import { saleAmount, ownersSale } from './money.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// The months from `from` to `to`, each as { month: 'YYYY-MM', from, to, frac }: the
// first and the last are cut to the period; frac is the part of the month they cover.
export function monthsBetween(from, to) {
  const out = [];
  let start = from;
  while (start <= to) {
    const first = `${start.slice(0, 7)}-01`;
    const next = `${addDays(first, 31).slice(0, 7)}-01`; // 31 days on is always next month
    const last = addDays(next, -1);
    const end = last < to ? last : to;
    out.push({ month: start.slice(0, 7), from: start, to: end, frac: (daysBetween(start, end) + 1) / (daysBetween(first, last) + 1) });
    start = next;
  }
  return out;
}

// The first day the farm counts from: the date the owner set, or the day it was made.
export const roiStart = (farm) => farm.roi_start_date || (farm.created_at ? dayOf(farm.created_at) : null);

// What one tray of eggs sells for: the average of the egg sales (in the eggs' usual
// unit), otherwise the eggs' reference price. null when nothing is known.
export function trayPrice(d, item) {
  let qty = 0;
  let amount = 0;
  for (const s of d.rows.sales || []) {
    if (s.item_id !== item.id || s.batch_id || s.animal_id || ownersSale(s)) continue;
    if ((s.unit_id || null) !== (item.usual_unit_id || null)) continue;
    qty += s.quantity || 0;
    amount += saleAmount(s);
  }
  if (qty > 0) return amount / qty;
  return item.reference_price ?? null;
}

// Average price of a kilo of feed bought: entries with a cost, all feeds together.
export function feedKgPrice(d, farmId) {
  let kg = 0;
  let cost = 0;
  for (const item of rowsOf(d, 'items', farmId).filter(isFeed)) {
    for (const m of movementsOf(d, item.id)) {
      if (!['entry', 'opening_inventory'].includes(m.type) || !m.total_cost) continue;
      const q = toKg(d, m.unit_id, m.quantity);
      if (!q) continue;
      kg += q;
      cost += m.total_cost;
    }
  }
  if (kg > 0) return cost / kg;
  const prices = rowsOf(d, 'items', farmId).filter((i) => isFeed(i) && i.reference_price != null && stockUnit(d, i).kg);
  if (!prices.length) return null;
  return prices.reduce((n, i) => n + i.reference_price / (stockUnit(d, i).perUsual || 1), 0) / prices.length;
}

// The checked spans of an item since `start`: from one count to the next, both made with
// the app (the first count only sets the reference: what it finds missing may have gone
// before the app). Each span holds what went missing in it, in the item's usual unit and
// in kg: the shortfall found at its closing count plus the losses written down meanwhile.
export function checkedSpans(d, item, start, day) {
  const su = stockUnit(d, item);
  const per = su.kg ? su.perUsual || 1 : 1;
  const counts = stockLevel(d, item, day).counts.filter((c) => c.movement.date >= start);
  const losses = movementsOf(d, item.id).filter((m) => m.type === 'loss');
  const out = [];
  for (let i = 1; i < counts.length; i++) {
    const from = counts[i - 1].movement.date;
    const to = counts[i].movement.date;
    if (to === from) continue;
    let missing = Math.max(0, -counts[i].gap);
    for (const m of losses) {
      if (m.date <= from || m.date > to) continue;
      const q = su.kg ? toKg(d, m.unit_id, m.quantity) : (m.unit_id || null) === su.usualId ? m.quantity : null;
      if (q) missing += q;
    }
    out.push({ from, to, missing: missing / per, kg: su.kg ? missing : null });
  }
  return out;
}

// A month on average, in days: the "before" figures are per month.
const AVG_MONTH = 365.25 / 12;

// What the spans closing within a period show against the figure before (per month, in
// the same unit): the days they cover (each day once, whichever item), what went missing,
// and what would have gone missing before over those days. null when nothing was checked.
function againstBefore(spans, from, to, before) {
  const closing = spans.filter((s) => s.to >= from && s.to <= to);
  if (!closing.length) return null;
  const days = new Set();
  for (const s of closing) for (let x = addDays(s.from, 1); x <= s.to; x = addDays(x, 1)) days.add(x);
  const lost = closing.reduce((n, s) => n + s.missing, 0);
  return { days: days.size, lost, spans: closing.length, before: before === null || before === undefined ? null : (before * days.size) / AVG_MONTH };
}

// The farm's laying batches: those with at least one egg collection.
export function layingBatches(d, farmId) {
  const ids = new Set(rowsOf(d, 'egg_collections', farmId).map((c) => c.batch_id));
  return rowsOf(d, 'batches', farmId).filter((b) => ids.has(b.id));
}

// What one laying hen is worth: the owner's figure, otherwise what the laying batches
// cost a head. null when nothing is known.
export function henValue(d, farm) {
  if (farm.roi_hen_value) return farm.roi_hen_value;
  const bought = layingBatches(d, farm.id).filter((b) => b.purchase_cost && b.initial_headcount);
  const heads = bought.reduce((n, b) => n + b.initial_headcount, 0);
  return heads ? bought.reduce((n, b) => n + b.purchase_cost, 0) / heads : null;
}

// Old customer debts (the credit they had when the farm started with the app)
// collected between two days: repayments pay the oldest debt first.
export function oldDebtsCollected(d, farmId, from, to) {
  let total = 0;
  for (const c of rowsOf(d, 'customers', farmId)) {
    const opening = c.opening_credit || 0;
    if (opening <= 0) continue;
    const paid = (day) => rowsOf(d, 'repayments', farmId).filter((r) => r.customer_id === c.id && r.date <= day).reduce((n, r) => n + (r.amount || 0), 0);
    total += Math.min(opening, paid(to)) - Math.min(opening, paid(addDays(from, -1)));
  }
  return total;
}

// Laying hens at the start of a period and those that died during it.
function henDeaths(d, farmId, from, to) {
  let heads = 0;
  let deaths = 0;
  for (const b of layingBatches(d, farmId)) {
    if (b.arrival_date > to) continue;
    heads += b.arrival_date >= from ? b.initial_headcount || 0 : headcountOn(d, b, addDays(from, -1));
    deaths += d.rows.livestock_events.filter((e) => e.batch_id === b.id && e.type === 'death' && e.date >= from && e.date <= to).reduce((n, e) => n + (e.count || 0), 0);
  }
  return { heads, deaths };
}

// The share of the hens that laid each day over a period (good eggs / hens present on
// the days with a collection), all laying batches together. null with no collection.
function laying(d, farmId, from, to) {
  const perBatchDay = new Map();
  for (const c of rowsOf(d, 'egg_collections', farmId)) {
    if (c.date < from || c.date > to) continue;
    const k = `${c.batch_id}|${c.date}`;
    perBatchDay.set(k, (perBatchDay.get(k) || 0) + c.eggs_collected - (c.eggs_broken || 0));
  }
  let eggs = 0;
  let hens = 0;
  for (const [k, good] of perBatchDay) {
    const [batchId, date] = k.split('|');
    const b = d.byId.batches.get(batchId);
    const h = b ? headcountOn(d, b, date) : 0;
    if (!h) continue;
    eggs += good;
    hens += h;
  }
  return hens ? eggs / hens : null;
}

const round = (n) => (n === null ? null : Math.round(n));

// Month by month from the farm's start to `day`: each gain in F (null when it can't be
// measured), the app's cost for the month, and the totals. `missing` lists the owner's
// figures still empty that some gain needs.
export function toolReturn(d, farm, day) {
  const start = roiStart(farm);
  if (!start || start > day) return null;
  const egg = eggItem(d, farm.id);
  const price = egg ? trayPrice(d, egg) : null;
  const feeds = rowsOf(d, 'items', farm.id).filter((i) => isFeed(i) && stockUnit(d, i).kg);
  const kgPrice = feedKgPrice(d, farm.id);
  const hen = henValue(d, farm);
  const yearCost = farm.roi_tool_cost_year || 0;
  const eggSpans = egg ? checkedSpans(d, egg, start, day) : [];
  // Feed spans in kg (missing is in the stock unit's usual unit, kg holds the kilos).
  const feedSpans = feeds.flatMap((i) => checkedSpans(d, i, start, day).map((x) => ({ ...x, missing: x.kg })));
  const months = monthsBetween(start, day).map((p) => {
    const line = { ...p, eggs: null, feed: null, hens: null, debts: null, laying: null };
    if (egg) {
      const m = againstBefore(eggSpans, p.from, p.to, farm.roi_base_egg_loss_trays);
      line.eggs = { lost: m?.lost || 0, counted: m?.spans || 0, gain: m && m.before !== null && price !== null ? round((m.before - m.lost) * price) : null };
    }
    if (feeds.length) {
      const m = againstBefore(feedSpans, p.from, p.to, farm.roi_base_feed_loss_bags == null ? null : farm.roi_base_feed_loss_bags * BAG_KG);
      line.feed = { lostKg: m?.lost || 0, counted: m?.spans || 0, gain: m && m.before !== null && kgPrice !== null ? round((m.before - m.lost) * kgPrice) : null };
    }
    const h = henDeaths(d, farm.id, p.from, p.to);
    if (h.heads) {
      const rate = h.deaths / h.heads;
      line.hens = { ...h, rate, gain: hen !== null && farm.roi_base_mortality != null ? round((farm.roi_base_mortality * p.frac - rate) * h.heads * hen) : null };
    }
    const debts = oldDebtsCollected(d, farm.id, p.from, p.to);
    line.debts = { gain: debts };
    line.laying = laying(d, farm.id, p.from, p.to);
    line.gain = [line.eggs?.gain, line.feed?.gain, line.hens?.gain, line.debts.gain].reduce((n, g) => n + (g || 0), 0);
    line.cost = Math.round((yearCost / 12) * p.frac);
    return line;
  });
  const sum = (f) => months.reduce((n, m) => n + (f(m) || 0), 0);
  const measured = (f) => months.some((m) => f(m) !== null && f(m) !== undefined);
  const total = {
    eggs: measured((m) => m.eggs?.gain) ? sum((m) => m.eggs?.gain) : null,
    feed: measured((m) => m.feed?.gain) ? sum((m) => m.feed?.gain) : null,
    hens: measured((m) => m.hens?.gain) ? sum((m) => m.hens?.gain) : null,
    debts: sum((m) => m.debts.gain),
    gain: sum((m) => m.gain),
    cost: sum((m) => m.cost),
  };
  total.net = total.gain - total.cost;
  total.ratio = total.cost > 0 ? total.gain / total.cost : null;
  const missing = [];
  if (!farm.roi_tool_cost_year) missing.push('roi_tool_cost_year');
  if (egg && farm.roi_base_egg_loss_trays == null) missing.push('roi_base_egg_loss_trays');
  if (feeds.length && farm.roi_base_feed_loss_bags == null) missing.push('roi_base_feed_loss_bags');
  if (layingBatches(d, farm.id).length && farm.roi_base_mortality == null) missing.push('roi_base_mortality');
  if (layingBatches(d, farm.id).length && hen === null) missing.push('roi_hen_value');
  const now = months[months.length - 1].laying;
  return { start, months, total, missing, prices: { tray: price, feedKg: kgPrice, hen }, laying: { before: farm.roi_base_laying ?? null, now } };
}
