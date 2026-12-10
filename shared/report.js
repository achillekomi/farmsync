// The owner's dashboard and the Sunday report, shared by the phone (dashboard, preview,
// "Share on WhatsApp") and the Worker (the e-mail every Sunday at 19:00). Pure functions
// over plain rows; texts come from a `t(key, vars)` given by the caller, and numbers are
// formatted here (French style), so the phone and the e-mail always say the same thing.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { addDays, daysBetween, headcount, housingOf, isActiveBatch, isPresent, careDue, birthsToRegister, deathsSince, rationToday, ageOn, expectedWeight, eventsOf, headcountOn, growthCheck, caresDoneLate, caresWithoutPhoto, layingCheck, broodState, mortalityCheck, animalStatus, deathsWithoutPhoto, brokenCheck, entryChecks } from './livestock.js';
import { stockLevel, averageCost, stockUnit, inStockUnit, toKg, feedControl, isFeed, kgPerUnit, eggItem, tripAlerts, LATE_ENTRY_DAYS } from './stock.js';
import { saleAmount, animalPurchases, receivables, balances, managerCash, supplierDebt, chargeState, investmentShare, OUTSIDE_CASH, headsSold, ownerAdvances, dueDates } from './money.js';
import { cycleState, rainBetween, fuelStock, pumpings, fuelControl, labourByActivity, workerState } from './fieldwork.js';
import { weatherAlerts, weatherText } from './weather.js';
import { vetUses, visitSpecies, otherPayments, vetDoubles, visitsWithoutPhoto, doseChecks, expiryAlerts, expiredUses } from './vet.js';
import { wateringAfterRain } from './crop-advice.js';
import { overCapacity, housingReport, siteShares } from './sites.js';
import { lowPrice } from './prices.js';
import { machineAlerts } from './machines.js';
import { staffChecks, rollCallDays } from './worktasks.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const round = (n, p = 100) => Math.round(n * p) / p;

// ---------- formats (French style, also used in English: the farm is in Togo) ----------

const group3 = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
export function fmtNumber(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '';
  const v = round(Number(n));
  const [i, dec] = String(Math.abs(v)).split('.');
  return `${v < 0 ? '-' : ''}${group3(i)}${dec ? `,${dec}` : ''}`;
}
export const fmtMoney = (n) => `${fmtNumber(Math.round(n || 0))} F`;
export const fmtDate = (s) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('/') : '');

// ---------- activities and margins ----------

// An activity is a species, a crop, or the farm as a whole.
export const activityKey = (row) => (row?.species_id ? `species:${row.species_id}` : row?.crop_id ? `crop:${row.crop_id}` : 'general');
export function activityName(d, key, t) {
  if (key === 'general') return t('report.general');
  const [kind, id] = key.split(':');
  return (kind === 'species' ? d.byId.species : d.byId.crops)?.get(id)?.name || '?';
}
// Categories that are not costs of an activity: money moved between accounts, the owner
// putting money in or taking it out, and feed (counted when it is given, at its cost).
export const NOT_A_COST = /transfert|transfer|apport|retrait|contribution|withdrawal/i;
const FEED_CATEGORY = /aliment|feed/i;

// Stock bought for these is a cost when it is used (feed given, care given), not when bought.
const COSTED_ON_USE = ['feed', 'feed_ingredient', 'vet_product'];

const targetOf = (d, row) => (row.batch_id ? d.byId.batches?.get(row.batch_id) : row.animal_id ? d.byId.animals?.get(row.animal_id) : null);

// The activity a sale belongs to: the species of its batch or animal, the species of the
// same name as an animal product, else the crop that produced the item, else the farm.
export function saleActivity(d, s) {
  const target = targetOf(d, s);
  if (target) return `species:${target.species_id}`;
  const item = d.byId.items?.get(s.item_id);
  if (item?.type === 'animal') {
    const sp = (d.rows.species || []).find((x) => x.farm_id === s.farm_id && x.name === item.name);
    if (sp) return `species:${sp.id}`;
  }
  const h = (d.rows.harvests || []).find((x) => x.item_id === s.item_id);
  const cycle = h && d.byId.crop_cycles?.get(h.cycle_id);
  return cycle ? `crop:${cycle.crop_id}` : 'general';
}

// Income, costs and margin of every activity from the start until `day`. Costs: money
// spent for the activity, animals bought, care paid on events, the vet's visits, feed and
// health products given (at their average cost), other stock bought, days of work,
// its share of the pumping fuel, fixed charges due and the investments' share so far.
// What is for no activity in particular is the "whole farm" line.
export function margins(d, farm, day) {
  const out = new Map();
  const get = (key) => {
    if (!out.has(key)) out.set(key, { key, income: 0, spent: 0, purchase: 0, care: 0, feed: 0, labour: 0, water: 0, fixed: 0, investment: 0 });
    return out.get(key);
  };
  const upTo = (r) => !r.date || r.date <= day;
  for (const s of rowsOf(d, 'sales', farm.id).filter(upTo)) get(saleActivity(d, s)).income += saleAmount(s);
  for (const c of [...rowsOf(d, 'cash_entries', farm.id), ...rowsOf(d, 'owner_expenses', farm.id)].filter(upTo)) {
    if (c.direction === 'in' || c.fixed_charge_id) continue; // a fixed charge counts once, as due
    const cat = d.byId.categories?.get(c.category_id)?.name || '';
    if (NOT_A_COST.test(cat) || FEED_CATEGORY.test(cat)) continue;
    const target = targetOf(d, c);
    get(target ? `species:${target.species_id}` : activityKey(c)).spent += c.amount;
  }
  for (const p of animalPurchases(d, farm.id)) if (!p.date || p.date <= day) get(`species:${p.species_id}`).purchase += p.amount;
  // Care paid (cost written on an event) and heads added to a batch later.
  for (const e of rowsOf(d, 'livestock_events', farm.id).filter(upTo)) {
    if (!e.cost) continue;
    const target = targetOf(d, e);
    if (target) get(`species:${target.species_id}`)[e.type === 'purchase' ? 'purchase' : 'care'] += e.cost;
  }
  // Health products given (at their average price) and the vet's fees.
  for (const u of vetUses(d, farm.id)) if (upTo(u.movement) && u.target) get(`species:${u.target.species_id}`).care += u.cost;
  for (const v of rowsOf(d, 'vet_visits', farm.id).filter(upTo)) {
    if (!v.fee) continue;
    const sp = visitSpecies(d, v);
    if (sp) get(`species:${sp}`).care += v.fee;
    else get('general').spent += v.fee;
  }
  // Other things bought into the stock from an account (seeds, inputs…).
  for (const p of otherPayments(d, farm.id)) {
    if (p.kind !== 'stock' || !upTo(p)) continue;
    if (!COSTED_ON_USE.includes(d.byId.items?.get(p.row.item_id)?.type)) get('general').spent += p.amount;
  }
  // A machine's repairs, services and fuel: for the activity it works for, else the farm.
  for (const p of otherPayments(d, farm.id)) if (p.kind === 'machine' && upTo(p)) get(activityKey(d.byId.machines?.get(p.row.machine_id))).spent += p.amount;
  const costs = new Map();
  for (const m of rowsOf(d, 'stock_movements', farm.id).filter(upTo)) {
    if (m.type !== 'exit' || !(m.batch_id || m.animal_id)) continue;
    const item = d.byId.items?.get(m.item_id);
    if (!isFeed(item)) continue;
    if (!costs.has(item.id)) costs.set(item.id, averageCost(d, item));
    const per = costs.get(item.id);
    const kg = toKg(d, m.unit_id, m.quantity);
    const target = targetOf(d, m);
    if (per !== null && kg !== null && target) get(`species:${target.species_id}`).feed += Math.round((kgPerUnit(d, item.usual_unit_id) ? kg : m.quantity) * per);
  }
  for (const [key, v] of labourByActivity(d, farm.id, '0000-00-00', day)) get(key).labour += v.cost;
  for (const c of rowsOf(d, 'fixed_charges', farm.id)) get(activityKey(c)).fixed += chargeState(d, c, day).dueTotal;
  for (const i of rowsOf(d, 'investments', farm.id)) get(activityKey(i)).investment += investmentShare(i, day).already;
  // Pumping fuel: the livestock share by the water each species needs, the rest equally
  // between the irrigated crops growing; nobody to share it with → the whole farm.
  const fuel = pumpings(d, farm).filter((p) => p.row.date <= day && p.cost).reduce((n, p) => n + p.cost, 0);
  if (fuel) {
    const share = farm.livestock_water_share ?? 0.85;
    const need = new Map();
    for (const b of rowsOf(d, 'batches', farm.id).filter(isActiveBatch)) need.set(b.species_id, (need.get(b.species_id) || 0) + headcount(d, b));
    for (const a of rowsOf(d, 'animals', farm.id).filter((x) => isPresent(d, x))) need.set(a.species_id, (need.get(a.species_id) || 0) + 1);
    const litres = [...need].map(([sp, heads]) => [sp, heads * (d.byId.species?.get(sp)?.water_l_per_head ?? 1)]).filter(([, l]) => l > 0);
    const total = litres.reduce((n, [, l]) => n + l, 0);
    const crops = [...new Set(rowsOf(d, 'crop_cycles', farm.id).filter((c) => c.status === 'in_progress' && d.byId.crops?.get(c.crop_id)?.irrigated).map((c) => c.crop_id))];
    const forAnimals = total ? Math.round(fuel * (crops.length ? share : 1)) : 0;
    for (const [sp, l] of litres) get(`species:${sp}`).water += Math.round((forAnimals * l) / total);
    const rest = fuel - forAnimals;
    if (crops.length) for (const c of crops) get(`crop:${c}`).water += Math.round(rest / crops.length);
    else if (rest) get('general').water += rest;
  }
  return [...out.values()]
    .map((a) => ({ ...a, costs: a.spent + a.purchase + a.care + a.feed + a.labour + a.water + a.fixed + a.investment }))
    .map((a) => ({ ...a, margin: a.income - a.costs }))
    .sort((a, b) => (a.key === 'general') - (b.key === 'general') || b.income - a.income);
}

