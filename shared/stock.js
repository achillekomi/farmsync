// Stock and feed control calculations, shared by the phone (screens) and the Worker
// (the Sunday report). Pure functions over plain rows: stock levels and bag contents
// are never stored, they are computed here from the movements.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { lowWeighings } from './weights.js';
import { rationToday, headcount, headcountOn, isActiveBatch, isPresent, compareControl, addDays, daysBetween, scaleChecks, byManager, brokenNeedsPhoto, headcountGap, lastHeadcount, HEADCOUNT_EVERY_DAYS, EGGS_PER_TRAY, eggWithdrawalUntil, withdrawalUntil } from './livestock.js';

export const BAG_KG = 50;
// A count further than this from the computed level is an alert (5 %).
export const COUNT_GAP = 0.05;
// A control weighing further than this from the manager's weighing is an alert (15 %).
export const WEIGHING_GAP = 15;
// Feed given over a week further than this from the planned ration is an alert (15 %).
export const RATION_GAP = 15;
// Below this many kilos planned in the week, a gap says nothing (a few chicks).
const RATION_MIN_KG = 2;
// Kilos of slack before a bag's contents and its exits disagree (scales, spills).
const BAG_SLACK_KG = 1;

// Harvests (crops) and egg collections come in and sales of products go out by
// themselves: they are read from their own tables, with `source` naming it, so nobody
// writes them twice.
const ADD = ['entry', 'opening_inventory', 'harvest', 'collection', 'trip_return'];
const REMOVE = ['exit', 'loss', 'consumed_or_given', 'sale', 'brood', 'trip'];
const round = (n, p = 100) => Math.round(n * p) / p;

// ---------- units ----------

// Kilos in one unit (null when the unit has no weight: litre, dose, head…). A movement
// with no unit is in kg.
export function kgPerUnit(d, unitId) {
  if (!unitId) return 1;
  const u = d.byId.units.get(unitId);
  return u?.kg_equivalent ? u.kg_equivalent : null;
}
// A quantity in kg, or null when its unit has no weight.
export function toKg(d, unitId, quantity) {
  const k = kgPerUnit(d, unitId);
  return k === null ? null : quantity * k;
}

// The unit an item's stock is counted in: kg when its usual unit has a weight (the
// level is then also shown in usual units, e.g. bags), otherwise its usual unit.
export function stockUnit(d, item) {
  const usual = item?.usual_unit_id || null;
  const k = usual ? kgPerUnit(d, usual) : 1;
  return k !== null ? { kg: true, usualId: usual, perUsual: k } : { kg: false, usualId: usual, perUsual: 1 };
}
// A movement's quantity in the item's stock unit (null if it can't be converted).
export function inStockUnit(d, su, m) {
  if (su.kg) return toKg(d, m.unit_id, m.quantity);
  return (m.unit_id || null) === su.usualId ? m.quantity : null;
}

// ---------- levels ----------

// The farm's eggs: its product named "Œufs" (or "Oeufs"), counted in trays of 30, where
// the good eggs of every collection come in. null when the farm has none.
const plain = (s) => String(s || '').toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
export function eggItem(d, farmId) {
  return (
    d.rows.items
      .filter((i) => i.farm_id === farmId && i.type === 'animal_product' && /^oeufs?\b/.test(plain(i.name)))
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0) || a.id.localeCompare(b.id))[0] || null
  );
}
// The good eggs of each collection, as entries of the eggs product (in trays). Eggs laid
// while the batch is under a medicine's egg withdrawal are thrown away: they never enter
// the stock, so selling them shows as eggs missing at the next count.
export const eggsWithheld = (d, c) => {
  const batch = d.byId.batches?.get(c.batch_id);
  return batch ? eggWithdrawalUntil(d, batch, c.date) : null;
};
function collectionsInto(d, itemId) {
  const item = d.byId.items.get(itemId);
  if (!item || eggItem(d, item.farm_id)?.id !== itemId) return [];
  // The egg withdrawals of each batch (few), read once.
  const held = new Map();
  for (const e of d.rows.livestock_events) if (e.egg_withdrawal_until && e.batch_id && e.farm_id === item.farm_id) held.set(e.batch_id, [...(held.get(e.batch_id) || []), e]);
  const withheld = (c) => (held.get(c.batch_id) || []).some((e) => (!e.date || e.date <= c.date) && e.egg_withdrawal_until >= c.date);
  return (d.rows.egg_collections || [])
    .filter((c) => c.farm_id === item.farm_id && !withheld(c))
    .map((c) => ({ ...c, type: 'collection', source: 'egg_collections', quantity: (c.eggs_collected - (c.eggs_broken || 0)) / EGGS_PER_TRAY, unit_id: item.usual_unit_id || null }));
}
// Eggs set to hatch that were taken from the eggs product leave its stock.
function broodsOutOf(d, itemId) {
  const item = d.byId.items.get(itemId);
  if (!item || eggItem(d, item.farm_id)?.id !== itemId) return [];
  return (d.rows.broods || [])
    .filter((b) => b.farm_id === item.farm_id && b.from_egg_stock)
    .map((b) => ({ ...b, date: b.set_date, type: 'brood', source: 'broods', quantity: b.eggs_set / EGGS_PER_TRAY, unit_id: item.usual_unit_id || null }));
}

