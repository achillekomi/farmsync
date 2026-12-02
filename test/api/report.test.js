// The owner's dashboard and the Sunday report: margins per activity, alerts, the report
// text (shared/report.js), and the Sunday jobs (report kept in R2, e-mail, backup).
import { describe, it, expect } from 'vitest';
import { env, admin, push, mut, uuid, farmTeam, speciesId, catalogId, batch } from './helpers.js';
import { margins, weeklyReport, alertsOf, readyToSell, fmtMoney, fmtNumber } from '../../shared/report.js';
import { supplierDebt, managerCash } from '../../shared/money.js';
import { weeklyReports, weeklyBackup, pruneBackups, translator } from '../../src/cron.js';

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

  it('alerts and the report text', () => {
    const d = farmData(base());
    const r = weeklyReport(d, farm, '2026-11-29', t);
    expect(r.from).toBe('2026-11-23');
    expect(r.text.split('\n')[0]).toBe('FarmSync — SEPOPO Farm, semaine du 23/11/2026 au 29/11/2026');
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

describe('Sunday jobs', () => {
  it('each farm’s report is kept in R2; nothing is e-mailed without the Brevo key', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    await push(manager, [mut('batches', uuid(), batch(farm_id, await speciesId(farm_id), { code: 'R-1' }))]);
    const now = Date.UTC(2026, 11, 6, 19);
    const reports = await weeklyReports(env, now);
    const mine = reports.find((r) => r.farm_id === farm_id);
    expect(mine.sent).toBe(false);
    expect(mine.text).toContain('semaine du 30/11/2026 au 06/12/2026');
    const kept = await env.FILES.get(`reports/${farm_id}/2026-12-06.txt`);
    expect(await kept.text()).toBe(mine.text);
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
