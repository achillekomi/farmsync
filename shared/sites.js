// Sites and housings (decided with the owner on 2026-12-06): a farm has sites (zones
// inside the farm), a site has housings (henhouses, pens, cages…), batches and animals
// live in a housing. Pure functions over plain rows, shared by the phone and the Worker.
//
// Figures of a period are put where the batch or the animal was on the day they
// happened (a death in henhouse 1 stays in henhouse 1 after the batch moved).
import { isHousing } from './tables.js';
import { headcount, isActiveBatch, isPresent, housingOf } from './livestock.js';
import { toKg, isFeed } from './stock.js';
import { saleAmount, headsSold } from './money.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const byName = (a, b) => (a.name || '').localeCompare(b.name || '');

// Housings with a capacity and more heads than it: [{ plot, heads }]
export function overCapacity(d, farmId) {
  const heads = headsByHousing(d, farmId);
  return rowsOf(d, 'plots', farmId)
    .filter((p) => p.capacity_heads && (heads.get(p.id) || 0) > p.capacity_heads)
    .map((p) => ({ plot: p, heads: heads.get(p.id) }))
    .sort((a, b) => byName(a.plot, b.plot));
}

// Heads present today in each housing ('' : batches and animals in no housing).
export function headsByHousing(d, farmId) {
  const out = new Map();
  const add = (id, n) => out.set(id || '', (out.get(id || '') || 0) + n);
  for (const b of rowsOf(d, 'batches', farmId).filter(isActiveBatch)) add(housingOf(d, 'batches', b), Math.max(0, headcount(d, b)));
  for (const a of rowsOf(d, 'animals', farmId).filter((x) => isPresent(d, x))) add(housingOf(d, 'animals', a), 1);
  return out;
}

const blank = () => ({ heads: 0, batches: [], animals: [], deaths: 0, eggs: 0, feedKg: 0, sold: 0, headsSold: 0 });
const addUp = (into, s) => {
  for (const k of ['heads', 'deaths', 'eggs', 'feedKg', 'sold', 'headsSold']) into[k] += s[k];
  return into;
};

// The farm site by site, then housing by housing: heads present today against the
// capacity, the batches and animals in it, and between `from` and `to` the deaths, the
// eggs collected, the feed given (kg) and the sales (F, as this person may see them).
// { sites: [{ site, housings: [{ plot, capacity, full, over, ...figures }], totals }],
//   loose: figures of the batches and animals in no housing (null when none) }
export function housingReport(d, farmId, from, to) {
  const slots = new Map(); // plot id ('' : none) -> figures
  const slot = (id) => slots.get(id || '') || slots.set(id || '', blank()).get(id || '');
  const inPeriod = (date) => date >= from && date <= to;

  for (const b of rowsOf(d, 'batches', farmId).filter(isActiveBatch)) {
    const s = slot(housingOf(d, 'batches', b));
    s.heads += Math.max(0, headcount(d, b));
    s.batches.push(b);
  }
  for (const a of rowsOf(d, 'animals', farmId).filter((x) => isPresent(d, x))) {
    const s = slot(housingOf(d, 'animals', a));
    s.heads += 1;
    s.animals.push(a);
  }
  // Where a batch or an animal was on a day; undefined when it is unknown.
  const where = (r, date) => {
    const row = r.batch_id ? d.byId.batches?.get(r.batch_id) : r.animal_id ? d.byId.animals?.get(r.animal_id) : null;
    return row ? slot(housingOf(d, r.batch_id ? 'batches' : 'animals', row, date)) : null;
  };
  for (const e of rowsOf(d, 'livestock_events', farmId))
    if (e.type === 'death' && inPeriod(e.date)) {
      const s = where(e, e.date);
      if (s) s.deaths += e.count || 1;
    }
  for (const e of rowsOf(d, 'egg_collections', farmId))
    if (inPeriod(e.date)) {
      const s = where(e, e.date);
      if (s) s.eggs += e.eggs_collected || 0;
    }
  for (const m of rowsOf(d, 'stock_movements', farmId)) {
    if (m.type !== 'exit' || !inPeriod(m.date) || !isFeed(d.byId.items?.get(m.item_id))) continue;
    const kg = toKg(d, m.unit_id, m.quantity);
    const s = kg === null ? null : where(m, m.date);
    if (s) s.feedKg += kg;
  }
  for (const x of rowsOf(d, 'sales', farmId))
    if (inPeriod(x.date)) {
      const s = where(x, x.date);
      if (s) {
        s.sold += saleAmount(x);
        s.headsSold += headsSold(x);
      }
    }

  const plots = rowsOf(d, 'plots', farmId);
  const plotIds = new Set(plots.map((p) => p.id));
  // The housings, and any other plot that has animals in it (a field used as a run).
  const shown = plots.filter((p) => isHousing(p) || slots.has(p.id)).sort(byName);
  const housing = (p) => {
    const s = slots.get(p.id) || blank();
    const capacity = p.capacity_heads || null;
    return { plot: p, capacity, full: !!capacity && s.heads >= capacity, over: !!capacity && s.heads > capacity, ...s, feedKg: Math.round(s.feedKg) };
  };
  const siteOf = (site, list) => {
    const housings = list.map(housing);
    const totals = housings.reduce(addUp, blank());
    totals.capacity = housings.reduce((n, h) => n + (h.capacity || 0), 0) || null;
    return { site, housings, totals };
  };
  const sites = rowsOf(d, 'sites', farmId).sort(byName);
  const siteIds = new Set(sites.map((s) => s.id));
  const out = sites.map((site) => siteOf(site, shown.filter((p) => p.site_id === site.id)));
  const noSite = shown.filter((p) => !p.site_id || !siteIds.has(p.site_id));
  if (noSite.length) out.push(siteOf(null, noSite));
  // Batches and animals in no housing (or in one that was deleted).
  const loose = blank();
  for (const [id, s] of slots) if (!id || !plotIds.has(id)) addUp(loose, s), loose.batches.push(...s.batches), loose.animals.push(...s.animals);
  loose.feedKg = Math.round(loose.feedKg);
  const any = loose.heads || loose.deaths || loose.eggs || loose.feedKg || loose.sold;
  return { sites: out, loose: any ? loose : null };
}

