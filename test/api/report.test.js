// The owner's dashboard and the Sunday report: margins per activity, alerts, the report
// text (shared/report.js), and the Sunday jobs (report kept in R2, e-mail, backup).
import { describe, it, expect } from 'vitest';
import { env, admin, push, mut, uuid, farmTeam, speciesId, catalogId, batch, call, pullAll, ofTable } from './helpers.js';
import { margins, recordMoney, weeklyReport, alertsOf, readyToSell, fmtMoney, fmtNumber } from '../../shared/report.js';
import { stockLevel, eggItem, movementsOf } from '../../shared/stock.js';
import { layingCheck } from '../../shared/livestock.js';
import { supplierDebt, managerCash } from '../../shared/money.js';
import { weeklyReports, weeklyBackup, pruneBackups, translator } from '../../src/cron.js';
import { sendReport, reportHtml, reportSubject } from '../../src/mail.js';
import { weeklyAccounts, monthlyAccounts } from '../../shared/accounting.js';
import { weeklyReportHtml } from '../../src/report-html.js';

const t = translator('fr');
const F = 'F';

function farmData(rows) {
  const tables = [
    'species', 'crops', 'items', 'units', 'categories', 'money_accounts', 'customers', 'batches', 'animals', 'livestock_events', 'rations', 'health_plan', 'diseases',
    'stock_movements', 'feed_bags', 'attachments', 'control_weighings', 'sales', 'repayments', 'cash_entries', 'owner_expenses', 'fixed_charges', 'investments',
    'crop_cycles', 'harvests', 'rainfall', 'fuel_log', 'workers', 'attendance', 'payments', 'correction_requests', 'matings', 'egg_collections',
  ];
  const all = { ...Object.fromEntries(tables.map((x) => [x, []])), ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}

const farm = { id: F, name: 'SEPOPO Farm', pump_type: 'generator', tank_capacity_l: 1000, livestock_water_share: 0.85, cash_alert_threshold: 50000, fuel_alert_threshold_l: 5, usage_alert_ratio: 0.3, module_crops: 1 };
const base = () => ({
  species: [{ id: 'broiler', farm_id: F, name: 'Poulet de chair', group_name: 'poultry', water_l_per_head: 0.3 }],
  crops: [{ id: 'pepper', farm_id: F, name: 'Piment', irrigated: 1, days_to_first_harvest: 75 }],
  items: [
    { id: 'feed', farm_id: F, name: 'Aliment démarrage', type: 'feed', usual_unit_id: 'bag' },
    { id: 'chicken', farm_id: F, name: 'Poulet de chair', type: 'animal', usual_unit_id: 'head' },
    { id: 'chili', farm_id: F, name: 'Piment frais', type: 'harvest', usual_unit_id: null },
  ],
  units: [{ id: 'bag', farm_id: F, name: 'sac 50 kg', kg_equivalent: 50 }, { id: 'head', farm_id: F, name: 'tête', kg_equivalent: null }],
  categories: [{ id: 'fuelcat', farm_id: F, name: 'Carburant', direction: 'out' }, { id: 'feedcat', farm_id: F, name: 'Aliment bétail', direction: 'out' }, { id: 'vet', farm_id: F, name: 'Vaccins et soins', direction: 'out' }],
  money_accounts: [{ id: 'cash', farm_id: F, name: 'Caisse espèces', kind: 'cash', opening_balance: 100000 }],
  batches: [{ id: 'b', farm_id: F, code: 'PC-1', species_id: 'broiler', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 100, purchase_cost: 50000, status: 'active' }],
  stock_movements: [
    { id: 'in', farm_id: F, date: '2026-11-01', type: 'entry', item_id: 'feed', quantity: 4, unit_id: 'bag', total_cost: 60000 }, // 300 F a kg
    { id: 'out', farm_id: F, date: '2026-11-20', type: 'exit', item_id: 'feed', quantity: 50, unit_id: null, batch_id: 'b' },
  ],
  sales: [
    { id: 's1', farm_id: F, date: '2026-11-28', item_id: 'chicken', quantity: 10, unit_price: 3500, paid_now: 35000, account_id: 'cash', batch_id: 'b', quantity_heads: 10 },
    { id: 's2', farm_id: F, date: '2026-11-29', item_id: 'chili', quantity: 20, unit_price: 500, paid_now: 10000, account_id: 'cash' },
  ],
  crop_cycles: [{ id: 'c', farm_id: F, code: 'PIM-1', crop_id: 'pepper', sowing_date: '2026-09-01', status: 'in_progress' }],
  harvests: [{ id: 'h', farm_id: F, date: '2026-11-25', cycle_id: 'c', item_id: 'chili', quantity: 30, unit_id: null }],
  cash_entries: [
    { id: 'v', farm_id: F, date: '2026-11-10', account_id: 'cash', direction: 'out', category_id: 'vet', amount: 8000, species_id: 'broiler' },
    { id: 'f', farm_id: F, date: '2026-11-01', account_id: 'cash', direction: 'out', category_id: 'feedcat', amount: 60000, species_id: 'broiler' }, // counted when given
    { id: 'g', farm_id: F, date: '2026-11-12', account_id: 'cash', direction: 'out', category_id: 'fuelcat', amount: 3000 },
  ],
  workers: [{ id: 'yao', farm_id: F, name: 'Yao', daily_rate: 2000, pay_type: 'daily' }],
  attendance: [{ id: 'a', farm_id: F, worker_id: 'yao', date: '2026-11-27', days: 1, crop_id: 'pepper' }],
  fixed_charges: [{ id: 'k', farm_id: F, name: 'Gardien', amount_per_month: 30000, payment_day: 5, start_date: '2026-11-01' }],
  investments: [{ id: 'i', farm_id: F, date: '2026-11-15', what: 'Poulailler', type: 'building', amount: 1200000, species_id: 'broiler' }], // 10 years: 10 000 F a month
  fuel_log: [
    { id: 'buy', farm_id: F, date: '2026-11-01', operation: 'fuel_purchase', litres: 20, purchase_cost: 14000, account_id: 'cash' },
    { id: 'p', farm_id: F, date: '2026-11-26', operation: 'pumping', litres: 10, tanks_filled: 3, pumping_hours: 2 },
  ],
});

describe('margins and the Sunday report', () => {
  it('margins per activity: sales against every cost, nothing counted twice', () => {
    const d = farmData(base());
    const m = Object.fromEntries(margins(d, farm, '2026-11-29').map((a) => [a.key, a]));
    // Broilers: 35 000 F of sales; 50 000 bought, 8 000 vet, 15 000 of feed given (50 kg at 300 F),
    // one month of the building (10 000), 85 % of the 7 000 F of pumping fuel.
    expect(m['species:broiler']).toMatchObject({ income: 35000, purchase: 50000, spent: 8000, feed: 15000, investment: 10000, water: 5950 });
    expect(m['species:broiler'].margin).toBe(35000 - 50000 - 8000 - 15000 - 10000 - 5950);
    // Chili: the harvest's crop gets its sale, a day of work and the rest of the water.
    expect(m['crop:pepper']).toMatchObject({ income: 10000, labour: 2000, water: 1050 });
    // Whole farm: the guard (one month due) and the fuel bought as a cash expense.
    expect(m.general).toMatchObject({ fixed: 30000, spent: 3000 });
  });

  it('an animal bought: its price in the species margin, out of the account that paid, in the week spent', () => {
    const rows = base();
    rows.species.push({ id: 'goat', farm_id: F, name: 'Chèvre', group_name: 'small_ruminants', water_l_per_head: 0 });
    rows.money_accounts.push({ id: 'owner', farm_id: F, name: 'Payé par le propriétaire', kind: 'owner_paid', opening_balance: 0 });
    rows.animals = [
      { id: 'g1', farm_id: F, tag: 'C26-01', species_id: 'goat', sex: 'female', origin: 'bought', status: 'present', purchase_date: '2026-11-24', purchase_cost: 25000, account_id: 'cash' },
      { id: 'g2', farm_id: F, tag: 'C26-02', species_id: 'goat', sex: 'male', origin: 'bought', status: 'present', purchase_date: '2026-11-02', purchase_cost: 40000, account_id: 'owner' },
      { id: 'g3', farm_id: F, tag: 'C26-03', species_id: 'goat', sex: 'female', origin: 'bought', status: 'present', purchase_date: '2026-12-02', purchase_cost: 30000, account_id: 'cash' }, // after the day
    ];
    const d = farmData(rows);
    const m = Object.fromEntries(margins(d, farm, '2026-11-29').map((a) => [a.key, a]));
    expect(m['species:goat']).toMatchObject({ purchase: 65000, costs: 65000 });
    expect(m['species:broiler'].purchase).toBe(50000); // a batch without an account still counts in the margin
    expect(managerCash(d, F, '2026-11-29')).toBe(60000 - 25000); // the owner's goat leaves the manager's cash alone
    const r = weeklyReport(d, farm, '2026-11-29', t);
    expect(r.text).toContain('Caisse espèces : 35 000 F');
    // This week: 25 000 F for the goat (the owner's goat was bought earlier), no cash entry.
    expect(r.text).toContain(t('report.spentWeek', { n: fmtMoney(25000) }));
  });

  it('the result of a batch and of an animal: purchase, feed, care, sales; care paid counts in the margin', () => {
    const rows = base();
    rows.livestock_events = [
      { id: 'e1', farm_id: F, date: '2026-11-05', type: 'vaccine', batch_id: 'b', cost: 4000 },
      { id: 'e2', farm_id: F, date: '2026-11-06', type: 'purchase', batch_id: 'b', count: 10, cost: 6000 }, // 10 more chicks
      { id: 'e3', farm_id: F, date: '2026-12-01', type: 'care', batch_id: 'b', cost: 9000 }, // after the day
    ];
    rows.species.push({ id: 'goat', farm_id: F, name: 'Chèvre', group_name: 'small_ruminants', water_l_per_head: 0 });
    rows.animals = [{ id: 'g', farm_id: F, tag: 'C26-01', species_id: 'goat', sex: 'male', origin: 'bought', status: 'present', purchase_date: '2026-11-02', purchase_cost: 40000, account_id: 'cash' }];
    rows.stock_movements.push({ id: 'out2', farm_id: F, date: '2026-11-21', type: 'exit', item_id: 'feed', quantity: 10, unit_id: null, animal_id: 'g' });
    rows.sales.push({ id: 's3', farm_id: F, date: '2026-11-28', item_id: 'chicken', quantity: 1, unit_price: 60000, paid_now: 60000, account_id: 'cash', animal_id: 'g' });
    const d = farmData(rows);
    // Batch: 50 000 + 6 000 bought, 15 000 of feed (50 kg at 300 F), 4 000 of care; 35 000 sold; 110 heads.
    expect(recordMoney(d, 'batches', d.byId.batches.get('b'), '2026-11-29')).toMatchObject({ purchase: 56000, feed: 15000, care: 4000, cost: 75000, perHead: 682, sold: 35000, result: -40000 });
    // Goat: 40 000 bought, 3 000 of feed, sold 60 000.
    expect(recordMoney(d, 'animals', d.byId.animals.get('g'), '2026-11-29')).toMatchObject({ purchase: 40000, feed: 3000, care: 0, cost: 43000, perHead: 43000, sold: 60000, result: 17000 });
    const m = Object.fromEntries(margins(d, farm, '2026-11-29').map((a) => [a.key, a]));
    expect(m['species:broiler']).toMatchObject({ purchase: 56000, care: 4000 });
    expect(m['species:goat']).toMatchObject({ purchase: 40000, feed: 3000, income: 60000 });
  });

  it('alerts and the report text', () => {
    const rows = base();
    // The feed was counted this week (150 kg left): no count is overdue.
    rows.stock_movements.push({ id: 'cnt', farm_id: F, date: '2026-11-28', type: 'count', item_id: 'feed', quantity: 150, unit_id: null });
    const d = farmData(rows);
    const r = weeklyReport(d, farm, '2026-11-29', t);
    expect(r.from).toBe('2026-11-23');
    expect(r.text.split('\n')[0]).toBe('SEPOPO Farm — semaine du 23/11/2026 au 29/11/2026');
    expect(r.text).toContain('Caisse espèces : 60 000 F'); // 100 000 + 45 000 − 8 000 − 60 000 − 3 000 − 14 000 of fuel
    expect(r.text).toContain('Ventes de la semaine : 45 000 F (2)');
    expect(r.text).toContain('Poulet de chair : 90 têtes, 10 vendu(s)');
    expect(r.text).toContain('Pas de pluie');
    expect(r.text).toContain('PIM-1 : 89 jours, récolte prévue le 15/11/2026, 30 kg récoltés cette semaine');
    expect(r.text).toContain('1 pompage(s), 3 polytank(s) remplis');
    expect(r.text).toContain('Carburant utilisé : 10 L, reste 10 L');
    expect(r.text).toContain('Piment : ventes 10 000 F');
    expect(r.text).toContain('ATTENTION : rien n’a été saisi cette semaine'); // the rows above have no created_at
    expect(r.text).toContain('✅ Rien d’urgent');
    expect(alertsOf(d, { ...farm, cash_alert_threshold: 70000 }, '2026-11-29', t).map((a) => a.text)).toContain('Caisse basse : 60 000 F (seuil 70 000 F)');
    expect(alertsOf(d, { ...farm, cash_alert_threshold: null }, '2026-11-29', t).some((a) => a.text.startsWith('Caisse basse'))).toBe(false);
  });

  it('a farm without the Livestock module: no feed control in the report, the crops still there', () => {
    const rows = base();
    const d = farmData({ ...rows, species: [], batches: [], stock_movements: [], sales: rows.sales.filter((x) => !x.batch_id) });
    const withAnimals = weeklyReport(d, farm, '2026-11-29', t).text;
    expect(withAnimals).toContain('CONTRÔLE DE L’ALIMENT');
    const r = weeklyReport(d, { ...farm, module_livestock: 0 }, '2026-11-29', t).text;
    expect(r).not.toContain('CONTRÔLE DE L’ALIMENT');
    expect(r).not.toContain('Aliment donné');
    expect(r).toContain('PIM-1 : 89 jours');
  });

  it('ready to sell: at the target age, or when a day of feed costs more than the weight gained', () => {
    const d = farmData({
      ...base(),
      species: [{ id: 'broiler', farm_id: F, name: 'Poulet de chair', group_name: 'poultry', target_sale_age_days: 45, sale_price_per_kg: 1500 }],
      rations: [{ id: 'r', farm_id: F, species_id: 'broiler', stage: 'Finition', day_from: 22, day_to: 60, grams_per_day: 150, feed_id: 'feed', weight_start_kg: 1, weight_end_kg: 2.9 }],
    });
    const b = d.rows.batches[0];
    expect(readyToSell(d, 'batches', b, '2026-11-20', 90)).toBe(null); // 20 days old
    expect(readyToSell(d, 'batches', b, '2026-12-15', 90)).toMatchObject({ reason: 'age' });
    // Gain 0,05 kg a day × 1 500 F = 75 F, feed 150 g × 300 F = 45 F: keep them; at 600 F a kg of feed, sell.
    expect(readyToSell(d, 'batches', b, '2026-12-01', 90)).toBe(null);
    d.rows.stock_movements[0].total_cost = 120000;
    expect(readyToSell(d, 'batches', b, '2026-12-01', 90)).toMatchObject({ reason: 'cost', gainValue: 75, feedCost: 90 });
  });

  it('growth, feed against the ration and cares in the alerts and the report', () => {
    const rations = [{ id: 'r', farm_id: F, species_id: 'broiler', stage: 'Croissance', day_from: 1, day_to: 60, grams_per_day: 100, feed_id: 'feed', weight_start_kg: 0.04, weight_end_kg: 2.4 }];
    const plan = [{ id: 'gumboro', farm_id: F, species_id: 'broiler', intervention: 'Gumboro', age_days: 14 }];
    const d = farmData({
      ...base(),
      rations,
      health_plan: plan,
      // Gumboro due on 14/11 and done on 24/11, without a photo of the vial.
      livestock_events: [{ id: 'v', farm_id: F, batch_id: 'b', type: 'vaccine', health_plan_id: 'gumboro', date: '2026-11-24' }],
    });
    const alerts = alertsOf(d, farm, '2026-11-29', t).map((a) => a.text);
    expect(alerts).toContain('À peser, rien depuis 14 jours (1) : PC-1');
    expect(alerts).toContain('1 vaccin(s) ou déparasitage(s) sans photo du produit');
    const r = weeklyReport(d, farm, '2026-11-29', t);
    expect(r.text).toContain('PC-1 : Gumboro fait avec 10 jours de retard (le 24/11/2026)');
    // 23/11 to 28/11 (7 days before Sunday): ~92 heads × 100 g a day, nothing given that week.
    expect(r.text).toMatch(/PC-1 : 0 kg donnés pour [\d,]+ kg prévus en 7 jours \(100 % de moins\)/);
    // A weighing far under the expected weight.
    d.rows.livestock_events.push({ id: 'w', farm_id: F, batch_id: 'b', type: 'weighing', average_weight_kg: 0.8, date: '2026-11-28' });
    expect(alertsOf(d, farm, '2026-11-29', t).map((a) => a.text)).toContain('PC-1 : poids 0,8 kg au lieu de 1,12 kg (-29 %), vérifier la ration. Le gérant ne l’a pas encore expliqué');
    // With the manager's explanation.
    Object.assign(d.rows.livestock_events.at(-1), { growth_cause: 'heat', growth_note: 'trois jours à 40 °C' });
    expect(alertsOf(d, farm, '2026-11-29', t).map((a) => a.text)).toContain('PC-1 : poids 0,8 kg au lieu de 1,12 kg (-29 %), vérifier la ration. Explication du gérant : Chaleur (trois jours à 40 °C)');
  });

  it('the weight read on the photo of the scale against the manager’s weighing', () => {
    const d = farmData({
      ...base(),
      livestock_events: [{ id: 'w', farm_id: F, batch_id: 'b', type: 'weighing', average_weight_kg: 1.2, count: 2, date: '2026-11-27' }, { id: 'w2', farm_id: F, batch_id: 'b', type: 'weighing', average_weight_kg: 1, date: '2026-11-28' }],
      attachments: [
        { id: 'p1', farm_id: F, parent_table: 'livestock_events', parent_id: 'w', kind: 'scale', read_status: 'ok', read_kg: 1.0 },
        { id: 'p2', farm_id: F, parent_table: 'livestock_events', parent_id: 'w', kind: 'scale', read_status: 'ok', read_kg: 1.0 },
      ],
    });
    const r = weeklyReport(d, farm, '2026-11-29', t);
    expect(r.text).toContain('PC-1 (27/11/2026) : le gérant a saisi 1,2 kg, la photo de la balance montre 1 kg (+20 %)');
    expect(r.text).toContain('1 pesée(s) sans photo de la balance ou avec un poids illisible');
  });

  it('a feed mill debt on the first day is typed as the amount owed', () => {
    const d = farmData({ ...base(), money_accounts: [...base().money_accounts, { id: 'mill', farm_id: F, name: 'Dette provenderie', kind: 'supplier_debt', opening_balance: 40000 }] });
    expect(supplierDebt(d, F, '2026-11-29')).toBe(40000);
    expect(managerCash(d, F, '2026-11-29')).toBe(60000); // the debt is not the manager's money
  });

  it('numbers and money are written the French way', () => {
    expect(fmtMoney(1250000)).toBe('1 250 000 F');
    expect(fmtNumber(12.5)).toBe('12,5');
    expect(fmtNumber(-3)).toBe('-3');
  });
});

describe('eggs: stock and laying', () => {
  // A farm of 100 layers; eggs counted in trays of 30 (1,8 kg a tray).
  const layers = (collections, extra = {}) =>
    farmData({
      species: [{ id: 'layer', farm_id: F, name: 'Pondeuse', group_name: 'poultry' }],
      units: [{ id: 'tray', farm_id: F, name: 'plateau (30 œufs)', kg_equivalent: 1.8 }],
      items: [
        { id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product', usual_unit_id: 'tray', created_at: 1 },
        { id: 'other', farm_id: F, name: 'Œufs de caille', type: 'animal_product', usual_unit_id: 'tray', created_at: 2 },
        { id: 'manure', farm_id: F, name: 'Fiente', type: 'animal_product', usual_unit_id: null },
      ],
      batches: [{ id: 'L', farm_id: F, code: 'PO-1', species_id: 'layer', arrival_date: '2026-06-01', age_at_arrival_days: 120, initial_headcount: 100, status: 'active' }],
      egg_collections: collections.map(([date, collected, broken = 0], i) => ({ id: `c${i}`, farm_id: F, batch_id: 'L', date, eggs_collected: collected, eggs_broken: broken })),
      ...extra,
    });
  const days = (from, n, eggs, broken = 0) => Array.from({ length: n }, (_, i) => [`2026-11-${String(from + i).padStart(2, '0')}`, eggs, broken]);

  it('good eggs come into the farm’s eggs product, sales take them out, a count shows the gap', () => {
    const d = layers(days(23, 7, 92, 2), {
      sales: [{ id: 's', farm_id: F, date: '2026-11-28', item_id: 'eggs', quantity: 10, unit_id: 'tray', unit_price: 2500, paid_now: 25000, account_id: 'cash' }],
      stock_movements: [{ id: 'n', farm_id: F, date: '2026-11-29', type: 'count', item_id: 'eggs', quantity: 9, unit_id: 'tray', created_at: 99 }],
    });
    expect(eggItem(d, F).id).toBe('eggs');
    expect(movementsOf(d, 'other').length).toBe(0);
    // 90 good eggs a day: 6 days = 18 trays, 10 sold leaves 8; with the 29th, 11 trays,
    // 9 counted: 2 trays missing (stock in kg, 1,8 kg a tray).
    const lv = stockLevel(d, d.byId.items.get('eggs'), '2026-11-28');
    expect(lv.usual).toBe(8);
    const counted = stockLevel(d, d.byId.items.get('eggs'), '2026-11-29');
    expect(counted.counts[0]).toMatchObject({ before: 19.8, counted: 16.2, alert: true });
    expect(counted.usual).toBe(9);
  });

  it('no eggs product, no egg stock', () => {
    const d = layers(days(23, 7, 90));
    d.rows.items = d.rows.items.filter((i) => i.id !== 'eggs' && i.id !== 'other');
    expect(eggItem(d, F)).toBe(null);
  });

  it('laying under the farm’s threshold, or dropping against the week before, is an alert', () => {
    const steady = layers([...days(16, 7, 80), ...days(23, 7, 78)]);
    expect(layingCheck(steady, { ...farm, laying_alert_threshold: 0.6 }, steady.byId.batches.get('L'), '2026-11-29')).toMatchObject({ pct: 78, before: 80, low: false, drop: false, slide: false });
    expect(alertsOf(steady, { ...farm, laying_alert_threshold: 0.6 }, '2026-11-29', t).some((a) => a.text.includes('ponte'))).toBe(false);

    const low = alertsOf(steady, { ...farm, laying_alert_threshold: 0.8 }, '2026-11-29', t).map((a) => a.text);
    expect(low).toContain('PO-1 : ponte à 78 % sur 7 jours, sous le seuil de 80 %');

    // Two collections on one day add up; the hens count once.
    const twice = layers([...days(16, 7, 80), ...days(23, 7, 40), ...days(23, 7, 25)]);
    const drop = alertsOf(twice, { ...farm, laying_alert_threshold: 0.6 }, '2026-11-29', t).map((a) => a.text);
    expect(drop).toContain('PO-1 : la ponte baisse, 65 % sur 7 jours contre 80 % la semaine d’avant');
  });

  it('dead hens lower the hens counted', () => {
    const d = layers(days(23, 7, 72), {
      livestock_events: [{ id: 'm', farm_id: F, batch_id: 'L', date: '2026-11-20', type: 'death', count: 10 }],
    });
    expect(layingCheck(d, { ...farm, laying_alert_threshold: 0.6 }, d.byId.batches.get('L'), '2026-11-29').pct).toBe(80);
  });
});

describe('the Sunday e-mail: income statement and charts', () => {
  const day = '2026-11-29'; // a Sunday
  const d = () => {
    const rows = base();
    rows.customers = [{ id: 'kofi', farm_id: F, name: 'Kofi <b>', opening_credit: 0 }];
    rows.sales.push({ id: 's3', farm_id: F, date: '2026-11-27', item_id: 'chicken', quantity: 4, unit_price: 3500, paid_now: 4000, account_id: 'cash', customer_id: 'kofi', batch_id: 'b', quantity_heads: 4 });
    return farmData(rows);
  };

  it('the week, the month and since the start, from the same operations as the accounting report', () => {
    const data = d();
    const a = weeklyAccounts(data, farm, day, t);
    const tot = a.result.totals;
    expect(tot.week.income).toBe(35000 + 10000 + 14000);
    for (const p of ['week', 'month', 'total']) expect(tot[p].result).toBe(tot[p].income - tot[p].spending);
    // November so far = the accounting report of November (nothing after the 29th).
    // (investments apart: the 1 200 000 F building).
    const nov = monthlyAccounts(data, farm, '2026-11', t);
    expect(tot.month.income).toBe(nov.totals.income);
    expect(tot.month.investments).toBe(1200000);
    expect(tot.month.spending + tot.month.investments).toBe(nov.totals.spending);
    expect(tot.month.afterInvestments).toBe(tot.month.result - 1200000);
    expect(a.result.spending.map((x) => x.label)).not.toContain('Investissements');
    // Sales split by activity; every line adds up to the totals.
    const labels = a.result.income.map((x) => x.label);
    expect(labels).toContain('Ventes : Poulet de chair');
    expect(labels).toContain('Ventes : Piment');
    expect(a.result.income.reduce((n, x) => n + x.total, 0)).toBe(tot.total.income);
    expect(a.result.spending.reduce((n, x) => n + x.week, 0)).toBe(tot.week.spending);
    // 8 weeks, oldest first, the last one is this week.
    expect(a.weeks).toHaveLength(8);
    expect(a.weeks[7]).toMatchObject({ from: '2026-11-23', to: day, income: tot.week.income });
    expect(a.weeks[0].from).toBe('2026-10-05');
    // Margins as on the dashboard; money and debts.
    expect(a.margins.map((m) => m.name)).toContain('Poulet de chair');
    expect(a.money.credits).toEqual({ total: 10000, list: [{ name: 'Kofi <b>', amount: 10000 }] });
    expect(a.money.available).toBe(a.money.accounts.reduce((n, x) => n + x.amount, 0));
  });

  it('only more than 8 categories are put together under "Autres"', () => {
    const rows = base();
    rows.categories = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, farm_id: F, name: `Dépense ${i}`, direction: 'out' }));
    rows.cash_entries = rows.categories.map((c, i) => ({ id: `e${i}`, farm_id: F, date: '2026-11-25', account_id: 'cash', direction: 'out', category_id: c.id, amount: 1000 * (i + 1) }));
    const a = weeklyAccounts(farmData(rows), farm, day, t);
    expect(a.result.spending).toHaveLength(8);
    expect(a.result.spending[7]).toMatchObject({ others: true, label: expect.stringContaining('Autres') });
    expect(a.result.spending.reduce((n, x) => n + x.total, 0)).toBe(a.result.totals.total.spending);
  });

  it('the e-mail: alerts, figures, bars without SVG, what was typed escaped, money parts not twice', () => {
    const data = d();
    const report = weeklyReport(data, farm, day, t);
    const html = weeklyReportHtml(report, weeklyAccounts(data, farm, day, t), t, { skip: [t('report.s.money'), t('report.s.margins')] });
    expect(html).toContain('SEPOPO Farm — semaine du 23/11/2026 au 29/11/2026');
    expect(html).toContain('Compte de résultat');
    expect(html).toContain('Recettes et dépenses des 8 dernières semaines');
    expect(html).toContain('Marge par activité depuis le début');
    expect(html).toContain('Après investissements');
    expect(html).toContain('La ferme doit au propriétaire');
    expect(html).toContain('59&nbsp;000&nbsp;F'); // the week's income
    expect(html).toContain('Kofi &lt;b&gt;');
    expect(html).not.toContain('Kofi <b>');
    expect(html).not.toMatch(/<svg|<script|<style/);
    // The text's "Argent" and "Marges" parts are replaced; the others stay.
    expect(html).not.toContain(`>${t('report.s.money')}<`);
    expect(html).toContain(`>${t('report.s.herd')}<`);
    expect(report.alerts.length ? html.includes('À vérifier') : html.includes('Rien d’urgent')).toBe(true);
  });
});

