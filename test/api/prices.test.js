// Sale prices: the owner's reference per product and unit, the default reference (last
// sales, market), sales under the price with their reason, market prices by month and
// the advice to sell or keep, and a sale out of a store.
import { describe, it, expect } from 'vitest';
import { admin, push, mut, uuid, farmTeam, catalogId, pullAll, ofTable } from './helpers.js';
import { referencePrice, lowPrice, priceCurve, sellOrKeep, PRICE_GAP } from '../../shared/prices.js';
import { lowPriceSales } from '../../shared/report.js';
import { stockLevel } from '../../shared/stock.js';
import { TABLES } from '../../shared/tables.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

function dOf(rows) {
  const tables = ['farms', 'items', 'units', 'plots', 'item_prices', 'market_prices', 'sales', 'stock_movements', 'harvests', 'town_trips', 'egg_collections', 'broods'];
  const d = { rows: {}, byId: {} };
  for (const t of tables) {
    d.rows[t] = rows[t] || [];
    d.byId[t] = new Map(d.rows[t].map((r) => [r.id, r]));
  }
  return d;
}

describe('prices on the server', () => {
  it('only the owner sets a reference price, once per unit; both note market prices', async () => {
    const a = await admin();
    const { farm_id, manager, owner } = await farmTeam(a);
    const grain = await catalogId('items', farm_id, 'Maïs grain');
    const bag = await catalogId('units', farm_id, 'sac 50 kg');
    const kg = await catalogId('units', farm_id, 'kg');
    const price = (unit_id, p) => mut('item_prices', uuid(), { farm_id, item_id: grain, unit_id, price: p });
    expect(codes(await push(manager, [price(bag, 15000)]))).toEqual(['forbidden']);
    expect(codes(await push(owner, [price(bag, 15000), price(bag, 16000), price(kg, 0)]))).toEqual(['price_unit_taken', 'invalid']);
    const market = (f = {}) => mut('market_prices', uuid(), { farm_id, date: '2026-12-01', item_id: grain, unit_id: bag, price: 17000, place: 'Badja', ...f });
    expect(codes(await push(manager, [market(), market({ date: '2099-01-01' })]))).toEqual(['future_date']);
    expect(codes(await push(owner, [market()]))).toEqual([]);
    const pulled = (await pullAll(manager)).rows;
    expect(ofTable(pulled, 'item_prices').map((r) => r.price)).toEqual([15000]);
    expect(ofTable(pulled, 'market_prices')).toHaveLength(2);
  });

  it('a sale keeps its reason and its store; a store must be a store, and only for a product sold at the farm', async () => {
    const a = await admin();
    const { farm_id, manager, owner } = await farmTeam(a);
    const grain = await catalogId('items', farm_id, 'Maïs grain');
    const bag = await catalogId('units', farm_id, 'sac 50 kg');
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const store = uuid();
    const field = uuid();
    expect(codes(await push(owner, [mut('plots', store, { farm_id, name: 'Grenier', kind: 'store' }), mut('plots', field, { farm_id, name: 'Champ', kind: 'field' })]))).toEqual([]);
    const sale = (f) => mut('sales', uuid(), { farm_id, date: '2026-12-02', item_id: grain, quantity: 2, unit_id: bag, unit_price: 12000, paid_now: 24000, account_id: cash, ...f });
    const s1 = sale({ store_id: store, low_price_reason: 'Sacs mouillés' });
    const r = await push(manager, [s1, sale({ store_id: field })]);
    expect(codes(r)).toEqual(['not_a_store']);
    expect(TABLES.sales.check({ date: '2026-12-02', quantity: 1, unit_price: 1, paid_now: 0, customer_id: 'c', animal_id: 'a', store_id: store })).toMatchObject({ code: 'store_product' });
    const pulled = ofTable((await pullAll(owner)).rows, 'sales');
    expect(pulled.find((x) => x.id === s1.row_id)).toMatchObject({ store_id: store, low_price_reason: 'Sacs mouillés' });
  });
});

