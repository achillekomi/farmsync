// Deaths checked from afar: a photo of the dead animals, abnormal mortality alerts, the
// cause asked for every new death, and the losses (deaths by cause, value, stock lost).
import { describe, it, expect } from 'vitest';
import { admin, push, mut, uuid, farmTeam, speciesId, catalogId, batch, env } from './helpers.js';
import { mortalityCheck, deathsWithoutPhoto } from '../../shared/livestock.js';
import { alertsOf, lossSummary, weeklyReport } from '../../shared/report.js';
import { translator } from '../../src/cron.js';
import { SYNCED_TABLES } from '../../shared/tables.js';

const F = 'F';
const data = (deaths, extra = {}) => {
  const rows = {
    ...Object.fromEntries(SYNCED_TABLES.map((x) => [x, []])),
    species: [{ id: 'br', farm_id: F, name: 'Poulet de chair', group_name: 'poultry' }],
    batches: [{ id: 'L', farm_id: F, code: 'PC-1', species_id: 'br', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 500, status: 'active' }],
    livestock_events: deaths.map(([date, count], i) => ({ id: `e${i}`, farm_id: F, batch_id: 'L', type: 'death', date, count })),
    ...extra,
  };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
};
const alerts = (d, day) => alertsOf(d, { id: F, name: 'Ferme' }, day, translator('fr')).map((a) => [a.level, a.text]);

describe('deaths', () => {
  it('a day with 1 % of the batch dead, or 3 % in a week, is abnormal; a few deaths are not', () => {
    expect(mortalityCheck(data([['2026-12-01', 2], ['2026-12-03', 1]]), data([]).rows.batches[0], '2026-12-04')).toMatchObject({ week: 3, spike: null, abnormal: false });
    const spike = data([['2026-12-01', 1], ['2026-12-03', 6]]);
    expect(mortalityCheck(spike, spike.rows.batches[0], '2026-12-04')).toMatchObject({ week: 7, spike: { date: '2026-12-03', n: 6, pct: 1.2 }, abnormal: true });
    // 16 dead over the week, never 5 in a day: 3,2 % of the batch.
    const slow = data([['2026-11-28', 4], ['2026-11-29', 4], ['2026-12-01', 4], ['2026-12-03', 4]]);
    expect(mortalityCheck(slow, slow.rows.batches[0], '2026-12-04')).toMatchObject({ week: 16, spike: null, weekPct: 3.2, abnormal: true });
    // Out of the last 7 days: nothing.
    expect(mortalityCheck(spike, spike.rows.batches[0], '2026-12-20')).toBe(null);
  });

  it('the alerts say it, and count deaths without a photo', () => {
    const d = data([['2026-12-01', 1], ['2026-12-03', 6]], { attachments: [{ id: 'a', farm_id: F, parent_table: 'livestock_events', parent_id: 'e0' }] });
    expect(deathsWithoutPhoto(d, F, '2026-11-28', '2026-12-04').map((e) => e.id)).toEqual(['e1']);
    const out = alerts(d, '2026-12-04');
    expect(out).toContainEqual(['bad', 'PC-1 : 6 morts le 03/12/2026 (1,2 % du lot en un jour), mortalité anormale']);
    expect(out).toContainEqual(['warn', '1 mort(s) déclarée(s) sans photo']);
    expect(alerts(data([['2026-12-03', 2]]), '2026-12-04')).toContainEqual(['warn', 'PC-1 : 2 mort(s) en 7 jours']);
  });
});

