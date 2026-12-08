// Advice for the crops from the weather (shared/weather.js): skip watering when rain is
// coming, no spraying before rain or in wind, heat on vegetables and young plants, a dry
// spell on crops at their sensitive stage, and the moment to sow at the start of a rainy
// season. Pure functions over plain rows, shared by the phone (Today screen) and the
// Worker (the owner's alerts).
//
// Everything that depends on the place is a farm setting, so a farm outside Togo sets its
// own: the sowing months of its two seasons, the rain that makes the soil ready to sow,
// and the length of a dry spell. Migration 0020 gives the farms of Badja (Togo, Maritime:
// rains April-July and September-November) sowing in March-May and August-September,
// 20 mm in 3 days and 10 dry days. Each crop has a type (crops.crop_type); when it has
// none, the type is guessed from its name (maïs, niébé, tomate, manioc...).

import { HEAT_C, HEAVY_RAIN_MM } from './weather.js';
import { addDays, daysBetween } from './livestock.js';
import { ENUMS } from './tables.js';

export const CROP_TYPES = ENUMS.crop_type;

// Rain forecast for tomorrow that makes watering useless (mm, and likely enough).
export const SKIP_WATERING_MM = 10;
export const SKIP_WATERING_CHANCE = 0.6;
// Rain recorded today that makes watering tomorrow useless (mm).
export const RAINED_ENOUGH_MM = 15;
// Rain that washes a treatment off (mm forecast, likely enough).
export const SPRAY_RAIN_MM = 5;
export const SPRAY_RAIN_CHANCE = 0.5;
// Wind above which spraying drifts (km/h, highest of the day): spray early in the morning.
export const SPRAY_WIND_KMH = 20;
// A plant is young (heat, transplanting) for its first days.
export const YOUNG_DAYS = 30;
// Defaults when the farm set none.
export const DEFAULT_SOWING_RAIN_MM = 20; // over the last 3 days and today
export const DEFAULT_DRY_SPELL_DAYS = 10;
// How far the forecast looks (days after today).
export const WEEK = 7;
// A day counts as dry under this rain (mm).
const DRY_MM = 2;
// Rain of a recorded day without millimetres, from its strength.
const STRENGTH_MM = { strong: 25, medium: 10, light: 3 };

// What each type of crop needs: sprayed (insecticides, fungicides, herbicides), the days
// after sowing when a lack of water costs the harvest (maize flowering, legumes
// flowering and pods, vegetables all along, cassava and yam taking root), and whether
// it is sown in the fields when the rains start.
const PROFILES = {
  cereal: { sprayed: true, dry: [40, 80], seasonal: true },
  legume: { sprayed: true, dry: [30, 60], seasonal: true },
  vegetable: { sprayed: true, dry: [0, 100000], heat: true, watered: true },
  tuber: { sprayed: false, dry: [0, 45], seasonal: true },
  tree_crop: { sprayed: false, dry: null },
  other: { sprayed: false, dry: null },
};

const GUESS = [
  ['cereal', /\b(mais|riz|sorgho|mil|fonio|ble)\b/],
  ['legume', /(niebe|haricot|arachide|soja|voandzou|pois|egusi|pistache)/],
  ['tuber', /(manioc|igname|patate|taro|macabo|pomme de terre|cocoyam)/],
  ['tree_crop', /(palmier|teck|anacard|cajou|mangu|agrume|orange|citron|banan|plantain|ananas|papay|cacao|cafe|coco|avocat|hevea|poivre|safou|kola)/],
  [
    'vegetable',
    /(tomate|piment|poivron|gombo|aubergine|gboma|ademe|amarante|chou|laitue|salade|oignon|ail|carotte|concombre|pasteque|courge|courgette|epinard|crincrin|basilic|persil|celeri|vernonia|ndole|folong|njama|morelle|legume|feuille|melon)/,
  ],
];
const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// The type of a crop: the one set in the catalog, else guessed from its name.
export function cropType(crop) {
  if (crop?.crop_type && CROP_TYPES.includes(crop.crop_type)) return crop.crop_type;
  const n = plain(crop?.name);
  return GUESS.find(([, re]) => re.test(n))?.[0] || 'other';
}

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const month = (day) => Number(day.slice(5, 7));
const inMonths = (m, from, to) => from != null && to != null && (from <= to ? m >= from && m <= to : m >= from || m <= to);

