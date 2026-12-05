// Vaccines, care and the vet (shared/vet.js): every cost counted once, in the batch's
// cost, the species' margin, the account that paid and the accountant's journal.
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, catalogId, speciesId, batch } from './helpers.js';
import { margins, recordMoney, alertsOf } from '../../shared/report.js';
import { monthlyAccounts } from '../../shared/accounting.js';
import { balances } from '../../shared/money.js';
import { stockLevel } from '../../shared/stock.js';
import { vetDoubles, doseChecks, lotsInStock, expiryAlerts, expiredUses, onlyExpired } from '../../shared/vet.js';
import { translator } from '../../src/cron.js';

const t = translator('fr');
const F = 'F';
const codes = (r) => r.body.rejected.map((x) => x.code);

function farmData(rows) {
  const tables = [
    'species', 'crops', 'items', 'units', 'categories', 'money_accounts', 'customers', 'batches', 'animals', 'livestock_events', 'rations', 'health_plan', 'diseases',
    'stock_movements', 'feed_bags', 'attachments', 'control_weighings', 'sales', 'repayments', 'cash_entries', 'owner_expenses', 'fixed_charges', 'investments',
    'crop_cycles', 'harvests', 'rainfall', 'fuel_log', 'workers', 'attendance', 'payments', 'correction_requests', 'matings', 'egg_collections', 'vet_visits',
  ];
  const all = { ...Object.fromEntries(tables.map((x) => [x, []])), ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}

const farm = { id: F, name: 'Ferme PAMÂ', pump_type: 'manual', module_crops: 0 };
const base = () => ({
  species: [{ id: 'broiler', farm_id: F, name: 'Poulet de chair', group_name: 'poultry', water_l_per_head: 0 }, { id: 'goat', farm_id: F, name: 'Chèvre', group_name: 'small_ruminants', water_l_per_head: 0 }],
  items: [
    { id: 'nd', farm_id: F, name: 'Vaccin Newcastle', type: 'vet_product', usual_unit_id: 'dose' },
    { id: 'seed', farm_id: F, name: 'Semences piment', type: 'seed', usual_unit_id: 'sachet' },
  ],
  units: [{ id: 'dose', farm_id: F, name: 'dose', kg_equivalent: null }, { id: 'sachet', farm_id: F, name: 'sachet', kg_equivalent: null }],
  categories: [{ id: 'vet', farm_id: F, name: 'Vaccins et soins', direction: 'out' }, { id: 'tools', farm_id: F, name: 'Petit matériel', direction: 'out' }],
  money_accounts: [
    { id: 'cash', farm_id: F, name: 'Caisse espèces', kind: 'cash', opening_balance: 200000 },
    { id: 'debt', farm_id: F, name: 'Dette provenderie', kind: 'supplier_debt', opening_balance: 0 },
  ],
  batches: [{ id: 'b', farm_id: F, code: 'PC-1', species_id: 'broiler', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 100, status: 'active' }],
  animals: [{ id: 'g', farm_id: F, tag: 'C26-01', species_id: 'goat', sex: 'male', origin: 'born_here', status: 'present' }],
  stock_movements: [
    // 1 000 doses of Newcastle bought on credit for 20 000 F: 20 F a dose.
    { id: 'in', farm_id: F, date: '2026-11-02', type: 'entry', item_id: 'nd', quantity: 1000, unit_id: 'dose', total_cost: 20000, account_id: 'debt' },
    // 100 doses given to the batch (2 000 F), through a vaccine event.
    { id: 'out', farm_id: F, date: '2026-11-08', type: 'exit', item_id: 'nd', quantity: 100, unit_id: 'dose', batch_id: 'b', event_id: 'v1' },
    // Seeds bought from the cash: a cost of the farm when bought.
    { id: 'seeds', farm_id: F, date: '2026-11-03', type: 'entry', item_id: 'seed', quantity: 2, unit_id: 'sachet', total_cost: 3000, account_id: 'cash' },
  ],
  livestock_events: [
    { id: 'v1', farm_id: F, date: '2026-11-08', type: 'vaccine', batch_id: 'b', product_id: 'nd', count: 100 },
    // The vaccinator paid 5 000 F from the cash.
    { id: 'v2', farm_id: F, date: '2026-11-20', type: 'care', batch_id: 'b', cost: 5000, account_id: 'cash' },
  ],
  vet_visits: [
    { id: 'visit', farm_id: F, date: '2026-11-15', vet_name: 'Dr Kossi', animal_id: 'g', diagnosis: 'Boiterie', fee: 10000, account_id: 'cash', next_visit: '2026-11-30' },
    { id: 'farmvisit', farm_id: F, date: '2026-11-16', vet_name: 'Dr Kossi', fee: 4000, account_id: 'cash' }, // the whole farm
  ],
  cash_entries: [
    // Antibiotics for the batch, bought at the pharmacy and noted in the cash book.
    { id: 'c1', farm_id: F, date: '2026-11-22', account_id: 'cash', direction: 'out', category_id: 'vet', amount: 7000, species_id: 'broiler', batch_id: 'b' },
  ],
});

describe('vaccines, care and the vet: counted once', () => {
  it('in the batch, the species, the accounts and the journal', () => {
    const d = farmData(base());
    const day = '2026-11-29';
    // The batch: 2 000 F of vaccine from the stock, 5 000 F of care; 7 000 F from the cash book.
    expect(recordMoney(d, 'batches', d.byId.batches.get('b'), day)).toMatchObject({ care: 7000, other: 7000, cost: 14000 });
    // The goat: the vet's fee.
    expect(recordMoney(d, 'animals', d.byId.animals.get('g'), day)).toMatchObject({ care: 10000, cost: 10000 });
    const m = Object.fromEntries(margins(d, farm, day).map((a) => [a.key, a]));
    // Broilers: care 7 000 + the cash book's 7 000; the 20 000 F of vaccine bought is not a cost until used.
    expect(m['species:broiler']).toMatchObject({ care: 7000, spent: 7000, costs: 14000 });
    expect(m['species:goat']).toMatchObject({ care: 10000, costs: 10000 });
    // The farm: the visit for the whole farm and the seeds.
    expect(m.general).toMatchObject({ spent: 4000 + 3000 });
    // Accounts: 200 000 − 3 000 seeds − 5 000 care − 10 000 − 4 000 visits − 7 000 cash book; 20 000 owed to the supplier.
    const bal = Object.fromEntries(balances(d, F, day).map((b) => [b.account.id, b.balance]));
    expect(bal).toEqual({ cash: 171000, debt: -20000 });
    // The accountant sees each payment once, with its category.
    const a = monthlyAccounts(d, farm, '2026-11', t);
    const out = a.operations.filter((o) => o.out).map((o) => [o.category, o.out, o.account]);
    expect(out).toEqual(
      expect.arrayContaining([
        ['Achats pour le stock', 20000, 'Dette provenderie'],
        ['Achats pour le stock', 3000, 'Caisse espèces'],
        ['Vaccins et soins', 5000, 'Caisse espèces'],
        ['Vétérinaire', 10000, 'Caisse espèces'],
        ['Vétérinaire', 4000, 'Caisse espèces'],
        ['Vaccins et soins', 7000, 'Caisse espèces'],
      ])
    );
    expect(out.length).toBe(6);
    expect(a.operations.find((o) => o.out === 10000).label).toBe('Dr Kossi, C26-01');
    // The vaccine left the stock.
    expect(stockLevel(d, d.byId.items.get('nd'), day).level).toBe(900);
  });

  it('the same health spending noted twice, a visit without its bill, the next visit', () => {
    const rows = base();
    // The care's 5 000 F also noted in the cash book two days later.
    rows.cash_entries.push({ id: 'twice', farm_id: F, date: '2026-11-22', account_id: 'cash', direction: 'out', category_id: 'vet', amount: 5000, species_id: 'broiler' });
    // Same amount but not health spending: no alert.
    rows.cash_entries.push({ id: 'tool', farm_id: F, date: '2026-11-21', account_id: 'cash', direction: 'out', category_id: 'tools', amount: 5000 });
    // Two visits this week, one with its bill.
    rows.vet_visits = rows.vet_visits.map((v) => ({ ...v, date: '2026-11-25' }));
    rows.attachments = [{ id: 'p', farm_id: F, parent_table: 'vet_visits', parent_id: 'farmvisit' }];
    const d = farmData(rows);
    expect(vetDoubles(d, F, '2026-11-16', '2026-11-29').map((x) => [x.entry.id, x.other.row.id])).toEqual([['twice', 'v2']]);
    const alerts = alertsOf(d, farm, '2026-11-29', t).map((a) => a.text);
    expect(alerts).toContain('Peut-être noté deux fois : 5 000 F le 22/11/2026 dans la Caisse, et un soin du 20/11/2026');
    expect(alerts).toContain('1 visite(s) du vétérinaire avec honoraires, sans photo de la facture');
    expect(alerts).toContain('Le vétérinaire Dr Kossi revient le 30/11/2026');
  });
});

describe('vaccine controls: the right dose, the expiry date, the opened vial', () => {
  const rows = () => {
    const r = base();
    r.items[0].doses_per_vial = 100;
    r.items.push({ id: 'ivo', farm_id: F, name: 'Ivermectine', type: 'vet_product', usual_unit_id: 'ml', dose_per_head: 2 });
    r.units.push({ id: 'ml', farm_id: F, name: 'ml', kg_equivalent: null });
    r.stock_movements = [
      { id: 'lotA', farm_id: F, date: '2026-10-01', type: 'entry', item_id: 'nd', quantity: 500, unit_id: 'dose', lot_number: 'A1', expiry_date: '2026-11-20' },
      { id: 'lotB', farm_id: F, date: '2026-11-01', type: 'entry', item_id: 'nd', quantity: 500, unit_id: 'dose', lot_number: 'B2', expiry_date: '2027-01-10' },
      { id: 'ivoIn', farm_id: F, date: '2026-11-01', type: 'entry', item_id: 'ivo', quantity: 100, unit_id: 'ml' },
      // 97 hens vaccinated from one vial of 100: 3 doses lost with the opened vial.
      { id: 'x1', farm_id: F, date: '2026-11-25', type: 'exit', item_id: 'nd', quantity: 100, unit_id: 'dose', batch_id: 'b', event_id: 'e1' },
      // 40 hens, three vials taken: one more than needed.
      { id: 'x2', farm_id: F, date: '2026-11-26', type: 'exit', item_id: 'nd', quantity: 200, unit_id: 'dose', batch_id: 'b', event_id: 'e2' },
      // The goat needs 2 ml: 1 ml given.
      { id: 'x3', farm_id: F, date: '2026-11-27', type: 'exit', item_id: 'ivo', quantity: 1, unit_id: 'ml', animal_id: 'g', event_id: 'e3' },
    ];
    r.livestock_events = [
      { id: 'e1', farm_id: F, date: '2026-11-25', type: 'vaccine', batch_id: 'b', product_id: 'nd', count: 97 },
      { id: 'e2', farm_id: F, date: '2026-11-26', type: 'vaccine', batch_id: 'b', product_id: 'nd', count: 40 },
      { id: 'e3', farm_id: F, date: '2026-11-27', type: 'deworming', animal_id: 'g', product_id: 'ivo' },
      { id: 'e4', farm_id: F, date: '2026-11-28', type: 'vaccine', batch_id: 'b', product_id: 'nd', count: 50 }, // nothing taken from the stock
    ];
    r.vet_visits = [];
    r.cash_entries = [];
    return r;
  };

  it('doses given against heads treated, and the rest of the opened vials', () => {
    const d = farmData(rows());
    const c = doseChecks(d, F, '2026-11-23', '2026-11-29').map((x) => [x.date, x.kind, x.expected, x.used, x.lost]);
    expect(c).toEqual([
      ['2026-11-28', 'none', 50, 0, 0],
      ['2026-11-27', 'low', 2, 1, 0],
      ['2026-11-26', 'high', 40, 200, 60],
      ['2026-11-25', 'ok', 97, 100, 3],
    ]);
    const alerts = alertsOf(d, farm, '2026-11-29', t).map((a) => a.text);
    expect(alerts).toContain('Ivermectine le 27/11/2026 : 1 ml donnés pour 2 prévus (dose insuffisante ?)');
    expect(alerts).toContain('Vaccin Newcastle le 26/11/2026 : 200 dose sortis pour 40 prévus (plus que les flacons nécessaires)');
    expect(alerts).toContain('Vaccin Newcastle le 28/11/2026 : vaccin noté sans sortie du stock (50 dose prévus)');
  });

  it('lots in stock by expiry, an expired lot still in stock, a dose given from it', () => {
    const d = farmData(rows());
    const nd = d.byId.items.get('nd');
    // 1 000 in, 300 out: 700 left, the latest expiry first to stay (B2 500, then A1 200).
    expect(lotsInStock(d, nd, '2026-11-29').map((l) => [l.lot, l.left])).toEqual([['A1', 200], ['B2', 500]]);
    expect(expiryAlerts(d, F, '2026-11-29').map((x) => [x.lot, x.kind, x.left])).toEqual([['A1', 'expired', 200]]);
    expect(expiryAlerts(d, F, '2026-12-15').map((x) => [x.lot, x.kind])).toEqual([['A1', 'expired'], ['B2', 'soon']]);
    // The exits of the 25th and 26th took from A1, past its date on the 20th.
    expect(expiredUses(d, F, '2026-11-23', '2026-11-29').map((x) => [x.movement.id, x.lot])).toEqual([['x1', 'A1'], ['x2', 'A1']]);
    expect(onlyExpired(d, nd, '2026-11-29')).toBeNull(); // B2 is still good
    expect(onlyExpired(d, nd, '2027-02-01')).not.toBeNull();
    const alerts = alertsOf(d, farm, '2026-11-29', t).map((a) => a.text);
    expect(alerts).toContain('Vaccin Newcastle lot A1 périmé depuis le 20/11/2026 : 200 dose encore en stock, à sortir en perte');
    expect(alerts).toContain('Vaccin Newcastle donné le 25/11/2026 alors que le lot A1 était périmé (20/11/2026)');
  });
});

describe('vet visits and paid cares on the server', () => {
  async function setup() {
    const a = await admin();
    const team = await farmTeam(a);
    const { farm_id } = team;
    const b = uuid();
    await push(team.manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id)))]);
    return {
      a, ...team, b,
      viewer: await person(a, { farm_id, role: 'viewer' }),
      cash: await catalogId('money_accounts', farm_id, 'Caisse espèces'),
      bank: await catalogId('money_accounts', farm_id, 'Banque'),
      vaccine: await catalogId('items', farm_id, 'Vaccin Newcastle'),
      dose: await catalogId('units', farm_id, 'dose'),
      vet: await catalogId('categories', farm_id, 'Vaccins et soins'),
    };
  }

  it('the manager adds a visit and never changes it; the owner corrects; the fee needs an account', async () => {
    const { farm_id, owner, manager, viewer, a, b, cash } = await setup();
    const id = uuid();
    const visit = (f) => ({ farm_id, date: '2026-11-20', vet_name: 'Dr Kossi', batch_id: b, ...f });
    let r = await push(manager, [
      mut('vet_visits', uuid(), visit({ fee: 8000 })), // no account
      mut('vet_visits', uuid(), visit({ animal_id: uuid() })), // both a batch and an animal (and an unknown animal)
      mut('vet_visits', uuid(), visit({ next_visit: '2026-11-01' })),
      mut('vet_visits', id, visit({ fee: 8000, account_id: cash, diagnosis: 'Coccidiose' })),
    ]);
    expect(codes(r)).toEqual(['account_required', 'no_ref', 'next_before']);
    r = await push(manager, [mut('vet_visits', id, { diagnosis: 'Autre' })]);
    expect(codes(r)).toEqual(['forbidden']);
    r = await push(viewer, [mut('vet_visits', uuid(), visit({}))]);
    expect(codes(r)).toEqual(['forbidden']);
    r = await push(owner, [mut('vet_visits', id, { diagnosis: 'Coccidiose confirmée' })]);
    expect(codes(r)).toEqual([]);
    // Another farm's owner can't add a visit here.
    const other = await farmTeam(a);
    r = await push(other.owner, [mut('vet_visits', uuid(), visit({}))]);
    expect(codes(r)).toEqual(['forbidden']);
    r = await push(owner, [del('vet_visits', id)]);
    expect(codes(r)).toEqual([]);
  });

  it('paid from the owner’s bank: the manager sees the care and the visit, not their money', async () => {
    const { farm_id, owner, manager, b, bank, cash } = await setup();
    const care = uuid();
    const visit = uuid();
    const r = await push(owner, [
      mut('livestock_events', care, { farm_id, date: '2026-11-20', type: 'care', batch_id: b, cost: 6000, account_id: bank }),
      mut('vet_visits', visit, { farm_id, date: '2026-11-20', vet_name: 'Dr Kossi', batch_id: b, fee: 9000, account_id: bank }),
    ]);
    expect(codes(r)).toEqual([]);
    const { rows } = await pullAll(manager);
    expect(ofTable(rows, 'livestock_events').find((x) => x.id === care)).toMatchObject({ cost: null, account_id: null });
    expect(ofTable(rows, 'vet_visits').find((x) => x.id === visit)).toMatchObject({ vet_name: 'Dr Kossi', fee: null, account_id: null });
    // The manager can't pay a care from the bank (he doesn't have it).
    const r2 = await push(manager, [mut('livestock_events', uuid(), { farm_id, date: '2026-11-21', type: 'care', batch_id: b, cost: 1000, account_id: bank })]);
    expect(codes(r2)).toEqual(['no_ref']);
    const r3 = await push(manager, [mut('livestock_events', uuid(), { farm_id, date: '2026-11-21', type: 'care', batch_id: b, cost: 1000, account_id: cash })]);
    expect(codes(r3)).toEqual([]);
  });

  it('stock paid from an account, a care taking from the stock, a cash expense for a batch', async () => {
    const { farm_id, manager, b, cash, vaccine, dose, vet } = await setup();
    const ev = uuid();
    const sm = (f) => mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', item_id: vaccine, quantity: 100, unit_id: dose, ...f });
    let r = await push(manager, [
      sm({ type: 'entry', account_id: cash }), // paid but no cost
      sm({ type: 'exit', batch_id: b, account_id: cash }), // an exit isn't paid
      sm({ type: 'entry', total_cost: 2000, account_id: cash }),
      mut('livestock_events', ev, { farm_id, date: '2026-11-21', type: 'vaccine', batch_id: b, product_id: vaccine, count: 50 }),
      sm({ type: 'exit', quantity: 50, batch_id: b, event_id: ev }),
    ]);
    expect(codes(r)).toEqual(['paid_entry_only', 'paid_entry_only']);
    // The lot and the expiry date go with an entry.
    r = await push(manager, [sm({ type: 'entry', lot_number: 'NC-24', expiry_date: '2027-03-01' }), sm({ type: 'exit', batch_id: b, expiry_date: '2027-03-01' })]);
    expect(codes(r)).toEqual(['expiry_entry_only']);
    const ce = (f) => mut('cash_entries', uuid(), { farm_id, date: '2026-11-22', account_id: cash, category_id: vet, amount: 3000, direction: 'out', ...f });
    r = await push(manager, [
      ce({ batch_id: b, animal_id: uuid() }),
      ce({ batch_id: b, direction: 'in' }),
      ce({ batch_id: b, species_id: await speciesId(farm_id) }),
    ]);
    expect(codes(r)).toEqual(['no_ref', 'target_expense']);
  });
});