// ---------- livestock ----------

// What a batch or an animal has cost and brought in so far: its purchase (with heads
// bought later), the feed given at its average cost, the care (cost on its events, health
// products given at their average cost, the vet's visits), the cash book's expenses for
// it, its sales, and the result. The shared costs (water, fixed charges, investments) stay in
// the species' margin. Cost per head over every head it ever had.
export function recordMoney(d, target, row, day) {
  const key = target === 'batches' ? 'batch_id' : 'animal_id';
  let feed = 0;
  for (const m of rowsOf(d, 'stock_movements', row.farm_id)) {
    if (m[key] !== row.id || m.type !== 'exit' || m.date > day) continue;
    const item = d.byId.items?.get(m.item_id);
    if (!isFeed(item)) continue;
    const per = averageCost(d, item);
    const kg = toKg(d, m.unit_id, m.quantity);
    if (per !== null && kg !== null) feed += (kgPerUnit(d, item.usual_unit_id) ? kg : m.quantity) * per;
  }
  const events = eventsOf(d, target, row.id).filter((e) => e.date <= day);
  const boughtLater = events.filter((e) => e.type === 'purchase').reduce((n, e) => n + (e.cost || 0), 0);
  const bought = target === 'batches' ? row.purchase_cost || 0 : row.origin === 'bought' && (!row.purchase_date || row.purchase_date <= day) ? row.purchase_cost || 0 : 0;
  const purchase = (target === 'batches' && row.arrival_date > day ? 0 : bought) + boughtLater;
  const care =
    events.filter((e) => e.type !== 'purchase').reduce((n, e) => n + (e.cost || 0), 0) +
    vetUses(d, row.farm_id).filter((u) => u.movement[key] === row.id && u.movement.date <= day).reduce((n, u) => n + u.cost, 0) +
    rowsOf(d, 'vet_visits', row.farm_id).filter((v) => v[key] === row.id && v.date <= day).reduce((n, v) => n + (v.fee || 0), 0);
  const other = rowsOf(d, 'cash_entries', row.farm_id)
    .filter((c) => c[key] === row.id && c.direction === 'out' && c.date <= day && !c.fixed_charge_id)
    .filter((c) => !NOT_A_COST.test(d.byId.categories?.get(c.category_id)?.name || '') && !FEED_CATEGORY.test(d.byId.categories?.get(c.category_id)?.name || ''))
    .reduce((n, c) => n + c.amount, 0);
  const sales = rowsOf(d, 'sales', row.farm_id).filter((s) => s[key] === row.id && s.date <= day);
  const sold = sales.reduce((n, s) => n + saleAmount(s), 0);
  const cost = purchase + Math.round(feed) + care + other;
  const heads = target === 'batches' ? row.initial_headcount + events.filter((e) => ['birth', 'purchase'].includes(e.type)).reduce((n, e) => n + (e.count || 0), 0) : 1;
  return { purchase, feed: Math.round(feed), care, other, cost, perHead: heads ? Math.round(cost / heads) : null, sold, headsSold: sales.reduce((n, s) => n + headsSold(s), 0), result: sold - cost };
}
export const batchMoney = (d, batch, day) => recordMoney(d, 'batches', batch, day);

// The staff between `from` and `to`: what it cost (days worked at each one's daily rate,
// monthly wages falling due) and what was paid to them (wages, advances, and cash paid
// against their monthly charge), and what is still owed to them on `to`. A wage paid is
// never a second cost: the cost is the work, the payment settles it.
export function staffCost(d, farmId, from, to) {
  const before = addDays(from, -1);
  const inPeriod = (r) => r.date >= from && r.date <= to;
  let days = 0;
  let daysCost = 0;
  for (const a of rowsOf(d, 'attendance', farmId).filter(inPeriod)) {
    days += a.days || 0;
    daysCost += Math.round((a.days || 0) * (d.byId.workers?.get(a.worker_id)?.daily_rate || 0));
  }
  const charges = rowsOf(d, 'fixed_charges', farmId).filter((c) => c.worker_id);
  const monthly = charges.reduce((n, c) => n + (dueDates(c, to).length - dueDates(c, before).length) * (c.amount_per_month || 0), 0);
  const ids = new Set(charges.map((c) => c.id));
  const paid =
    rowsOf(d, 'payments', farmId).filter(inPeriod).reduce((n, p) => n + p.amount, 0) +
    [...rowsOf(d, 'cash_entries', farmId), ...rowsOf(d, 'owner_expenses', farmId)]
      .filter((r) => ids.has(r.fixed_charge_id) && inPeriod(r) && (!r.direction || r.direction === 'out'))
      .reduce((n, r) => n + r.amount, 0);
  const owed = rowsOf(d, 'workers', farmId).reduce((n, w) => n + Math.max(0, workerState(d, w, to).left), 0);
  return { days, daysCost, monthly, cost: daysCost + monthly, paid, owed };
}

