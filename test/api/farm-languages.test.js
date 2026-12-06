// The languages offered on a farm (owner's choice, 06/12/2026): SEPOPO without Kabiyè,
// PAMÂ with every language. Set by the owner or the admin, read by everyone on the farm.
import { describe, it, expect } from 'vitest';
import { admin, push, mut, farmTeam, pullAll, ofTable } from './helpers.js';
import { check } from '../../shared/validate.js';
import { TABLES } from '../../shared/tables.js';

const rule = TABLES.farms.cols.languages;

describe('farm languages', () => {
  it('accepts a list of known languages, at least one, no repeats', () => {
    expect(check(rule, 'fr,ee,en')).toBe(null);
    expect(check(rule, 'ee')).toBe(null);
    expect(check(rule, null)).toBe(null);
    for (const bad of ['', 'fr,xx', 'fr,fr', 'fr;ee', 3]) expect(check(rule, bad)).not.toBe(null);
  });

  it('the owner sets them, the manager receives them but cannot change them', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const r = await push(owner, [mut('farms', farm_id, { languages: 'fr,ee,en' })]);
    expect(r.body.rejected).toEqual([]);
    const farms = ofTable((await pullAll(manager)).rows, 'farms');
    expect(farms.find((f) => f.id === farm_id).languages).toBe('fr,ee,en');
    const m = await push(manager, [mut('farms', farm_id, { languages: 'fr,kbp' })]);
    expect(m.body.rejected.length).toBe(1);
    const bad = await push(owner, [mut('farms', farm_id, { languages: 'fr,xx' })]);
    expect(bad.body.rejected.length).toBe(1);
    // Back to every language.
    expect((await push(owner, [mut('farms', farm_id, { languages: null })])).body.rejected).toEqual([]);
  });
});
