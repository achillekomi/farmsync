// What the app brings a farm (shared/roi.js) and who may see the owner's "before" figures.
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, ofTable, farmTeam } from './helpers.js';
import { toolReturn, monthsBetween, oldDebtsCollected, checkedSpans } from '../../shared/roi.js';

const F = 'F';
function farmData(rows) {
  const tables = ['items', 'units', 'batches', 'livestock_events', 'stock_movements', 'harvests', 'egg_collections', 'sales', 'customers', 'repayments'];
  const all = { ...Object.fromEntries(tables.map((x) => [x, []])), ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}

// A laying farm that started with the app on 16/11/2026.
const base = () => ({
  units: [{ id: 'tray', farm_id: F, name: 'plateau', kg_equivalent: null }, { id: 'bag', farm_id: F, name: 'sac 50 kg', kg_equivalent: 50 }],
  items: [
    { id: 'eggs', farm_id: F, name: 'Œufs', type: 'animal_product', usual_unit_id: 'tray', created_at: 1 },
    { id: 'feed', farm_id: F, name: 'Aliment ponte', type: 'feed', usual_unit_id: 'bag' },
  ],
  batches: [{ id: 'L', farm_id: F, code: 'PO-1', species_id: 'layer', arrival_date: '2026-06-01', initial_headcount: 500, purchase_cost: 1000000, status: 'active' }],
  egg_collections: [
    { id: 'c0', farm_id: F, batch_id: 'L', date: '2026-11-18', eggs_collected: 300, eggs_broken: 0 },
    { id: 'c1', farm_id: F, batch_id: 'L', date: '2026-12-01', eggs_collected: 400, eggs_broken: 10 },
    { id: 'c2', farm_id: F, batch_id: 'L', date: '2026-12-02', eggs_collected: 390, eggs_broken: 0 },
  ],
  stock_movements: [
    { id: 'f-in', farm_id: F, date: '2026-11-16', type: 'entry', item_id: 'feed', quantity: 20, unit_id: 'bag', total_cost: 300000 }, // 300 F a kg
    { id: 'f-ref', farm_id: F, date: '2026-11-17', type: 'count', item_id: 'feed', quantity: 1000, unit_id: null }, // the reference
    { id: 'f-out', farm_id: F, date: '2026-11-30', type: 'exit', item_id: 'feed', quantity: 600, unit_id: null, batch_id: 'L' },
    { id: 'f-count', farm_id: F, date: '2026-12-03', type: 'count', item_id: 'feed', quantity: 380, unit_id: null }, // 20 kg missing
    { id: 'e-ref', farm_id: F, date: '2026-11-20', type: 'count', item_id: 'eggs', quantity: 9, unit_id: 'tray' }, // 1 missing, maybe from before the app: not counted
    { id: 'e-count', farm_id: F, date: '2026-12-03', type: 'count', item_id: 'eggs', quantity: 31, unit_id: 'tray' }, // 9 + 26 in − 2 sold = 33: 2 missing
  ],
  sales: [{ id: 's', farm_id: F, date: '2026-12-02', item_id: 'eggs', quantity: 2, unit_id: 'tray', unit_price: 2500, paid_now: 5000 }],
  livestock_events: [{ id: 'dead', farm_id: F, batch_id: 'L', date: '2026-12-02', type: 'death', count: 5 }],
  customers: [{ id: 'k', farm_id: F, name: 'Ama', opening_credit: 20000 }],
  repayments: [
    { id: 'r1', farm_id: F, customer_id: 'k', date: '2026-11-20', amount: 15000 },
    { id: 'r2', farm_id: F, customer_id: 'k', date: '2026-12-02', amount: 15000 }, // only 5 000 of it is old debt
  ],
});
const farm = {
  id: F, roi_start_date: '2026-11-16', roi_tool_cost_year: 120000, roi_base_egg_loss_trays: 10, roi_base_feed_loss_bags: 2,
  roi_base_mortality: 0.03, roi_base_laying: 0.7, roi_hen_value: 3000,
};

describe('what the app brings', () => {
  it('cuts the period into months, the first and the last ones partly', () => {
    expect(monthsBetween('2026-11-16', '2026-12-04')).toEqual([
      { month: '2026-11', from: '2026-11-16', to: '2026-11-30', frac: 0.5 },
      { month: '2026-12', from: '2026-12-01', to: '2026-12-04', frac: 4 / 31 },
    ]);
    expect(monthsBetween('2026-12-01', '2027-01-31').map((m) => [m.month, m.frac])).toEqual([['2026-12', 1], ['2027-01', 1]]);
  });

  it('counts eggs and feed found missing, hens dying and old debts collected against the figures before', () => {
    const d = farmData(base());
    expect(checkedSpans(d, d.byId.items.get('eggs'), '2026-11-16', '2026-12-31')).toEqual([{ from: '2026-11-20', to: '2026-12-03', missing: 2, kg: null }]);
    expect(checkedSpans(d, d.byId.items.get('eggs'), '2026-11-21', '2026-12-31')).toEqual([]); // one count since: only a reference
    expect(oldDebtsCollected(d, F, '2026-11-01', '2026-11-30')).toBe(15000);
    expect(oldDebtsCollected(d, F, '2026-12-01', '2026-12-31')).toBe(5000);
    const r = toolReturn(d, farm, '2026-12-31');
    const [nov, dec] = r.months;
    // November: no checked span closes, so no eggs nor feed gained; no laying hen died (500 × 1.5 % × 3 000 F).
    expect(nov.eggs.gain).toBe(null);
    expect(nov.feed.gain).toBe(null);
    expect(nov.hens.gain).toBe(22500);
    expect(nov.debts.gain).toBe(15000);
    expect(nov.cost).toBe(5000);
    // December, against the losses before over the days checked:
    // eggs 20/11 → 03/12 (13 days): (10 trays × 13 / 30.44 − 2) × 2 500 F;
    // feed 17/11 → 03/12 (16 days): (100 kg × 16 / 30.44 − 20 kg) × 300 F;
    // hens: (3 % − 1 %) × 500 × 3 000 F.
    const month = 365.25 / 12;
    expect(dec.eggs.gain).toBe(Math.round(((10 * 13) / month - 2) * 2500));
    expect(dec.feed.gain).toBe(Math.round(((100 * 16) / month - 20) * 300));
    expect(dec.hens.gain).toBe(30000);
    expect(dec.debts.gain).toBe(5000);
    expect(dec.cost).toBe(10000);
    const gain = dec.eggs.gain + dec.feed.gain + 52500 + 20000;
    expect(r.total).toMatchObject({ eggs: dec.eggs.gain, feed: dec.feed.gain, hens: 52500, debts: 20000, gain, cost: 15000, net: gain - 15000 });
    expect(r.total.ratio).toBeCloseTo(gain / 15000);
    // Laying is shown, never counted in money: 780 good eggs over 2 days of 500 then 495 hens.
    expect(r.laying.before).toBe(0.7);
    expect(r.laying.now).toBeCloseTo(780 / 995); // December only
    expect(r.missing).toEqual([]);
  });

  it('a worse month shows a loss, and missing figures are listed rather than guessed', () => {
    const rows = base();
    rows.livestock_events.push({ id: 'dead2', farm_id: F, batch_id: 'L', date: '2026-12-03', type: 'death', count: 30 });
    const d = farmData(rows);
    const dec = toolReturn(d, farm, '2026-12-31').months[1];
    expect(dec.hens.gain).toBe(-60000); // 35 dead out of 500 = 7 %, against 3 % before
    const r = toolReturn(d, { id: F, roi_start_date: '2026-11-16' }, '2026-12-31');
    expect(r.total.cost).toBe(0);
    expect(r.total.ratio).toBe(null);
    expect(r.months[1].eggs.gain).toBe(null);
    expect(r.missing).toEqual(['roi_tool_cost_year', 'roi_base_egg_loss_trays', 'roi_base_feed_loss_bags', 'roi_base_mortality']);
    // The hen's value falls back to what the batch cost a head (1 000 000 F / 500).
    expect(r.prices.hen).toBe(2000);
  });
});

describe('who sees it', () => {
  it('the owner sets the figures before; the manager and the viewer never receive them', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const fields = { roi_start_date: '2026-12-04', roi_tool_cost_year: 100000, roi_base_egg_loss_trays: 5, roi_base_mortality: 0.02, roi_hen_value: 3500 };
    expect((await push(owner, [mut('farms', farm_id, fields)])).body.rejected).toEqual([]);
    expect((await push(owner, [mut('farms', farm_id, { roi_base_mortality: 2 })])).body.rejected[0]?.code).toBe('invalid');
    expect((await push(manager, [mut('farms', farm_id, { roi_tool_cost_year: 1 })])).body.rejected[0]?.code).toBe('forbidden');
    expect(ofTable((await pullAll(owner)).rows, 'farms')[0]).toMatchObject(fields);
    for (const who of [manager, viewer]) {
      const seen = ofTable((await pullAll(who)).rows, 'farms')[0];
      expect(Object.keys(seen).filter((k) => k.startsWith('roi_'))).toEqual([]);
    }
  });
});