// Site by site, between `from` and `to`: what the batches and animals cost (purchase,
// feed, care, other spending for them) and brought in (sales), put on the site of the
// housing they were in on `to`; the staff (days worked and monthly wages due) shared
// between the sites (siteShares: the owner's parts, else the animals' needs); the
// pumping fuel of a plot watered on that plot's site, of the tanks by the animals' water.
// The manager enters nothing more. Other fixed charges and investments are not split.
// [{ site (null: no site), purchase, feed, care, other, labour, fuel, cost, sold, result }],
// main site first.
export function siteMoney(d, farmId, from, to) {
  const before = addDays(from, -1);
  const sites = rowsOf(d, 'sites', farmId);
  const out = new Map([...sites.map((s) => [s.id, { site: s }]), ['', { site: null }]]);
  for (const v of out.values()) Object.assign(v, { purchase: 0, feed: 0, care: 0, other: 0, labour: 0, fuel: 0, cost: 0, sold: 0 });
  for (const target of ['batches', 'animals'])
    for (const r of rowsOf(d, target, farmId)) {
      const a = recordMoney(d, target, r, to);
      const b = recordMoney(d, target, r, before);
      if (a.cost === b.cost && a.sold === b.sold) continue;
      const siteId = d.byId.plots?.get(housingOf(d, target, r, to))?.site_id;
      const s = out.get(out.has(siteId) ? siteId : '');
      for (const k of ['purchase', 'feed', 'care', 'other', 'cost', 'sold']) s[k] += a[k] - b[k];
    }
  const inPeriod = (date) => date >= from && date <= to;
  // The staff: days worked at their daily rate, and the monthly wages falling due.
  let labour = 0;
  for (const a of rowsOf(d, 'attendance', farmId)) if (inPeriod(a.date)) labour += Math.round((a.days || 0) * (d.byId.workers?.get(a.worker_id)?.daily_rate || 0));
  for (const c of rowsOf(d, 'fixed_charges', farmId)) if (c.worker_id) labour += (dueDates(c, to).length - dueDates(c, before).length) * (c.amount_per_month || 0);
  // The pumping fuel: a plot watered goes to its site, the tanks by the animals' water.
  const farm = d.byId.farms?.get(farmId);
  let tanksFuel = 0;
  for (const p of farm ? pumpings(d, farm) : []) {
    if (!p.cost || !inPeriod(p.row.date)) continue;
    const siteId = p.row.plot_id && d.byId.plots?.get(p.row.plot_id)?.site_id;
    if (siteId && out.has(siteId)) out.get(siteId).fuel += p.cost;
    else tanksFuel += p.cost;
  }
  const split = (amount, shares, key) => {
    if (!amount) return;
    if (!shares.size) return void (out.get('')[key] += amount);
    let left = amount;
    const ids = [...shares.keys()];
    ids.forEach((id, i) => {
      const part = i === ids.length - 1 ? left : Math.round(amount * shares.get(id));
      out.get(id)[key] += part;
      left -= part;
    });
  };
  split(labour, siteShares(d, farmId), 'labour');
  split(tanksFuel, siteShares(d, farmId, { owner: false }), 'fuel');
  for (const v of out.values()) v.cost += v.labour + v.fuel;
  const main = (x) => (x.site?.id.startsWith('site-main-') ? 1 : 0);
  return [...out.values()]
    .filter((x) => x.site || x.cost || x.sold)
    .map((x) => ({ ...x, result: x.sold - x.cost }))
    .sort((a, b) => !a.site - !b.site || main(b) - main(a) || (a.site?.name || '').localeCompare(b.site?.name || ''));
}

// "Ready to sell": the target age is reached, or keeping the animals one more day costs
// more feed than the weight they gain is worth (gain per day × price per kg live).
export function readyToSell(d, target, row, day, heads) {
  const sp = d.byId.species?.get(row.species_id);
  const age = ageOn(target, row, day);
  if (!sp || age === null) return null;
  if (sp.target_sale_age_days && age >= sp.target_sale_age_days) return { reason: 'age', age };
  const ration = rationToday(d, target, row, day, heads);
  const w0 = expectedWeight(d, row.species_id, age);
  const w1 = expectedWeight(d, row.species_id, age + 1);
  const feed = ration?.feedId ? d.byId.items?.get(ration.feedId) : null;
  const per = feed ? averageCost(d, feed) : null;
  if (!sp.sale_price_per_kg || w0 === null || w1 === null || per === null || !ration) return null;
  const gainValue = (w1 - w0) * sp.sale_price_per_kg;
  const feedCost = (ration.grams / 1000) * per;
  return feedCost > gainValue ? { reason: 'cost', age, gainValue: Math.round(gainValue), feedCost: Math.round(feedCost) } : null;
}

// The herd by group then species: heads, births, deaths and sales of the period.
export function herdSummary(d, farmId, from, to) {
  const species = rowsOf(d, 'species', farmId);
  const out = [];
  for (const sp of species) {
    const batches = rowsOf(d, 'batches', farmId).filter((b) => b.species_id === sp.id);
    const animals = rowsOf(d, 'animals', farmId).filter((a) => a.species_id === sp.id);
    const heads = batches.filter(isActiveBatch).reduce((n, b) => n + headcount(d, b), 0) + animals.filter((a) => isPresent(d, a)).length;
    const ids = new Set([...batches, ...animals].map((r) => r.id));
    const events = rowsOf(d, 'livestock_events', farmId).filter((e) => ids.has(e.batch_id || e.animal_id) && e.date >= from && e.date <= to);
    const count = (type) => events.filter((e) => e.type === type).reduce((n, e) => n + (e.count || 1), 0);
    const sold = rowsOf(d, 'sales', farmId).filter((s) => ids.has(s.batch_id || s.animal_id) && s.date >= from && s.date <= to).reduce((n, s) => n + headsSold(s), 0);
    if (!heads && !events.length && !sold) continue;
    out.push({ species: sp, group: sp.group_name, heads, births: count('birth'), deaths: count('death'), sold });
  }
  return out.sort((a, b) => a.group.localeCompare(b.group) || a.species.name.localeCompare(b.species.name));
}

// ---------- losses ----------

// Removal events, and when an animal left the herd (death, culling, consumed or given, sale).
const GONE = ['death', 'culling', 'consumed_or_given'];
function animalGoneOn(d, a) {
  const dates = [
    ...eventsOf(d, 'animals', a.id).filter((e) => GONE.includes(e.type)).map((e) => e.date),
    ...(d.rows.sales || []).filter((s) => s.animal_id === a.id).map((s) => s.date),
  ].sort();
  if (dates.length) return dates[0];
  // Taken out by the owner with no event: gone before anything we look at.
  return animalStatus(d, a) === 'present' ? null : '0000-00-00';
}
const animalSince = (a) => a.purchase_date || a.birth_date || (a.created_at ? new Date(a.created_at).toISOString().slice(0, 10) : '0000-00-00');

