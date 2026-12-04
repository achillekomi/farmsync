// The owner's controls against losses: feed and eggs going out with no bag and no batch,
// broken eggs, entries recorded late, counts overdue, head counts of batches, laying
// sliding slowly, animals sold under their reference price.
import { describe, it, expect } from 'vitest';
import { brokenCheck, headcountGap, layingCheck } from '../../shared/livestock.js';
import { feedControl, isSideExit, lateEntries, countsDue } from '../../shared/stock.js';
import { alertsOf, lowPriceSales, weeklyReport } from '../../shared/report.js';
import { translator } from '../../src/cron.js';
import { SYNCED_TABLES } from '../../shared/tables.js';
import { admin, push, mut, uuid, farmTeam, speciesId, batch } from './helpers.js';

const F = 'F';
const t = translator('fr');
const farm = { id: F, name: 'Ferme' };
const at = (day) => Date.parse(`${day}T10:00:00Z`);
const data = (extra = {}) => {
  const rows = {
    ...Object.fromEntries(SYNCED_TABLES.map((x) => [x, []])),
    farm_members: [{ farm_id: F, user_id: 'gerant', role: 'manager' }, { farm_id: F, user_id: 'patron', role: 'owner' }],
    species: [{ id: 'layer', farm_id: F, name: 'Pondeuse', group_name: 'poultry' }],
    units: [{ id: 'tray', farm_id: F, name: 'plateau', kg_equivalent: 1.8 }, { id: 'bag', farm_id: F, name: 'sac', kg_equivalent: 50 }, { id: 'head', farm_id: F, name: 'tête', kg_equivalent: null }],
    items: [
      { id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product', usual_unit_id: 'tray' },
      { id: 'feed', farm_id: F, name: 'Aliment ponte', type: 'feed', usual_unit_id: 'bag' },
      { id: 'tool', farm_id: F, name: 'Seau', type: 'other', usual_unit_id: null },
      { id: 'hen', farm_id: F, name: 'Poule de réforme', type: 'animal', usual_unit_id: 'head', reference_price: 3000 },
    ],
    batches: [{ id: 'L', farm_id: F, code: 'PO-1', species_id: 'layer', arrival_date: '2026-06-01', age_at_arrival_days: 120, initial_headcount: 500, status: 'active' }],
    ...extra,
  };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
};
const move = (id, type, item, quantity, date, more = {}) => ({ id, farm_id: F, type, item_id: item, quantity, unit_id: null, date, created_by: 'gerant', created_at: at(date), ...more });
const codes = (list) => list.map((a) => a.code);

describe('losses and other ways out of the feed and the eggs', () => {
  it('a loss, something given, or feed going out with no batch is shown, with what is missing', () => {
    const d = data({
      stock_movements: [
        move('in', 'entry', 'feed', 500, '2026-11-20'),
        move('loss', 'loss', 'feed', 50, '2026-12-01', { note: 'Rats' }),
        move('given', 'consumed_or_given', 'eggs', 1, '2026-12-02'),
        move('free', 'exit', 'feed', 25, '2026-12-03'),
        move('fed', 'exit', 'feed', 25, '2026-12-03', { batch_id: 'L', bag_number: 1 }),
        move('bucket', 'loss', 'tool', 1, '2026-12-03'),
      ],
      attachments: [{ id: 'p', farm_id: F, parent_table: 'stock_movements', parent_id: 'loss' }],
    });
    expect(d.rows.stock_movements.filter((m) => isSideExit(d, m)).map((m) => m.id)).toEqual(['loss', 'given', 'free']);
    const side = feedControl(d, F, '2026-11-28').filter((a) => a.code === 'side_exit');
    expect(side.map((a) => [a.movement.id, a.noPhoto, a.noNote])).toEqual([['free', true, true], ['given', true, true], ['loss', false, false]]);
    expect(weeklyReport(d, farm, '2026-12-06', t).text).toContain('3 perte(s) ou sortie(s) d’aliment ou d’œufs hors des lots');
  });
});

describe('broken eggs', () => {
  const eggs = (rows) => rows.map(([date, collected, broken, by = 'gerant'], i) => ({ id: `c${i}`, farm_id: F, batch_id: 'L', date, eggs_collected: collected, eggs_broken: broken, created_by: by, created_at: at(date) }));
  it('more than 3 % broken over 7 days is an alert; a few eggs say nothing', () => {
    const d = data({ egg_collections: eggs([['2026-12-01', 400, 10], ['2026-12-02', 400, 20]]) });
    expect(brokenCheck(d, d.rows.batches[0], '2026-12-04')).toEqual({ collected: 800, broken: 30, pct: 3.8, alert: true });
    expect(alertsOf(d, farm, '2026-12-04', t).map((a) => a.text)).toContain('PO-1 : 30 œufs cassés sur 800 ramassés en 7 jours (3,8 %)');
    const ok = data({ egg_collections: eggs([['2026-12-01', 400, 4], ['2026-12-02', 400, 8]]) });
    expect(brokenCheck(ok, ok.rows.batches[0], '2026-12-04').alert).toBe(false);
    const few = data({ egg_collections: eggs([['2026-12-01', 50, 10]]) });
    expect(brokenCheck(few, few.rows.batches[0], '2026-12-04')).toBe(null);
  });
  it('more than 10 broken eggs from the manager without a photo is shown', () => {
    const d = data({
      egg_collections: eggs([['2026-12-01', 400, 11], ['2026-12-02', 400, 15], ['2026-12-03', 400, 10], ['2026-12-03', 400, 30, 'patron']]),
      attachments: [{ id: 'p', farm_id: F, parent_table: 'egg_collections', parent_id: 'c1' }],
    });
    expect(feedControl(d, F, '2026-11-28').filter((a) => a.code === 'broken_no_photo').map((a) => a.collection.id)).toEqual(['c0']);
  });
});

describe('entries recorded late', () => {
  it('a death, a loss or a collection recorded more than 3 days after its date, by the manager', () => {
    const d = data({
      livestock_events: [
        { id: 'late', farm_id: F, batch_id: 'L', type: 'death', count: 5, date: '2026-11-25', created_by: 'gerant', created_at: at('2026-11-30') },
        { id: 'ok', farm_id: F, batch_id: 'L', type: 'death', count: 1, date: '2026-11-27', created_by: 'gerant', created_at: at('2026-11-30') },
        { id: 'owner', farm_id: F, batch_id: 'L', type: 'death', count: 1, date: '2026-11-20', created_by: 'patron', created_at: at('2026-11-30') },
        { id: 'care', farm_id: F, batch_id: 'L', type: 'vaccine', date: '2026-11-20', created_by: 'gerant', created_at: at('2026-11-30') },
      ],
      stock_movements: [move('loss', 'loss', 'feed', 50, '2026-11-24', { created_at: at('2026-11-29') })],
      egg_collections: [{ id: 'c', farm_id: F, batch_id: 'L', date: '2026-11-22', eggs_collected: 300, eggs_broken: 0, created_by: 'gerant', created_at: at('2026-11-28') }],
    });
    expect(lateEntries(d, F, '2026-11-01').map((a) => [a.row.id, a.late])).toEqual([['late', 5], ['loss', 5], ['c', 6]]);
    expect(weeklyReport(d, farm, '2026-11-30', t).text).toContain('2 saisie(s) faite(s) plus de 3 jours après leur date') // the collection of the 22nd is from the week before;
  });
});

describe('counts', () => {
  it('feed or eggs in stock not counted for a week, a batch not counted for a month', () => {
    const d = data({
      stock_movements: [move('in', 'entry', 'feed', 500, '2026-11-01'), move('cnt', 'count', 'feed', 450, '2026-11-20'), move('t', 'entry', 'tool', 3, '2026-11-01')],
      livestock_events: [{ id: 'h', farm_id: F, batch_id: 'L', type: 'headcount', count: 500, date: '2026-11-10' }],
    });
    expect(countsDue(d, F, '2026-11-27').map((a) => a.code)).toEqual([]);
    const due = countsDue(d, F, '2026-12-11');
    expect(due.map((a) => [a.code, a.last])).toEqual([['count_due', '2026-11-20'], ['headcount_due', '2026-11-10']]);
    // Nothing left in stock: nothing to count.
    d.rows.stock_movements.push(move('out', 'exit', 'feed', 450, '2026-12-01', { batch_id: 'L' }));
    expect(codes(countsDue(d, F, '2026-12-11'))).toEqual(['headcount_due']);
  });

  it('a head count far from the heads computed is an alert', () => {
    const ev = (id, count, date = '2026-12-01') => ({ id, farm_id: F, batch_id: 'L', type: 'headcount', count, date });
    const d = data({ livestock_events: [{ id: 'm', farm_id: F, batch_id: 'L', type: 'death', count: 10, date: '2026-11-20' }, ev('a', 486), ev('b', 488)] });
    const b = d.rows.batches[0];
    expect(headcountGap(d, b, d.byId.livestock_events.get('a'))).toEqual({ expected: 490, counted: 486, gap: -4, alert: false });
    expect(headcountGap(d, b, d.byId.livestock_events.get('b')).alert).toBe(false);
    d.rows.livestock_events.push(ev('c', 480));
    d.byId.livestock_events.set('c', d.rows.livestock_events[3]);
    expect(headcountGap(d, b, d.byId.livestock_events.get('c'))).toEqual({ expected: 490, counted: 480, gap: -10, alert: true });
    expect(feedControl(d, F, '2026-11-28').filter((a) => a.code === 'headcount_gap').map((a) => a.event.id)).toEqual(['c']);
    expect(weeklyReport(d, farm, '2026-12-06', t).text).toContain('PO-1 : 480 têtes comptées pour 490 calculées (-10)');
  });
});

describe('laying sliding slowly', () => {
  it('10 points under the best of the month before, a little every week', () => {
    // 500 hens: 90 %, 87 %, 84 %, 81 %, 78 %: never 10 points in one week.
    const weeks = [450, 435, 420, 405, 390];
    const rows = [];
    weeks.forEach((eggs, w) => {
      for (let i = 0; i < 7; i++) {
        const date = new Date(Date.parse('2026-11-02T00:00:00Z') + (w * 7 + i) * 86400000).toISOString().slice(0, 10);
        rows.push({ id: `c${w}-${i}`, farm_id: F, batch_id: 'L', date, eggs_collected: eggs, eggs_broken: 0 });
      }
    });
    const d = data({ egg_collections: rows });
    expect(layingCheck(d, farm, d.rows.batches[0], '2026-12-06')).toMatchObject({ pct: 78, before: 81, drop: false, best: 90, slide: true });
    expect(alertsOf(d, farm, '2026-12-06', t).map((a) => a.text)).toContain('PO-1 : la ponte baisse doucement, 78 % sur 7 jours contre 90 % au mieux le mois d’avant');
  });
});

describe('sale prices', () => {
  it('an animal sold more than 20 % under its reference price is an alert; eggs are left out', () => {
    const sale = (id, item, price, unit = 'head') => ({ id, farm_id: F, date: '2026-12-02', item_id: item, quantity: 10, unit_id: unit, unit_price: price, paid_now: 0 });
    const d = data({ sales: [sale('low', 'hen', 2000), sale('ok', 'hen', 2500), sale('eggs', 'eggs', 100, 'tray'), sale('other', 'hen', 100, 'tray')] });
    d.byId.items.get('eggs').reference_price = 2500;
    expect(lowPriceSales(d, F, '2026-11-30', '2026-12-06').map((x) => [x.sale.id, x.pct])).toEqual([['low', -33]]);
    expect(alertsOf(d, farm, '2026-12-06', t).map((a) => a.text)).toContain('Poule de réforme vendu 2 000 F au lieu de 3 000 F (-33 %) le 02/12/2026');
  });
});

describe('the server', () => {
  it('takes a head count of a batch (with its number) and a photo of broken eggs', async () => {
    const a = await admin();
    const team = await farmTeam(a);
    const sp = await speciesId(team.farm_id);
    const b = uuid();
    const ev = uuid();
    const c = uuid();
    const made = await push(team.owner, [mut('batches', b, batch(team.farm_id, sp))]);
    expect(made.body.rejected).toEqual([]);
    const r = await push(team.manager, [
      mut('livestock_events', ev, { farm_id: team.farm_id, batch_id: b, type: 'headcount', count: 49, date: '2026-12-01' }),
      mut('livestock_events', uuid(), { farm_id: team.farm_id, batch_id: b, type: 'headcount', date: '2026-12-01' }),
      mut('egg_collections', c, { farm_id: team.farm_id, batch_id: b, date: '2026-12-01', eggs_collected: 300, eggs_broken: 20 }),
      mut('attachments', uuid(), { farm_id: team.farm_id, parent_table: 'egg_collections', parent_id: c, name: 'casse.jpg', mime: 'image/jpeg', size: 1000 }),
    ]);
    expect(r.body.rejected.map((x) => x.code)).toEqual(['count_required']);
  });
});
