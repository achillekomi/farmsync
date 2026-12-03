// The owner's accounts (bank, tontine): what the farm earns stays with the owner. A
// manager or a viewer keeps the daily cash (cash, mobile money) and never receives the
// owner's accounts nor the money that goes through them.
import { describe, it, expect } from 'vitest';
import { exports } from 'cloudflare:workers';
import { admin, person, push, pullAll, mut, uuid, ofTable, farmTeam, catalogId, speciesId, batch } from './helpers.js';
import { managerCash, balances } from '../../shared/money.js';

const codes = (r) => r.body.rejected.map((x) => x.code);
const get = (who, id) => exports.default.fetch(`https://farm.test/api/files/${id}`, { headers: { authorization: `Bearer ${who.token}` } });

async function setup() {
  const a = await admin();
  const team = await farmTeam(a);
  const { farm_id } = team;
  return {
    a,
    ...team,
    viewer: await person(a, { farm_id, role: 'viewer' }),
    cash: await catalogId('money_accounts', farm_id, 'Caisse espèces'),
    bank: await catalogId('money_accounts', farm_id, 'Banque'),
    tontine: await catalogId('money_accounts', farm_id, 'Tontine'),
    broiler: await catalogId('items', farm_id, 'Poulet de chair'),
    head: await catalogId('units', farm_id, 'tête'),
    fuel: await catalogId('categories', farm_id, 'Carburant'),
  };
}