// Water the animals need each day (litres): heads present × the species' litres per
// head, by housing ('' : in no housing) and by site ('' : no site). An estimate: no meter.
export function waterNeeds(d, farmId) {
  const byHousing = new Map();
  const add = (id, l) => byHousing.set(id || '', (byHousing.get(id || '') || 0) + l);
  const per = (r) => d.byId.species?.get(r.species_id)?.water_l_per_head ?? 1;
  for (const b of rowsOf(d, 'batches', farmId).filter(isActiveBatch)) add(housingOf(d, 'batches', b), Math.max(0, headcount(d, b)) * per(b));
  for (const a of rowsOf(d, 'animals', farmId).filter((x) => isPresent(d, x))) add(housingOf(d, 'animals', a), per(a));
  const bySite = new Map();
  for (const [id, l] of byHousing) {
    const site = d.byId.plots?.get(id)?.site_id || '';
    bySite.set(site, (bySite.get(site) || 0) + l);
  }
  return { byHousing, bySite };
}

// How a cost shared by the whole farm is split between its sites: { siteId: part }
// summing to 1. The staff: the owner's parts when he set some, else the water the
// animals of each site need (more animals, more work); nothing to go by: equal parts.
export function siteShares(d, farmId, { owner = true } = {}) {
  const sites = rowsOf(d, 'sites', farmId);
  if (!sites.length) return new Map();
  const set = owner ? sites.filter((s) => s.labour_share > 0) : [];
  let weights;
  if (set.length) weights = sites.map((s) => [s.id, s.labour_share || 0]);
  else {
    const { bySite } = waterNeeds(d, farmId);
    weights = sites.map((s) => [s.id, bySite.get(s.id) || 0]);
    if (!weights.some(([, w]) => w > 0)) weights = sites.map((s) => [s.id, 1]);
  }
  const total = weights.reduce((n, [, w]) => n + w, 0);
  return new Map(weights.map(([id, w]) => [id, w / total]));
}

// The site a batch or an animal is on today (null: no housing, or a housing with no site).
export function siteOf(d, target, row) {
  const plot = d.byId.plots?.get(housingOf(d, target, row));
  return plot?.site_id || null;
}