// What the farm lost between `from` and `to`. Per species: the dead, the mortality (the
// dead over the heads it had: those alive at the start plus those born, bought or arrived
// since), the dead by cause (null = no cause, deaths saved before it was asked), and the
// value lost: what the dead had already cost (their share of their batch's purchase, feed
// and care, or the animal's own; shared costs stay in the margins). Then the stock written
// off as lost, at its average cost. The value is already in the margins (costs with no
// sale): this only shows it apart.
// { species: [{ species, deaths, exposed, rate, value, causes: [{ name, n }] }],
//   stock: [{ item, n, value }], deaths, value }
export function lossSummary(d, farmId, from, to) {
  const before = addDays(from, -1);
  const inPeriod = (r) => r.date >= from && r.date <= to;
  const bySpecies = new Map();
  const of = (spId) => {
    if (!bySpecies.has(spId)) bySpecies.set(spId, { species: d.byId.species?.get(spId), deaths: 0, value: 0, causes: new Map() });
    return bySpecies.get(spId);
  };
  const money = new Map();
  for (const e of rowsOf(d, 'livestock_events', farmId).filter((x) => x.type === 'death' && inPeriod(x))) {
    const target = e.batch_id ? 'batches' : 'animals';
    const row = targetOf(d, e);
    if (!row) continue;
    const n = e.count || 1;
    const s = of(row.species_id);
    s.deaths += n;
    const key = `${row.id}|${e.date}`;
    if (!money.has(key)) money.set(key, recordMoney(d, target, row, e.date));
    const m = money.get(key);
    s.value += target === 'batches' ? Math.round((m.perHead || 0) * n) : m.cost;
    const cause = e.disease_id ? d.byId.diseases?.get(e.disease_id)?.name || '?' : null;
    s.causes.set(cause, (s.causes.get(cause) || 0) + n);
  }
  const species = [];
  for (const [spId, s] of bySpecies) {
    if (!s.species) continue;
    let exposed = 0;
    for (const b of rowsOf(d, 'batches', farmId).filter((x) => x.species_id === spId)) {
      if (b.arrival_date && b.arrival_date > to) continue;
      exposed += b.arrival_date && b.arrival_date >= from ? b.initial_headcount || 0 : headcountOn(d, b, before);
      exposed += eventsOf(d, 'batches', b.id).filter((e) => ['birth', 'purchase'].includes(e.type) && inPeriod(e)).reduce((n, e) => n + (e.count || 0), 0);
    }
    for (const a of rowsOf(d, 'animals', farmId).filter((x) => x.species_id === spId)) {
      const gone = animalGoneOn(d, a);
      if (animalSince(a) <= to && (!gone || gone >= from)) exposed += 1;
    }
    const causes = [...s.causes].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || (a.name === null) - (b.name === null));
    species.push({ species: s.species, deaths: s.deaths, exposed, rate: exposed ? round((s.deaths / exposed) * 100, 10) : null, value: s.value, causes });
  }
  species.sort((a, b) => b.value - a.value || b.deaths - a.deaths);
  const items = new Map();
  for (const m of rowsOf(d, 'stock_movements', farmId).filter((x) => x.type === 'loss' && inPeriod(x))) {
    const item = d.byId.items?.get(m.item_id);
    if (!item) continue;
    if (!items.has(item.id)) items.set(item.id, { item, n: 0, value: 0 });
    const it = items.get(item.id);
    const q = inStockUnit(d, stockUnit(d, item), m);
    const per = averageCost(d, item);
    it.n += 1;
    if (q !== null && per !== null) it.value += Math.round(q * per);
  }
  const stock = [...items.values()].sort((a, b) => b.value - a.value);
  return {
    species,
    stock,
    deaths: species.reduce((n, s) => n + s.deaths, 0),
    value: species.reduce((n, s) => n + s.value, 0) + stock.reduce((n, s) => n + s.value, 0),
  };
}
// "Newcastle 4, Serpent 2, sans cause 1"
export const causesText = (causes, t) => causes.map((c) => `${c.name ?? t('loss.noCause')} ${c.n}`).join(', ');
// "Poulet de chair : 6 mort(s) (1,2 %) : Newcastle 4, Serpent 2, valeur 9 000 F"
export const lossLine = (x, t) =>
  t('report.lossLine', { name: x.species.name, n: fmtNumber(x.deaths), pct: x.rate === null ? '–' : fmtNumber(x.rate), causes: causesText(x.causes, t), value: fmtMoney(x.value) });

// ---------- the alerts ----------

// Everything that needs the owner's eye, as { level, text, href } lines.
// Animal records to check, as alert lines: one line per animal, except the long lists
// (no birth date, no purchase price or date) grouped in one line each.
export function entryAlerts(d, farm, t) {
  const out = [];
  const checks = entryChecks(d, farm.id);
  const href = (a) => `#/animal/${a.id}`;
  for (const c of checks) {
    const name = c.animal.tag;
    if (c.kind === 'origin_mother') out.push({ level: 'warn', href: href(c.animal), text: t('report.a.entry.originMother', { name, mother: c.mother.tag }) });
    else if (c.kind === 'twins_origin') out.push({ level: 'warn', href: href(c.animal), text: t('report.a.entry.twinsOrigin', { name, others: c.others.map((a) => a.tag).join(', ') }) });
    else if (c.kind === 'before_mother') out.push({ level: 'warn', href: href(c.animal), text: t('report.a.entry.beforeMother', { name, mother: c.mother.tag, date: fmtDate(c.animal.birth_date), arrived: fmtDate(c.date) }) });
    else if (c.kind === 'mother_young') out.push({ level: 'warn', href: href(c.animal), text: t('report.a.entry.motherYoung', { name, mother: c.mother.tag, age: c.age }) });
  }
  const group = (kind, key) => {
    const list = checks.filter((c) => c.kind === kind).map((c) => c.animal);
    if (list.length) out.push({ level: 'warn', href: list.length === 1 ? href(list[0]) : '#/animals', text: t(key, { n: list.length, names: list.map((a) => a.tag).join(', ') }) });
  };
  group('no_birth_date', 'report.a.entry.noBirthDate');
  group('no_purchase', 'report.a.entry.noPurchase');
  return out;
}