describe('prices: shared calculations', () => {
  const F = 'f';
  const items = [{ id: 'i', farm_id: F, name: 'Maïs grain', type: 'harvest', usual_unit_id: 'sac', keeps_days: 180 }];
  const units = [{ id: 'sac', farm_id: F, name: 'sac', kg_equivalent: 50 }, { id: 'kg', farm_id: F, name: 'kg', kg_equivalent: 1 }];
  const sale = (id, date, price, f = {}) => ({ id, farm_id: F, date, item_id: 'i', quantity: 1, unit_id: 'sac', unit_price: price, paid_now: price, ...f });

  it('the reference: the owner’s price, else the last sales (2 at least), else the market, else the last sale', () => {
    let d = dOf({ items, units, sales: [sale('a', '2026-11-01', 14000)] });
    expect(referencePrice(d, 'i', 'sac', '2026-12-01')).toEqual({ price: 14000, source: 'sales', n: 1 });
    d = dOf({ items, units, sales: [sale('a', '2026-11-01', 14000)], market_prices: [{ id: 'm', farm_id: F, date: '2026-11-20', item_id: 'i', unit_id: 'sac', price: 18000 }] });
    expect(referencePrice(d, 'i', 'sac', '2026-12-01')).toEqual({ price: 18000, source: 'market', n: 1 });
    // A market price older than 60 days no longer counts.
    expect(referencePrice(d, 'i', 'sac', '2027-02-01')).toEqual({ price: 14000, source: 'sales', n: 1 });
    // The last 5 sales at the farm, without those in town or those sold low with a reason.
    const sales = [
      sale('s1', '2026-10-01', 10000),
      sale('s2', '2026-11-01', 15000),
      sale('s3', '2026-11-02', 15000),
      sale('s4', '2026-11-03', 16000),
      sale('s5', '2026-11-04', 14000),
      sale('s6', '2026-11-05', 15000),
      sale('town', '2026-11-06', 30000, { trip_id: 't' }),
      sale('low', '2026-11-07', 5000, { low_price_reason: 'abîmé' }),
      sale('kg', '2026-11-08', 400, { unit_id: 'kg' }),
    ];
    d = dOf({ items, units, sales });
    expect(referencePrice(d, 'i', 'sac', '2026-12-01')).toEqual({ price: 15000, source: 'sales', n: 5 });
    expect(referencePrice(d, 'i', 'kg', '2026-12-01')).toEqual({ price: 400, source: 'sales', n: 1 });
    d.rows.item_prices = [{ id: 'p', farm_id: F, item_id: 'i', unit_id: 'sac', price: 16500 }];
    expect(referencePrice(d, 'i', 'sac', '2026-12-01')).toEqual({ price: 16500, source: 'set', n: 1 });
    // The product's own reference price counts for its usual unit.
    d.rows.item_prices = [];
    d.byId.items.get('i').reference_price = 17000;
    expect(referencePrice(d, 'i', 'sac', '2026-12-01').price).toBe(17000);
    expect(referencePrice(d, 'i', 'kg', '2026-12-01').source).toBe('sales');
    delete d.byId.items.get('i').reference_price;
  });

  it(`a sale more than ${PRICE_GAP} % under the reference is listed with its reason`, () => {
    const d = dOf({
      items,
      units,
      item_prices: [{ id: 'p', farm_id: F, item_id: 'i', unit_id: 'sac', price: 15000 }],
      sales: [sale('ok', '2026-12-02', 14000), sale('low', '2026-12-03', 12000, { low_price_reason: 'Fin de marché' }), sale('silent', '2026-12-04', 10000)],
    });
    expect(lowPrice(d, d.byId.sales.get('ok'))).toBe(null);
    expect(lowPriceSales(d, F, '2026-11-30', '2026-12-06').map((x) => [x.sale.id, x.pct, x.ref.price, x.reason])).toEqual([
      ['silent', -33, 15000, null],
      ['low', -20, 15000, 'Fin de marché'],
    ]);
  });

  it('prices by month and the advice: keep for a better month within reach, sell otherwise', () => {
    const mp = (id, date, price) => ({ id, farm_id: F, date, item_id: 'i', unit_id: 'sac', price });
    const market_prices = [mp('a', '2025-12-10', 12000), mp('b', '2026-03-10', 18000), mp('c', '2026-03-20', 20000), mp('d', '2026-12-01', 12500), mp('e', '2026-08-01', 15000)];
    const d = dOf({ items, units, market_prices });
    const curve = priceCurve(d, 'i', 'sac', '2026-12-08');
    expect(curve[2]).toEqual({ month: 3, price: 19000, n: 2, source: 'market' });
    expect(curve[11]).toMatchObject({ month: 12, price: 12250, n: 2 });
    // Maize keeps 180 days: March (19 000) is within reach of December (12 500 now).
    expect(sellOrKeep(d, items[0], 'sac', '2026-12-08')).toEqual({ code: 'keep', now: 12500, best: 19000, month: 3, pct: 52 });
    // A product that keeps 60 days only reaches January and February: nothing known there.
    expect(sellOrKeep(d, { ...items[0], keeps_days: 60 }, 'sac', '2026-12-08')).toBe(null);
    // In August no month within reach pays more (December was 12 000): sell.
    expect(sellOrKeep(d, items[0], 'sac', '2026-08-10')).toEqual({ code: 'sell', now: 15000, best: 12000, month: 12, pct: -20 });
    // Plantain keeps a week: sell soon.
    expect(sellOrKeep(d, { ...items[0], keeps_days: 7 }, 'sac', '2026-12-08')).toMatchObject({ code: 'keeps_short', now: 12500 });
  });

  it('a sale with a store takes from that store', () => {
    const d = dOf({
      items,
      units,
      plots: [{ id: 'g', name: 'Grenier', kind: 'store' }, { id: 'l', name: 'Lomé', kind: 'store' }],
      harvests: [{ id: 'h1', farm_id: F, item_id: 'i', date: '2026-11-01', quantity: 4, unit_id: 'sac', store_id: 'g' }, { id: 'h2', farm_id: F, item_id: 'i', date: '2026-11-02', quantity: 4, unit_id: 'sac', store_id: 'l' }],
      sales: [sale('s', '2026-11-10', 15000, { quantity: 3, store_id: 'l' })],
    });
    expect(Object.fromEntries(stockLevel(d, items[0], '2026-11-30').stores)).toEqual({ g: 200, l: 50 });
  });
});