// ---------- products sold in town ----------

// Days a trip may stay open (nothing recorded back) before the owner is reminded.
export const TRIP_OPEN_DAYS = 7;
export const tripsOf = (d, itemId) => (d.rows.town_trips || []).filter((x) => x.item_id === itemId);
export const tripSales = (d, trip) => (d.rows.sales || []).filter((x) => x.trip_id === trip.id);

// What became of a trip, in its unit: sold (its sales), broken, returned, and missing
// (what is none of them; only once it is back). `amount` is the money of its sales.
export function tripBalance(d, trip) {
  const item = d.byId.items.get(trip.item_id);
  const su = stockUnit(d, item);
  const inTripUnit = (q, unitId) => {
    if ((unitId || null) === (trip.unit_id || null)) return q;
    const kg = toKg(d, unitId, q);
    const per = kgPerUnit(d, trip.unit_id);
    return kg !== null && per ? kg / per : q;
  };
  const sales = tripSales(d, trip);
  const sold = round(sales.reduce((n, x) => n + inTripUnit(x.quantity, x.unit_id), 0));
  const amount = sales.reduce((n, x) => n + Math.round((x.quantity || 0) * (x.unit_price || 0)), 0);
  const broken = trip.broken || 0;
  const returned = trip.returned || 0;
  const back = !!trip.back_date;
  const left = round(trip.quantity - sold - broken - returned);
  const missing = back && left > 0 ? left : 0;
  // Its transport, and what it brought against selling the same at the farm: the farm's
  // price is the average of its sales at the farm over the 90 days before the trip (same
  // product and unit), or the product's usual price. What broke or went missing would
  // have been sold at the farm too.
  const costs = [...(d.rows.cash_entries || []).filter((x) => x.trip_id === trip.id && x.direction === 'out'), ...(d.rows.owner_expenses || []).filter((x) => x.trip_id === trip.id)];
  const transport = costs.reduce((n, x) => n + x.amount, 0);
  const since = addDays(trip.date, -90);
  const atFarm = (d.rows.sales || []).filter((x) => x.item_id === trip.item_id && !x.trip_id && !x.batch_id && !x.animal_id && (x.unit_id || null) === (trip.unit_id || null) && x.date >= since && x.date <= trip.date);
  const farmQty = atFarm.reduce((n, x) => n + x.quantity, 0);
  const farmPrice = farmQty ? atFarm.reduce((n, x) => n + x.quantity * x.unit_price, 0) / farmQty : (trip.unit_id || null) === (item?.usual_unit_id || null) ? item?.reference_price ?? null : null;
  const farmValue = farmPrice === null ? null : Math.round((sold + broken + missing) * farmPrice);
  const net = amount - transport;
  return {
    out: trip.quantity, sold, broken, returned, amount, sales, back, left, missing, oversold: left < 0 ? -left : 0, unit: su,
    costs, transport, net, farmPrice: farmPrice === null ? null : Math.round(farmPrice), farmValue, gain: farmValue === null ? null : net - farmValue,
  };
}