export function alertsOf(d, farm, day, t) {
  const out = [];
  const add = (text, href = null, level = 'bad') => out.push({ level, text, href });
  // Heavy rain, strong wind or heat forecast for today or tomorrow at the farm.
  for (const w of weatherAlerts(d, farm, day)) add(weatherText(w, t, fmtNumber, fmtDate), null, 'warn');
  const cash = managerCash(d, farm.id, day);
  if (farm.cash_alert_threshold != null && cash < farm.cash_alert_threshold) add(t('report.a.cash', { n: fmtMoney(cash), min: fmtMoney(farm.cash_alert_threshold) }), '#/money');
  for (const r of receivables(d, farm.id, day).filter((x) => x.alert)) add(t('report.a.credit', { name: r.customer.name, n: fmtMoney(r.credit) }), `#/customer/${r.customer.id}`, 'warn');
  const herd = [
    ...rowsOf(d, 'batches', farm.id).filter(isActiveBatch).map((b) => ['batches', b, b.code]),
    ...rowsOf(d, 'animals', farm.id).filter((a) => isPresent(d, a)).map((a) => ['animals', a, a.tag]),
  ];
  const toWeigh = []; // one line for all of them: a long list would hide the rest
  for (const [target, row, name] of herd) {
    const href = `#/${target === 'batches' ? 'batch' : 'animal'}/${row.id}`;
    for (const c of careDue(d, target, row, day).filter((x) => x.state === 'overdue')) add(t('report.a.care', { name, care: c.plan.intervention, date: fmtDate(c.due) }), href);
    const growth = growthCheck(d, target, row, day);
    if (growth?.kind === 'growth_low') {
      // With the manager's explanation, or saying it is missing.
      const ev = growth.event;
      const why = !ev ? '' : ev.growth_cause ? t('report.a.growthWhy', { cause: t(`enum.${ev.growth_cause}`), note: ev.growth_note ? ` (${ev.growth_note})` : '' }) : t('report.a.growthNoWhy');
      add(t('report.a.growthLow', { name, gap: growth.gap, kg: fmtNumber(growth.weight), expected: fmtNumber(growth.expected) }) + why, href);
    }
    if (growth?.kind === 'weighing_due') toWeigh.push(name);
    const deaths = deathsSince(d, target, row, day, 7);
    const mort = deaths && target === 'batches' ? mortalityCheck(d, row, day) : null;
    if (mort?.spike) add(t('report.a.deathSpike', { name, n: mort.spike.n, pct: fmtNumber(mort.spike.pct), date: fmtDate(mort.spike.date) }), href);
    else if (mort?.abnormal) add(t('report.a.deathsHigh', { name, n: mort.week, pct: fmtNumber(mort.weekPct) }), href);
    else if (deaths && target === 'batches') add(t('report.a.deaths', { name, n: deaths }), href, 'warn');
    const lay = target === 'batches' ? layingCheck(d, farm, row, day) : null;
    if (lay?.drop) add(t('report.a.layingDrop', { name, pct: lay.pct, before: lay.before }), href, 'warn');
    else if (lay?.slide) add(t('report.a.layingSlide', { name, pct: lay.pct, best: lay.best }), href, 'warn');
    else if (lay?.low) add(t('report.a.layingLow', { name, pct: lay.pct, min: Math.round(farm.laying_alert_threshold * 100) }), href, 'warn');
    const broken = target === 'batches' ? brokenCheck(d, row, day) : null;
    if (broken?.alert) add(t('report.a.eggsBroken', { name, n: fmtNumber(broken.broken), pct: fmtNumber(broken.pct), collected: fmtNumber(broken.collected) }), href, 'warn');
    if (target === 'animals') {
      const b = birthsToRegister(d, row, day);
      if (b?.late) add(t('report.a.births', { name, n: b.missing }), href, 'warn');
    }
    const ready = readyToSell(d, target, row, day, target === 'batches' ? headcount(d, row) : 1);
    if (ready) add(t('report.a.ready', { name }), href, 'info');
  }
  // Broods: a hatch due today or tomorrow, or late with nothing recorded.
  for (const b of rowsOf(d, 'broods', farm.id)) {
    const s = broodState(d, b, day);
    if (s.late) add(t('report.a.broodLate', { n: b.eggs_set, date: fmtDate(s.expected) }), `#/brood/${b.id}`, 'warn');
    else if (s.daysLeft !== null && s.daysLeft >= 0 && s.daysLeft <= 1) add(t('report.a.broodDue', { n: b.eggs_set, date: fmtDate(s.expected) }), `#/brood/${b.id}`, 'info');
  }
  // A housing holding more heads than its capacity (heat, pecking, disease spread).
  for (const o of overCapacity(d, farm.id)) add(t('report.a.overCapacity', { name: o.plot.name, n: fmtNumber(o.heads), max: fmtNumber(o.plot.capacity_heads) }), '#/sites', 'warn');
  // Animal records that look wrong (origin, birth date, purchase): the owner corrects them.
  for (const a of entryAlerts(d, farm, t)) out.push(a);
  if (toWeigh.length) add(t('report.a.toWeigh', { n: toWeigh.length, names: toWeigh.join(', ') }), '#/animals', 'warn');
  for (const e of rowsOf(d, 'livestock_events', farm.id).filter((x) => x.date > addDays(day, -7) && x.disease_id && d.byId.diseases?.get(x.disease_id)?.alert))
    add(t('report.a.disease', { name: d.byId.diseases.get(e.disease_id).name, date: fmtDate(e.date) }), null);
  const fc = feedControl(d, farm.id, addDays(day, -7), day);
  if (fc.length) add(t('report.a.feed', { n: fc.length }), '#/control');
  const noPhoto = caresWithoutPhoto(d, farm.id, addDays(day, -6), day);
  if (noPhoto.length) add(t('report.a.careNoPhoto', { n: noPhoto.length }), null, 'warn');
  const visitNoPhoto = visitsWithoutPhoto(d, farm.id, addDays(day, -6), day);
  if (visitNoPhoto.length) add(t('report.a.visitNoPhoto', { n: visitNoPhoto.length }), '#/vet', 'warn');
  // The same health spending maybe noted twice (a care or a visit, and the cash book).
  for (const x of vetDoubles(d, farm.id, addDays(day, -13), day))
    add(t('report.a.vetDouble', { n: fmtMoney(x.entry.amount), date: fmtDate(x.entry.date), what: t(`report.vetOther.${x.other.table}`), other: fmtDate(x.other.row.date) }), null, 'warn');
  // Vaccines: the dose given against the heads treated, the lots expired or expiring.
  const unitOf = (item) => (item.usual_unit_id ? d.byId.units?.get(item.usual_unit_id)?.name || '' : 'kg');
  for (const c of doseChecks(d, farm.id, addDays(day, -6), day).filter((x) => x.kind !== 'ok'))
    add(t(`report.a.dose_${c.kind}`, { item: c.item.name, date: fmtDate(c.date), used: fmtNumber(c.used), expected: fmtNumber(c.expected), unit: unitOf(c.item) }), null, c.kind === 'low' ? 'bad' : 'warn');
  for (const x of expiryAlerts(d, farm.id, day))
    add(t(x.kind === 'expired' ? 'report.a.vetExpired' : 'report.a.vetExpiring', { item: x.item.name, lot: x.lot || '—', date: fmtDate(x.expiry), n: fmtNumber(x.left), unit: unitOf(x.item) }), `#/item/${x.item.id}`, x.kind === 'expired' ? 'bad' : 'warn');
  for (const x of expiredUses(d, farm.id, addDays(day, -6), day))
    add(t('report.a.vetExpiredUse', { item: x.item.name, lot: x.lot || '—', expiry: fmtDate(x.expiry), date: fmtDate(x.movement.date) }), null);
  for (const v of rowsOf(d, 'vet_visits', farm.id).filter((x) => x.next_visit && x.next_visit >= day && x.next_visit <= addDays(day, 1)))
    add(t('report.a.vetNext', { name: v.vet_name, date: fmtDate(v.next_visit) }), '#/vet', 'info');
  const deadNoPhoto = deathsWithoutPhoto(d, farm.id, addDays(day, -6), day);
  if (deadNoPhoto.length) {
    const e = deadNoPhoto[0];
    const one = deadNoPhoto.length === 1 ? (e.batch_id ? `#/batch/${e.batch_id}` : `#/animal/${e.animal_id}`) : null;
    add(t('report.a.deathNoPhoto', { n: deadNoPhoto.length }), one, 'warn');
  }
  // Low stock: one line, however many items (a long list would hide the rest).
  const moved = new Set(rowsOf(d, 'stock_movements', farm.id).map((m) => m.item_id));
  if (rowsOf(d, 'egg_collections', farm.id).length) moved.add(eggItem(d, farm.id)?.id);
  const low = rowsOf(d, 'items', farm.id).filter((item) => moved.has(item.id) && stockLevel(d, item, day).low).sort((a, b) => a.name.localeCompare(b.name));
  if (low.length === 1) add(t('report.a.stock', { name: low[0].name }), `#/item/${low[0].id}`, 'warn');
  else if (low.length) add(t('report.a.stockMany', { n: low.length, names: low.map((i) => i.name).join(', ') }), '#/stock', 'warn');
  // Products sold in town: something missing once back, or a trip still open.
  for (const a of tripAlerts(d, farm.id, day)) {
    const name = d.byId.items.get(a.trip.item_id)?.name || '?';
    const unit = a.trip.unit_id ? d.byId.units.get(a.trip.unit_id)?.name || '' : 'kg';
    if (a.kind === 'missing') add(t('report.a.tripMissing', { n: fmtNumber(a.balance.missing), unit, name, date: fmtDate(a.trip.date) }), `#/trip/${a.trip.id}`);
    else add(t('report.a.tripOpen', { n: fmtNumber(a.trip.quantity), unit, name, date: fmtDate(a.trip.date) }), `#/trip/${a.trip.id}`, 'warn');
  }
  const fuel = fuelStock(d, farm);
  if (fuel.low) add(t('report.a.fuel', { n: fmtNumber(fuel.left) }), '#/water', 'warn');
  for (const p of pumpings(d, farm).filter((x) => x.row.date > addDays(day, -7) && (x.fuelAlert || x.gapAlert)))
    add(t(p.fuelAlert ? 'report.a.pumpFuel' : 'report.a.pumpGap', { date: fmtDate(p.row.date), n: fmtNumber(p.perTank), usual: fmtNumber(p.usualPerTank), gap: p.gap }), '#/water', 'warn');
  // Fuel control (the owner's: the litres per hour never reach the manager's phone).
  const fuelCtl = fuel.usesFuel ? fuelControl(d, farm, day) : null;
  const recent = (r) => r.date > addDays(day, -7);
  for (const r of fuelCtl?.over.filter((x) => recent(x.row)) || [])
    add(t('report.a.runFuel', { date: fmtDate(r.row.date), n: fmtNumber(r.declared), expected: fmtNumber(r.expected), pct: r.gapPct }), '#/water', 'warn');
  for (const g of fuelCtl?.meterGaps.filter((x) => recent(x.row)) || [])
    add(t(g.kind === 'back' ? 'report.a.meterBack' : 'report.a.meterGap', { date: fmtDate(g.row.date), n: fmtNumber(g.hours) }), '#/water', 'warn');
  for (const p of fuelCtl?.periods.filter((x) => x.alert && recent(x.to)) || [])
    add(t('report.a.countGap', { date: fmtDate(p.to.date), used: fmtNumber(p.used), expected: fmtNumber(p.expected), pct: p.gapPct }), '#/water', 'warn');
  // A plot watered with the pump the day it rained, or the day after: fuel to question.
  for (const w of wateringAfterRain(d, farm, addDays(day, -6), day))
    add(t('report.a.wateredAfterRain', { date: fmtDate(w.row.date), plot: d.byId.plots?.get(w.row.plot_id)?.name || '', n: fmtNumber(Math.round(w.mm)) }), '#/water', 'warn');
  for (const c of rowsOf(d, 'crop_cycles', farm.id).filter((x) => x.status === 'in_progress'))
    if (cycleState(d, c, day).late) add(t('report.a.harvest', { name: c.code }), `#/cycle/${c.id}`, 'warn');
  // Animals and products sold well under their reference price this week (the eggs
  // have their own follow-up of sales and prices).
  for (const x of lowPriceSales(d, farm.id, addDays(day, -6), day))
    add(t(x.reason ? 'report.a.priceLowWhy' : 'report.a.priceLow', { item: x.item.name, price: fmtMoney(x.sale.unit_price), ref: fmtMoney(x.ref.price), pct: x.pct, date: fmtDate(x.sale.date), reason: x.reason }), '#/control', 'warn');
  // Machines: broken, lost or stolen, a service due, too much fuel on a run.
  for (const a of machineAlerts(d, farm, day)) {
    const name = a.machine.name;
    const href = `#/machine/${a.machine.id}`;
    if (a.kind === 'broken') add(t('report.a.machineBroken', { name, date: fmtDate(a.since), n: a.days }), href, a.days >= 7 ? 'bad' : 'warn');
    else if (a.kind === 'lost' || a.kind === 'stolen') add(t(a.kind === 'lost' ? 'report.a.machineLost' : 'report.a.machineStolen', { name, date: fmtDate(a.since) }), href, a.recent ? 'bad' : 'warn');
    else if (a.kind === 'service') add(t(a.machine.service_what ? 'report.a.machineServiceWhat' : 'report.a.machineService', { name, what: a.machine.service_what || '' }), href, 'warn');
    else if (a.kind === 'fuel') add(t('report.a.machineFuel', { name, date: fmtDate(a.check.event.date), n: fmtNumber(a.check.declared), expected: fmtNumber(a.check.expected), pct: a.check.gapPct }), href, 'warn');
  }
  const reports = rowsOf(d, 'correction_requests', farm.id).filter((r) => r.status === 'open').length;
  if (reports) add(t('report.a.reports', { n: reports }), '#/reports', 'warn');
  return out;
}

