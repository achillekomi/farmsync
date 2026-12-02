// Money: sales, repayments, cash entries, and the owner's expenses, fixed charges and
// investments; and the shared calculations (shared/money.js).
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, speciesId, catalogId, batch, animal } from './helpers.js';
import { saleAmount, receivables, balances, managerCash, supplierDebt, dueDates, chargeState, investmentShare } from '../../shared/money.js';
import { headcount, animalStatus } from '../../shared/livestock.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

async function moneySetup(a) {
  const team = await farmTeam(a);
  const { farm_id } = team;
  return {
    ...team,
    cash: await catalogId('money_accounts', farm_id, 'Caisse espèces'),
    broiler: await catalogId('items', farm_id, 'Poulet de chair'),
    head: await catalogId('units', farm_id, 'tête'),
    fuel: await catalogId('categories', farm_id, 'Carburant'),
  };
}

describe('sales and repayments', () => {
  it('a sale: amount, paid now, the account, a customer for credit, heads from a batch', async () => {
    const a = await admin();
    const { farm_id, manager, cash, broiler, head } = await moneySetup(a);
    const b = uuid();
    const pig = uuid();
    await push(manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id))), mut('animals', pig, animal(farm_id, await speciesId(farm_id, 'Porc')))]);
    const customer = uuid();
    expect((await push(manager, [mut('customers', customer, { farm_id, name: 'Revendeuse du marché' })])).body.rejected).toEqual([]);
    const sale = (f) => mut('sales', uuid(), { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 5, unit_price: 3500, paid_now: 17500, account_id: cash, batch_id: b, quantity_heads: 5, ...f });
    const r = await push(manager, [
      sale({}),
      sale({ paid_now: 20000 }),
      sale({ paid_now: 10000 }), // credit without a customer
      sale({ paid_now: 5000, account_id: null, customer_id: customer }),
      sale({ quantity_heads: null }),
      sale({ batch_id: null, animal_id: pig, quantity: 1, quantity_heads: 2, paid_now: 3500 }),
      sale({ unit_price: 3500.5 }),
      sale({ paid_now: 7500, customer_id: customer }), // 10 000 F on credit
      sale({ batch_id: null, animal_id: pig, quantity: 1, quantity_heads: null, paid_now: 3500 }),
    ]);
    expect(codes(r)).toEqual(['paid_more', 'customer_required', 'account_required', 'count_required', 'one_animal', 'invalid']);
    expect(r.body.rejected[0].details).toEqual({ amount: 17500 });
    expect(r.body.applied.length).toBe(3);
    // Repayments need a customer and an account.
    const rp = await push(manager, [
      mut('repayments', uuid(), { farm_id, date: '2026-11-29', customer_id: customer, amount: 4000, account_id: cash }),
      mut('repayments', uuid(), { farm_id, date: '2026-11-29', customer_id: customer, amount: 0, account_id: cash }),
      mut('repayments', uuid(), { farm_id, date: '2026-11-29', amount: 1000, account_id: cash }),
    ]);
    expect(codes(rp)).toEqual(['invalid', 'invalid']);
  });

  it('the manager never changes a sale; the owner corrects it with history', async () => {
    const a = await admin();
    const { farm_id, owner, manager, cash, broiler, head } = await moneySetup(a);
    const id = uuid();
    await push(manager, [mut('sales', id, { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 2, unit_price: 3000, paid_now: 6000, account_id: cash })]);
    expect(codes(await push(manager, [mut('sales', id, { unit_price: 2500 })]))).toEqual(['forbidden']);
    // A lower price makes "paid now" too high: the owner corrects both together.
    expect(codes(await push(owner, [mut('sales', id, { unit_price: 2500 })]))).toEqual(['paid_more']);
    expect((await push(owner, [mut('sales', id, { unit_price: 2500, paid_now: 5000 })])).body.rejected).toEqual([]);
  });
});