describe('Sunday jobs', () => {
  it('each farm’s report is kept in R2; nothing is e-mailed without recipients', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    await push(manager, [mut('batches', uuid(), batch(farm_id, await speciesId(farm_id), { code: 'R-1' }))]);
    const now = Date.UTC(2026, 11, 6, 19);
    const reports = await weeklyReports(env, now);
    const mine = reports.find((r) => r.farm_id === farm_id);
    expect(mine.sent).toBe(false);
    expect(mine.mail.code).toBe('mail_no_recipients');
    expect(mine.text).toContain('semaine du 30/11/2026 au 06/12/2026');
    const kept = await env.FILES.get(`reports/${farm_id}/2026-12-06.txt`);
    expect(await kept.text()).toBe(mine.text);
    expect(await (await env.FILES.get(`reports/${farm_id}/2026-12-06.html`)).text()).toBe(mine.html);
  });

  it('the backup copies every table, and old backups are pruned after a year', async () => {
    await admin();
    const now = Date.UTC(2026, 11, 6, 19);
    const res = await weeklyBackup(env, now);
    expect(res.tables.users).toBeGreaterThan(0);
    expect(res.tables.farms).toBeGreaterThan(0);
    const users = JSON.parse(await (await env.FILES.get('backup/2026-12-06/users.json')).text());
    expect(users.length).toBe(res.tables.users);
    await env.FILES.put('backup/2025-11-01/farms.json', '[]');
    expect(await pruneBackups(env, now)).toBe(1);
    expect(await env.FILES.get('backup/2026-12-06/farms.json')).not.toBe(null);
  });
});

