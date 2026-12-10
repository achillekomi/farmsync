// What paper registers of other farms keep, made from what FarmSync already records:
// - the withdrawal periods of health products, worked out by the app, eggs of a treated
//   batch kept out of the stock, and animals sold during a withdrawal shown to the owner;
// - the herd movements register (shared/herd-register.js), with the heads after each line;
// - the running balance of the month's cash book (shared/accounting.js runningBalance);
// - the stock card of the vet pharmacy by lot (shared/pharmacy-register.js).
import { describe, it, expect } from 'vitest';
import { admin, push, mut, uuid, farmTeam, speciesId, batch } from './helpers.js';
import { withdrawalDates, withdrawalUntil, eggWithdrawalUntil, headcountOn } from '../../shared/livestock.js';
import { withdrawalProblem } from '../../shared/tables.js';
import { stockLevel, feedControl, eggsWithheld } from '../../shared/stock.js';
import { herdRegister, herdCsv, herdHtml, herdFileName } from '../../shared/herd-register.js';
import { pharmacyRegister, pharmacyCsv, pharmacyHtml } from '../../shared/pharmacy-register.js';
import { monthlyAccounts, accountsCsv, monthlySeries } from '../../shared/accounting.js';
import { accountsHtml } from '../../shared/accounting-html.js';
import { balances } from '../../shared/money.js';
import { translator } from '../../src/cron.js';

const t = translator('fr');
const F = 'F';
const farm = { id: F, name: 'Ferme PAMÂ', module_layers: 1 };
const codes = (r) => r.body.rejected.map((x) => x.code);

function farmData(rows) {
  const tables = [
    'species', 'items', 'units', 'categories', 'money_accounts', 'customers', 'batches', 'animals', 'livestock_events', 'rations', 'health_plan', 'diseases', 'plots', 'sites',
    'stock_movements', 'feed_bags', 'attachments', 'control_weighings', 'sales', 'repayments', 'cash_entries', 'owner_expenses', 'fixed_charges', 'investments', 'harvests',
    'fuel_log', 'workers', 'attendance', 'payments', 'egg_collections', 'vet_visits', 'batch_moves', 'animal_moves', 'broods', 'town_trips', 'machine_events',
  ];
  const all = { ...Object.fromEntries(tables.map((x) => [x, []])), ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}

describe('withdrawal periods', () => {
  const tylo = { id: 'tylo', farm_id: F, name: 'Tylosine', type: 'vet_product', withdrawal_days: 7, egg_withdrawal_days: 5 };

  it('works out the dates from the product and refuses shorter ones', () => {
    expect(withdrawalDates(tylo, '2026-12-01')).toEqual({ meat: '2026-12-08', eggs: '2026-12-06' });
    expect(withdrawalDates({ id: 'x' }, '2026-12-01')).toEqual({ meat: null, eggs: null });
    const care = { date: '2026-12-01', type: 'care', product_id: 'tylo' };
    expect(withdrawalProblem(care, tylo)).toMatchObject({ code: 'withdrawal_short', until: '2026-12-08' });
    expect(withdrawalProblem({ ...care, withdrawal_until: '2026-12-08' }, tylo)).toMatchObject({ code: 'egg_withdrawal_short', until: '2026-12-06' });
    expect(withdrawalProblem({ ...care, withdrawal_until: '2026-12-10', egg_withdrawal_until: '2026-12-06' }, tylo)).toBeNull();
    expect(withdrawalProblem(care, { id: 'y', withdrawal_days: 0 })).toBeNull();
  });

  const layers = () =>
    farmData({
      items: [tylo, { id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product', usual_unit_id: 'tray' }],
      units: [{ id: 'tray', farm_id: F, name: 'plateau', kg_equivalent: null }],
      batches: [{ id: 'pp', farm_id: F, code: 'PP-1', species_id: 'layer', arrival_date: '2026-06-01', initial_headcount: 300, status: 'active' }],
      livestock_events: [{ id: 'care', farm_id: F, date: '2026-12-03', type: 'care', batch_id: 'pp', product_id: 'tylo', count: 300, withdrawal_until: '2026-12-10', egg_withdrawal_until: '2026-12-08' }],
      egg_collections: [
        { id: 'e1', farm_id: F, batch_id: 'pp', date: '2026-12-02', eggs_collected: 240, eggs_broken: 0 },
        { id: 'e2', farm_id: F, batch_id: 'pp', date: '2026-12-05', eggs_collected: 240, eggs_broken: 0 },
        { id: 'e3', farm_id: F, batch_id: 'pp', date: '2026-12-09', eggs_collected: 240, eggs_broken: 0 },
      ],
      sales: [
        { id: 's1', farm_id: F, date: '2026-12-06', item_id: 'hen', batch_id: 'pp', quantity_heads: 10, quantity: 10, unit_price: 2500, paid_now: 25000 },
        { id: 's2', farm_id: F, date: '2026-12-11', item_id: 'hen', batch_id: 'pp', quantity_heads: 5, quantity: 5, unit_price: 2500, paid_now: 12500 },
      ],
    });

  it('keeps the eggs laid during the withdrawal out of the stock', () => {
    const d = layers();
    expect(eggWithdrawalUntil(d, d.byId.batches.get('pp'), '2026-12-05')).toBe('2026-12-08');
    // Before the care, nothing runs yet.
    expect(withdrawalUntil(d, 'batches', d.byId.batches.get('pp'), '2026-12-02')).toBeNull();
    expect(eggsWithheld(d, d.byId.egg_collections.get('e1'))).toBeNull();
    expect(eggsWithheld(d, d.byId.egg_collections.get('e2'))).toBe('2026-12-08');
    // 240 eggs = 8 trays: only e1 and e3 enter the stock.
    expect(stockLevel(d, d.byId.items.get('eggs')).level).toBe(16);
  });

  it('shows the owner a sale made during the withdrawal', () => {
    const d = layers();
    const alerts = feedControl(d, F, '2026-12-01').filter((a) => a.code === 'sold_in_withdrawal');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ until: '2026-12-10', row: { code: 'PP-1' } });
    expect(alerts[0].sale.id).toBe('s1');
  });

  it('the server refuses a care shorter than the product’s withdrawal', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const b = uuid();
    const product = uuid();
    let r = await push(manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id)))]);
    expect(r.body.rejected).toEqual([]);
    r = await push(a, [mut('items', product, { farm_id, name: `Oxytétracycline ${product.slice(0, 4)}`, type: 'vet_product', withdrawal_days: 7, egg_withdrawal_days: 7 })]);
    expect(r.body.rejected).toEqual([]);
    const care = (extra) => mut('livestock_events', uuid(), { farm_id, date: '2026-11-20', type: 'care', batch_id: b, product_id: product, count: 50, ...extra });
    r = await push(manager, [care({ withdrawal_until: '2026-11-25' })]);
    expect(codes(r)).toEqual(['withdrawal_short']);
    r = await push(manager, [care({ withdrawal_until: '2026-11-27' })]);
    expect(codes(r)).toEqual(['egg_withdrawal_short']);
    r = await push(manager, [care({ withdrawal_until: '2026-11-27', egg_withdrawal_until: '2026-11-27' })]);
    expect(r.body.rejected).toEqual([]);
    // A product with no withdrawal period: no date needed.
    r = await push(manager, [mut('livestock_events', uuid(), { farm_id, date: '2026-11-20', type: 'care', batch_id: b, count: 50 })]);
    expect(r.body.rejected).toEqual([]);
  });
});