// The trips the owner must look at: back with something missing (for 30 days), or
// still open after TRIP_OPEN_DAYS days.
export function tripAlerts(d, farmId, day) {
  const out = [];
  for (const trip of (d.rows.town_trips || []).filter((x) => x.farm_id === farmId && x.date <= day)) {
    const b = tripBalance(d, trip);
    if (b.back && b.missing > 0 && trip.back_date > addDays(day, -30)) out.push({ trip, kind: 'missing', balance: b });
    else if (!b.back && trip.date <= addDays(day, -TRIP_OPEN_DAYS)) out.push({ trip, kind: 'open', balance: b });
  }
  return out;
}

export const movementsOf = (d, itemId) =>
  [
    ...d.rows.stock_movements.filter((m) => m.item_id === itemId),
    ...(d.rows.harvests || []).filter((h) => h.item_id === itemId).map((h) => ({ ...h, type: 'harvest', source: 'harvests' })),
    ...collectionsInto(d, itemId),
    ...broodsOutOf(d, itemId),
    // Animals sold leave the herd (headcount), not the stock; what is sold in town left
    // the stock with its trip.
    ...(d.rows.sales || []).filter((x) => x.item_id === itemId && !x.batch_id && !x.animal_id && !(x.trip_id && d.byId.town_trips?.get(x.trip_id))).map((x) => ({ ...x, type: 'sale', source: 'sales' })),
    ...tripsOf(d, itemId).flatMap((x) => [
      { ...x, type: 'trip', source: 'town_trips' },
      ...(x.returned ? [{ ...x, date: x.back_date, type: 'trip_return', source: 'town_trips', quantity: x.returned }] : []),
    ]),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));

// The level of an item on `day` (or today), in its stock unit, with the counts and how
// far each was from the computed level. Movements in a unit that can't be converted are
// left out and counted in `skipped`.
// The stock is also kept as lots, oldest first: { store, date, qty } (store: the plot
// of kind 'store' it is in, null when none was said). What leaves a store comes out of
// its oldest lots; what leaves without a store, out of the oldest lots anywhere. A
// transfer moves lots (with their date) to another store; a count of one store only
// corrects that store.
export function stockLevel(d, item, day = null) {
  const su = stockUnit(d, item);
  let level = 0;
  let skipped = 0;
  const counts = [];
  const lots = [];
  const inStore = (store) => lots.filter((l) => l.store === store).reduce((n, l) => n + l.qty, 0);
  // Takes q out of a store's (or any store's) oldest lots; returns the pieces taken.
  const take = (store, q, date) => {
    const out = [];
    let left = q;
    for (const l of lots) {
      if (left <= 1e-9) break;
      if ((store !== undefined && l.store !== store) || l.qty <= 0) continue;
      const n = Math.min(l.qty, left);
      l.qty -= n;
      left -= n;
      out.push({ date: l.date, qty: n });
    }
    if (left > 1e-9) {
      lots.push({ store: store ?? null, date, qty: -left });
      out.push({ date, qty: left });
    }
    return out;
  };
  for (const m of movementsOf(d, item.id)) {
    if (day && m.date > day) break;
    const q = inStockUnit(d, su, m);
    if (q === null) {
      skipped++;
      continue;
    }
    const store = m.store_id || null;
    if (ADD.includes(m.type)) {
      level += q;
      lots.push({ store, date: m.date, qty: q });
    } else if (REMOVE.includes(m.type)) {
      level -= q;
      take(m.store_id ? store : undefined, q, m.date);
    } else if (m.type === 'transfer') {
      for (const p of take(store, q, m.date)) lots.push({ store: m.to_store_id || null, date: p.date, qty: p.qty });
      lots.sort((a, b) => a.date.localeCompare(b.date));
    } else if (m.type === 'count') {
      const before = m.store_id ? inStore(store) : level;
      const gap = q - before;
      counts.push({ movement: m, store, before: round(before), counted: q, gap: round(gap), pct: before > 0 ? Math.round((gap / before) * 100) : null, alert: before > 0 ? Math.abs(gap / before) > COUNT_GAP : q > 0 && gap !== 0 });
      if (gap < 0) take(m.store_id ? store : undefined, -gap, m.date);
      else if (gap > 0) lots.push({ store, date: m.date, qty: gap });
      level += gap;
    }
  }
  const usual = su.kg && su.perUsual ? round(level / su.perUsual) : round(level);
  const low = item.stock_alert_threshold != null && usual <= item.stock_alert_threshold;
  const live = lots.filter((l) => Math.abs(l.qty) > 1e-6).map((l) => ({ ...l, qty: round(l.qty) }));
  const stores = new Map();
  for (const l of live) stores.set(l.store, round((stores.get(l.store) || 0) + l.qty));
  return { level: round(level), unit: su, usual, low, counts, skipped, lots: live, stores };
}

