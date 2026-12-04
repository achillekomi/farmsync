// Broods: eggs set to hatch under a hen or in an incubator, the hatch that starts the
// chicks' batch, who may record what, the turkey in the catalog, the egg stock, alerts.
import { describe, it, expect } from 'vitest';
import { env, admin, person, push, mut, del, uuid, farmTeam, speciesId, batch, pullAll } from './helpers.js';
import { broodState } from '../../shared/livestock.js';
import { stockLevel } from '../../shared/stock.js';
import { alertsOf } from '../../shared/report.js';
import { translator } from '../../src/cron.js';
import { SYNCED_TABLES } from '../../shared/tables.js';

const brood = (farm_id, species_id, extra = {}) => ({ farm_id, species_id, method: 'hen', set_date: '2026-11-10', eggs_set: 12, ...extra });
const codes = (r) => r.body.rejected.map((x) => x.code);

describe('broods', () => {
  it('the turkey is in the catalog, with 28 days of incubation', async () => {
    const tpl = await env.DB.prepare("SELECT * FROM species WHERE id = 'tpl-sp-turkey'").first();
    expect(tpl).toMatchObject({ farm_id: 'farm-template', name: 'Dinde', group_name: 'poultry', tracking: 'batch', gestation_days: 28 });
    // A new farm gets it from the template.
    const team = await farmTeam(await admin());
    expect(await speciesId(team.farm_id, 'Dinde')).toBeTruthy();
  });

  it('a manager sets eggs to hatch and records the hatch with the chicks’ batch, once', async () => {
    const team = await farmTeam(await admin());
    const local = await speciesId(team.farm_id, 'Poulet local');
    const hens = uuid();
    const id = uuid();
    let r = await push(team.manager, [mut('batches', hens, batch(team.farm_id, local)), mut('broods', id, brood(team.farm_id, local, { batch_id: hens, method: 'incubator' }))]);
    expect(r.body.rejected).toEqual([]);
    const chicks = uuid();
    r = await push(team.manager, [
      mut('batches', chicks, batch(team.farm_id, local, { arrival_date: '2026-12-01', age_at_arrival_days: 0, initial_headcount: 10 })),
      mut('broods', id, { hatch_date: '2026-12-01', chicks_hatched: 10, chicks_batch_id: chicks }),
    ]);
    expect(r.body.rejected).toEqual([]);
    const row = await env.DB.prepare('SELECT * FROM broods WHERE id = ?').bind(id).first();
    expect(row).toMatchObject({ batch_id: hens, method: 'incubator', eggs_set: 12, from_egg_stock: 0, chicks_hatched: 10, chicks_batch_id: chicks, created_by: team.manager.user.id });
    // Afterwards the manager changes nothing: neither the eggs nor the hatch.
    r = await push(team.manager, [mut('broods', id, { eggs_set: 15 }), mut('broods', id, { chicks_hatched: 9 }), del('broods', id)]);
    expect(codes(r)).toEqual(['forbidden', 'forbidden', 'forbidden']);
    // The owner corrects.
    r = await push(team.owner, [mut('broods', id, { chicks_hatched: 9 })]);
    expect(r.body.rejected).toEqual([]);
  });

  it('a viewer reads broods, another farm’s people neither read nor write them', async () => {
    const a = await admin();
    const team = await farmTeam(a);
    const other = await farmTeam(a);
    const viewer = await person(a, { farm_id: team.farm_id, role: 'viewer' });
    const sp = await speciesId(team.farm_id, 'Dinde');
    const id = uuid();
    expect((await push(team.owner, [mut('broods', id, brood(team.farm_id, sp))])).body.rejected).toEqual([]);
    expect(codes(await push(viewer, [mut('broods', uuid(), brood(team.farm_id, sp))]))).toEqual(['forbidden']);
    expect(codes(await push(other.manager, [mut('broods', uuid(), brood(team.farm_id, sp))]))).toEqual(['forbidden']);
    expect(codes(await push(other.owner, [mut('broods', id, { chicks_hatched: 3, hatch_date: '2026-12-01' })]))).toEqual(['forbidden']);
    expect((await pullAll(viewer)).rows.some((x) => x._t === 'broods' && x.id === id)).toBe(true);
    expect((await pullAll(other.owner)).rows.some((x) => x._t === 'broods')).toBe(false);
  });

  it('checks the method, the numbers, the dates and the farm of the species', async () => {
    const a = await admin();
    const team = await farmTeam(a);
    const other = await farmTeam(a);
    const sp = await speciesId(team.farm_id, 'Poulet local');
    const r = await push(team.manager, [
      mut('broods', uuid(), brood(team.farm_id, sp, { method: 'oven' })),
      mut('broods', uuid(), brood(team.farm_id, sp, { eggs_set: 0 })),
      mut('broods', uuid(), brood(team.farm_id, sp, { hatch_date: '2026-11-30', chicks_hatched: 13 })),
      mut('broods', uuid(), brood(team.farm_id, sp, { hatch_date: '2026-11-01', chicks_hatched: 3 })),
      mut('broods', uuid(), brood(team.farm_id, sp, { set_date: '2099-01-01' })),
      mut('broods', uuid(), brood(team.farm_id, await speciesId(other.farm_id, 'Poulet local'))),
      mut('broods', uuid(), { farm_id: team.farm_id, species_id: sp, set_date: '2026-11-10' }),
    ]);
    expect(codes(r)).toEqual(['invalid', 'invalid', 'hatched_more', 'hatch_before_set', 'future_date', 'no_ref', 'invalid']);
  });
});