// The rain of a day at the farm (mm): what was recorded, else the forecast saved for that
// day; null when nothing is known.
export function rainOn(d, farmId, day) {
  const rec = rowsOf(d, 'rainfall', farmId).find((r) => r.date === day);
  if (rec) return rec.mm != null ? rec.mm : STRENGTH_MM[rec.strength] ?? 0;
  const f = rowsOf(d, 'weather_forecasts', farmId).find((r) => r.date === day);
  return f && f.rain_mm != null ? f.rain_mm : null;
}

// The crops growing on the farm: [{ cycle, crop, type, profile, age }].
function growing(d, farm, day) {
  return rowsOf(d, 'crop_cycles', farm.id)
    .filter((c) => c.status === 'in_progress' && c.sowing_date <= day)
    .map((cycle) => {
      const crop = d.byId?.crops?.get(cycle.crop_id) || (d.rows.crops || []).find((c) => c.id === cycle.crop_id) || null;
      const type = cropType(crop);
      return { cycle, crop, type, profile: PROFILES[type], age: daysBetween(cycle.sowing_date, day) };
    })
    .filter((g) => g.crop);
}
const names = (list) => [...new Set(list.map((g) => g.crop.name))];
const watered = (g) => !!g.crop.irrigated || !!g.profile.watered;

// Days in a row without rain up to `day` (included). An unknown day stops the count, so
// a gap in the forecasts never invents a dry spell.
export function dryDays(d, farmId, day, max = 60) {
  let n = 0;
  for (let i = 0; i < max; i++) {
    const mm = rainOn(d, farmId, addDays(day, -i));
    if (mm === null || mm >= DRY_MM) break;
    n++;
  }
  return n;
}

// Is `day` in one of the farm's sowing seasons? 1, 2 or null.
export function sowingSeason(farm, day) {
  const m = month(day);
  if (inMonths(m, farm.sowing1_from, farm.sowing1_to)) return 1;
  if (inMonths(m, farm.sowing2_from, farm.sowing2_to)) return 2;
  return null;
}

// The advice of the day for the farm's crops: [{ kind, crops: [names], n }]. Nothing when
// the farm has no position, no crops module, or no forecast for tomorrow.
export function cropAdvice(d, farm, day) {
  if (!farm || farm.module_crops === 0 || !Number.isFinite(farm.latitude) || !Number.isFinite(farm.longitude)) return [];
  const tomorrow = addDays(day, 1);
  const f = rowsOf(d, 'weather_forecasts', farm.id).find((r) => r.date === tomorrow);
  if (!f) return [];
  const out = [];
  const add = (kind, list, n = null, more = {}) => list.length && out.push({ kind, crops: names(list), n, ...more });
  const crops = growing(d, farm, day);
  const likely = (chance, min) => chance == null || chance >= min;
  const rainTomorrow = f.rain_mm ?? 0;
  const rec = rowsOf(d, 'rainfall', farm.id).find((r) => r.date === day);
  const rainedToday = rec ? (rec.mm != null ? rec.mm : STRENGTH_MM[rec.strength] ?? 0) : 0;

  // Watering: rain coming or fallen today, so no pumping (fuel saved).
  const toWater = crops.filter(watered);
  if (rainTomorrow >= SKIP_WATERING_MM && likely(f.rain_chance, SKIP_WATERING_CHANCE)) add('skipWatering', toWater, rainTomorrow);
  else if (rainedToday >= RAINED_ENOUGH_MM) add('rained', toWater, rainedToday);

  // Spraying: rain washes it off; wind makes it drift. With the week's forecast, the
  // next good day to spray.
  const sprayed = crops.filter((g) => g.profile.sprayed);
  const week = rowsOf(d, 'weather_forecasts', farm.id).filter((r) => r.date > tomorrow && r.date <= addDays(day, WEEK)).sort((a, b) => a.date.localeCompare(b.date));
  const goodToSpray = (r) => !((r.rain_mm ?? 0) >= SPRAY_RAIN_MM && likely(r.rain_chance, SPRAY_RAIN_CHANCE)) && !(r.wind_kmh != null && r.wind_kmh >= SPRAY_WIND_KMH);
  const nextSpray = week.find(goodToSpray)?.date || null;
  if (rainTomorrow >= SPRAY_RAIN_MM && likely(f.rain_chance, SPRAY_RAIN_CHANCE)) add('noSpray', sprayed, rainTomorrow, { next: nextSpray });
  else if (f.wind_kmh != null && f.wind_kmh >= SPRAY_WIND_KMH) add('sprayEarly', sprayed, f.wind_kmh, { next: nextSpray });

  // Heat: vegetables and young plants.
  if (f.temp_max_c != null && f.temp_max_c >= HEAT_C) add('heat', crops.filter((g) => g.profile.heat || g.age < YOUNG_DAYS), f.temp_max_c);

  // Dry spell: crops not watered by the pump, at the stage where water matters most.
  const spell = farm.dry_spell_days || DEFAULT_DRY_SPELL_DAYS;
  const dry = rainTomorrow < SPRAY_RAIN_MM ? dryDays(d, farm.id, day) : 0;
  if (dry >= spell) add('drySpell', crops.filter((g) => !watered(g) && g.profile.dry && g.age >= g.profile.dry[0] && g.age <= g.profile.dry[1]), dry);

  // Sowing: in a sowing season, once the soil got enough rain (last 3 days and today).
  const season = sowingSeason(farm, day);
  if (season) {
    const need = farm.sowing_rain_mm || DEFAULT_SOWING_RAIN_MM;
    let mm = 0;
    for (let i = 0; i <= 3; i++) mm += rainOn(d, farm.id, addDays(day, -i)) || 0;
    mm = Math.round(mm);
    const seasonal = rowsOf(d, 'crops', farm.id).filter((c) => PROFILES[cropType(c)].seasonal).map((crop) => ({ crop }));
    const list = seasonal.length ? seasonal : [{ crop: { name: '' } }];
    if (mm >= need && rainTomorrow < HEAVY_RAIN_MM) out.push({ kind: 'sow', crops: names(list).filter(Boolean), n: mm, season });
    else if (mm < need) {
      // Waiting for the rain, unless sowing already started in the last two weeks.
      const sown = crops.some((g) => g.profile.seasonal && g.age <= 14);
      if (!sown) {
        // The rain forecast for the coming week: the day by which it should reach enough.
        let sum = 0;
        let by = null;
        for (const r of [f, ...week]) {
          sum += r.rain_mm || 0;
          if (!by && sum >= need) by = r.date;
        }
        out.push({ kind: 'sowWait', crops: [], n: need, season, ...(by ? { comingBy: by, comingMm: Math.round(sum) } : {}) });
      }
    }
  }
  return out;
}