// Average cost of one stock unit (kg or usual unit), from the entries with a cost;
// otherwise the item's reference price. null when nothing is known.
export function averageCost(d, item, seen = new Set()) {
  const su = stockUnit(d, item);
  seen = new Set(seen).add(item.id);
  let qty = 0;
  let cost = 0;
  for (const m of movementsOf(d, item.id)) {
    if (!ADD.includes(m.type)) continue;
    // Feed made on the farm costs what went into it, at today's average prices: right on
    // every phone, even when the manager saved it without seeing the owner's prices.
    const c = m.feed_batch_id ? madeCost(d, m.feed_batch_id, seen) ?? m.total_cost : m.total_cost;
    if (!c) continue;
    const q = inStockUnit(d, su, m);
    if (!q) continue;
    qty += q;
    cost += c;
  }
  if (qty > 0) return cost / qty;
  if (item.reference_price != null) return item.reference_price / (su.perUsual || 1);
  return null;
}

// ---------- feed made on the farm ----------

// What a feed made on the farm cost: its ingredients out of the stock at their average
// cost (plants of the farm put in without going through the stock are free). null when
// nothing in it has a known price.
export function madeCost(d, madeId, seen = new Set()) {
  let cost = 0;
  let known = false;
  for (const m of d.rows.stock_movements) {
    if (m.feed_batch_id !== madeId || m.type !== 'exit') continue;
    const item = d.byId.items.get(m.item_id);
    if (!item || seen.has(item.id)) continue;
    const per = averageCost(d, item, seen);
    const q = inStockUnit(d, stockUnit(d, item), m);
    if (per === null || q === null) continue;
    cost += q * per;
    known = true;
  }
  return known ? Math.round(cost) : null;
}

// What making `kg` of feed with a formula takes out of stock: one line per ingredient,
// with the item that is that ingredient on the farm (or null) and its cost.
export function formulaNeeds(d, farmId, formula, kg) {
  const lines = [];
  for (const [col, pct] of Object.entries(formula)) {
    if (!col.startsWith('pct_') || !pct) continue;
    const ingredient = col.slice(4);
    const item = d.rows.items.find((i) => i.farm_id === farmId && i.ingredient === ingredient) || null;
    const need = round((kg * pct) / 100, 1000);
    const unitCost = item ? averageCost(d, item) : null;
    const su = item ? stockUnit(d, item) : null;
    lines.push({ ingredient, item, kg: need, cost: unitCost !== null && su?.kg ? Math.round(need * unitCost) : null, available: item ? stockLevel(d, item).level : null });
  }
  return lines;
}

// ---------- feed given ----------

// Who eats from a shared feed: each batch present, and the animals followed one by one
// grouped by species (one line, shared between them). Each line lists its members
// { target, row, ration (today's kg, null without one), heads }.
export function feedGroups(d, farmId, day) {
  const lines = [];
  const ration = (target, row, heads) => rationToday(d, target, row, day, heads)?.kg || null;
  for (const b of d.rows.batches.filter((x) => x.farm_id === farmId && isActiveBatch(x)).sort((a, b) => a.code.localeCompare(b.code))) {
    const heads = headcount(d, b);
    if (heads > 0) lines.push({ key: `batches:${b.id}`, name: b.code, members: [{ target: 'batches', row: b, ration: ration('batches', b, heads), heads }] });
  }
  const bySpecies = new Map();
  for (const a of d.rows.animals.filter((x) => x.farm_id === farmId && isPresent(d, x))) {
    if (!bySpecies.has(a.species_id)) bySpecies.set(a.species_id, []);
    bySpecies.get(a.species_id).push({ target: 'animals', row: a, ration: ration('animals', a, 1), heads: 1 });
  }
  for (const [sp, members] of bySpecies)
    lines.push({ key: `species:${sp}`, name: d.byId.species.get(sp)?.name || '?', members: members.sort((x, y) => x.row.tag.localeCompare(y.row.tag)) });
  return lines;
}
// Shares `kg` between batches and animals: by today's ration when every one has a ration,
// otherwise by heads. Rounded to 10 g; the last one takes what rounding left.
export function shareFeed(members, kg) {
  const byRation = members.length > 0 && members.every((m) => m.ration > 0);
  const weights = members.map((m) => (byRation ? m.ration : m.heads));
  const total = weights.reduce((n, w) => n + w, 0);
  let left = Math.round(kg * 100);
  return members.map((m, i) => {
    const part = i === members.length - 1 ? left : Math.round((Math.round(kg * 100) * weights[i]) / total);
    left -= part;
    return { ...m, kg: part / 100 };
  });
}

