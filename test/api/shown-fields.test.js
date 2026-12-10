// Forms show only the fields that fit the choice made (shared/tables.js SHOWN_WHEN), and
// « Où trouver… ? » leaves out the Livestock actions of a farm without animals.
import { describe, it, expect } from 'vitest';
import { notShown, isCropPlot, isHousing } from '../../shared/tables.js';
import { ENTRIES } from '../../public/js/find-index.js';

describe('fields that fit the choice', () => {
  it('a field has a surface, a housing heads, a store neither', () => {
    expect(notShown('plots', { kind: 'field' })).toEqual(['capacity_heads']);
    expect(notShown('plots', { kind: 'henhouse' })).toEqual(['area_m2']);
    expect(notShown('plots', { kind: 'store' }).sort()).toEqual(['area_m2', 'capacity_heads']);
    expect(notShown('plots', { kind: '' })).toEqual([]);
  });

  it('products: doses for health products, the ingredient for ingredients, keeping for harvests', () => {
    expect(notShown('items', { type: 'harvest' })).toEqual(['ingredient', 'dose_per_head', 'doses_per_vial', 'use_within_hours', 'withdrawal_days', 'egg_withdrawal_days']);
    expect(notShown('items', { type: 'vet_product' })).toEqual(['ingredient', 'keeps_days']);
    expect(notShown('species', { tracking: 'batch' })).toEqual(['collar_letter']);
  });

  it('feed formulas: percentages when made, a bag price when bought', () => {
    expect(notShown('feed_formulas', { made_or_bought: 'bought' })).toContain('pct_maize');
    expect(notShown('feed_formulas', { made_or_bought: 'made' })).toEqual(['bag_price']);
  });

  it('farm settings: no generator, no laying hens, no animals, no crops', () => {
    const off = notShown('farms', { pump_type: 'solar_pump', module_layers: 0, module_livestock: 0, module_crops: 0 });
    expect(off).toEqual(expect.arrayContaining(['generator_l_per_hour', 'egg_weight_kg', 'livestock_water_share', 'sowing1_from']));
    expect(notShown('farms', { pump_type: 'generator', module_layers: 1, module_livestock: 1, module_crops: 1 })).toEqual([]);
  });

  it('crops are sown in fields and beds; animals live in housings', () => {
    expect([{ kind: 'field' }, { kind: 'garden_beds' }, {}].every(isCropPlot)).toBe(true);
    expect([{ kind: 'henhouse' }, { kind: 'store' }].some(isCropPlot)).toBe(false);
    expect(isHousing({ kind: 'store' })).toBe(false);
  });

  it('every Livestock action needs the livestock part', () => {
    const livestock = ENTRIES.filter(([, , path]) => path.startsWith('nav.animals'));
    expect(livestock.length).toBeGreaterThan(10);
    expect(livestock.every(([, , , need]) => need.includes('@livestock'))).toBe(true);
    expect(ENTRIES.find(([id]) => id === 'harvest')[3]).not.toContain('@livestock');
  });
});
