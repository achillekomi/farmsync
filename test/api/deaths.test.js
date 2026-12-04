// Deaths checked from afar: a photo of the dead animals, and abnormal mortality alerts.
import { describe, it, expect } from 'vitest';
import { mortalityCheck, deathsWithoutPhoto } from '../../shared/livestock.js';
import { alertsOf } from '../../shared/report.js';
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