describe('losses', () => {
  const lossData = () =>
    data(
      [],
      {
        diseases: [
          { id: 'nc', farm_id: F, name: 'Newcastle' },
          { id: 'sn', farm_id: F, name: 'Serpent' },
        ],
        species: [
          { id: 'br', farm_id: F, name: 'Poulet de chair', group_name: 'poultry' },
          { id: 'gt', farm_id: F, name: 'Chèvre', group_name: 'small_ruminants' },
        ],
        // 100 chicks bought 50 000 F, 25 kg of feed at 400 F/kg given: 60 000 F so far, 600 F a head.
        batches: [{ id: 'L', farm_id: F, code: 'PC-1', species_id: 'br', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 100, purchase_cost: 50000, status: 'active' }],
        items: [
          { id: 'feed', farm_id: F, name: 'Aliment chair', type: 'feed' },
          { id: 'maize', farm_id: F, name: 'Maïs', type: 'feed_ingredient' },
        ],
        units: [],
        stock_movements: [
          { id: 'in', farm_id: F, item_id: 'feed', type: 'entry', date: '2026-11-01', quantity: 100, total_cost: 40000 },
          { id: 'out', farm_id: F, item_id: 'feed', type: 'exit', batch_id: 'L', date: '2026-11-10', quantity: 25 },
          { id: 'min', farm_id: F, item_id: 'maize', type: 'entry', date: '2026-11-01', quantity: 50, total_cost: 10000 },
          { id: 'lost', farm_id: F, item_id: 'maize', type: 'loss', date: '2026-12-02', quantity: 10, note: 'rats' },
        ],
        // A goat bought 30 000 F, taken by a thief.
        animals: [
          { id: 'g1', farm_id: F, tag: 'C26-01', species_id: 'gt', sex: 'female', origin: 'bought', purchase_date: '2026-10-01', purchase_cost: 30000, status: 'present' },
          { id: 'g2', farm_id: F, tag: 'C26-02', species_id: 'gt', sex: 'female', origin: 'born_here', birth_date: '2026-01-01', status: 'present' },
          { id: 'g3', farm_id: F, tag: 'C26-03', species_id: 'gt', sex: 'male', origin: 'born_here', birth_date: '2026-01-01', status: 'sold' },
        ],
        livestock_events: [
          { id: 'd1', farm_id: F, batch_id: 'L', type: 'death', date: '2026-12-01', count: 4, disease_id: 'nc' },
          { id: 'd2', farm_id: F, batch_id: 'L', type: 'death', date: '2026-12-03', count: 2, disease_id: 'sn' },
          { id: 'd3', farm_id: F, batch_id: 'L', type: 'death', date: '2026-12-03', count: 1 }, // saved before the cause was asked
          { id: 'd4', farm_id: F, batch_id: 'L', type: 'death', date: '2026-11-20', count: 3, disease_id: 'nc' }, // before the period
          { id: 'g', farm_id: F, animal_id: 'g1', type: 'death', date: '2026-12-02', disease_id: 'vol' },
        ],
      }
    );

  it('counts the dead by species and cause, the mortality, and what they had cost', () => {
    const d = lossData();
    d.rows.diseases.push({ id: 'vol', farm_id: F, name: 'Vol' });
    d.byId.diseases.set('vol', d.rows.diseases[2]);
    const l = lossSummary(d, F, '2026-11-28', '2026-12-04');
    const [goat, chick] = l.species;
    // 7 chicks dead out of the 97 there at the start; each had cost 600 F.
    expect(chick).toMatchObject({ deaths: 7, exposed: 97, rate: 7.2, value: 4200 });
    expect(chick.causes).toEqual([{ name: 'Newcastle', n: 4 }, { name: 'Serpent', n: 2 }, { name: null, n: 1 }]);
    // The stolen goat (30 000 F), out of 2 goats (the sold one was gone before).
    expect(goat).toMatchObject({ deaths: 1, exposed: 2, rate: 50, value: 30000, causes: [{ name: 'Vol', n: 1 }] });
    // 10 kg of maize lost at 200 F/kg.
    expect(l.stock).toMatchObject([{ item: { name: 'Maïs' }, n: 1, value: 2000 }]);
    expect(l).toMatchObject({ deaths: 8, value: 36200 });

    const report = weeklyReport(d, { id: F, name: 'Ferme', module_crops: 0 }, '2026-12-04', translator('fr'));
    expect(report.sections.find((x) => x.title === 'Pertes').lines).toEqual([
      'Chèvre : 1 mort(s) (50 %), Vol 1, valeur 30 000 F',
      'Poulet de chair : 7 mort(s) (7,2 %), Newcastle 4, Serpent 2, sans cause 1, valeur 4 200 F',
      'Stock perdu : Maïs (1 fois), 2 000 F',
      'Valeur perdue : 36 200 F',
    ]);
    // A week with nothing lost: no part.
    expect(weeklyReport(d, { id: F, name: 'Ferme', module_crops: 0 }, '2026-12-20', translator('fr')).sections.some((x) => x.title === 'Pertes')).toBe(false);
  });

  it('a new death needs a cause; one saved before can still be corrected', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const b = uuid();
    await push(manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id)))]);
    const ev = { farm_id, batch_id: b, date: '2026-11-20', type: 'death', count: 2 };
    for (const who of [manager, owner]) expect((await push(who, [mut('livestock_events', uuid(), ev)])).body.rejected.map((x) => x.code)).toEqual(['cause_required']);
    const ok = await push(manager, [mut('livestock_events', uuid(), { ...ev, disease_id: await catalogId('diseases', farm_id, 'Cause inconnue') })]);
    expect(ok.body.rejected).toEqual([]);
    // A death saved without a cause (before the rule) stays correctable by the owner.
    const old = uuid();
    await env.DB.prepare(
      "INSERT INTO livestock_events (id, farm_id, batch_id, date, type, count, created_by, created_at, updated_by, updated_at, seq) VALUES (?, ?, ?, '2026-11-19', 'death', 3, 'x', 0, 'x', 0, 1)"
    ).bind(old, farm_id, b).run();
    expect((await push(owner, [mut('livestock_events', old, { count: 2 }, { reason: 'Mal compté' })])).body.rejected).toEqual([]);
  });
});