export const isFeed = (item) => item?.type === 'feed';
// Feed exits towards a batch or an animal: the ones the control is about.
export const feedExits = (d, farmId) =>
  d.rows.stock_movements.filter((m) => m.farm_id === farmId && m.type === 'exit' && (m.batch_id || m.animal_id) && isFeed(d.byId.items.get(m.item_id)));
// The photos of a feed exit; feed given to several batches at once shares the photos
// taken once (on any exit of its group).
export function photosOf(d, movementId) {
  const g = d.byId.stock_movements?.get(movementId)?.group_id;
  const ids = g ? new Set(d.rows.stock_movements.filter((m) => m.group_id === g).map((m) => m.id)) : new Set([movementId]);
  ids.add(movementId);
  return d.rows.attachments.filter((a) => a.parent_table === 'stock_movements' && ids.has(a.parent_id));
}
// The exits of feed given at once to several batches and animals.
export const groupOf = (d, m) => (m?.group_id ? d.rows.stock_movements.filter((x) => x.group_id === m.group_id) : []);

// The feed of the day for every batch and animal present on a farm, and what was given
// to each today: { target, row, ration, given (kg) }.
export function feedingToday(d, farmId, day) {
  const out = [];
  const given = (field, id) =>
    d.rows.stock_movements
      .filter((m) => m[field] === id && m.type === 'exit' && m.date === day && isFeed(d.byId.items.get(m.item_id)))
      .reduce((s, m) => s + (toKg(d, m.unit_id, m.quantity) || 0), 0);
  for (const b of d.rows.batches.filter((x) => x.farm_id === farmId && isActiveBatch(x))) {
    const heads = headcount(d, b);
    if (heads <= 0) continue;
    const ration = rationToday(d, 'batches', b, day, heads);
    if (ration) out.push({ target: 'batches', row: b, ration, given: round(given('batch_id', b.id)) });
  }
  for (const a of d.rows.animals.filter((x) => x.farm_id === farmId && isPresent(d, x))) {
    const ration = rationToday(d, 'animals', a, day, 1);
    if (ration) out.push({ target: 'animals', row: a, ration, given: round(given('animal_id', a.id)) });
  }
  return out;
}

