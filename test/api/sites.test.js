// Sites and housings: farm → sites (zones inside the farm) → housings with a capacity →
// batches and animals. The template's main site, who may set up and move what, and the
// figures site by site and housing by housing.
import { describe, it, expect } from 'vitest';
import { env, admin, person, push, mut, uuid, farmTeam, speciesId, batch, animal } from './helpers.js';
import { housingOf } from '../../shared/livestock.js';
import { housingReport, overCapacity, siteOf, waterNeeds, siteShares } from '../../shared/sites.js';
import { alertsOf, siteMoney, staffCost } from '../../shared/report.js';
import { translator } from '../../src/cron.js';
import { SYNCED_TABLES } from '../../shared/tables.js';
import { monthlyAccounts, monthlySeries } from '../../shared/accounting.js';
import { accountsHtml } from '../../shared/accounting-html.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

describe('sites and housings', () => {
  it('the template has a main site holding its plots; a new farm gets its own copy', async () => {
    const site = await env.DB.prepare("SELECT * FROM sites WHERE id = 'site-main-farm-template'").first();
    expect(site).toMatchObject({ farm_id: 'farm-template', name: 'Site principal' });
    const tplPlots = (await env.DB.prepare("SELECT * FROM plots WHERE farm_id = 'farm-template' AND deleted = 0").all()).results;
    expect(tplPlots.length).toBeGreaterThan(0);
    expect(tplPlots.every((p) => p.site_id === 'site-main-farm-template')).toBe(true);
    expect(tplPlots.find((p) => p.name === 'Poulailler 1').kind).toBe('henhouse');
    expect(tplPlots.find((p) => p.name === 'Porcherie').kind).toBe('pigsty');

    const team = await farmTeam(await admin());
    const sites = (await env.DB.prepare('SELECT * FROM sites WHERE farm_id = ? AND deleted = 0').bind(team.farm_id).all()).results;
    expect(sites.map((s) => s.name)).toEqual(['Site principal']);
    const plots = (await env.DB.prepare('SELECT * FROM plots WHERE farm_id = ? AND deleted = 0').bind(team.farm_id).all()).results;
    expect(plots.every((p) => p.site_id === sites[0].id)).toBe(true);
  });

  it('the owner sets up sites and housings; a manager moves an animal, not set up', async () => {
    const a = await admin();
    const team = await farmTeam(a);
    const other = await farmTeam(a);
    const viewer = await person(a, { farm_id: team.farm_id, role: 'viewer' });
    const [north, h1, h2] = [uuid(), uuid(), uuid()];
    expect(codes(await push(team.manager, [mut('sites', uuid(), { farm_id: team.farm_id, name: 'Site nord' })]))).toEqual(['forbidden']);
    let r = await push(team.owner, [
      mut('sites', north, { farm_id: team.farm_id, name: 'Site nord' }),
      mut('plots', h1, { farm_id: team.farm_id, name: 'Enclos chèvres', kind: 'pen', site_id: north, capacity_heads: 12 }),
      mut('plots', h2, { farm_id: team.farm_id, name: 'Enclos boucs', kind: 'pen', site_id: north }),
    ]);
    expect(r.body.rejected).toEqual([]);
    // Checked: a capacity of at least 1, a site of the same farm, a known kind.
    const otherSite = uuid();
    expect((await push(other.owner, [mut('sites', otherSite, { farm_id: other.farm_id, name: 'Zone volailles' })])).body.rejected).toEqual([]);
    r = await push(team.owner, [
      mut('plots', uuid(), { farm_id: team.farm_id, name: 'X', kind: 'pen', capacity_heads: 0 }),
      mut('plots', uuid(), { farm_id: team.farm_id, name: 'Y', kind: 'pen', site_id: otherSite }),
      mut('plots', uuid(), { farm_id: team.farm_id, name: 'Z', kind: 'castle' }),
    ]);
    expect(r.body.rejected.length).toBe(3);

    const goat = await speciesId(team.farm_id, 'Chèvre');
    const g = uuid();
    expect((await push(team.manager, [mut('animals', g, animal(team.farm_id, goat, { plot_id: h1 }))])).body.rejected).toEqual([]);
    const move = (extra = {}) => mut('animal_moves', uuid(), { farm_id: team.farm_id, animal_id: g, date: '2026-11-20', to_plot_id: h2, ...extra });
    expect((await push(team.manager, [move()])).body.rejected).toEqual([]);
    expect(codes(await push(team.manager, [move({ date: '2099-01-01' }), move({ to_plot_id: null })]))).toEqual(['future_date', 'invalid']);
    expect(codes(await push(viewer, [move()]))).toEqual(['forbidden']);
    expect(codes(await push(other.manager, [move()]))).toEqual(['forbidden']);
  });

  it('counts heads, places and the period figures where each one was that day', () => {
    const rows = Object.fromEntries(SYNCED_TABLES.map((x) => [x, []]));
    rows.sites = [
      { id: 'N', farm_id: 'F', name: 'Site nord' },
      { id: 'S', farm_id: 'F', name: 'Zone volailles' },
    ];
    rows.plots = [
      { id: 'P1', farm_id: 'F', name: 'Poulailler 1', kind: 'henhouse', site_id: 'S', capacity_heads: 300 },
      { id: 'P2', farm_id: 'F', name: 'Poulailler 2', kind: 'henhouse', site_id: 'S', capacity_heads: 500 },
      { id: 'E1', farm_id: 'F', name: 'Enclos', kind: 'pen', site_id: 'N', capacity_heads: 2 },
      { id: 'C', farm_id: 'F', name: 'Champ', kind: 'field', site_id: 'N' },
    ];
    rows.batches = [{ id: 'L', farm_id: 'F', code: 'PO-1', species_id: 'sp', arrival_date: '2026-06-01', initial_headcount: 400, plot_id: 'P1', status: 'active' }];
    rows.batch_moves = [{ id: 'm1', farm_id: 'F', batch_id: 'L', date: '2026-11-20', to_plot_id: 'P2' }];
    rows.animals = [
      { id: 'A1', farm_id: 'F', tag: 'C26-01', species_id: 'g', sex: 'female', status: 'present', plot_id: 'E1' },
      { id: 'A2', farm_id: 'F', tag: 'C26-02', species_id: 'g', sex: 'female', status: 'present', plot_id: 'E1' },
      { id: 'A3', farm_id: 'F', tag: 'C26-03', species_id: 'g', sex: 'male', status: 'present', plot_id: 'P1' },
      { id: 'A4', farm_id: 'F', tag: 'C26-04', species_id: 'g', sex: 'male', status: 'present' },
    ];
    rows.animal_moves = [{ id: 'am', farm_id: 'F', animal_id: 'A3', date: '2026-11-25', to_plot_id: 'E1' }];
    rows.livestock_events = [
      { id: 'e1', farm_id: 'F', batch_id: 'L', date: '2026-11-15', type: 'death', count: 5 },
      { id: 'e2', farm_id: 'F', batch_id: 'L', date: '2026-11-22', type: 'death', count: 3 },
    ];
    rows.egg_collections = [{ id: 'o1', farm_id: 'F', batch_id: 'L', date: '2026-11-18', eggs_collected: 250 }];
    rows.items = [{ id: 'feed', farm_id: 'F', name: 'Aliment ponte', type: 'feed' }];
    rows.stock_movements = [{ id: 's1', farm_id: 'F', batch_id: 'L', date: '2026-11-21', type: 'exit', item_id: 'feed', quantity: 40 }];
    const d = { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };

    expect(housingOf(d, 'batches', rows.batches[0])).toBe('P2');
    expect(housingOf(d, 'batches', rows.batches[0], '2026-11-19')).toBe('P1');
    expect(housingOf(d, 'animals', rows.animals[2])).toBe('E1');
    expect(siteOf(d, 'animals', rows.animals[2])).toBe('N');

    const rep = housingReport(d, 'F', '2026-11-01', '2026-11-30');
    expect(rep.sites.map((x) => x.site.name)).toEqual(['Site nord', 'Zone volailles']);
    const [nord, volailles] = rep.sites;
    // The field has no animals: only the housing is listed.
    expect(nord.housings.map((h) => h.plot.id)).toEqual(['E1']);
    expect(nord.housings[0]).toMatchObject({ heads: 3, capacity: 2, over: true });
    const [p1, p2] = volailles.housings;
    // The batch is in henhouse 2 now; the death and eggs before the move stay in henhouse 1.
    expect(p1).toMatchObject({ heads: 0, deaths: 5, eggs: 250, feedKg: 0 });
    expect(p2).toMatchObject({ heads: 392, deaths: 3, feedKg: 40, over: false, full: false });
    expect(volailles.totals).toMatchObject({ heads: 392, capacity: 800, deaths: 8, eggs: 250 });
    expect(rep.loose).toMatchObject({ heads: 1 });
    expect(rep.loose.animals.map((a) => a.tag)).toEqual(['C26-04']);

    expect(overCapacity(d, 'F').map((o) => [o.plot.id, o.heads])).toEqual([['E1', 3]]);
    const farm = { id: 'F', name: 'Ferme', laying_alert_threshold: 0.6 };
    const alerts = alertsOf(d, farm, '2026-11-30', translator('fr'));
    expect(alerts.some((x) => x.text.includes('Enclos : 3 têtes pour 2 places'))).toBe(true);
  });

  it('the month site by site: what each site’s livestock cost and brought in', () => {
    const rows = Object.fromEntries(SYNCED_TABLES.map((x) => [x, []]));
    rows.sites = [
      { id: 'site-main-F', farm_id: 'F', name: 'Site principal' },
      { id: 'N', farm_id: 'F', name: 'Site nord' },
    ];
    rows.plots = [
      { id: 'P1', farm_id: 'F', name: 'Poulailler 1', kind: 'henhouse', site_id: 'site-main-F' },
      { id: 'E1', farm_id: 'F', name: 'Enclos', kind: 'pen', site_id: 'N' },
    ];
    rows.batches = [
      { id: 'L', farm_id: 'F', code: 'PO-1', species_id: 'sp', arrival_date: '2026-12-02', initial_headcount: 100, purchase_cost: 50000, plot_id: 'P1', status: 'active' },
      { id: 'OLD', farm_id: 'F', code: 'PO-0', species_id: 'sp', arrival_date: '2026-10-01', initial_headcount: 50, purchase_cost: 20000, plot_id: 'P1', status: 'active' },
    ];
    rows.animals = [{ id: 'A1', farm_id: 'F', tag: 'C26-01', species_id: 'g', sex: 'female', status: 'present', origin: 'born_here', plot_id: 'E1' }];
    rows.sales = [{ id: 's1', farm_id: 'F', animal_id: 'A1', date: '2026-12-04', item_id: 'i', quantity: 1, unit_price: 35000, paid_now: 35000 }];
    const d = { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
    const list = siteMoney(d, 'F', '2026-12-01', '2026-12-06');
    expect(list.map((x) => x.site.name)).toEqual(['Site principal', 'Site nord']);
    // The batch bought in October counts in October, not in this month.
    expect(list[0]).toMatchObject({ purchase: 50000, cost: 50000, sold: 0, result: -50000 });
    expect(list[1]).toMatchObject({ cost: 0, sold: 35000, result: 35000 });
  });

  it('the staff and the pumping fuel go to the sites, with nothing more entered', () => {
    const rows = Object.fromEntries(SYNCED_TABLES.map((x) => [x, []]));
    rows.farms = [{ id: 'F', name: 'Ferme', pump_type: 'generator', tank_capacity_l: 1000 }];
    rows.species = [
      { id: 'hen', farm_id: 'F', name: 'Pondeuse', water_l_per_head: 0.3 },
      { id: 'goat', farm_id: 'F', name: 'Chèvre', water_l_per_head: 4 },
    ];
    rows.sites = [
      { id: 'site-main-F', farm_id: 'F', name: 'Site principal' },
      { id: 'N', farm_id: 'F', name: 'Site nord' },
    ];
    rows.plots = [
      { id: 'P1', farm_id: 'F', name: 'Poulailler 1', kind: 'henhouse', site_id: 'site-main-F' },
      { id: 'E1', farm_id: 'F', name: 'Enclos', kind: 'pen', site_id: 'N' },
      { id: 'C', farm_id: 'F', name: 'Champ', kind: 'field', site_id: 'N' },
    ];
    rows.batches = [{ id: 'L', farm_id: 'F', code: 'PO-1', species_id: 'hen', arrival_date: '2026-10-01', initial_headcount: 100, plot_id: 'P1', status: 'active' }];
    rows.animals = Array.from({ length: 5 }, (_, i) => ({ id: `A${i}`, farm_id: 'F', tag: `C26-0${i}`, species_id: 'goat', sex: 'female', status: 'present', origin: 'born_here', plot_id: 'E1' }));
    rows.workers = [{ id: 'W', farm_id: 'F', name: 'Kodjo', role: 'worker', pay_type: 'daily', daily_rate: 2000 }];
    rows.attendance = [1, 2, 3, 4, 5].map((n) => ({ id: `at${n}`, farm_id: 'F', worker_id: 'W', date: `2026-12-0${n}`, days: 1 }));
    rows.items = [{ id: 'fuel', farm_id: 'F', name: 'Gasoil', type: 'fuel' }];
    rows.fuel_log = [
      { id: 'f0', farm_id: 'F', date: '2026-12-01', operation: 'fuel_purchase', litres: 20, purchase_cost: 20000 },
      { id: 'f1', farm_id: 'F', date: '2026-12-02', operation: 'pumping', litres: 4, tanks_filled: 2 },
      { id: 'f2', farm_id: 'F', date: '2026-12-03', operation: 'pumping', litres: 2, plot_id: 'C', start_time: '07:00', end_time: '08:00' },
    ];
    const d = { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };

    // 100 hens × 0,3 L = 30 L a day on the main site, 5 goats × 4 L = 20 L on the north site.
    const w = waterNeeds(d, 'F');
    expect(w.byHousing.get('P1')).toBeCloseTo(30);
    expect(w.bySite.get('N')).toBeCloseTo(20);
    expect([...siteShares(d, 'F')].map(([id, x]) => [id, Math.round(x * 100)])).toEqual([['site-main-F', 60], ['N', 40]]);

    let [main, north] = siteMoney(d, 'F', '2026-12-01', '2026-12-06');
    // Staff: 5 days at 2 000 F = 10 000 F, 60 % / 40 %. Fuel at 1 000 F a litre: the field's
    // 2 L to the north site, the tanks' 4 L by the animals' water (60 % / 40 %).
    expect(main).toMatchObject({ labour: 6000, fuel: 2400 });
    expect(north).toMatchObject({ labour: 4000, fuel: 3600 });
    expect(main.cost).toBe(8400);

    // The owner sets the parts himself.
    rows.sites[0].labour_share = 0.25;
    rows.sites[1].labour_share = 0.75;
    [main, north] = siteMoney(d, 'F', '2026-12-01', '2026-12-06');
    expect([main.labour, north.labour]).toEqual([2500, 7500]);
    expect([main.fuel, north.fuel]).toEqual([2400, 3600]); // the fuel still follows the water
  });

  it('the staff: what it cost this month, what was paid, what is still owed, counted once', () => {
    const rows = Object.fromEntries(SYNCED_TABLES.map((x) => [x, []]));
    rows.workers = [
      { id: 'D', farm_id: 'F', name: 'Kodjo', role: 'worker', pay_type: 'daily', daily_rate: 2000 },
      { id: 'M', farm_id: 'F', name: 'Ama', role: 'manager', pay_type: 'monthly' },
    ];
    rows.attendance = [1, 2, 3].map((n) => ({ id: `a${n}`, farm_id: 'F', worker_id: 'D', date: `2026-12-0${n}`, days: 1 }));
    rows.fixed_charges = [{ id: 'C', farm_id: 'F', name: 'Salaire Ama', worker_id: 'M', amount_per_month: 40000, payment_day: 5, start_date: '2026-11-01' }];
    rows.payments = [{ id: 'p1', farm_id: 'F', worker_id: 'D', date: '2026-12-04', amount: 4000 }];
    rows.cash_entries = [{ id: 'c1', farm_id: 'F', date: '2026-12-05', direction: 'out', amount: 40000, fixed_charge_id: 'C' }];
    const d = { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
    const s = staffCost(d, 'F', '2026-12-01', '2026-12-06');
    expect(s).toMatchObject({ days: 3, daysCost: 6000, monthly: 40000, cost: 46000, paid: 44000 });
    // Kodjo: 3 days (6 000 F) − 4 000 F paid; Ama: November and December due, December paid.
    expect(s.owed).toBe(2000 + 40000);
  });

  it('the monthly report: key figures, a chart by site and one for the staff', () => {
    const rows = Object.fromEntries(SYNCED_TABLES.map((x) => [x, []]));
    rows.workers = [{ id: 'D', farm_id: 'F', name: 'Kodjo', role: 'worker', pay_type: 'daily', daily_rate: 2000 }];
    rows.attendance = [1, 2].map((n) => ({ id: `a${n}`, farm_id: 'F', worker_id: 'D', date: `2026-11-0${n}`, days: 1 }));
    const d = { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
    const t = translator('fr');
    const farm = { id: 'F', name: 'Ferme' };
    const a = monthlyAccounts(d, farm, '2026-11', t);
    expect(a.sites).toHaveLength(1);
    expect(a.sites[0]).toMatchObject({ site: null, labour: 4000, cost: 4000 });
    const series = monthlySeries(d, farm, '2026-11', t);
    expect(series.at(-1).staff).toBe(4000);
    const html = accountsHtml(a, series, t);
    expect(html).toContain('acc-kpis');
    expect(html).toContain('data-site-chart');
    expect(html).toContain('Personnel, 6 derniers mois');
  });
});