describe('herd movements register', () => {
  const data = () =>
    farmData({
      species: [{ id: 'broiler', farm_id: F, name: 'Poulet de chair' }, { id: 'goat', farm_id: F, name: 'Chèvre' }],
      plots: [{ id: 'h1', farm_id: F, name: 'Poulailler 1' }, { id: 'h2', farm_id: F, name: 'Poulailler 2' }],
      diseases: [{ id: 'cocci', farm_id: F, name: 'Coccidiose' }],
      customers: [{ id: 'ama', farm_id: F, name: 'Ama' }],
      batches: [
        { id: 'b', farm_id: F, code: 'PC-1', species_id: 'broiler', plot_id: 'h1', arrival_date: '2026-10-20', initial_headcount: 100, purchase_cost: 50000, status: 'active', created_by: 'u1' },
        { id: 'b2', farm_id: F, code: 'PC-1-2', species_id: 'broiler', plot_id: 'h2', arrival_date: '2026-11-10', initial_headcount: 30, status: 'active' },
      ],
      batch_moves: [{ id: 'mv', farm_id: F, batch_id: 'b', date: '2026-11-10', to_plot_id: 'h2', heads: 30, new_batch_id: 'b2', created_by: 'u1' }],
      livestock_events: [
        { id: 'old', farm_id: F, date: '2026-10-25', type: 'death', batch_id: 'b', count: 2, disease_id: 'cocci' },
        { id: 'd1', farm_id: F, date: '2026-11-05', type: 'death', batch_id: 'b', count: 3, disease_id: 'cocci', created_by: 'u1' },
        { id: 'c1', farm_id: F, date: '2026-11-20', type: 'culling', batch_id: 'b2', count: 2 },
        { id: 'h', farm_id: F, date: '2026-11-25', type: 'headcount', batch_id: 'b', count: 54 },
        { id: 'gd', farm_id: F, date: '2026-11-18', type: 'death', animal_id: 'g2' },
      ],
      sales: [{ id: 's', farm_id: F, date: '2026-11-15', batch_id: 'b', quantity_heads: 10, quantity: 10, unit_price: 3000, paid_now: 30000, customer_id: 'ama', created_by: 'u2' }],
      animals: [
        { id: 'g1', farm_id: F, tag: 'C26-01', species_id: 'goat', sex: 'female', origin: 'bought', purchase_date: '2026-09-01', status: 'present' },
        { id: 'g2', farm_id: F, tag: 'C26-02', species_id: 'goat', sex: 'male', origin: 'bought', purchase_date: '2026-09-01', status: 'present' },
        { id: 'g3', farm_id: F, tag: 'C26-03', species_id: 'goat', sex: 'female', origin: 'born_here', birth_date: '2026-11-12', mother_id: 'g1', status: 'present' },
      ],
    });
  const who = (id) => ({ u1: 'Kodjo', u2: 'Ama' })[id] || '';

  it('lists every movement of the period with the heads after it', () => {
    const d = data();
    const r = herdRegister(d, farm, '2026-11-01', '2026-11-30', t, who);
    const rows = r.lines.map((l) => [l.date, l.lot, l.type, l.in, l.out, l.after]);
    expect(rows).toEqual([
      ['2026-11-05', 'PC-1', 'death', 0, 3, 95],
      ['2026-11-10', 'PC-1-2', 'transfer_in', 30, 0, 30],
      ['2026-11-10', 'PC-1', 'transfer_out', 0, 30, 65],
      ['2026-11-12', 'C26-03', 'born', 1, 0, 3],
      ['2026-11-15', 'PC-1', 'sale', 0, 10, 55],
      ['2026-11-18', 'C26-02', 'death', 0, 1, 2],
      ['2026-11-20', 'PC-1-2', 'culling', 0, 2, 28],
      ['2026-11-25', 'PC-1', 'headcount', 0, 0, 55],
    ]);
    // The heads after the last line are the headcount of the batch.
    expect(headcountOn(d, d.byId.batches.get('b'), '2026-11-30')).toBe(55);
    const by = Object.fromEntries(r.lines.map((l) => [l.row.id, l]));
    expect(by.d1).toMatchObject({ reason: 'Coccidiose', by: 'Kodjo', species: 'Poulet de chair' });
    expect(by.s).toMatchObject({ reason: 'Ama', by: 'Ama' });
    expect(by.mv.reason).toContain('PC-1-2');
    expect(by.b2.reason).toContain('PC-1');
    expect(by.g3.reason).toContain('C26-01');
    expect(by.h.reason).toContain('-1'); // counted 54 for 55
    expect(r.species).toEqual([
      { species: 'Chèvre', start: 2, in: 1, out: 1, end: 2 },
      { species: 'Poulet de chair', start: 98, in: 30, out: 45, end: 83 },
    ]);
  });

  it('gives a CSV for Excel and a page to print', () => {
    const r = herdRegister(data(), farm, '2026-11-01', '2026-11-30', t, who);
    const csv = herdCsv(r, t);
    expect(csv.startsWith('﻿Date;Espèce;Lot / animal;Type de mouvement;Entrées;Sorties;Effectif après')).toBe(true);
    expect(csv).toContain('05/11/2026;Poulet de chair;PC-1;Mort;;3;95;Coccidiose');
    expect(herdFileName(r)).toBe('mouvements-cheptel-ferme-pama-2026-11-01-2026-11-30.csv');
    const html = herdHtml(r, t);
    expect(html).toContain('Registre des mouvements du cheptel');
    expect(html).toContain('Réforme');
  });
});