describe('cash, owner expenses, fixed charges, investments', () => {
  it('cash entries: direction, category, a positive amount, one activity', async () => {
    const a = await admin();
    const { farm_id, manager, cash, fuel } = await moneySetup(a);
    const entry = (f) => mut('cash_entries', uuid(), { farm_id, date: '2026-11-28', account_id: cash, direction: 'out', category_id: fuel, amount: 6000, ...f });
    const r = await push(manager, [
      entry({}),
      entry({ direction: 'sideways' }),
      entry({ amount: 0 }),
      entry({ species_id: await speciesId(farm_id), crop_id: await catalogId('crops', farm_id, 'Maïs') }),
      entry({ category_id: null }),
    ]);
    expect(codes(r)).toEqual(['invalid', 'invalid', 'one_activity', 'invalid']);
  });

  it('the owner’s expenses, fixed charges and investments never reach the manager or a viewer', async () => {
    const a = await admin();
    const { farm_id, owner, manager, fuel } = await moneySetup(a);
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const charge = uuid();
    const rows = [
      mut('fixed_charges', charge, { farm_id, name: 'Déplacement du samedi', amount_per_month: 80000, payment_day: 5, start_date: '2026-11-01' }),
      mut('owner_expenses', uuid(), { farm_id, date: '2026-11-28', category_id: fuel, amount: 20000, fixed_charge_id: charge }),
      mut('investments', uuid(), { farm_id, date: '2026-11-01', what: 'Forage', type: 'water_energy', amount: 1200000 }),
    ];
    expect((await push(owner, rows)).body.rejected).toEqual([]);
    for (const who of [manager, viewer]) {
      const pulled = (await pullAll(who)).rows;
      for (const t of ['fixed_charges', 'owner_expenses', 'investments']) expect(ofTable(pulled, t)).toEqual([]);
      expect(codes(await push(who, [mut('owner_expenses', uuid(), { farm_id, date: '2026-11-28', category_id: fuel, amount: 1 })]))).toEqual(['forbidden']);
    }
    const r = await push(owner, [
      mut('fixed_charges', uuid(), { farm_id, name: 'Gardien', amount_per_month: 30000, payment_day: 31, start_date: '2026-11-01' }),
      mut('fixed_charges', uuid(), { farm_id, name: 'Gardien', amount_per_month: 30000, start_date: '2026-11-01', end_date: '2026-10-01' }),
      mut('investments', uuid(), { farm_id, date: '2026-11-01', what: 'Pompe', type: 'pump', amount: 1 }),
    ]);
    expect(codes(r)).toEqual(['invalid', 'end_before_start', 'invalid']);
  });
});

// ---------- calculations ----------