// The week's feed against the ration: for the 7 days ending `to`, the kilos planned
// (ration of each day × heads that day) and the kilos given. Batches are compared one
// by one. Animals followed one by one are often fed together, so they are compared per
// species: everything planned for the species against everything given to its animals.
// [{ target: 'batches', row, planned, given, pct } | { target: 'species', row: species, count, planned, given, pct }]
export function rationWeek(d, farmId, to, days = 7) {
  const from = addDays(to, -(days - 1));
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  const givenTo = (field, ids) =>
    d.rows.stock_movements
      .filter((m) => ids.has(m[field]) && m.type === 'exit' && m.date >= from && m.date <= to && isFeed(d.byId.items.get(m.item_id)))
      .reduce((s, m) => s + (toKg(d, m.unit_id, m.quantity) || 0), 0);
  const line = (o) => ({ ...o, planned: round(o.planned, 10), given: round(o.given, 10), pct: o.planned ? Math.round(((o.given - o.planned) / o.planned) * 100) : null });
  // Days before a batch or an animal was recorded in the app say nothing: its feed was
  // not recorded either (a farm starting with the app, an animal bought).
  const recorded = (row) => (row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : '0000-00-00');
  const out = [];
  for (const b of d.rows.batches.filter((x) => x.farm_id === farmId && isActiveBatch(x))) {
    let planned = 0;
    for (const day of dates) {
      if (day < recorded(b)) continue;
      const heads = headcountOn(d, b, day);
      if (heads <= 0) continue;
      planned += rationToday(d, 'batches', b, day, heads)?.kg || 0;
    }
    if (planned > 0) out.push(line({ target: 'batches', row: b, planned, given: givenTo('batch_id', new Set([b.id])) }));
  }
  const bySpecies = new Map();
  for (const a of d.rows.animals.filter((x) => x.farm_id === farmId && isPresent(d, x))) {
    let planned = 0;
    for (const day of dates) if (day >= recorded(a)) planned += rationToday(d, 'animals', a, day, 1)?.kg || 0;
    const sp = bySpecies.get(a.species_id) || { ids: new Set(), planned: 0 };
    sp.ids.add(a.id);
    sp.planned += planned;
    bySpecies.set(a.species_id, sp);
  }
  for (const [speciesId, sp] of bySpecies) {
    const species = d.byId.species.get(speciesId);
    if (species && sp.planned > 0) out.push(line({ target: 'species', row: species, count: sp.ids.size, planned: sp.planned, given: givenTo('animal_id', sp.ids) }));
  }
  return out;
}

// The lines of rationWeek where the feed given is too far from the ration.
export const rationGaps = (d, farmId, to, days = 7) =>
  rationWeek(d, farmId, to, days)
    .filter((r) => r.planned >= RATION_MIN_KG && Math.abs(r.pct) > RATION_GAP)
    .map((r) => ({ ...r, code: r.pct < 0 ? 'ration_low' : 'ration_high', date: to, from: addDays(to, -(days - 1)) }));

// ---------- numbered bags ----------

export const bagsOf = (d, farmId) => d.rows.feed_bags.filter((b) => b.farm_id === farmId).sort((a, b) => a.bag_number - b.bag_number);
export const nextBagNumber = (d, farmId) => Math.max(0, ...d.rows.feed_bags.filter((b) => b.farm_id === farmId).map((b) => b.bag_number)) + 1;

// What happened to one bag: when it was opened (first exit with its number), kg taken
// out, kg left, and what is wrong (missing, more taken out than it held, returned empty
// while the exits don't add up to its weight, or exits of another feed).
export function bagState(d, bag) {
  const exits = d.rows.stock_movements
    .filter((m) => m.farm_id === bag.farm_id && m.type === 'exit' && m.bag_number === bag.bag_number)
    .sort((a, b) => a.date.localeCompare(b.date));
  const taken = round(exits.reduce((s, m) => s + (toKg(d, m.unit_id, m.quantity) || 0), 0));
  const left = round(bag.weight_kg - taken);
  const problems = [];
  if (bag.state === 'missing') problems.push('bag_missing');
  if (left < -BAG_SLACK_KG) problems.push('bag_over');
  if (bag.state === 'empty_returned' && left > BAG_SLACK_KG) problems.push('bag_empty_unexplained');
  if (bag.state === 'full' && taken > 0) problems.push('bag_full_used');
  if (exits.some((m) => m.item_id !== bag.feed_id)) problems.push('bag_other_feed');
  return { exits, openedOn: exits[0]?.date || null, taken, left, problems };
}

// Bags the manager may take feed from: handed over in the last 14 days with feed left.
export function openBags(d, farmId, day, feedId = null) {
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
  return bagsOf(d, farmId).filter((b) => b.handover_date >= from && b.handover_date <= day && (!feedId || b.feed_id === feedId) && bagState(d, b).left > 0.05);
}

// Saturday handover: 7 days of the feed of the day of the batches and animals present,
// per feed, rounded up to whole bags.
export function handoverPlan(d, farmId, day, days = 7) {
  const per = new Map();
  for (const f of feedingToday(d, farmId, day)) {
    if (!f.ration.feedId) continue;
    per.set(f.ration.feedId, (per.get(f.ration.feedId) || 0) + f.ration.kg * days);
  }
  return [...per].map(([feedId, kg]) => ({ feedId, kg: round(kg, 10), bags: Math.ceil(kg / BAG_KG - 1e-9) }));
}