// Sales between `from` and `to` well under the reference price of their product and unit
// (shared/prices.js): the eggs are left out (they have their own follow-up).
// [{ sale, item, pct (negative), ref, reason }]
export function lowPriceSales(d, farmId, from, to) {
  const eggs = eggItem(d, farmId)?.id;
  const out = [];
  for (const s of rowsOf(d, 'sales', farmId)) {
    if (s.date < from || s.date > to || s.item_id === eggs) continue;
    const item = d.byId.items.get(s.item_id);
    const low = item && lowPrice(d, s);
    if (low) out.push({ sale: s, item, pct: low.pct, ref: low.ref, reason: s.low_price_reason || null });
  }
  return out.sort((a, b) => b.sale.date.localeCompare(a.sale.date));
}

// ---------- the Sunday report ----------

const TABLES_ENTERED = ['batches', 'animals', 'livestock_events', 'stock_movements', 'sales', 'repayments', 'cash_entries', 'harvests', 'rainfall', 'soil_tests', 'fuel_log', 'attendance', 'payments', 'egg_collections', 'broods', 'batch_moves', 'animal_moves', 'vet_visits'];

// The week's report for a farm: { farm, from, to, alerts, sections: [{ title, lines }],
// entries, text }. The week is the 7 days ending on `day` (the Sunday).
export function weeklyReport(d, farm, day, t) {
  const from = addDays(day, -6);
  const inWeek = (r) => r.date >= from && r.date <= day;
  const alerts = alertsOf(d, farm, day, t).filter((a) => a.level !== 'info');
  const sections = [];
  const S = (title, lines) => lines.length && sections.push({ title, lines });

  // Money
  const money = [];
  for (const b of balances(d, farm.id, day)) if (b.account.kind !== 'owner_paid' && (b.balance || b.account.kind === 'cash')) money.push(`${b.account.name} : ${fmtMoney(b.balance)}`);
  money.push(t('report.cash', { n: fmtMoney(managerCash(d, farm.id, day)) }));
  const salesWeek = rowsOf(d, 'sales', farm.id).filter(inWeek);
  const spentWeek = [
    ...rowsOf(d, 'cash_entries', farm.id).filter((c) => inWeek(c) && c.direction === 'out' && !OUTSIDE_CASH.includes(d.byId.money_accounts?.get(c.account_id)?.kind)),
    ...rowsOf(d, 'owner_expenses', farm.id).filter(inWeek),
    // Animals bought this week, paid by the manager or the owner (not on credit).
    ...animalPurchases(d, farm.id).filter((p) => p.account_id && inWeek(p) && d.byId.money_accounts?.get(p.account_id)?.kind !== 'supplier_debt'),
    // Cares, the vet and stock paid from an account (not on credit).
    ...otherPayments(d, farm.id).filter((p) => inWeek(p) && d.byId.money_accounts?.get(p.account_id)?.kind !== 'supplier_debt'),
  ];
  money.push(t('report.salesWeek', { n: fmtMoney(salesWeek.reduce((n, s) => n + saleAmount(s), 0)), count: salesWeek.length }));
  money.push(t('report.spentWeek', { n: fmtMoney(spentWeek.reduce((n, c) => n + c.amount, 0)) }));
  const staff = staffCost(d, farm.id, from, day);
  if (staff.cost || staff.paid) money.push(t('report.staffWeek', { n: fmtMoney(staff.cost), days: fmtNumber(staff.days), paid: fmtMoney(staff.paid), owed: fmtMoney(staff.owed) }));
  const credits = receivables(d, farm.id, day).filter((r) => r.credit > 0);
  if (credits.length) money.push(t('report.credits', { n: fmtMoney(credits.reduce((n, r) => n + r.credit, 0)), list: credits.slice(0, 5).map((r) => `${r.customer.name} ${fmtMoney(r.credit)}`).join(', ') }));
  const debt = supplierDebt(d, farm.id, day);
  if (debt) money.push(t('report.debt', { n: fmtMoney(debt) }));
  const advances = ownerAdvances(d, farm.id, day);
  if (advances.owed) money.push(t('report.ownerOwed', { n: fmtMoney(advances.owed) }));
  const month = `${day.slice(0, 8)}01`;
  const leftMonth = rowsOf(d, 'fixed_charges', farm.id).map((c) => chargeState(d, c, day)).reduce((n, st) => n + Math.max(0, st.left), 0);
  if (leftMonth) money.push(t('report.chargesLeft', { n: fmtMoney(leftMonth), month: fmtDate(month).slice(3) }));
  S(t('report.s.money'), money);

  // Livestock
  const herd = herdSummary(d, farm.id, from, day).map((h) =>
    t('report.herdLine', { name: h.species.name, heads: fmtNumber(h.heads) }) +
    [h.births && t('report.births', { n: h.births }), h.deaths && t('report.deaths', { n: h.deaths }), h.sold && t('report.sold', { n: h.sold })].filter(Boolean).map((x) => `, ${x}`).join('')
  );
  const ready = alertsOf(d, farm, day, t).filter((a) => a.level === 'info').map((a) => a.text);
  const late = caresDoneLate(d, farm.id, from, day).map((c) =>
    t('report.careLate', { name: c.target === 'batches' ? c.row.code : c.row.tag, care: c.plan.intervention, n: c.late, date: fmtDate(c.event.date) })
  );
  // The rest of the opened vials, lost (already out of the stock).
  const vials = doseChecks(d, farm.id, from, day).filter((c) => c.lost > 0);
  const vialLines = vials.length ? [t('report.vialsLost', { n: vials.length, list: vials.map((c) => `${c.item.name} ${fmtNumber(c.lost)}`).join(', ') })] : [];
  S(t('report.s.herd'), [...herd, ...ready, ...late, ...vialLines]);
  // What died or was lost this week: why, and what it had already cost.
  const loss = lossSummary(d, farm.id, from, day);
  S(t('report.s.losses'), [
    ...loss.species.map((x) => lossLine(x, t)),
    ...loss.stock.map((x) => t('report.stockLossLine', { item: x.item.name, n: x.n, value: fmtMoney(x.value) })),
    ...(loss.value ? [t('report.lossTotal', { n: fmtMoney(loss.value) })] : []),
  ]);
  // The day labourers: roll calls of the week with their proof, and what to look at.
  const rolls = rollCallDays(d, farm.id, from, day);
  if (rolls.length) {
    const checks = staffChecks(d, farm.id, from, day);
    const n = (codes) => checks.filter((c) => codes.includes(c.code)).length;
    S(t('report.s.staff'), [
      t('report.rollDays', { n: rolls.length, photos: rolls.filter((r) => r.photos.length).length }),
      n(['roll_no_photo']) && t('report.rollNoPhoto', { n: n(['roll_no_photo']) }),
      ...checks.filter((c) => c.code === 'roll_fewer').map((c) => t('report.rollFewer', { date: fmtDate(c.date), n: c.n, marked: c.marked })),
      n(['roll_photo_far', 'roll_photo_old', 'roll_photo_no_gps', 'roll_photo_other_day']) && t('report.rollPhotoDoubt', { n: n(['roll_photo_far', 'roll_photo_old', 'roll_photo_no_gps', 'roll_photo_other_day']) }),
      n(['worker_no_face']) && t('report.workersNoFace', { n: n(['worker_no_face']) }),
      ...checks.filter((c) => c.code === 'call_not_there').map((c) => t('report.callNotThere', { name: c.worker?.name || '?', date: fmtDate(c.check.day) })),
    ].filter(Boolean));
  }
  // Site by site, when the farm has more than one site with animals.
  const bySite = housingReport(d, farm.id, from, day).sites.filter((x) => x.site && (x.totals.heads || x.totals.deaths || x.totals.eggs));
  if (bySite.length > 1)
    S(t('report.s.sites'), bySite.map((x) => t('report.siteLine', { name: x.site.name, heads: fmtNumber(x.totals.heads), deaths: fmtNumber(x.totals.deaths), eggs: fmtNumber(x.totals.eggs), kg: fmtNumber(x.totals.feedKg) })));

  // Feed control
  const fc = feedControl(d, farm.id, from, day);
  const fcCount = (codes) => fc.filter((a) => codes.includes(a.code)).length;
  const rationName = (a) => (a.target === 'batches' ? a.row.code : t('report.speciesAnimals', { name: a.row.name, n: a.count }));
  const feedLines = [
    ...fc
      .filter((a) => a.code === 'ration_low' || a.code === 'ration_high')
      .map((a) => t(`report.${a.code}`, { name: rationName(a), given: fmtNumber(a.given), planned: fmtNumber(a.planned), gap: Math.abs(a.pct) })),
    fcCount(['bag_missing']) && t('report.bagsMissing', { n: fcCount(['bag_missing']) }),
    fcCount(['exit_no_photo', 'exit_no_bag', 'exit_unknown_bag']) && t('report.exitsNoProof', { n: fcCount(['exit_no_photo', 'exit_no_bag', 'exit_unknown_bag']) }),
    fcCount(['weighing_gap']) && t('report.weighingGaps', { n: fcCount(['weighing_gap']) }),
    ...fc
      .filter((a) => a.code === 'scale_gap')
      .map((a) => t('report.scaleGap', { name: a.target === 'batches' ? a.row.code : a.row.tag, date: fmtDate(a.date), typed: fmtNumber(a.event.average_weight_kg), read: fmtNumber(a.check.readKg), gap: a.check.gap > 0 ? `+${a.check.gap}` : a.check.gap })),
    fcCount(['weighing_no_photo', 'scale_unreadable']) && t('report.scaleNoProof', { n: fcCount(['weighing_no_photo', 'scale_unreadable']) }),
    fcCount(['growth_no_cause']) && t('report.growthNoCause', { n: fcCount(['growth_no_cause']) }),
    fcCount(['count_gap']) && t('report.countGaps', { n: fcCount(['count_gap']) }),
    fcCount(['bag_over', 'bag_empty_unexplained', 'bag_full_used', 'bag_other_feed']) && t('report.bagProblems', { n: fcCount(['bag_over', 'bag_empty_unexplained', 'bag_full_used', 'bag_other_feed']) }),
    fcCount(['side_exit']) && t('report.sideExits', { n: fcCount(['side_exit']) }),
    fcCount(['broken_no_photo']) && t('report.brokenNoPhoto', { n: fcCount(['broken_no_photo']) }),
    ...fc.filter((a) => a.code === 'sold_in_withdrawal').map((a) => t('report.soldInWithdrawal', { name: a.target === 'batches' ? a.row.code : a.row.tag, date: fmtDate(a.sale.date), until: fmtDate(a.until) })),
    ...fc.filter((a) => a.code === 'headcount_gap').map((a) => t('report.headcountGap', { name: a.row.code, n: fmtNumber(a.counted), expected: fmtNumber(a.expected), gap: a.gap > 0 ? `+${a.gap}` : a.gap })),
    fcCount(['late_entry']) && t('report.lateEntries', { n: fcCount(['late_entry']), days: LATE_ENTRY_DAYS }),
    fcCount(['count_due', 'headcount_due']) && t('report.countsDue', { n: fcCount(['count_due', 'headcount_due']) }),
  ].filter(Boolean);
  const given = rowsOf(d, 'stock_movements', farm.id).filter((m) => inWeek(m) && m.type === 'exit' && isFeed(d.byId.items?.get(m.item_id))).reduce((n, m) => n + (toKg(d, m.unit_id, m.quantity) || 0), 0);
  // Only for a farm with animals: a crops-only farm gives no feed.
  if (farm.module_livestock !== 0) S(t('report.s.feed'), [t('report.feedGiven', { n: fmtNumber(round(given, 10)) }), ...(feedLines.length ? feedLines : [t('report.feedOk')])]);

  // Crops
  if (farm.module_crops !== 0) {
    const rain = rainBetween(d, farm.id, from, day);
    const crops = [rain.days ? t(rain.mm !== null ? 'report.rainMm' : 'report.rain', { n: rain.days, mm: fmtNumber(rain.mm) }) : t('report.noRain')];
    for (const c of rowsOf(d, 'crop_cycles', farm.id).filter((x) => x.status === 'in_progress')) {
      const st = cycleState(d, c, day);
      const week = st.harvests.filter(inWeek).reduce((n, h) => n + (toKg(d, h.unit_id, h.quantity) || 0), 0);
      crops.push(t('report.cycle', { name: c.code, days: st.age, expected: st.expected ? fmtDate(st.expected) : '—' }) + (week ? `, ${t('report.harvestWeek', { n: fmtNumber(round(week, 10)) })}` : ''));
    }
    S(t('report.s.crops'), crops);
  }

  // Water
  const pumped = pumpings(d, farm).filter((p) => inWeek(p.row));
  const fuel = fuelStock(d, farm);
  const water = [t('report.pumpings', { n: pumped.length, tanks: pumped.reduce((n, p) => n + (p.row.tanks_filled || 0), 0) })];
  if (fuel.usesFuel) water.push(t('report.fuel', { used: fmtNumber(round(pumped.reduce((n, p) => n + (p.row.litres || 0), 0), 10)), left: fmtNumber(fuel.left) }));
  if (fuel.usesFuel && farm.generator_l_per_hour > 0) {
    const fc = fuelControl(d, farm, day);
    const runs = fc.runs.filter((r) => inWeek(r.row));
    const hours = round(runs.reduce((n, r) => n + (r.hours || 0), 0), 10);
    if (runs.length) water.push(t('report.fuelExpected', { hours: fmtNumber(hours), expected: fmtNumber(round(runs.reduce((n, r) => n + (r.expected || 0), 0), 10)), declared: fmtNumber(round(runs.reduce((n, r) => n + (r.declared || 0), 0), 10)) }));
    if (fc.current.shouldRemain !== null) water.push(t('report.shouldRemain', { n: fmtNumber(Math.max(0, fc.current.shouldRemain)) }));
    if (fc.month.costPerM3 !== null) water.push(t('report.costPerM3', { n: fmtMoney(fc.month.costPerM3) }));
  }
  S(t('report.s.water'), water);

  // Margins since the start
  const m = margins(d, farm, day).filter((a) => a.income || a.costs);
  S(t('report.s.margins'), m.map((a) => t('report.marginLine', { name: activityName(d, a.key, t), income: fmtMoney(a.income), costs: fmtMoney(a.costs), margin: fmtMoney(a.margin) })));

  const entries = TABLES_ENTERED.reduce((n, table) => n + rowsOf(d, table, farm.id).filter((r) => r.created_at && new Date(r.created_at).toISOString().slice(0, 10) >= from).length, 0);
  const head = [t('report.title', { farm: farm.name, from: fmtDate(from), to: fmtDate(day) }), ''];
  head.push(alerts.length ? t('report.toCheck', { n: alerts.length }) : t('report.nothingUrgent'));
  for (const a of alerts) head.push(`• ${a.text}`);
  const body = sections.flatMap((s) => ['', s.title.toUpperCase(), ...s.lines.map((l) => `• ${l}`)]);
  const tail = ['', entries ? t('report.entries', { n: entries }) : t('report.noEntries')];
  return { farm, from, to: day, alerts, sections, entries, text: [...head, ...body, ...tail].join('\n') };
}

export { daysBetween };