function farmData(rows) {
  const all = { money_accounts: [], customers: [], sales: [], repayments: [], cash_entries: [], owner_expenses: [], fixed_charges: [], investments: [], batches: [], animals: [], livestock_events: [], ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const F = 'F';
const accounts = [
  { id: 'cash', farm_id: F, name: 'Caisse', kind: 'cash', opening_balance: 50000 },
  { id: 'flooz', farm_id: F, name: 'Flooz', kind: 'mobile_money', opening_balance: 0 },
  { id: 'owner', farm_id: F, name: 'Payé par le propriétaire', kind: 'owner_paid', opening_balance: 0 },
  { id: 'mill', farm_id: F, name: 'Dette provenderie', kind: 'supplier_debt', opening_balance: 0 },
];

describe('money calculations', () => {
  it('balances, the manager’s cash and the feed mill debt', () => {
    const d = farmData({
      money_accounts: accounts,
      sales: [{ id: 's', farm_id: F, date: '2026-11-20', quantity: 4, unit_price: 3500, paid_now: 10000, account_id: 'flooz' }],
      repayments: [{ id: 'r', farm_id: F, date: '2026-11-22', amount: 4000, account_id: 'cash' }],
      cash_entries: [
        { id: 'c1', farm_id: F, date: '2026-11-21', account_id: 'cash', direction: 'out', amount: 6000 },
        { id: 'c2', farm_id: F, date: '2026-11-21', account_id: 'mill', direction: 'out', amount: 75000 }, // feed bought on credit
        { id: 'c3', farm_id: F, date: '2026-11-25', account_id: 'cash', direction: 'out', amount: 25000 }, // paying the mill back…
        { id: 'c4', farm_id: F, date: '2026-11-25', account_id: 'mill', direction: 'in', amount: 25000 }, // …is a transfer
      ],
      investments: [{ id: 'i', farm_id: F, date: '2026-11-01', amount: 30000, account_id: 'owner', type: 'tools' }],
    });
    expect(Object.fromEntries(balances(d, F).map((b) => [b.account.id, b.balance]))).toEqual({ cash: 23000, flooz: 10000, owner: -30000, mill: -50000 });
    expect(managerCash(d, F)).toBe(33000);
    expect(managerCash(d, F, '2026-11-21')).toBe(54000);
    expect(supplierDebt(d, F)).toBe(50000);
  });

  it('customer credits: opening + credit sales − repayments; an alert after 30 days', () => {
    const d = farmData({
      customers: [
        { id: 'k1', farm_id: F, name: 'Ama', opening_credit: 2000 },
        { id: 'k2', farm_id: F, name: 'Kofi', opening_credit: 0 },
      ],
      sales: [
        { id: 's1', farm_id: F, customer_id: 'k1', date: '2026-10-20', quantity: 3, unit_price: 3500, paid_now: 5000 },
        { id: 's2', farm_id: F, customer_id: 'k2', date: '2026-11-25', quantity: 2, unit_price: 3500, paid_now: 7000 },
      ],
      repayments: [{ id: 'r', farm_id: F, customer_id: 'k1', date: '2026-11-01', amount: 1500 }],
    });
    expect(saleAmount(d.rows.sales[0])).toBe(10500);
    expect(receivables(d, F, '2026-11-28').map((r) => [r.customer.name, r.credit, r.lastPurchase, r.alert])).toEqual([
      ['Ama', 6000, '2026-10-20', true],
      ['Kofi', 0, '2026-11-25', false],
    ]);
  });

  it('sales lower the headcount and take an animal out of the herd', () => {
    const d = farmData({
      batches: [{ id: 'b', initial_headcount: 50 }],
      animals: [{ id: 'p', status: 'present' }],
      sales: [{ id: 's1', batch_id: 'b', quantity_heads: 12 }, { id: 's2', animal_id: 'p', quantity: 1 }],
    });
    expect(headcount(d, d.rows.batches[0])).toBe(38);
    expect(animalStatus(d, d.rows.animals[0])).toBe('sold');
  });

  it('fixed charges: due dates, paid, left, next; “paid by owner” pays itself', () => {
    const guard = { id: 'g', farm_id: F, name: 'Gardien', amount_per_month: 30000, payment_day: 5, start_date: '2026-09-10', end_date: '2027-03-31' };
    const travel = { id: 't', farm_id: F, name: 'Déplacement', amount_per_month: 80000, payment_day: 1, start_date: '2026-11-01', usual_account_id: 'owner' };
    const d = farmData({
      money_accounts: accounts,
      fixed_charges: [guard, travel],
      cash_entries: [{ id: 'c', farm_id: F, date: '2026-10-05', account_id: 'cash', direction: 'out', amount: 30000, fixed_charge_id: 'g' }],
    });
    expect(dueDates(guard, '2026-12-04')).toEqual(['2026-10-05', '2026-11-05']);
    expect(chargeState(d, guard, '2026-12-04')).toMatchObject({ dueTotal: 60000, paid: 30000, left: 30000, next: '2026-12-05', late: true, auto: false });
    expect(chargeState(d, travel, '2026-12-04')).toMatchObject({ dueTotal: 160000, paid: 160000, left: 0, late: false, auto: true, next: '2027-01-01' });
    expect(dueDates(guard, '2027-12-31').pop()).toBe('2027-03-05'); // stops at its end
  });

  it('investments are spread over their useful life', () => {
    const borehole = { amount: 1200000, type: 'water_energy', date: '2026-11-15' }; // 5 years by default
    expect(investmentShare(borehole, '2026-11-30')).toEqual({ years: 5, months: 60, perMonth: 20000, counted: 1, already: 20000, left: 1180000 });
    expect(investmentShare(borehole, '2027-01-14')).toMatchObject({ counted: 2, already: 40000 });
    expect(investmentShare(borehole, '2027-01-15')).toMatchObject({ counted: 3 });
    expect(investmentShare({ ...borehole, useful_life_years: 1 }, '2030-01-01')).toMatchObject({ counted: 12, already: 1200000, left: 0 });
  });
});
