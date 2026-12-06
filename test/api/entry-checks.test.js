// Animal records to check (shared/livestock.js entryChecks), shown to the owner on the
// dashboard, in the Saturday control and in the Sunday report.
import { describe, it, expect } from 'vitest';
import { entryChecks } from '../../shared/livestock.js';
import { alertsOf, entryAlerts } from '../../shared/report.js';
import { translator } from '../../src/cron.js';

const t = translator('fr');
const F = 'F';
const farm = { id: F, name: 'SEPOPO Farm' };

function farmData(animals, more = {}) {
  const tables = ['species', 'animals', 'livestock_events', 'health_plan', 'rations', 'batches', 'diseases', 'items', 'units', 'money_accounts', 'sales'];
  const all = {
    ...Object.fromEntries(tables.map((x) => [x, []])),
    species: [{ id: 'goat', farm_id: F, name: 'Chèvre', group_name: 'small_ruminants', tracking: 'individual', gestation_days: 150, breeding_age_days: 240 }],
    animals,
    ...more,
  };
  // Any other table is empty.
  const rows = new Proxy(all, { get: (o, k) => o[k] ?? [] });
  const byId = new Proxy(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])), { get: (o, k) => o[k] ?? new Map() });
  return { rows, byId };
}
const goat = (id, tag, x = {}) => ({ id, farm_id: F, tag, species_id: 'goat', sex: 'female', status: 'present', origin: 'born_here', birth_date: '2025-01-10', ...x });
const codes = (d) => entryChecks(d, F).map((c) => `${c.kind}:${c.animal.tag}`);

describe('entry checks', () => {
  // SEPOPO, 06/12/2026: twins of C26-03 (bought pregnant on 18/07), one recorded as bought.
  const mother = goat('m', 'C26-03', { origin: 'bought', birth_date: '2024-06-01', purchase_date: '2026-07-18', purchase_cost: 40000 });
  const sepopo = () =>
    farmData([
      mother,
      goat('k11', 'C26-11', { sex: 'male', origin: 'bought', birth_date: '2026-09-19', mother_id: 'm', purchase_date: '2026-12-05' }),
      goat('k12', 'C26-12', { birth_date: '2026-09-19', mother_id: 'm' }),
    ]);

  it('flags a bought young whose mother is on the farm, once', () => {
    expect(codes(sepopo())).toEqual(['origin_mother:C26-11', 'no_purchase:C26-11']);
  });

  it('says it in plain words, with a link to the record', () => {
    const lines = entryAlerts(sepopo(), farm, t);
    expect(lines[0]).toMatchObject({ level: 'warn', href: '#/animal/k11' });
    expect(lines[0].text).toBe('C26-11 : noté « acheté » ou « don », mais sa mère C26-03 est sur la ferme. Sans doute né ici : corrige l’origine, sinon ses soins passés comptent comme faits');
    expect(alertsOf(sepopo(), farm, '2026-12-06', t).map((a) => a.text)).toContain(lines[0].text);
  });

  it('accepts a young bought with its mother (born before she arrived)', () => {
    const d = farmData([mother, goat('k', 'C26-20', { origin: 'bought', birth_date: '2026-07-01', mother_id: 'm', purchase_date: '2026-07-18', purchase_cost: 15000 })]);
    expect(codes(d)).toEqual([]);
  });

  it('flags a young born here before its mother arrived', () => {
    const d = farmData([mother, goat('k', 'C26-20', { birth_date: '2026-07-01', mother_id: 'm' })]);
    expect(codes(d)).toEqual(['before_mother:C26-20']);
    expect(entryAlerts(d, farm, t)[0].text).toContain('avant l’arrivée de sa mère C26-03 le 18/07/2026');
  });

  it('flags twins with different origins when the mother is not on the farm', () => {
    const d = farmData([
      goat('a', 'C26-30', { mother_id: 'gone', birth_date: '2026-09-01' }),
      goat('b', 'C26-31', { mother_id: 'gone', birth_date: '2026-09-01', origin: 'gift' }),
    ]);
    expect(codes(d)).toEqual(['twins_origin:C26-31']);
    expect(entryAlerts(d, farm, t)[0].text).toContain('même jour de naissance que C26-30');
  });

  it('flags a mother too young', () => {
    const d = farmData([goat('m2', 'C26-40', { birth_date: '2026-05-01' }), goat('k', 'C26-41', { birth_date: '2026-10-01', mother_id: 'm2' })]);
    expect(codes(d)).toEqual(['mother_young:C26-41']);
  });

  it('groups the animals with no birth date, and the bought ones with no price', () => {
    const d = farmData([
      goat('a', 'C26-01', { origin: 'bought', birth_date: null }),
      goat('b', 'C26-02', { origin: 'bought', birth_date: null, purchase_date: '2026-07-18', purchase_cost: 40000 }),
      goat('c', 'C26-03', { status: 'sold', birth_date: null }),
    ]);
    const lines = entryAlerts(d, farm, t).map((a) => a.text);
    expect(lines).toEqual([
      '2 animal(aux) sans date de naissance : C26-01, C26-02. Aucun vaccin ni déparasitage ne peut être prévu : mets une date, même approximative',
      '1 animal(aux) acheté(s) sans prix ou sans date d’achat : C26-01. Les marges ne les comptent pas',
    ]);
  });

  it('is quiet for clean records and other farms', () => {
    expect(codes(farmData([goat('a', 'C26-01'), goat('b', 'C26-02', { farm_id: 'other', birth_date: null })]))).toEqual([]);
  });
});