describe('cash book with a running balance', () => {
  it('follows the money of the accounts after each operation', () => {
    const d = farmData({
      money_accounts: [
        { id: 'cash', farm_id: F, name: 'Caisse espèces', kind: 'cash', opening_balance: 100000 },
        { id: 'flooz', farm_id: F, name: 'Flooz', kind: 'mobile_money', opening_balance: 20000 },
        { id: 'debt', farm_id: F, name: 'Dette provenderie', kind: 'supplier_debt', opening_balance: 0 },
      ],
      categories: [{ id: 'feed', farm_id: F, name: 'Aliment', direction: 'out' }],
      items: [{ id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product' }, { id: 'mais', farm_id: F, name: 'Maïs', type: 'feed_ingredient' }],
      customers: [{ id: 'ama', farm_id: F, name: 'Ama' }],
      cash_entries: [
        { id: 'old', farm_id: F, date: '2026-10-30', account_id: 'cash', direction: 'out', category_id: 'feed', amount: 10000 },
        { id: 'c1', farm_id: F, date: '2026-11-03', account_id: 'cash', direction: 'out', category_id: 'feed', amount: 15000 },
      ],
      // 50 000 F of eggs, 30 000 paid by Flooz, the rest on credit.
      sales: [{ id: 's1', farm_id: F, date: '2026-11-05', item_id: 'eggs', quantity: 25, unit_price: 2000, paid_now: 30000, account_id: 'flooz', customer_id: 'ama' }],
      repayments: [{ id: 'r1', farm_id: F, date: '2026-11-20', customer_id: 'ama', amount: 20000, account_id: 'cash' }],
      // Maize bought on credit from the feed mill: no money moves.
      stock_movements: [{ id: 'm1', farm_id: F, date: '2026-11-10', type: 'entry', item_id: 'mais', quantity: 100, total_cost: 25000, account_id: 'debt' }],
    });
    const a = monthlyAccounts(d, { id: F, name: 'Ferme PAMÂ' }, '2026-11', t);
    expect(a.journal.start).toBe(110000);
    expect(a.operations.map((o) => [o.date, o.balance])).toEqual([
      ['2026-11-03', 95000],
      ['2026-11-05', 125000],
      ['2026-11-10', 125000],
      ['2026-11-20', 145000],
    ]);
    const end = balances(d, F, '2026-11-30').filter((b) => b.account.kind !== 'supplier_debt').reduce((n, b) => n + b.balance, 0);
    expect(a.journal.end).toBe(end);
    const csv = accountsCsv(a, t);
    expect(csv).toContain('Compte (mode de paiement)');
    expect(csv).toContain('Solde cumulé (F)');
    expect(csv).toContain('01/11/2026;Solde au début du mois;;;;;;;110000');
    expect(csv).toContain(';Flooz;50000;;20000;125000;');
    const html = accountsHtml(a, monthlySeries(d, { id: F, name: 'Ferme PAMÂ' }, '2026-11', t), t);
    expect(html).toContain('Solde cumulé');
    expect(html).toContain('Mode de paiement : Flooz');
  });
});

describe('vet pharmacy stock card', () => {
  it('gives each lot its start, in, out and end, the earliest expiry leaving first', () => {
    const d = farmData({
      units: [{ id: 'dose', farm_id: F, name: 'dose', kg_equivalent: null }],
      plots: [{ id: 'store', farm_id: F, name: 'Magasin', kind: 'store' }],
      items: [
        { id: 'nd', farm_id: F, name: 'Vaccin Newcastle', type: 'vet_product', usual_unit_id: 'dose', doses_per_vial: 100, stock_alert_threshold: 50 },
        { id: 'unused', farm_id: F, name: 'Ivermectine', type: 'vet_product', usual_unit_id: 'dose' },
      ],
      stock_movements: [
        { id: 'a', farm_id: F, date: '2026-10-05', type: 'entry', item_id: 'nd', quantity: 200, unit_id: 'dose', lot_number: 'A1', expiry_date: '2026-11-20', store_id: 'store' },
        { id: 'x0', farm_id: F, date: '2026-10-20', type: 'exit', item_id: 'nd', quantity: 100, unit_id: 'dose', batch_id: 'b' },
        { id: 'b', farm_id: F, date: '2026-11-02', type: 'entry', item_id: 'nd', quantity: 100, unit_id: 'dose', lot_number: 'B2', expiry_date: '2027-06-30', store_id: 'store' },
        { id: 'x1', farm_id: F, date: '2026-11-08', type: 'exit', item_id: 'nd', quantity: 150, unit_id: 'dose', batch_id: 'b' },
      ],
    });
    const r = pharmacyRegister(d, { id: F, name: 'Ferme PAMÂ' }, '2026-11-01', '2026-11-30', t);
    expect(r.products).toHaveLength(1);
    const p = r.products[0];
    expect(p).toMatchObject({ name: 'Vaccin Newcastle', presentation: 'dose · flacon de 100', initial: 100, entries: 100, exits: 150, final: 50, store: 'Magasin', low: true });
    expect(p.lots.map((l) => [l.lot, l.received, l.expiry, l.initial, l.entries, l.exits, l.final, l.state])).toEqual([
      ['A1', '2026-10-05', '2026-11-20', 100, 0, 100, 0, ''],
      ['B2', '2026-11-02', '2027-06-30', 0, 100, 50, 50, ''],
    ]);
    const csv = pharmacyCsv(r, t);
    expect(csv).toContain('Vaccin Newcastle;dose · flacon de 100;B2;02/11/2026;30/06/2027;0;100;50;50;Magasin;');
    expect(csv).toContain('Vaccin Newcastle;Total du produit;;;;100;100;150;50;Magasin;Stock bas');
    expect(pharmacyHtml(r, t)).toContain('Stock de la pharmacie vétérinaire');
    // A lot about to expire is flagged.
    const later = pharmacyRegister(d, { id: F, name: 'Ferme PAMÂ' }, '2026-10-01', '2026-10-31', t);
    expect(later.products[0].lots[0]).toMatchObject({ lot: 'A1', final: 100, state: 'soon' });
  });
});
