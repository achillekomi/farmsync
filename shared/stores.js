// Harvests in store: what each store (magasin, grenier) holds, what will spoil soon,
// losses in storage, and the control of harvests (proof photo, yield per hectare).
// Shared by the phone (screens) and the Worker (the Sunday report). Pure functions over
// plain rows; the stock itself is computed by stockLevel (shared/stock.js).
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { stockLevel, toKg } from './stock.js';
import { addDays, daysBetween, byManager } from './livestock.js';
import { photoDistance, FAR_FROM_FARM_M } from './worktasks.js';

// Warn this many days before a product passes the days it keeps.
export const SPOIL_WARN_DAYS = 2;
// Losses in a store above this share of what it held in 30 days raise an alert.
export const STORE_LOSS_MONTH = 0.05;
// A field giving less than this share of the expected yield raises an alert.
export const LOW_YIELD = 0.7;

const round = (n, p = 100) => Math.round(n * p) / p;
const farmOf = (d, farmId) => d.byId.farms?.get(farmId) || (d.farms || []).find((f) => f.id === farmId) || null;

export const isStore = (plot) => plot?.kind === 'store';
export const storesOf = (d, farmId) => (d.rows.plots || []).filter((p) => p.farm_id === farmId && isStore(p)).sort((a, b) => a.name.localeCompare(b.name));

// What a product has in each store (null: no store said), from its lots.
export function byStore(d, item, day = null) {
  const lv = stockLevel(d, item, day);
  return [...lv.stores].filter(([, q]) => q !== 0).map(([storeId, qty]) => ({ storeId, store: storeId ? d.byId.plots?.get(storeId) || null : null, qty, lots: lv.lots.filter((l) => l.store === storeId && l.qty > 0) }));
}

// Lots of products that keep a few days (plantain, tomato…) about to pass, or past,
// the days they keep: sell or eat them first. One line per product, store and day.
export function spoilAlerts(d, farmId, day) {
  const out = [];
  for (const item of (d.rows.items || []).filter((i) => i.farm_id === farmId && i.keeps_days > 0)) {
    const lv = stockLevel(d, item, day);
    const lines = new Map();
    for (const l of lv.lots) {
      if (l.qty <= 0) continue;
      const until = addDays(l.date, item.keeps_days);
      const left = daysBetween(day, until);
      if (left > SPOIL_WARN_DAYS) continue;
      const key = `${l.store}|${until}`;
      const cur = lines.get(key) || { code: left < 0 ? 'spoiled' : 'spoils_soon', date: day, item, storeId: l.store, store: l.store ? d.byId.plots?.get(l.store) || null : null, qty: 0, unit: lv.unit, since: l.date, until, left };
      cur.qty = round(cur.qty + l.qty);
      lines.set(key, cur);
    }
    out.push(...lines.values());
  }
  return out.sort((a, b) => a.left - b.left);
}

// Stores losing more than 5 % of a product in 30 days (weevils, mould, rats…).
export function storeLossAlerts(d, farmId, day) {
  const from = addDays(day, -30);
  const out = [];
  for (const item of (d.rows.items || []).filter((i) => i.farm_id === farmId)) {
    const losses = (d.rows.stock_movements || []).filter((m) => m.item_id === item.id && m.type === 'loss' && m.store_id && m.date > from && m.date <= day);
    if (!losses.length) continue;
    const lv = stockLevel(d, item, day);
    const per = new Map();
    for (const m of losses) per.set(m.store_id, (per.get(m.store_id) || 0) + (lv.unit.kg ? toKg(d, m.unit_id, m.quantity) || 0 : m.quantity));
    for (const [storeId, lost] of per) {
      const held = Math.max(0, lv.stores.get(storeId) || 0) + lost;
      const pct = held > 0 ? lost / held : 0;
      if (pct > STORE_LOSS_MONTH) out.push({ code: 'store_loss', date: day, item, storeId, store: d.byId.plots?.get(storeId) || null, lost: round(lost), unit: lv.unit, pct: Math.round(pct * 100) });
    }
  }
  return out;
}

// Kilos harvested on a field per hectare, against the crop's expected yield and the
// earlier seasons of the same crop (fields with a surface and harvested).
export function cycleYield(d, cycle) {
  const kg = (d.rows.harvests || []).filter((h) => h.cycle_id === cycle.id).reduce((n, h) => n + (toKg(d, h.unit_id, h.quantity) || 0), 0);
  const ha = cycle.area_m2 > 0 ? cycle.area_m2 / 10000 : null;
  const perHa = ha ? Math.round(kg / ha) : null;
  const crop = d.byId.crops?.get(cycle.crop_id) || null;
  const earlier = (d.rows.crop_cycles || [])
    .filter((c) => c.id !== cycle.id && c.farm_id === cycle.farm_id && c.crop_id === cycle.crop_id && c.status === 'harvested' && c.area_m2 > 0 && c.sowing_date < cycle.sowing_date)
    .map((c) => (d.rows.harvests || []).filter((h) => h.cycle_id === c.id).reduce((n, h) => n + (toKg(d, h.unit_id, h.quantity) || 0), 0) / (c.area_m2 / 10000))
    .filter((v) => v > 0);
  const before = earlier.length ? Math.round(earlier.reduce((n, v) => n + v, 0) / earlier.length) : null;
  const expected = crop?.yield_kg_per_ha > 0 ? Math.round(crop.yield_kg_per_ha) : before;
  const low = cycle.status === 'harvested' && perHa !== null && expected > 0 && perHa < expected * LOW_YIELD;
  return { kg: round(kg), perHa, expected, before, low, pct: perHa !== null && expected > 0 ? Math.round((perHa / expected) * 100) : null };
}

// What the owner should look at about harvests since `since`: harvests saved by the
// manager without their photo, or with a photo taken far from the farm; fields that
// gave much less than expected.
export function harvestChecks(d, farmId, since) {
  const out = [];
  const farm = farmOf(d, farmId);
  const atts = d.attachments || d.rows.attachments || [];
  for (const h of (d.rows.harvests || []).filter((x) => x.farm_id === farmId && x.date >= since)) {
    if (!byManager(d, h)) continue;
    const photos = atts.filter((a) => a.parent_table === 'harvests' && a.parent_id === h.id);
    if (!photos.length) out.push({ code: 'harvest_no_photo', date: h.date, harvest: h });
    for (const p of photos) {
      const m = photoDistance(p, farm);
      if (m !== null && m - (p.gps_accuracy || 0) > FAR_FROM_FARM_M) out.push({ code: 'harvest_photo_far', date: h.date, harvest: h, m });
    }
  }
  for (const c of (d.rows.crop_cycles || []).filter((x) => x.farm_id === farmId && x.status === 'harvested')) {
    const y = cycleYield(d, c);
    const last = (d.rows.harvests || []).filter((h) => h.cycle_id === c.id).map((h) => h.date).sort().pop() || c.sowing_date;
    if (y.low && last >= since) out.push({ code: 'low_yield', date: last, cycle: c, ...y });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