// ---------- losses, late entries and counts ----------

// The products watched closely: feed and the farm's eggs.
export const isWatched = (d, item) => !!item && (isFeed(item) || eggItem(d, item.farm_id)?.id === item.id);
// A way out of the stock that goes through no numbered bag and no batch: a loss,
// something consumed or given, or feed or eggs going out with no batch or animal. The
// phone asks the manager for a photo and a reason; the owner sees every one.
export const SIDE_TYPES = ['loss', 'consumed_or_given'];
export function isSideExit(d, m) {
  const item = d.byId.items.get(m.item_id);
  if (!isWatched(d, item)) return false;
  if (SIDE_TYPES.includes(m.type)) return true;
  return m.type === 'exit' && !m.batch_id && !m.animal_id && !m.feed_batch_id;
}

// An entry recorded more than this many days after its date is shown to the owner
// (a death or a loss written a week later). A phone left without network for days
// also sends its entries late: the owner then sees why.
export const LATE_ENTRY_DAYS = 3;
const createdDay = (r) => (r.created_at ? new Date(r.created_at).toISOString().slice(0, 10) : null); // Lomé is UTC
const LATE_EVENTS = ['death', 'culling', 'consumed_or_given', 'headcount'];
export function lateEntries(d, farmId, since) {
  const out = [];
  const check = (table, r) => {
    if (r.farm_id !== farmId || r.date < since || !byManager(d, r)) return;
    const made = createdDay(r);
    const late = made ? daysBetween(r.date, made) : 0;
    if (late > LATE_ENTRY_DAYS) out.push({ code: 'late_entry', date: made, table, row: r, late });
  };
  for (const e of d.rows.livestock_events) if (LATE_EVENTS.includes(e.type)) check('livestock_events', e);
  for (const m of d.rows.stock_movements) if (m.type !== 'opening_inventory' && isWatched(d, d.byId.items.get(m.item_id))) check('stock_movements', m);
  for (const c of d.rows.egg_collections || []) check('egg_collections', c);
  // Workers' days written long after: days that may never have been worked.
  for (const a of d.rows.attendance || []) check('attendance', a);
  return out;
}

// Feed and eggs should be counted at least this often (days).
export const COUNT_EVERY_DAYS = 7;
// Counts that are due on `day`: feed and eggs in stock not counted for a week, batches
// whose heads were not counted for a month.
export function countsDue(d, farmId, day) {
  const out = [];
  for (const item of d.rows.items.filter((i) => i.farm_id === farmId && isWatched(d, i))) {
    const moves = movementsOf(d, item.id).filter((m) => m.date <= day);
    if (!moves.length || stockLevel(d, item, day).level <= 0) continue;
    const counts = moves.filter((m) => m.type === 'count');
    const from = counts.length ? counts[counts.length - 1].date : moves[0].date;
    if (daysBetween(from, day) > COUNT_EVERY_DAYS) out.push({ code: 'count_due', date: day, item, last: counts.length ? from : null });
  }
  for (const b of d.rows.batches.filter((x) => x.farm_id === farmId && isActiveBatch(x))) {
    if (headcount(d, b) <= 0) continue;
    const last = lastHeadcount(d, b);
    const from = last ? last.date : b.arrival_date;
    if (from && daysBetween(from, day) > HEADCOUNT_EVERY_DAYS) out.push({ code: 'headcount_due', date: day, row: b, target: 'batches', last: last?.date || null });
  }
  return out;
}

// ---------- the owner's feed control ----------