describe('broods on the phone and in the report', () => {
  const F = 'F';
  const data = (broods, extra = {}) => {
    const rows = {
      ...Object.fromEntries(SYNCED_TABLES.map((x) => [x, []])),
      species: [{ id: 'hen', farm_id: F, name: 'Poulet local', group_name: 'poultry', gestation_days: 21 }, { id: 'turkey', farm_id: F, name: 'Dinde', group_name: 'poultry', gestation_days: 28 }],
      units: [{ id: 'tray', farm_id: F, name: 'plateau', kg_equivalent: null }],
      items: [{ id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product', usual_unit_id: 'tray' }],
      broods, ...extra,
    };
    return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
  };

  it('expected hatch from the species’ incubation, hatch rate, late after 3 days', () => {
    const d = data([
      { id: 'a', farm_id: F, species_id: 'turkey', set_date: '2026-11-01', eggs_set: 15 },
      { id: 'b', farm_id: F, species_id: 'hen', set_date: '2026-11-01', eggs_set: 12, hatch_date: '2026-11-22', chicks_hatched: 9 },
    ]);
    expect(broodState(d, d.byId.broods.get('a'), '2026-11-28')).toMatchObject({ expected: '2026-11-29', hatched: false, daysLeft: 1, late: false });
    expect(broodState(d, d.byId.broods.get('a'), '2026-12-03')).toMatchObject({ daysLeft: -4, late: true });
    expect(broodState(d, d.byId.broods.get('b'), '2026-12-03')).toMatchObject({ hatched: true, rate: 75, late: false });
  });

  it('eggs taken from the stock leave it', () => {
    const collections = [{ id: 'c', farm_id: F, batch_id: 'L', date: '2026-11-01', eggs_collected: 90, eggs_broken: 0 }];
    const d = data([{ id: 'a', farm_id: F, species_id: 'hen', set_date: '2026-11-02', eggs_set: 30, from_egg_stock: 1 }, { id: 'b', farm_id: F, species_id: 'hen', set_date: '2026-11-02', eggs_set: 30, from_egg_stock: 0 }], { egg_collections: collections });
    expect(stockLevel(d, d.byId.items.get('eggs'), '2026-11-01').usual).toBe(3);
    expect(stockLevel(d, d.byId.items.get('eggs'), '2026-11-02').usual).toBe(2);
  });

  it('the alerts say when a hatch is due and when it is late', () => {
    const d = data([
      { id: 'a', farm_id: F, species_id: 'turkey', set_date: '2026-11-01', eggs_set: 15 },
      { id: 'b', farm_id: F, species_id: 'hen', set_date: '2026-11-13', eggs_set: 12 },
    ]);
    const texts = alertsOf(d, { id: F, name: 'Ferme' }, '2026-12-03', translator('fr')).filter((x) => x.href?.startsWith('#/brood/'));
    expect(texts.map((x) => [x.href, x.level])).toEqual([['#/brood/a', 'warn'], ['#/brood/b', 'info']]);
    expect(texts[0].text).toContain('15 œufs');
  });
});
