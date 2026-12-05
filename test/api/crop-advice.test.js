// Advice for the crops from the weather (shared/crop-advice.js): watering, spraying,
// heat, dry spell, sowing; the farm's season settings; the owner's alert when a plot is
// watered with the pump after rain.
import { describe, it, expect } from 'vitest';
import { env, admin, push, mut, farmTeam, catalogId, uuid } from './helpers.js';
import { cropAdvice, cropAdviceCard, cropAdviceText, cropType, dryDays, sowingSeason, wateringAfterRain } from '../../shared/crop-advice.js';
import { alertsOf } from '../../shared/report.js';
import { translator } from '../../src/cron.js';
import { fmtNumber } from '../../shared/report.js';
import { TABLES } from '../../shared/tables.js';

const t = translator('fr');
const FARM = { id: 'f1', latitude: 6.409, longitude: 0.962, module_crops: 1, sowing1_from: 3, sowing1_to: 5, sowing2_from: 8, sowing2_to: 9, sowing_rain_mm: 20, dry_spell_days: 10 };
const CROPS = [
  { id: 'c-mais', farm_id: 'f1', name: 'Maïs', irrigated: 0 },
  { id: 'c-tom', farm_id: 'f1', name: 'Tomate', irrigated: 1 },
  { id: 'c-man', farm_id: 'f1', name: 'Manioc', irrigated: 0 },
  { id: 'c-nie', farm_id: 'f1', name: 'Niébé', irrigated: 0 },
];
const cycle = (crop_id, sowing_date) => ({ id: uuid(), farm_id: 'f1', crop_id, sowing_date, status: 'in_progress' });
const fc = (date, o = {}) => ({ id: `f1-${date}`, farm_id: 'f1', date, rain_mm: 0, rain_chance: 0.1, wind_kmh: 10, temp_max_c: 31, temp_min_c: 23, ...o });
function data({ forecasts = [], cycles = [], rainfall = [], fuel = [], plots = [] } = {}) {
  const rows = { ...Object.fromEntries(Object.keys(TABLES).map((k) => [k, []])), crops: CROPS, crop_cycles: cycles, weather_forecasts: forecasts, rainfall, fuel_log: fuel, plots };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const kinds = (a) => a.map((x) => x.kind);

describe('crop advice', () => {
  it('guesses the type of the crops of Badja from their name, unless the owner set it', () => {
    expect(['Maïs', 'Niébé', 'Arachide', 'Tomate', 'Piment', 'Gombo', 'Adémè', 'Manioc', 'Igname', 'Palmier à huile', 'Fleurs'].map((name) => cropType({ name }))).toEqual([
      'cereal', 'legume', 'legume', 'vegetable', 'vegetable', 'vegetable', 'vegetable', 'tuber', 'tuber', 'tree_crop', 'other',
    ]);
    expect(cropType({ name: 'Fleurs', crop_type: 'vegetable' })).toBe('vegetable');
  });

  it('says not to water nor spray when rain is coming, and to spray early in wind', () => {
    const cycles = [cycle('c-tom', '2026-11-20'), cycle('c-mais', '2026-11-01')];
    const rain = cropAdvice(data({ cycles, forecasts: [fc('2026-12-06', { rain_mm: 18, rain_chance: 0.8 })] }), FARM, '2026-12-05');
    expect(kinds(rain)).toEqual(['skipWatering', 'noSpray']);
    expect(rain[0].crops).toEqual(['Tomate']);
    expect(rain[1].crops).toEqual(['Tomate', 'Maïs']);
    expect(cropAdviceText(rain[0], t, fmtNumber)).toBe('Pluie prévue demain (18 mm) : inutile d’arroser Tomate. Ne lancez pas la pompe, économisez le carburant.');
    // Unlikely rain: nothing.
    expect(cropAdvice(data({ cycles, forecasts: [fc('2026-12-06', { rain_mm: 18, rain_chance: 0.3 })] }), FARM, '2026-12-05')).toEqual([]);
    const wind = cropAdvice(data({ cycles, forecasts: [fc('2026-12-06', { wind_kmh: 24 })] }), FARM, '2026-12-05');
    expect(kinds(wind)).toEqual(['sprayEarly']);
    // Rain recorded today is enough too.
    const rained = cropAdvice(data({ cycles, forecasts: [fc('2026-12-06')], rainfall: [{ farm_id: 'f1', date: '2026-12-05', strength: 'strong' }] }), FARM, '2026-12-05');
    expect(kinds(rained)).toEqual(['rained']);
  });

  it('uses the week’s forecast: the next good day to spray, the rain coming before sowing', () => {
    const cycles = [cycle('c-mais', '2026-11-01')];
    const forecasts = [fc('2026-12-06', { rain_mm: 12, rain_chance: 0.9 }), fc('2026-12-07', { rain_mm: 8, rain_chance: 0.7 }), fc('2026-12-08', { wind_kmh: 26 }), fc('2026-12-09'), fc('2026-12-13')];
    const [a] = cropAdvice(data({ cycles, forecasts }), FARM, '2026-12-05');
    expect(a).toEqual({ kind: 'noSpray', crops: ['Maïs'], n: 12, next: '2026-12-09' });
    expect(cropAdviceText(a, t, fmtNumber)).toBe('Pas de traitement demain sur Maïs : la pluie (12 mm) laverait le produit. Prochain jour favorable pour traiter : le 09/12.');
    // Nothing good in the week.
    const [b] = cropAdvice(data({ cycles, forecasts: forecasts.slice(0, 3) }), FARM, '2026-12-05');
    expect(cropAdviceText(b, t, fmtNumber)).toContain('Pas de jour favorable pour traiter dans les 7 jours prévus.');
    // Sowing season, dry soil, but 24 mm forecast by the 6th of April.
    const week = [fc('2026-04-02', { rain_mm: 4 }), fc('2026-04-04', { rain_mm: 6 }), fc('2026-04-05'), fc('2026-04-06', { rain_mm: 18 })];
    const [w] = cropAdvice(data({ forecasts: week }), FARM, '2026-04-03');
    expect(w).toEqual({ kind: 'sowWait', crops: [], n: 20, season: 1, comingBy: '2026-04-06', comingMm: 24 });
    expect(cropAdviceText(w, t, fmtNumber)).toContain('Pluie prévue : 24 mm d’ici le 06/04. Préparez le terrain et les semences.');
  });

  it('warns of heat for vegetables and young plants', () => {
    const cycles = [cycle('c-tom', '2026-10-01'), cycle('c-man', '2026-11-25'), cycle('c-mais', '2026-09-01')];
    const a = cropAdvice(data({ cycles, forecasts: [fc('2026-12-06', { temp_max_c: 36.4 })] }), FARM, '2026-12-05');
    expect(a).toEqual([{ kind: 'heat', crops: ['Tomate', 'Manioc'], n: 36.4 }]);
  });

  it('finds a dry spell on crops at their sensitive stage, never across unknown days', () => {
    const forecasts = Array.from({ length: 13 }, (_, i) => fc(`2026-06-${String(10 + i).padStart(2, '0')}`));
    // Maize sown 55 days before the 21st: flowering. Cassava at 100 days: not sensitive.
    const cycles = [cycle('c-mais', '2026-04-27'), cycle('c-man', '2026-03-13')];
    const d = data({ cycles, forecasts });
    expect(dryDays(d, 'f1', '2026-06-21')).toBe(12);
    expect(cropAdvice(d, { ...FARM, sowing1_to: 4 }, '2026-06-21')).toEqual([{ kind: 'drySpell', crops: ['Maïs'], n: 12 }]);
    // A missing forecast stops the count.
    const gap = data({ cycles, forecasts: forecasts.filter((f) => f.date !== '2026-06-15') });
    expect(dryDays(gap, 'f1', '2026-06-21')).toBe(6);
    expect(cropAdvice(gap, { ...FARM, sowing1_to: 4 }, '2026-06-21')).toEqual([]);
  });

  it('gives the moment to sow from the farm’s own seasons and rain', () => {
    expect(sowingSeason(FARM, '2026-04-02')).toBe(1);
    expect(sowingSeason(FARM, '2026-09-30')).toBe(2);
    expect(sowingSeason(FARM, '2026-12-05')).toBe(null);
    // A farm elsewhere: one season from November to January.
    expect(sowingSeason({ sowing1_from: 11, sowing1_to: 1 }, '2026-01-10')).toBe(1);
    const wet = [fc('2026-04-01', { rain_mm: 4 }), fc('2026-04-02', { rain_mm: 6 }), fc('2026-04-03'), fc('2026-04-04', { rain_mm: 3 })];
    const wait = cropAdvice(data({ forecasts: wet }), FARM, '2026-04-03');
    expect(wait).toEqual([{ kind: 'sowWait', crops: [], n: 20, season: 1 }]);
    expect(cropAdviceText(wait[0], t, fmtNumber)).toContain('Saison des semis (grande saison) : attendez une bonne pluie (20 mm');
    const rained = data({ forecasts: wet, rainfall: [{ farm_id: 'f1', date: '2026-04-03', strength: 'medium', mm: 16 }] });
    const sow = cropAdvice(rained, FARM, '2026-04-03');
    expect(sow).toEqual([{ kind: 'sow', crops: ['Maïs', 'Manioc', 'Niébé'], n: 26, season: 1 }]);
    expect(cropAdviceText(sow[0], t, fmtNumber)).toBe('Le sol a reçu 26 mm en 4 jours : bon moment pour semer (grande saison) Maïs, Manioc, Niébé.');
    // No seasons set (a new farm elsewhere): no sowing advice.
    expect(cropAdvice(rained, { ...FARM, sowing1_from: null, sowing1_to: null }, '2026-04-03')).toEqual([]);
    // No position or no crops module: nothing at all.
    expect(cropAdvice(rained, { ...FARM, latitude: null }, '2026-04-03')).toEqual([]);
    expect(cropAdvice(rained, { ...FARM, module_crops: 0 }, '2026-04-03')).toEqual([]);
  });

  it('keeps the card on Today while crops grow, with a calm line when there is nothing to advise', () => {
    const cycles = [cycle('c-mais', '2026-11-01')];
    expect(cropAdviceCard(data({ cycles, forecasts: [fc('2026-12-06')] }), FARM, '2026-12-05')).toEqual({ state: 'none', advice: [] });
    expect(cropAdviceCard(data({ cycles }), FARM, '2026-12-05')).toEqual({ state: 'waiting', advice: [] });
    expect(cropAdviceCard(data({ cycles, forecasts: [fc('2026-12-06', { wind_kmh: 25 })] }), FARM, '2026-12-05').state).toBe('advice');
    // Nothing growing, or no position: no card.
    expect(cropAdviceCard(data({ forecasts: [fc('2026-12-06')] }), FARM, '2026-12-05')).toBe(null);
    expect(cropAdviceCard(data({ cycles, forecasts: [fc('2026-12-06')] }), { ...FARM, latitude: null }, '2026-12-05')).toBe(null);
    expect(t('cropAdvice.none')).toContain('Rien à signaler pour demain');
  });

  it('flags a plot watered with the pump after rain for the owner', () => {
    const plots = [{ id: 'p1', farm_id: 'f1', name: 'Jardin' }];
    const fuel = [
      { id: 'u1', farm_id: 'f1', date: '2026-12-03', operation: 'pumping', plot_id: 'p1', litres: 4 },
      { id: 'u2', farm_id: 'f1', date: '2026-12-01', operation: 'pumping', plot_id: 'p1', litres: 4 },
      { id: 'u3', farm_id: 'f1', date: '2026-12-03', operation: 'pumping', tanks_filled: 2, litres: 4 },
    ];
    const rainfall = [{ farm_id: 'f1', date: '2026-12-02', strength: 'medium', mm: 22 }];
    const d = data({ fuel, rainfall, plots });
    expect(wateringAfterRain(d, FARM, '2026-11-29', '2026-12-05').map((w) => [w.row.id, w.mm])).toEqual([['u1', 22]]);
    const texts = alertsOf(d, { ...FARM, name: 'PAMÂ' }, '2026-12-05', t).map((a) => a.text);
    expect(texts).toContain('Arrosage au pompage le 03/12/2026 (Jardin) alors qu’il avait plu 22 mm : carburant à vérifier');
  });
});

describe('crop advice settings', () => {
  it('lets the owner set the seasons and the type of a crop, within limits', async () => {
    const a = await admin();
    const { owner, farm_id, manager } = await farmTeam(a);
    // A new farm takes the template's seasons (Badja).
    const farm = await env.DB.prepare('SELECT sowing1_from, sowing1_to, sowing2_from, sowing2_to, sowing_rain_mm, dry_spell_days FROM farms WHERE id = ?').bind(farm_id).first();
    expect(farm).toEqual({ sowing1_from: 3, sowing1_to: 5, sowing2_from: 8, sowing2_to: 9, sowing_rain_mm: 20, dry_spell_days: 10 });
    let r = await push(owner, [mut('farms', farm_id, { sowing1_from: 11, sowing1_to: 1, sowing2_from: null, sowing2_to: null })]);
    expect(r.body.rejected).toEqual([]);
    r = await push(owner, [mut('farms', farm_id, { sowing1_from: 13 })]);
    expect(r.body.rejected[0].code).toBe('invalid');
    const maize = await catalogId('crops', farm_id, 'Maïs');
    r = await push(owner, [mut('crops', maize, { crop_type: 'cereal' })]);
    expect(r.body.rejected).toEqual([]);
    r = await push(owner, [mut('crops', maize, { crop_type: 'flower' })]);
    expect(r.body.rejected[0].code).toBe('invalid');
    r = await push(manager, [mut('farms', farm_id, { dry_spell_days: 5 })]);
    expect(r.body.rejected.length).toBe(1);
  });
});