describe('Report e-mail (Cloudflare Email Service)', () => {
  const fakeMail = (fail) => {
    const sent = [];
    return { sent, send: async (m) => { if (fail) throw Object.assign(new Error('refused'), { code: fail }); sent.push(m); return { messageId: 'm1' }; } };
  };
  const sepopo = { id: 'F', name: 'SEPOPO Farm', report_recipients: 'a@x.test, b@x.test', report_from: 'rapport@sepopo.efermes.com' };

  it('goes from the farm’s own address, with the farm’s name as sender', async () => {
    const EMAIL = fakeMail();
    const res = await sendReport({ EMAIL }, sepopo, '*Rapport SEPOPO Farm*\n\n• Caisse : 5 000 F');
    expect(res).toEqual({ sent: true, to: ['a@x.test', 'b@x.test'] });
    const m = EMAIL.sent[0];
    expect(m.from).toEqual({ email: 'rapport@sepopo.efermes.com', name: 'SEPOPO Farm' });
    expect(m.to).toEqual(['a@x.test', 'b@x.test']);
    expect(m.subject).toBe('Rapport SEPOPO Farm');
    expect(m.text).toContain('Caisse : 5 000 F');
    expect(m.html).toContain('<b>Rapport SEPOPO Farm</b>');
  });

  it('a farm without its own address uses REPORT_FROM; none at all is not sent', async () => {
    const EMAIL = fakeMail();
    const farm = { ...sepopo, report_from: null };
    expect((await sendReport({ EMAIL, REPORT_FROM: 'rapport@efermes.com' }, farm, 'x')).sent).toBe(true);
    expect(EMAIL.sent[0].from.email).toBe('rapport@efermes.com');
    expect(await sendReport({ EMAIL }, farm, 'x')).toEqual({ sent: false, code: 'mail_no_sender' });
    expect((await sendReport({}, sepopo, 'x')).code).toBe('mail_sender_not_ready');
  });

  it('Cloudflare refusals become plain reasons', async () => {
    expect((await sendReport({ EMAIL: fakeMail('E_RECIPIENT_PLAN_RESTRICTED') }, sepopo, 'x')).code).toBe('mail_recipient_unverified');
    expect((await sendReport({ EMAIL: fakeMail('E_SENDER_DOMAIN_NOT_CONFIGURED') }, sepopo, 'x')).code).toBe('mail_sender_not_ready');
    expect(await sendReport({ EMAIL: fakeMail('E_DAILY_LIMIT_EXCEEDED') }, sepopo, 'x')).toMatchObject({ sent: false, code: 'mail_failed', detail: 'E_DAILY_LIMIT_EXCEEDED' });
  });

  it('the subject drops the stars and the HTML escapes what was typed', () => {
    expect(reportSubject('*Rapport A* \nsuite')).toBe('Rapport A');
    expect(reportHtml('<script>*x*')).toContain('&lt;script&gt;<b>x</b>');
  });

  it('the Sunday job sends each farm’s report from its address', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const r = await push(owner, [mut('farms', farm_id, { report_recipients: 'owner@farm.test' })]);
    expect(r.body.rejected).toEqual([]);
    expect((await push(a, [mut('farms', farm_id, { report_from: 'rapport@sepopo.efermes.com' })])).body.rejected).toEqual([]);
    const EMAIL = fakeMail();
    const reports = await weeklyReports({ ...env, EMAIL }, Date.UTC(2026, 11, 6, 19));
    expect(reports.find((x) => x.farm_id === farm_id).sent).toBe(true);
    const m = EMAIL.sent.find((x) => x.to.includes('owner@farm.test'));
    expect(m.from.email).toBe('rapport@sepopo.efermes.com');
    expect(m.subject).not.toContain('*');
    // The text for phones that show no HTML, the e-mail with its income statement.
    expect(m.text).toContain('ARGENT');
    expect(m.html).toContain('Compte de résultat');
  });

  it('the sender address is a single valid e-mail, set by the admin only', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const bad = await push(a, [mut('farms', farm_id, { report_from: 'a@x.test, b@x.test' })]);
    expect(bad.body.rejected.length).toBe(1);
    const no = await push(manager, [mut('farms', farm_id, { report_from: 'a@x.test' })]);
    expect(no.body.rejected.length).toBe(1);
    // The owner can't pick another sender (another farm's address, for example)…
    const owners = await push(owner, [mut('farms', farm_id, { report_from: 'rapport@other.efermes.com' })]);
    expect(owners.body.rejected[0].code).toBe('forbidden');
    // …but still sets the recipients, and sees the address the admin chose.
    expect((await push(owner, [mut('farms', farm_id, { report_recipients: 'owner@farm.test' })])).body.rejected).toEqual([]);
    expect((await push(a, [mut('farms', farm_id, { report_from: 'rapport@farm.efermes.com' })])).body.rejected).toEqual([]);
    const seen = ofTable((await pullAll(owner)).rows, 'farms').find((f) => f.id === farm_id);
    expect(seen.report_from).toBe('rapport@farm.efermes.com');
  });

  it('only the owner or an admin can send a test, and it says what is missing', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    expect((await call('POST', '/api/report/test', { token: manager.token, body: { farm_id } })).status).toBe(403);
    const none = await call('POST', '/api/report/test', { token: owner.token, body: { farm_id } });
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('mail_no_recipients');
    await push(owner, [mut('farms', farm_id, { report_recipients: 'owner@farm.test' })]);
    const noSender = await call('POST', '/api/report/test', { token: owner.token, body: { farm_id } });
    expect(noSender.body.code).toBe('mail_no_sender');
  });
});