// Everything that needs the owner's eye on a farm, newest first: missing or
// inconsistent bags, feed exits without a bag number or without their two photos,
// bag numbers that were never handed over, count gaps above 5 %, and control weighings
// more than 15 % away from the manager's weighing. `since` limits it to recent rows.
// With `day`, the feed given in the 7 days before it (today is not over) is compared
// with the ration too.
export function feedControl(d, farmId, since = '0000-00-00', day = null) {
  const out = day ? rationGaps(d, farmId, addDays(day, -1)) : [];
  const bags = new Map(bagsOf(d, farmId).map((b) => [b.bag_number, b]));
  for (const m of feedExits(d, farmId)) {
    if (m.date < since) continue;
    if (!m.bag_number) out.push({ code: 'exit_no_bag', date: m.date, movement: m });
    else if (!bags.has(m.bag_number)) out.push({ code: 'exit_unknown_bag', date: m.date, movement: m, bag: m.bag_number });
    const kinds = new Set(photosOf(d, m.id).map((a) => a.kind || 'other'));
    if (!kinds.has('scale') || !kinds.has('feeders')) out.push({ code: 'exit_no_photo', date: m.date, movement: m });
  }
  for (const b of bags.values()) {
    const st = bagState(d, b);
    if (b.handover_date < since && !(b.check_date >= since)) continue;
    for (const p of st.problems) out.push({ code: p, date: b.check_date || b.handover_date, bag: b.bag_number, row: b, left: st.left, taken: st.taken });
  }
  for (const item of d.rows.items.filter((i) => i.farm_id === farmId))
    for (const c of stockLevel(d, item).counts)
      if (c.alert && c.movement.date >= since) out.push({ code: 'count_gap', date: c.movement.date, item, count: c });
  for (const c of d.rows.control_weighings || []) {
    if (c.farm_id !== farmId || c.date < since) continue;
    const target = c.batch_id ? 'batches' : 'animals';
    const row = d.byId[target].get(c.batch_id || c.animal_id);
    if (!row) continue;
    const cmp = compareControl(d, target, row, c);
    if (cmp.gapManager !== null && Math.abs(cmp.gapManager) > WEIGHING_GAP) out.push({ code: 'weighing_gap', date: c.date, control: c, target, row, gap: cmp.gapManager });
  }
  // The manager's weighings against the weight read on the photos of the scale.
  out.push(...scaleChecks(d, farmId, since, day || '9999-12-31'));
  // The manager's weighings far under the expected weight that he has not explained.
  for (const a of lowWeighings(d, farmId, since, day || '9999-12-31')) if (!a.cause) out.push({ ...a, code: 'growth_no_cause' });
  // Losses and other ways out of the feed and eggs, with what is missing (photo, reason).
  for (const m of d.rows.stock_movements) {
    if (m.farm_id !== farmId || m.date < since || !isSideExit(d, m)) continue;
    out.push({ code: 'side_exit', date: m.date, movement: m, noPhoto: !photosOf(d, m.id).length, noNote: !String(m.note || '').trim() });
  }
  // Animals sold while a medicine's withdrawal period was running (a sale noted on a
  // phone that did not have the care yet, or written by the owner).
  for (const x of d.rows.sales || []) {
    if (x.farm_id !== farmId || x.date < since || !(x.batch_id || x.animal_id)) continue;
    const target = x.batch_id ? 'batches' : 'animals';
    const row = d.byId[target]?.get(x.batch_id || x.animal_id);
    const until = row && withdrawalUntil(d, target, row, x.date);
    if (until) out.push({ code: 'sold_in_withdrawal', date: x.date, sale: x, target, row, until });
  }
  // Many broken eggs in a collection without the photo of them.
  for (const c of d.rows.egg_collections || []) {
    if (c.farm_id !== farmId || c.date < since || !brokenNeedsPhoto(c) || !byManager(d, c)) continue;
    if (!d.rows.attachments.some((a) => a.parent_table === 'egg_collections' && a.parent_id === c.id)) out.push({ code: 'broken_no_photo', date: c.date, collection: c, row: d.byId.batches.get(c.batch_id), target: 'batches' });
  }
  // Head counts of batches far from the heads computed.
  for (const e of d.rows.livestock_events) {
    if (e.farm_id !== farmId || e.type !== 'headcount' || !e.batch_id || e.date < since) continue;
    const b = d.byId.batches.get(e.batch_id);
    if (!b) continue;
    const g = headcountGap(d, b, e);
    if (g.alert) out.push({ code: 'headcount_gap', date: e.date, event: e, row: b, target: 'batches', ...g });
  }
  out.push(...lateEntries(d, farmId, since));
  if (day) out.push(...countsDue(d, farmId, day));
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
