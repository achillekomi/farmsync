// Weight tracking (shared/weights.js): the curve, the gain per day, the manager's
// explanation of a weighing far under the expected weight (server rules), the owner's
// control, the month's summary and its export for Excel.
import { describe, it, expect } from 'vitest';
import { env, admin, push, mut, del, uuid, farmTeam, speciesId, batch } from './helpers.js';
import { weighingsOf, expectedCurve, weightGap, lowWeighings, unexplained, periodWeighings, weighingLines, weighingsCsv, weighingsFileName, weighingsHtml } from '../../shared/weights.js';
import { feedControl } from '../../shared/stock.js';

const codes = (r) => r.body.rejected.map((x) => x.code);
const t = (key, vars = {}) => `${key}${Object.keys(vars).length ? JSON.stringify(vars) : ''}`;

// A small farm in memory, as the phone holds it.
function farmData(rows) {
  const all = { species: [], rations: [], batches: [], animals: [], livestock_events: [], control_weighings: [], attachments: [], farm_members: [], plots: [], sites: [], items: [], stock_movements: [], feed_bags: [], egg_collections: [], ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const species = [{ id: 'sp', farm_id: 'F', name: 'Poulet de chair' }];
const rations = [
  { id: 'r1', species_id: 'sp', stage: 'Démarrage', day_from: 1, day_to: 14, grams_per_day: 40, weight_start_kg: 0.04, weight_end_kg: 0.42 },
  { id: 'r2', species_id: 'sp', stage: 'Croissance', day_from: 15, day_to: 28, grams_per_day: 100, weight_start_kg: 0.42, weight_end_kg: 1.25 },
];
const b = { id: 'b1', farm_id: 'F', code: 'L-01', species_id: 'sp', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 100 };
const w = (id, date, kg, extra = {}) => ({ id, farm_id: 'F', batch_id: 'b1', type: 'weighing', date, average_weight_kg: kg, created_by: 'mgr', ...extra });
const members = [{ farm_id: 'F', user_id: 'mgr', role: 'manager' }, { farm_id: 'F', user_id: 'own', role: 'owner' }];

describe('weight curve', () => {
  it('lists the weighings with the expected weight and the gain per day', () => {
    const d = farmData({
      species, rations, batches: [b], farm_members: members,
      livestock_events: [w('w1', '2026-11-08', 0.25), w('w2', '2026-11-15', 0.55)],
      control_weighings: [{ id: 'c1', farm_id: 'F', batch_id: 'b1', date: '2026-11-15', average_weight_kg: 0.5 }],
    });
    const list = weighingsOf(d, 'batches', b);
    expect(list.map((x) => [x.date, x.by])).toEqual([['2026-11-08', 'manager'], ['2026-11-15', 'manager'], ['2026-11-15', 'owner']]);
    // 8 days old on 08/11: 0,04 + 0,38 × 7 / 13 = 0,24 kg expected.
    expect(list[0]).toMatchObject({ age: 8, kg: 0.25, expected: 0.24, gap: 4, gain: null });
    // 0,25 → 0,55 kg in 7 days = 43 g a day; expected 0,24 → 0,48 kg.
    expect(list[1]).toMatchObject({ age: 15, expected: 0.42, gain: 43, expectedGain: 26, days: 7 });
    // The owner's control is beside the curve, never in the gains.
    expect(list[2]).toMatchObject({ by: 'owner', gain: null });
    expect(expectedCurve(d, 'sp', 8, 20).map((p) => p.age)).toEqual([8, 14, 15, 20]);
    // Two weighings the same day: the server's order, the one not sent yet last.
    const same = farmData({ species, rations, batches: [b], livestock_events: [w('x2', '2026-11-15', 0.5, { seq: 20 }), w('x3', '2026-11-15', 0.45, { seq: 0 }), w('x1', '2026-11-15', 0.55, { seq: 10 })], control_weighings: [{ id: 'c', farm_id: 'F', batch_id: 'b1', date: '2026-11-15', average_weight_kg: 0.6 }] });
    expect(weighingsOf(same, 'batches', b).map((x) => x.kg)).toEqual([0.55, 0.5, 0.45, 0.6]);
    expect(expectedCurve(d, 'sp', null, 20)).toEqual([]);
  });

  it('asks why a weighing is far under the expected weight, and shows the missing explanations to the owner', () => {
    expect(weightGap(farmData({ species, rations, batches: [b] }), 'batches', b, '2026-11-18', 0.5)).toEqual({ expected: 0.61, gap: -18, low: true });
    expect(weightGap(farmData({ species, rations, batches: [b] }), 'batches', b, '2026-11-18', 0.55)).toMatchObject({ gap: -10, low: false });
    let d = farmData({ species, rations, batches: [b], farm_members: members, livestock_events: [w('w1', '2026-11-18', 0.5)] });
    expect(unexplained(d, 'batches', b)).toMatchObject({ kg: 0.5, gap: -18 });
    expect(lowWeighings(d, 'F', '2026-11-01', '2026-11-30')).toMatchObject([{ code: 'growth_low', cause: null, gap: -18 }]);
    expect(feedControl(d, 'F', '2026-11-01', '2026-11-20').filter((a) => a.code === 'growth_no_cause')).toHaveLength(1);
    // Explained: no longer an alert of the control, the explanation travels with it.
    d = farmData({ species, rations, batches: [b], farm_members: members, livestock_events: [w('w1', '2026-11-18', 0.5, { growth_cause: 'heat', growth_note: 'Trois jours à 40 °C' })] });
    expect(unexplained(d, 'batches', b)).toBe(null);
    expect(lowWeighings(d, 'F', '2026-11-01', '2026-11-30')[0]).toMatchObject({ cause: 'heat', note: 'Trois jours à 40 °C' });
    expect(feedControl(d, 'F', '2026-11-01', '2026-11-20').filter((a) => a.code === 'growth_no_cause')).toHaveLength(0);
    // The owner's own weighing needs no explanation.
    d = farmData({ species, rations, batches: [b], farm_members: members, livestock_events: [w('w1', '2026-11-18', 0.5, { created_by: 'own' })] });
    expect(lowWeighings(d, 'F', '2026-11-01', '2026-11-30')).toEqual([]);
  });

  it('sums up the month for the owner and exports it for Excel', () => {
    const d = farmData({
      species, rations, batches: [b], farm_members: members,
      livestock_events: [w('w0', '2026-10-31', 0.04), w('w1', '2026-11-08', 0.25), w('w2', '2026-11-18', 0.5, { growth_cause: 'other', growth_note: 'Aliment arrivé en retard; "lot 3"' })],
      control_weighings: [{ id: 'c1', farm_id: 'F', batch_id: 'b1', date: '2026-11-19', average_weight_kg: 0.52 }],
    });
    const month = periodWeighings(d, 'F', '2026-11-01', '2026-11-30');
    expect(month).toHaveLength(1);
    // Last weighing of the month against the one before the month: 0,04 → 0,5 kg in 18 days.
    expect(month[0]).toMatchObject({ name: 'L-01', n: 2, gain: 26, since: '2026-10-31', controls: 1 });
    expect(month[0].cause.growth_cause).toBe('other');
    const html = weighingsHtml(month, t);
    expect(html).toContain('weights.monthTitle');
    expect(html).toContain('class="neg"');
    expect(weighingsHtml([], t)).toContain('weights.none');
    const lines = weighingLines(d, 'F', '2026-11-01', '2026-11-30', t);
    expect(lines.map((l) => [l.date, l.by])).toEqual([['2026-11-08', 'weights.byManager'], ['2026-11-18', 'weights.byManager'], ['2026-11-19', 'weights.byOwner']]);
    const csv = weighingsCsv(lines, t);
    expect(csv.startsWith('﻿weights.col.date;weights.col.name;')).toBe(true);
    expect(csv).toContain('18/11/2026;L-01;Poulet de chair;;;18;0,5;;0,61;-18;25;');
    expect(csv).toContain('"Aliment arrivé en retard; ""lot 3"""');
    expect(weighingsFileName('Ferme PAMÂ', '2026-11')).toBe('pesees-ferme-pama-2026-11.csv');
  });
});

describe('the manager’s explanation on the server', () => {
  it('is given once, later if need be, and only on a weighing', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const bid = uuid();
    const e = uuid();
    const death = uuid();
    const species_id = await speciesId(farm_id);
    let r = await push(manager, [
      mut('batches', bid, batch(farm_id, species_id)),
      mut('livestock_events', e, { farm_id, batch_id: bid, date: '2026-11-18', type: 'weighing', average_weight_kg: 0.3, count: 10 }),
    ]);
    expect(r.body.rejected).toEqual([]);
    // "Autre" needs a few words; a cause only goes with a weighing.
    expect(codes(await push(manager, [mut('livestock_events', e, { growth_cause: 'other' })]))).toEqual(['growth_note_required']);
    expect(codes(await push(manager, [mut('livestock_events', death, { farm_id, batch_id: bid, date: '2026-11-18', type: 'culling', count: 1, growth_cause: 'heat' })]))).toEqual(['cause_weighing_only']);
    // The manager can't change the weighing itself, nor delete it.
    expect(codes(await push(manager, [mut('livestock_events', e, { average_weight_kg: 0.6 })]))).toEqual(['forbidden']);
    expect(codes(await push(manager, [del('livestock_events', e)]))).toEqual(['forbidden']);
    // He explains it later, once.
    expect((await push(manager, [mut('livestock_events', e, { growth_cause: 'feed_short', growth_note: 'Sacs finis le 15' })])).body.rejected).toEqual([]);
    expect(codes(await push(manager, [mut('livestock_events', e, { growth_cause: 'heat' })]))).toEqual(['forbidden']);
    // The owner corrects it.
    expect((await push(owner, [mut('livestock_events', e, { growth_cause: 'heat' })])).body.rejected).toEqual([]);
    const row = await env.DB.prepare('SELECT growth_cause, growth_note FROM livestock_events WHERE id = ?').bind(e).first();
    expect(row).toEqual({ growth_cause: 'heat', growth_note: 'Sacs finis le 15' });
    // An unknown cause is refused.
    expect(codes(await push(owner, [mut('livestock_events', e, { growth_cause: 'magic' })]))).toEqual(['invalid']);
  });
});