// What the Today screen shows for the crops: the advice, else a calm line while crops
// are growing ('none'), or 'waiting' when tomorrow's forecast has not arrived yet.
// null: nothing to show (no position, no crops module, no crop growing).
export function cropAdviceCard(d, farm, day) {
  if (!farm || farm.module_crops === 0 || !Number.isFinite(farm.latitude) || !Number.isFinite(farm.longitude)) return null;
  const advice = cropAdvice(d, farm, day);
  if (advice.length) return { state: 'advice', advice };
  if (!growing(d, farm, day).length) return null;
  const forecast = rowsOf(d, 'weather_forecasts', farm.id).some((r) => r.date === addDays(day, 1));
  return { state: forecast ? 'none' : 'waiting', advice: [] };
}

// One piece of advice as a sentence, with `t(key, vars)` of the caller (keys cropAdvice.*).
// `fmtDate` gives dd/mm/yyyy; only the day and month are shown.
export function cropAdviceText(a, t, fmtNumber, fmtDate = (x) => x.split('-').reverse().join('/')) {
  const crops = a.crops.join(', ');
  const key = a.kind === 'sow' && !crops ? 'cropAdvice.sowAny' : `cropAdvice.${a.kind}`;
  const day = (x) => fmtDate(x).slice(0, 5);
  let text = t(key, { crops, n: fmtNumber(Math.round(a.n)), season: t(`cropAdvice.season${a.season || 1}`) });
  if (a.kind === 'noSpray' || a.kind === 'sprayEarly') text += ` ${a.next ? t('cropAdvice.nextSpray', { date: day(a.next) }) : t('cropAdvice.noSprayWeek')}`;
  if (a.kind === 'sowWait' && a.comingBy) text += ` ${t('cropAdvice.rainComing', { date: day(a.comingBy), n: fmtNumber(a.comingMm) })}`;
  return text;
}

// The plots watered with the pump although it had rained enough that day or the day
// before: fuel to question. [{ row, mm }] between two dates.
export function wateringAfterRain(d, farm, from, to) {
  const out = [];
  for (const p of rowsOf(d, 'fuel_log', farm.id).filter((r) => r.operation === 'pumping' && r.plot_id && r.date >= from && r.date <= to)) {
    const mm = Math.max(...[p.date, addDays(p.date, -1)].map((day) => {
      const rec = rowsOf(d, 'rainfall', farm.id).find((r) => r.date === day);
      return rec ? (rec.mm != null ? rec.mm : STRENGTH_MM[rec.strength] ?? 0) : 0;
    }));
    if (mm >= RAINED_ENOUGH_MM) out.push({ row: p, mm });
  }
  return out;
}
