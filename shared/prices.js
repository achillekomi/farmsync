// Sale prices: the reference price of a product in a unit, the sales well under it, the
// prices seen at the market by month and the advice to sell now or keep. Shared by the
// phone (sale form, product page, Saturday control) and the Worker (the Sunday report).
// Pure functions over plain rows.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).
//
// The reference, in this order (the owner's choice, 08/12/2026: he has no prices yet):
//   1. the price the owner set for this product and unit (item_prices), or the product's
//      reference price when the unit is its usual unit;
//   2. the average of the farm's last sales of it in this unit (at least 2, sales in
//      town and sales under the price with a reason left out);
//   3. the average of the prices seen at the market in the last 60 days;
//   4. the last sale, alone.

import { addDays } from './livestock.js';

// A sale more than this under the reference needs a reason (percent).
export const PRICE_GAP = 10;
// Sales averaged for the default reference.
export const LAST_SALES = 5;
// Market prices this recent count for the reference and for "now".
export const MARKET_DAYS = 60;
// Keeping is advised when a month within reach pays this much more (15 %).
export const KEEP_GAIN = 0.15;
// Months of history read for the curve.
const CURVE_DAYS = 730;
// Days a product keeps when nobody said (grain in a store): advice looks this far at most.
const DEFAULT_KEEP_DAYS = 90;
const MAX_AHEAD_DAYS = 180;

const same = (a, b) => (a || null) === (b || null);
const avg = (list) => Math.round(list.reduce((n, x) => n + x, 0) / list.length);
const newest = (a, b) => b.date.localeCompare(a.date) || (b.created_at || 0) - (a.created_at || 0);

// The price the owner set: { price, row } or null.
export function setPrice(d, itemId, unitId) {
  const row = (d.rows.item_prices || []).find((p) => p.item_id === itemId && same(p.unit_id, unitId));
  if (row) return { price: row.price, row };
  const item = d.byId.items?.get(itemId);
  if (item?.reference_price && same(unitId, item.usual_unit_id)) return { price: item.reference_price, row: null };
  return null;
}

// The farm's sales that make a price: in this unit, at the farm, priced, not flagged.
function priceSales(d, itemId, unitId, day, exclude) {
  return (d.rows.sales || [])
    .filter((s) => s.item_id === itemId && same(s.unit_id, unitId) && s.id !== exclude && !s.trip_id && s.unit_price > 0 && !s.low_price_reason && (!day || s.date <= day))
    .sort(newest);
}
const marketOf = (d, itemId, unitId) => (d.rows.market_prices || []).filter((m) => m.item_id === itemId && same(m.unit_id, unitId) && m.price > 0);

// The reference price of a product in a unit on a day: { price, source, n } with source
// 'set', 'sales' or 'market' (n: how many prices were averaged), or null.
export function referencePrice(d, itemId, unitId, day, { exclude = null } = {}) {
  if (!itemId) return null;
  const set = setPrice(d, itemId, unitId);
  if (set) return { price: set.price, source: 'set', n: 1 };
  const sales = priceSales(d, itemId, unitId, day, exclude).slice(0, LAST_SALES);
  if (sales.length >= 2) return { price: avg(sales.map((s) => s.unit_price)), source: 'sales', n: sales.length };
  const from = day ? addDays(day, -MARKET_DAYS) : '';
  const market = marketOf(d, itemId, unitId).filter((m) => m.date > from && (!day || m.date <= day));
  if (market.length) return { price: avg(market.map((m) => m.price)), source: 'market', n: market.length };
  if (sales.length) return { price: sales[0].unit_price, source: 'sales', n: 1 };
  return null;
}

// How far a price is from the reference, in percent (negative: under it).
export const gapPct = (price, ref) => Math.round(((price - ref) / ref) * 100);
// A price that needs a reason: more than PRICE_GAP under the reference.
export const tooLow = (price, ref) => !!ref && price != null && gapPct(price, ref.price ?? ref) < -PRICE_GAP;

// A sale well under its reference (the reference of its day, the sale itself left out):
// { ref, pct } or null.
export function lowPrice(d, sale) {
  if (sale.unit_price == null) return null;
  const ref = referencePrice(d, sale.item_id, sale.unit_id, sale.date, { exclude: sale.id });
  if (!ref || !tooLow(sale.unit_price, ref)) return null;
  return { ref, pct: gapPct(sale.unit_price, ref.price) };
}

// The average price of each month of the year (1-12) over the last two years: prices
// seen at the market, and the farm's own sales for months without any.
// [{ month, price, n, source }] (price null when nothing is known).
export function priceCurve(d, itemId, unitId, day) {
  const from = addDays(day, -CURVE_DAYS);
  const inRange = (r) => r.date > from && r.date <= day;
  const market = marketOf(d, itemId, unitId).filter(inRange);
  const sales = priceSales(d, itemId, unitId, day, null).filter(inRange);
  return Array.from({ length: 12 }, (_, i) => {
    const month = i + 1;
    const of = (list, col) => list.filter((r) => Number(r.date.slice(5, 7)) === month).map((r) => r[col]);
    const m = of(market, 'price');
    if (m.length) return { month, price: avg(m), n: m.length, source: 'market' };
    const s = of(sales, 'unit_price');
    return s.length ? { month, price: avg(s), n: s.length, source: 'sales' } : { month, price: null, n: 0, source: null };
  });
}

// Sell now or keep? The price now (market prices of the last 30 days, else this month's
// average) against the best month the product can wait for (the days it keeps, 90 when
// nobody said, 6 months at most). { code: 'keep' | 'sell' | 'keeps_short', now, best,
// month, pct } or null when too little is known.
export function sellOrKeep(d, item, unitId, day) {
  const keeps = item.keeps_days ?? DEFAULT_KEEP_DAYS;
  const curve = priceCurve(d, item.id, unitId, day);
  const m0 = Number(day.slice(5, 7));
  const recent = marketOf(d, item.id, unitId).filter((m) => m.date > addDays(day, -30) && m.date <= day);
  const now = recent.length ? avg(recent.map((m) => m.price)) : curve[m0 - 1].price;
  if (!now) return null;
  if (keeps < 30) return { code: 'keeps_short', now, best: null, month: null, pct: 0 };
  const ahead = Math.floor(Math.min(keeps, MAX_AHEAD_DAYS) / 30);
  let best = null;
  for (let k = 1; k <= ahead; k++) {
    const c = curve[(m0 - 1 + k) % 12];
    if (c.price && (!best || c.price > best.price)) best = c;
  }
  if (!best) return null;
  const pct = gapPct(best.price, now);
  return best.price >= now * (1 + KEEP_GAIN) ? { code: 'keep', now, best: best.price, month: best.month, pct } : { code: 'sell', now, best: best.price, month: best.month, pct };
}

// The units a product has a price in: its set prices, then its usual unit, then the units
// it was sold or seen at the market in. [unitId]
export function priceUnits(d, item) {
  const ids = [
    ...(d.rows.item_prices || []).filter((p) => p.item_id === item.id).map((p) => p.unit_id),
    item.usual_unit_id || null,
    ...(d.rows.sales || []).filter((s) => s.item_id === item.id).map((s) => s.unit_id || null),
    ...(d.rows.market_prices || []).filter((m) => m.item_id === item.id).map((m) => m.unit_id),
  ];
  return [...new Set(ids)].filter((u, i, all) => u || all.length === 1);
}
