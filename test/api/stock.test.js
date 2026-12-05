// Stock and feed control: stock movements, feed made on the farm, numbered bags, the
// photos of a feed exit; and the shared calculations (shared/stock.js).
import { describe, it, expect } from 'vitest';
import { env, admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, speciesId, catalogId, batch, animal } from './helpers.js';
import { stockLevel, averageCost, madeCost, photosOf, shareFeed, bagState, openBags, handoverPlan, formulaNeeds, feedControl, feedingToday, nextBagNumber, rationWeek, rationGaps } from '../../shared/stock.js';
import { addDays } from '../../shared/livestock.js';

const codes = (r) => r.body.rejected.map((x) => x.code);
const todayIso = () => new Date().toISOString().slice(0, 10);

async function feedSetup(a) {
  const team = await farmTeam(a);
  const { farm_id } = team;
  return {
    ...team,
    feed: await catalogId('items', farm_id, 'Aliment démarrage chair'),
    bran: await catalogId('items', farm_id, 'Son de maïs'),
    kg: await catalogId('units', farm_id, 'kg'),
    bag: await catalogId('units', farm_id, 'sac 50 kg'),
  };
}

describe('stock movements', () => {
  it('checks the type, the quantity, the target and the date', async () => {
    const a = await admin();
    const { farm_id, manager, feed, kg } = await feedSetup(a);
    const b = uuid();
    const pig = uuid();
    await push(manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id))), mut('animals', pig, animal(farm_id, await speciesId(farm_id, 'Porc')))]);
    const mv = (f) => mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', item_id: feed, unit_id: kg, quantity: 5, type: 'exit', ...f });
    const r = await push(manager, [
      mv({ type: 'theft' }),
      mv({ quantity: 0 }),
      mv({ type: 'entry', batch_id: b }),
      mv({ batch_id: b, animal_id: pig }),
      mv({ date: addDays(todayIso(), 5) }),
      mv({ type: 'count', quantity: 0 }), // an empty store is a real count
      mv({ batch_id: b, bag_number: 12, captured_at: Date.now(), gps_lat: 6.4, gps_lng: 1.2, gps_accuracy: 15 }),
      mv({ type: 'entry', unit_id: null, quantity: 100, total_cost: 30000 }), // no unit: kg
    ]);
    expect(codes(r)).toEqual(['invalid', 'quantity_required', 'target_exit_only', 'one_target', 'future_date']);
    expect(r.body.applied.length).toBe(3);
  });

  it('the manager adds movements and never changes them; the server stamps when it received them', async () => {
    const a = await admin();
    const { farm_id, owner, manager, feed, kg } = await feedSetup(a);
    const id = uuid();
    const before = Date.now();
    expect((await push(manager, [mut('stock_movements', id, { farm_id, date: '2026-11-20', type: 'entry', item_id: feed, unit_id: kg, quantity: 50, captured_at: before - 3600000, gps_lat: 6.4, gps_lng: 1.2 })])).body.rejected).toEqual([]);
    const row = await env.DB.prepare('SELECT received_at, captured_at FROM stock_movements WHERE id = ?').bind(id).first();
    expect(row.received_at).toBeGreaterThanOrEqual(before);
    expect(row.captured_at).toBe(before - 3600000);
    expect(codes(await push(manager, [mut('stock_movements', id, { quantity: 40 })]))).toEqual(['forbidden']);
    expect(codes(await push(manager, [del('stock_movements', id)]))).toEqual(['forbidden']);
    expect(codes(await push(manager, [mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', type: 'entry', item_id: feed, quantity: 1, received_at: 1 })]))).toEqual(['readonly_field']);
    // The owner corrects the quantity (kept in the history), never the capture time or place.
    expect((await push(owner, [mut('stock_movements', id, { quantity: 45 })])).body.rejected).toEqual([]);
    expect(codes(await push(owner, [mut('stock_movements', id, { captured_at: Date.now() })]))).toEqual(['immutable']);
    expect(codes(await push(owner, [mut('stock_movements', id, { gps_lat: 7 })]))).toEqual(['immutable']);
    const log = await env.DB.prepare('SELECT changes FROM change_log WHERE row_id = ?').bind(id).first();
    expect(JSON.parse(log.changes)).toEqual({ quantity: [50, 45] });
  });

  it('feed made on the farm is saved with its movements, and deleting it takes them away', async () => {
    const a = await admin();
    const { farm_id, owner, manager, feed, bran, kg } = await feedSetup(a);
    const made = uuid();
    const inId = uuid();
    const outId = uuid();
    const r = await push(manager, [
      mut('feed_batches_made', made, { farm_id, date: '2026-11-20', feed_id: feed, quantity_kg: 100, total_cost: 21000 }),
      mut('stock_movements', inId, { farm_id, date: '2026-11-20', type: 'entry', item_id: feed, quantity: 100, total_cost: 21000, feed_batch_id: made }),
      mut('stock_movements', outId, { farm_id, date: '2026-11-20', type: 'exit', item_id: bran, unit_id: kg, quantity: 30, feed_batch_id: made }),
      mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', type: 'exit', item_id: bran, quantity: 1, feed_batch_id: uuid() }),
      mut('feed_batches_made', uuid(), { farm_id, date: '2026-11-20', feed_id: feed, quantity_kg: 0 }),
    ]);
    expect(codes(r)).toEqual(['no_ref', 'invalid']);
    expect(codes(await push(owner, [mut('stock_movements', inId, { feed_batch_id: null })]))).toEqual(['immutable']);
    expect((await push(owner, [del('feed_batches_made', made, 'Fabrication en double')])).body.rejected).toEqual([]);
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM stock_movements WHERE feed_batch_id = ? AND deleted = 0').bind(made).first();
    expect(left.n).toBe(0);
    // Every phone learns they are gone.
    const pulled = ofTable((await pullAll(manager, 1)).rows, 'stock_movements').filter((m) => m.feed_batch_id === made);
    expect(pulled.map((m) => m.deleted)).toEqual([1, 1]);
  });

  it('a mix ground on the farm: no formula, plants of the farm written on it, never below 0', async () => {
    const a = await admin();
    const { farm_id, manager, feed, bran, kg } = await feedSetup(a);
    const made = uuid();
    const r = await push(manager, [
      mut('feed_batches_made', made, { farm_id, date: '2026-11-20', feed_id: feed, quantity_kg: 78, farm_plants_kg: 50 }),
      mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', type: 'entry', item_id: feed, quantity: 78, feed_batch_id: made }),
      mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', type: 'exit', item_id: bran, unit_id: kg, quantity: 30, feed_batch_id: made }),
      mut('feed_batches_made', uuid(), { farm_id, date: '2026-11-20', feed_id: feed, quantity_kg: 10, farm_plants_kg: -1 }),
    ]);
    expect(codes(r)).toEqual(['invalid']);
    const row = await env.DB.prepare('SELECT farm_plants_kg, formula_id FROM feed_batches_made WHERE id = ?').bind(made).first();
    expect(row).toEqual({ farm_plants_kg: 50, formula_id: null });
    const pulled = ofTable((await pullAll(manager, 0)).rows, 'feed_batches_made').find((x) => x.id === made);
    expect(pulled.farm_plants_kg).toBe(50);
  });

  it('feed given to several batches at once: one exit each, the same group, which never changes', async () => {
    const a = await admin();
    const { farm_id, owner, manager, feed } = await feedSetup(a);
    const b1 = uuid();
    const b2 = uuid();
    const group = uuid();
    const first = uuid();
    const second = uuid();
    const base = { farm_id, date: '2026-11-20', type: 'exit', item_id: feed, group_id: group, captured_at: Date.now() };
    const r = await push(manager, [
      mut('batches', b1, batch(farm_id, await speciesId(farm_id))),
      mut('batches', b2, { ...batch(farm_id, await speciesId(farm_id)), code: 'PC-2026-02' }),
      mut('stock_movements', first, { ...base, batch_id: b1, quantity: 6 }),
      mut('stock_movements', second, { ...base, batch_id: b2, quantity: 4 }),
      mut('attachments', uuid(), { farm_id, parent_table: 'stock_movements', parent_id: first, name: 'p.jpg', mime: 'image/jpeg', size: 1000, kind: 'scale' }),
      mut('stock_movements', uuid(), { ...base, batch_id: b1, quantity: 1, group_id: 'pas un id !' }),
    ]);
    expect(codes(r)).toEqual(['invalid']);
    expect(codes(await push(owner, [mut('stock_movements', second, { group_id: uuid() })]))).toEqual(['immutable']);
    const pulled = ofTable((await pullAll(manager, 0)).rows, 'stock_movements').filter((m) => m.group_id === group);
    expect(pulled.map((m) => m.quantity).sort()).toEqual([4, 6]);
  });

  it('the two photos of a feed exit say which is which, and never change', async () => {
    const a = await admin();
    const { farm_id, owner, manager, feed, kg } = await feedSetup(a);
    const m = uuid();
    const photo = uuid();
    const base = { farm_id, parent_table: 'stock_movements', parent_id: m, name: 'p.jpg', mime: 'image/jpeg', size: 1000 };
    const r = await push(manager, [
      mut('stock_movements', m, { farm_id, date: '2026-11-20', type: 'exit', item_id: feed, unit_id: kg, quantity: 4 }),
      mut('attachments', photo, { ...base, kind: 'scale' }),
      mut('attachments', uuid(), { ...base, kind: 'feeders' }),
      mut('attachments', uuid(), { ...base, kind: 'selfie' }),
    ]);
    expect(codes(r)).toEqual(['invalid']);
    expect(codes(await push(owner, [mut('attachments', photo, { kind: 'feeders' })]))).toEqual(['immutable']);
  });
});

describe('numbered bags', () => {
  it('are handed over by the owner; numbers never repeat on a farm', async () => {
    const a = await admin();
    const { farm_id, owner, manager, feed } = await feedSetup(a);
    const other = await feedSetup(a);
    const bag = (n, f = {}) => mut('feed_bags', uuid(), { farm_id, handover_date: '2026-11-21', bag_number: n, feed_id: feed, ...f });
    expect(codes(await push(manager, [bag(1)]))).toEqual(['forbidden']);
    const r = await push(owner, [bag(1), bag(2, { weight_kg: 25 }), bag(1), bag(0)]);
    expect(codes(r)).toEqual(['bag_taken', 'invalid']);
    expect(r.body.rejected[0].details).toEqual({ value: 1 });
    // Another farm has its own numbers.
    expect((await push(other.owner, [mut('feed_bags', uuid(), { farm_id: other.farm_id, handover_date: '2026-11-21', bag_number: 1, feed_id: other.feed })])).body.rejected).toEqual([]);
  });

  it('the manager receives the numbers, never the owner’s check; viewers receive nothing', async () => {
    const a = await admin();
    const { farm_id, owner, manager, feed } = await feedSetup(a);
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const id = uuid();
    await push(owner, [mut('feed_bags', id, { farm_id, handover_date: '2026-11-21', bag_number: 7, feed_id: feed, handed_over_by: 'Toussaint', state: 'missing', check_date: '2026-11-28', note: 'pas rendu' })]);
    const seen = ofTable((await pullAll(manager)).rows, 'feed_bags').find((b) => b.id === id);
    expect(seen.bag_number).toBe(7);
    expect(seen.weight_kg).toBe(50);
    for (const c of ['state', 'check_date', 'note', 'handed_over_by']) expect(seen).not.toHaveProperty(c);
    expect(ofTable((await pullAll(viewer)).rows, 'feed_bags')).toEqual([]);
    expect(ofTable((await pullAll(owner)).rows, 'feed_bags').find((b) => b.id === id).state).toBe('missing');
    expect(codes(await push(manager, [mut('feed_bags', id, { state: 'full' })]))).toEqual(['forbidden']);
    expect(codes(await push(viewer, [mut('stock_movements', uuid(), { farm_id, date: '2026-11-20', type: 'entry', item_id: feed, quantity: 1 })]))).toEqual(['forbidden']);
  });
});

// ---------- calculations ----------

function farmData(rows) {
  const all = {
    units: [{ id: 'kg', name: 'kg', kg_equivalent: 1 }, { id: 'bag', name: 'sac 50 kg', kg_equivalent: 50 }, { id: 'dose', name: 'dose', kg_equivalent: null }],
    items: [], stock_movements: [], feed_bags: [], attachments: [], species: [], rations: [], batches: [], animals: [], livestock_events: [], control_weighings: [], sales: [],
    ...rows,
  };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const starter = { id: 'f1', farm_id: 'F', name: 'Démarrage', type: 'feed', usual_unit_id: 'bag', stock_alert_threshold: 1 };
let n = 0;
const mv = (type, quantity, f = {}) => ({ id: `m${++n}`, farm_id: 'F', item_id: 'f1', unit_id: 'kg', date: '2026-11-20', created_at: n, type, quantity, ...f });

describe('stock calculations', () => {
  it('levels in kg and in bags, with counts and their gaps', () => {
    const d = farmData({
      items: [starter],
      stock_movements: [
        mv('opening_inventory', 2, { unit_id: 'bag', date: '2026-11-01' }),
        mv('entry', 100, { date: '2026-11-10', total_cost: 30000 }),
        mv('exit', 40, { date: '2026-11-12' }),
        mv('count', 150, { date: '2026-11-14' }), // 160 expected: 6 % short
        mv('loss', 5, { date: '2026-11-15' }),
        mv('exit', 1, { unit_id: 'dose', date: '2026-11-15' }), // can't be converted
        mv('exit', 30, { date: '2026-11-21' }),
      ],
    });
    const at = stockLevel(d, starter, '2026-11-20');
    expect(at.level).toBe(145);
    expect(at.usual).toBe(2.9);
    expect(at.skipped).toBe(1);
    expect(at.counts[0]).toMatchObject({ before: 160, counted: 150, gap: -10, pct: -6, alert: true });
    const now = stockLevel(d, starter);
    expect(now.level).toBe(115);
    expect(now.low).toBe(false);
    expect(stockLevel(d, starter, '2026-11-01').usual).toBe(2);
    // Only entries with a cost: 30 000 F for 100 kg.
    expect(averageCost(d, starter)).toBe(300);
  });

  it('a small count gap is not an alert; the reference price is the cost when nothing was bought', () => {
    const d = farmData({ items: [{ ...starter, reference_price: 15000 }], stock_movements: [mv('entry', 100), mv('count', 97)] });
    expect(stockLevel(d, d.rows.items[0]).counts[0].alert).toBe(false);
    expect(averageCost(d, d.rows.items[0])).toBe(300);
  });

  it('a feed made costs what went into it at today\'s prices, whoever saved it; plants of the farm are free', () => {
    const bran = { id: 'i1', farm_id: 'F', name: 'Son', type: 'feed_ingredient', usual_unit_id: 'bag' };
    const mix = { id: 'mx', farm_id: 'F', name: 'Mélange broyé', type: 'feed', usual_unit_id: 'kg' };
    const d = farmData({
      items: [bran, mix],
      feed_batches_made: [{ id: 'g1', farm_id: 'F', date: '2026-11-20', feed_id: 'mx', quantity_kg: 80, farm_plants_kg: 50 }],
      stock_movements: [
        mv('entry', 2, { item_id: 'i1', unit_id: 'bag', total_cost: 20000 }), // 200 F a kilo
        // Saved by the manager, who did not see the owner's price: no cost on the entry.
        mv('entry', 80, { item_id: 'mx', unit_id: null, feed_batch_id: 'g1' }),
        mv('exit', 30, { item_id: 'i1', unit_id: null, feed_batch_id: 'g1' }),
      ],
    });
    expect(madeCost(d, 'g1')).toBe(6000);
    expect(averageCost(d, mix)).toBe(75); // 6 000 F over the 80 kg that came out
    expect(stockLevel(d, bran).level).toBe(70);
    expect(stockLevel(d, mix).level).toBe(80);
    // Nothing with a price in it: the cost written on the entry stays.
    const free = farmData({ items: [mix], stock_movements: [mv('entry', 10, { item_id: 'mx', feed_batch_id: 'g2', total_cost: 500 })] });
    expect(averageCost(free, mix)).toBe(50);
  });

  it('feed shared out: by ration when everyone has one, else by heads; photos shared by the group', () => {
    const m = (id, ration, heads) => ({ target: 'batches', row: { id }, ration, heads });
    expect(shareFeed([m('a', 3, 30), m('b', 1, 10)], 10).map((x) => x.kg)).toEqual([7.5, 2.5]);
    expect(shareFeed([m('a', 3, 30), m('b', null, 10)], 10).map((x) => x.kg)).toEqual([7.5, 2.5]);
    expect(shareFeed([m('a', null, 1), m('b', null, 1), m('c', null, 1)], 10).map((x) => x.kg)).toEqual([3.33, 3.33, 3.34]);
    const d = farmData({
      items: [starter],
      stock_movements: [mv('exit', 6, { id: 'g1', group_id: 'G' }), mv('exit', 4, { id: 'g2', group_id: 'G' }), mv('exit', 2, { id: 'solo' })],
      attachments: [{ id: 'p1', parent_table: 'stock_movements', parent_id: 'g1', kind: 'scale' }, { id: 'p2', parent_table: 'stock_movements', parent_id: 'g1', kind: 'feeders' }],
    });
    expect(photosOf(d, 'g2').map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(photosOf(d, 'solo')).toEqual([]);
  });

  it('bags: opened, taken out, left, and what is wrong', () => {
    const bags = [
      { id: 'b1', farm_id: 'F', bag_number: 1, feed_id: 'f1', weight_kg: 50, handover_date: '2026-11-14', state: 'empty_returned' },
      { id: 'b2', farm_id: 'F', bag_number: 2, feed_id: 'f1', weight_kg: 50, handover_date: '2026-11-14', state: 'empty_returned' },
      { id: 'b3', farm_id: 'F', bag_number: 3, feed_id: 'f1', weight_kg: 50, handover_date: '2026-11-14', state: 'missing' },
      { id: 'b4', farm_id: 'F', bag_number: 4, feed_id: 'f1', weight_kg: 50, handover_date: '2026-11-14' },
    ];
    const d = farmData({
      items: [starter, { id: 'f2', farm_id: 'F', type: 'feed' }],
      feed_bags: bags,
      stock_movements: [
        mv('exit', 30, { bag_number: 1, date: '2026-11-15' }),
        mv('exit', 20, { bag_number: 1, date: '2026-11-16' }),
        mv('exit', 30, { bag_number: 2, date: '2026-11-17' }), // returned empty: 20 kg unexplained
        mv('exit', 45, { bag_number: 4, date: '2026-11-18' }),
        mv('exit', 10, { bag_number: 4, date: '2026-11-19', item_id: 'f2' }),
      ],
    });
    expect(bagState(d, bags[0])).toMatchObject({ openedOn: '2026-11-15', taken: 50, left: 0, problems: [] });
    expect(bagState(d, bags[1]).problems).toEqual(['bag_empty_unexplained']);
    expect(bagState(d, bags[2]).problems).toEqual(['bag_missing']);
    expect(bagState(d, bags[3])).toMatchObject({ left: -5, problems: ['bag_over', 'bag_other_feed'] });
    expect(nextBagNumber(d, 'F')).toBe(5);
    expect(openBags(d, 'F', '2026-11-20').map((b) => b.bag_number)).toEqual([2, 3]);
    expect(openBags(d, 'F', '2026-12-10')).toEqual([]); // older than two weeks
  });

  it('the Saturday handover: 7 days of feed per feed, in whole bags', () => {
    const species = [{ id: 'sp', name: 'Poulet de chair' }];
    const rations = [{ id: 'r', species_id: 'sp', stage: 'Démarrage', day_from: 0, day_to: 30, grams_per_day: 100, feed_id: 'f1' }];
    const batches = [
      { id: 'b1', farm_id: 'F', species_id: 'sp', arrival_date: '2026-11-15', age_at_arrival_days: 1, initial_headcount: 50, status: 'active' },
      { id: 'b2', farm_id: 'F', species_id: 'sp', arrival_date: '2026-11-15', age_at_arrival_days: 1, initial_headcount: 30, status: 'active' },
      { id: 'b3', farm_id: 'F', species_id: 'sp', arrival_date: '2026-11-15', age_at_arrival_days: 1, initial_headcount: 30, status: 'closed' },
    ];
    const d = farmData({ items: [starter], species, rations, batches, stock_movements: [mv('exit', 3, { batch_id: 'b1', date: '2026-11-21' })] });
    // 80 heads × 100 g × 7 days = 56 kg → 2 bags.
    expect(handoverPlan(d, 'F', '2026-11-21')).toEqual([{ feedId: 'f1', kg: 56, bags: 2 }]);
    expect(feedingToday(d, 'F', '2026-11-21').map((f) => [f.row.id, f.ration.kg, f.given])).toEqual([['b1', 5, 3], ['b2', 3, 0]]);
  });

  it('feed made: what the formula takes out of stock, and its cost', () => {
    const items = [
      { id: 'maize', farm_id: 'F', type: 'harvest', ingredient: 'maize', usual_unit_id: 'kg' },
      { id: 'soy', farm_id: 'F', type: 'feed_ingredient', ingredient: 'soy_cake', usual_unit_id: 'bag', reference_price: 25000 },
    ];
    const d = farmData({ items, stock_movements: [mv('entry', 200, { item_id: 'maize', total_cost: 40000 })] });
    const lines = formulaNeeds(d, 'F', { pct_maize: 60, pct_soy_cake: 30, pct_premix: 10 }, 100);
    expect(lines.map((l) => [l.ingredient, l.item?.id ?? null, l.kg, l.cost, l.available])).toEqual([
      ['maize', 'maize', 60, 12000, 200],
      ['soy_cake', 'soy', 30, 15000, 0],
      ['premix', null, 10, null, null],
    ]);
  });

  it('the owner’s feed control: bags, exits without bag or photos, counts and weighings', () => {
    const species = [{ id: 'sp', name: 'Poulet de chair' }];
    const rations = [{ id: 'r', species_id: 'sp', stage: 'Démarrage', day_from: 0, day_to: 30, grams_per_day: 100, weight_start_kg: 0.1, weight_end_kg: 1.6 }];
    const batches = [{ id: 'b1', farm_id: 'F', species_id: 'sp', arrival_date: '2026-11-01', age_at_arrival_days: 0, initial_headcount: 50, status: 'active' }];
    const ok = mv('exit', 5, { batch_id: 'b1', bag_number: 1, date: '2026-11-16' });
    const noPhoto = mv('exit', 5, { batch_id: 'b1', bag_number: 1, date: '2026-11-17' });
    const noBag = mv('exit', 5, { batch_id: 'b1', date: '2026-11-18' });
    const unknown = mv('exit', 5, { batch_id: 'b1', bag_number: 99, date: '2026-11-19' });
    const photo = (m, kind) => ({ id: `${m.id}-${kind}`, farm_id: 'F', parent_table: 'stock_movements', parent_id: m.id, kind });
    const d = farmData({
      items: [starter],
      species, rations, batches,
      feed_bags: [{ id: 'bag1', farm_id: 'F', bag_number: 1, feed_id: 'f1', weight_kg: 50, handover_date: '2026-11-14', state: 'missing', check_date: '2026-11-21' }],
      stock_movements: [ok, noPhoto, noBag, unknown, mv('entry', 100, { date: '2026-11-01' }), mv('count', 50, { date: '2026-11-21' })],
      attachments: [photo(ok, 'scale'), photo(ok, 'feeders'), photo(noPhoto, 'scale'), ...[noBag, unknown].flatMap((m) => [photo(m, 'scale'), photo(m, 'feeders')])],
      livestock_events: [{ id: 'w', farm_id: 'F', batch_id: 'b1', type: 'weighing', average_weight_kg: 1.3, date: '2026-11-20' }],
      control_weighings: [{ id: 'c', farm_id: 'F', batch_id: 'b1', date: '2026-11-21', average_weight_kg: 1, sample_count: 10 }],
    });
    // The manager's weighing has no photo of the scale either.
    expect(feedControl(d, 'F').map((x) => x.code)).toEqual(['bag_missing', 'count_gap', 'weighing_gap', 'weighing_no_photo', 'exit_unknown_bag', 'exit_no_bag', 'exit_no_photo']);
    expect(feedControl(d, 'F', '2026-11-19').map((x) => x.code)).toEqual(['bag_missing', 'count_gap', 'weighing_gap', 'weighing_no_photo', 'exit_unknown_bag']);
  });
  it('the week’s feed against the ration: batches one by one, animals per species', () => {
    const species = [{ id: 'sp', name: 'Poulet de chair' }, { id: 'goat', name: 'Chèvre' }];
    const rations = [
      { id: 'r', species_id: 'sp', stage: 'Démarrage', day_from: 0, day_to: 30, grams_per_day: 100, feed_id: 'f1' },
      { id: 'rg', species_id: 'goat', stage: 'Adulte', day_from: 0, day_to: 3000, grams_per_day: 500, feed_id: 'f1' },
    ];
    const batches = [
      { id: 'b1', farm_id: 'F', code: 'PC-1', species_id: 'sp', arrival_date: '2026-11-15', age_at_arrival_days: 1, initial_headcount: 50, status: 'active' },
      { id: 'b2', farm_id: 'F', code: 'PC-2', species_id: 'sp', arrival_date: '2026-11-15', age_at_arrival_days: 1, initial_headcount: 5, status: 'active' },
      { id: 'b3', farm_id: 'F', code: 'PC-3', species_id: 'sp', arrival_date: '2026-11-21', age_at_arrival_days: 1, initial_headcount: 2, status: 'active' },
    ];
    const goat = (id) => ({ id, farm_id: 'F', tag: id, species_id: 'goat', sex: 'female', birth_date: '2026-01-01', origin: 'born_here', status: 'present' });
    const d = farmData({
      items: [starter],
      species, rations, batches,
      animals: [goat('C26-01'), goat('C26-02')],
      // 10 chicks die on the 18th: 3 days × 50 + 4 days × 40 heads × 100 g = 31 kg planned.
      livestock_events: [{ id: 'death', farm_id: 'F', batch_id: 'b1', type: 'death', count: 10, date: '2026-11-18' }],
      stock_movements: [
        mv('exit', 10, { batch_id: 'b1', date: '2026-11-16' }),
        mv('exit', 10, { batch_id: 'b1', date: '2026-11-20' }),
        mv('exit', 10, { batch_id: 'b1', date: '2026-11-22' }), // after the week
        mv('exit', 10, { batch_id: 'b2', date: '2026-11-17' }), // 3,5 kg planned
        mv('exit', 7, { animal_id: 'C26-01', date: '2026-11-19' }), // both goats fed at once
      ],
    });
    const week = rationWeek(d, 'F', '2026-11-21');
    expect(week.map((w) => [w.target, w.row.id, w.planned, w.given, w.pct])).toEqual([
      ['batches', 'b1', 31, 20, -35],
      ['batches', 'b2', 3.5, 10, 186],
      ['batches', 'b3', 0.2, 0, -100],
      ['species', 'goat', 7, 7, 0],
    ]);
    expect(week[3].count).toBe(2);
    // Too little for PC-1, too much for PC-2; PC-3 is too small to say anything.
    expect(rationGaps(d, 'F', '2026-11-21').map((g) => [g.code, g.row.id, g.from])).toEqual([
      ['ration_low', 'b1', '2026-11-15'],
      ['ration_high', 'b2', '2026-11-15'],
    ]);
    // The owner's control looks at the 7 days before today (today is not over).
    expect(feedControl(d, 'F', '0000-00-00', '2026-11-22').filter((a) => a.code.startsWith('ration')).map((a) => a.row.id)).toEqual(['b1', 'b2']);
    expect(feedControl(d, 'F').some((a) => a.code.startsWith('ration'))).toBe(false);
    // A batch recorded in the app on the 20th: only the 20th and the 21st are planned (2 days × 5 heads × 100 g).
    d.rows.batches[1].created_at = Date.parse('2026-11-20T08:00:00Z');
    expect(rationWeek(d, 'F', '2026-11-21').find((w) => w.row.id === 'b2').planned).toBe(1);
  });
});