describe('the owner’s accounts', () => {
  it('a manager and a viewer never receive the bank, the tontine, nor the money that goes through them', async () => {
    const s = await setup();
    const { farm_id, owner, manager, viewer, cash, bank, tontine, broiler, head, fuel } = s;
    const b = uuid();
    const customer = uuid();
    const bankSale = uuid();
    const cashSale = uuid();
    const repayBank = uuid();
    const repayCash = uuid();
    const inBank = uuid();
    const outCash = uuid();
    const photo = uuid();
    const r = await push(owner, [
      mut('batches', b, batch(farm_id, await speciesId(farm_id))),
      mut('customers', customer, { farm_id, name: 'Revendeuse' }),
      mut('sales', bankSale, { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 20, unit_price: 3500, paid_now: 60000, account_id: bank, customer_id: customer, batch_id: b, quantity_heads: 20, sms_reference: 'TX1' }),
      mut('sales', cashSale, { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 2, unit_price: 3500, paid_now: 7000, account_id: cash, batch_id: b, quantity_heads: 2 }),
      mut('repayments', repayBank, { farm_id, date: '2026-11-29', customer_id: customer, amount: 5000, account_id: bank }),
      mut('repayments', repayCash, { farm_id, date: '2026-11-29', customer_id: customer, amount: 1000, account_id: cash }),
      mut('cash_entries', inBank, { farm_id, date: '2026-11-29', account_id: tontine, direction: 'in', category_id: fuel, amount: 100000 }),
      mut('cash_entries', outCash, { farm_id, date: '2026-11-29', account_id: cash, direction: 'out', category_id: fuel, amount: 3000 }),
      mut('attachments', photo, { farm_id, parent_table: 'sales', parent_id: bankSale, name: 'recu.jpg', mime: 'image/jpeg', size: 100 }),
    ]);
    expect(r.body.rejected).toEqual([]);

    // The owner sees everything.
    const mine = (await pullAll(owner)).rows;
    expect(ofTable(mine, 'money_accounts').map((x) => x.id)).toEqual(expect.arrayContaining([bank, tontine, cash]));
    expect(ofTable(mine, 'sales').find((x) => x.id === bankSale).unit_price).toBe(3500);
    expect(ofTable(mine, 'attachments').map((x) => x.id)).toContain(photo);

    for (const who of [manager, viewer]) {
      const rows = (await pullAll(who)).rows;
      const accounts = ofTable(rows, 'money_accounts').map((x) => x.id);
      expect(accounts).toContain(cash);
      expect(accounts).not.toContain(bank);
      expect(accounts).not.toContain(tontine);
      // The sale into the bank still takes 20 heads out of the batch, without its amount.
      const sale = ofTable(rows, 'sales').find((x) => x.id === bankSale);
      expect(sale).toMatchObject({ quantity_heads: 20, batch_id: b, unit_price: null, paid_now: null, account_id: null, sms_reference: null });
      expect(ofTable(rows, 'sales').find((x) => x.id === cashSale).unit_price).toBe(3500);
      expect(ofTable(rows, 'repayments').map((x) => x.id)).toEqual([repayCash]);
      expect(ofTable(rows, 'cash_entries').map((x) => x.id)).toEqual([outCash]);
      expect(ofTable(rows, 'attachments').map((x) => x.id)).not.toContain(photo);
      expect((await get(who, photo)).status).toBe(403);
    }
    expect((await get(owner, photo)).status).not.toBe(403);
  });

  it('the manager can’t use, change or attach to the owner’s accounts and records', async () => {
    const { farm_id, owner, manager, cash, bank, broiler, head, fuel } = await setup();
    const bankSale = uuid();
    await push(owner, [mut('sales', bankSale, { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 1, unit_price: 3500, paid_now: 3500, account_id: bank })]);
    const r = await push(manager, [
      mut('sales', uuid(), { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 1, unit_price: 3500, paid_now: 3500, account_id: bank }),
      mut('cash_entries', uuid(), { farm_id, date: '2026-11-28', account_id: bank, direction: 'out', category_id: fuel, amount: 1000 }),
      mut('money_accounts', bank, { name: 'Ma banque' }),
      mut('attachments', uuid(), { farm_id, parent_table: 'sales', parent_id: bankSale, name: 'x.jpg', mime: 'image/jpeg', size: 10 }),
      mut('cash_entries', uuid(), { farm_id, date: '2026-11-28', account_id: cash, direction: 'out', category_id: fuel, amount: 1000 }),
    ]);
    expect(codes(r)).toEqual(['no_ref', 'no_ref', 'forbidden', 'forbidden']);
    // The refusal shows nothing of the owner's rows.
    expect(r.body.rejected.map((x) => x.row)).toEqual([null, null, null, null]);
  });

  it('an account never moves between the daily cash and the owner’s accounts', async () => {
    const { owner, cash, bank } = await setup();
    expect(codes(await push(owner, [mut('money_accounts', cash, { kind: 'bank' })]))).toEqual(['account_kind_locked']);
    expect(codes(await push(owner, [mut('money_accounts', bank, { kind: 'cash' })]))).toEqual(['account_kind_locked']);
    expect(codes(await push(owner, [mut('money_accounts', bank, { kind: 'savings_group' }), mut('money_accounts', cash, { kind: 'mobile_money' })]))).toEqual([]);
  });

  it('a record the owner moves to the bank leaves the manager’s phone', async () => {
    const { farm_id, owner, manager, cash, bank, fuel, broiler, head } = await setup();
    const entry = uuid();
    const sale = uuid();
    await push(manager, [
      mut('cash_entries', entry, { farm_id, date: '2026-11-28', account_id: cash, direction: 'in', category_id: fuel, amount: 40000 }),
      mut('sales', sale, { farm_id, date: '2026-11-28', item_id: broiler, unit_id: head, quantity: 1, unit_price: 3500, paid_now: 3500, account_id: cash }),
    ]);
    const first = await pullAll(manager);
    expect(ofTable(first.rows, 'cash_entries').map((x) => x.id)).toContain(entry);
    expect((await push(owner, [mut('cash_entries', entry, { account_id: bank }), mut('sales', sale, { account_id: bank })])).body.rejected).toEqual([]);
    const next = await pullAll(manager, first.cursor);
    expect(ofTable(next.rows, 'cash_entries').find((x) => x.id === entry)).toMatchObject({ deleted: 1, farm_id });
    expect(ofTable(next.rows, 'cash_entries').find((x) => x.id === entry).amount).toBeUndefined();
    expect(ofTable(next.rows, 'sales').find((x) => x.id === sale)).toMatchObject({ unit_price: null, paid_now: null, account_id: null });
  });

  it('the manager’s money is cash and mobile money, on every phone', () => {
    const F = 'F';
    const all = {
      money_accounts: [
        { id: 'cash', farm_id: F, kind: 'cash', opening_balance: 20000 },
        { id: 'flooz', farm_id: F, kind: 'mobile_money', opening_balance: 5000 },
        { id: 'bank', farm_id: F, kind: 'bank', opening_balance: 900000 },
        { id: 'tontine', farm_id: F, kind: 'savings_group', opening_balance: 50000 },
      ],
      sales: [{ id: 's', farm_id: F, date: '2026-11-20', quantity: 10, unit_price: 5000, paid_now: 50000, account_id: 'bank' }],
      repayments: [], cash_entries: [], investments: [], fuel_log: [], payments: [],
    };
    const d = { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
    expect(managerCash(d, F)).toBe(25000);
    expect(balances(d, F).find((b) => b.account.id === 'bank').balance).toBe(950000);
  });
});
