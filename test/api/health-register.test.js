// The health register (shared/health-register.js): cares with the product's lot and
// expiry from the stock, the dose and quantity, the site of the batch that day, the
// vet's visits with their bill photos; money only for the owner; CSV for Excel.
import { describe, it, expect } from 'vitest';
import { healthRegister, registerCsv, registerHtml, registerFileName } from '../../shared/health-register.js';
import { translator } from '../../src/cron.js';

const t = translator('fr');
const F = 'F';
const farm = { id: F, name: 'Ferme PAMÂ' };
function data() {
  const rows = {
    species: [{ id: 'broiler', farm_id: F, name: 'Poulet de chair' }, { id: 'goat', farm_id: F, name: 'Chèvre' }],
    sites: [{ id: 's1', farm_id: F, name: 'Site Nord' }],
    plots: [{ id: 'h1', farm_id: F, name: 'Poulailler 1', kind: 'housing', site_id: 's1' }],
    items: [{ id: 'nd', farm_id: F, name: 'Vaccin Newcastle', type: 'vet_product', usual_unit_id: 'dose' }],
    units: [{ id: 'dose', farm_id: F, name: 'dose', kg_equivalent: null }],
    money_accounts: [{ id: 'cash', farm_id: F, name: 'Caisse espèces', kind: 'cash' }],
    health_plan: [],
    diseases: [{ id: 'cocci', farm_id: F, name: 'Coccidiose' }],
    batches: [{ id: 'b', farm_id: F, code: 'PC-1', species_id: 'broiler', plot_id: 'h1', arrival_date: '2026-11-01', initial_headcount: 100, status: 'active' }],
    animals: [{ id: 'g', farm_id: F, tag: 'C26-01', species_id: 'goat', sex: 'male', origin: 'born_here', status: 'present' }],
    batch_moves: [],
    animal_moves: [],
    stock_movements: [
      // Two lots: the one expiring first leaves first.
      { id: 'in1', farm_id: F, date: '2026-11-02', type: 'entry', item_id: 'nd', quantity: 100, unit_id: 'dose', total_cost: 2000, account_id: 'cash', lot_number: 'A1', expiry_date: '2027-01-31' },
      { id: 'in2', farm_id: F, date: '2026-11-02', type: 'entry', item_id: 'nd', quantity: 100, unit_id: 'dose', total_cost: 2000, account_id: 'cash', lot_number: 'B2', expiry_date: '2027-06-30' },
      { id: 'out', farm_id: F, date: '2026-11-08', type: 'exit', item_id: 'nd', quantity: 100, unit_id: 'dose', batch_id: 'b', event_id: 'v1' },
      // Given straight from the stock, no care noted.
      { id: 'out2', farm_id: F, date: '2026-11-25', type: 'exit', item_id: 'nd', quantity: 1, unit_id: 'dose', animal_id: 'g' },
    ],
    livestock_events: [
      { id: 'v1', farm_id: F, date: '2026-11-08', type: 'vaccine', batch_id: 'b', product_id: 'nd', count: 100, created_by: 'u1' },
      { id: 'c1', farm_id: F, date: '2026-11-20', type: 'illness', batch_id: 'b', disease_id: 'cocci', symptoms: 'Diarrhée; sang', cost: 5000, account_id: 'cash', withdrawal_until: '2026-11-27' },
      { id: 'w', farm_id: F, date: '2026-11-21', type: 'weighing', batch_id: 'b', average_weight_kg: 1.2 },
      { id: 'old', farm_id: F, date: '2026-10-01', type: 'care', batch_id: 'b' },
    ],
    vet_visits: [{ id: 'visit', farm_id: F, date: '2026-11-15', vet_name: 'Dr Kossi', animal_id: 'g', diagnosis: 'Boiterie', prescription: 'Repos', fee: 10000, account_id: 'cash', next_visit: '2026-11-30', created_by: 'u2' }],
    attachments: [{ id: 'p1', farm_id: F, parent_table: 'vet_visits', parent_id: 'visit', name: 'facture.jpg', mime: 'image/jpeg', size: 10 }],
  };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const who = (id) => ({ u1: 'Kodjo', u2: 'Ama' })[id] || '';

describe('health register', () => {
  it('lists the cares of the period with lot, expiry, dose, site and cost', () => {
    const r = healthRegister(data(), farm, '2026-11-01', '2026-11-30', t, who);
    expect(r.cares.map((c) => c.id)).toEqual(['v1', 'c1', 'out2']); // not the weighing, not October
    const v = r.cares[0];
    expect(v).toMatchObject({ type: 'Vaccin', code: 'PC-1', species: 'Poulet de chair', site: 'Site Nord', product: 'Vaccin Newcastle', lot: 'A1', expiry: '2027-01-31', heads: 100, dose: 1, quantity: 100, unit: 'dose', cost: 0, stockValue: 2000, by: 'Kodjo' });
    expect(r.cares[1]).toMatchObject({ disease: 'Coccidiose', cost: 5000, account: 'Caisse espèces', withdrawal: '2026-11-27' });
    expect(r.cares[2]).toMatchObject({ type: 'Produit sorti du stock', code: 'C26-01', lot: 'B2', quantity: 1, stockValue: 20 });
    expect(r.visits).toHaveLength(1);
    expect(r.visits[0]).toMatchObject({ vet: 'Dr Kossi', code: 'C26-01', diagnosis: 'Boiterie', fee: 10000, photos: 1, next: '2026-11-30', by: 'Ama' });
    expect(r.totals).toEqual({ cost: 5000, stockValue: 2020, fees: 10000 });
  });

  it('shows no money without it (manager)', () => {
    const r = healthRegister(data(), farm, '2026-11-01', '2026-11-30', t, who, { money: false });
    expect(r.totals).toBeNull();
    expect(r.cares.every((c) => c.cost === null && c.stockValue === null && c.account === '')).toBe(true);
    expect(r.visits[0].fee).toBeNull();
    const csv = registerCsv(r, t);
    expect(csv).not.toContain('Coût payé');
    expect(csv).not.toContain('Caisse');
    expect(csv).not.toContain('10000');
    expect(registerHtml(r, t)).not.toContain('Honoraires');
  });

  it('writes a CSV for Excel and a printable page', () => {
    const r = healthRegister(data(), farm, '2026-11-01', '2026-11-30', t, who);
    const csv = registerCsv(r, t);
    expect(csv.startsWith('﻿Date;Type;Lot / animal')).toBe(true);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(1 + 3 + 1 + 2); // head, 3 cares, 1 visit, blank, total
    expect(lines[1]).toContain('08/11/2026;Vaccin;PC-1;Poulet de chair;Site Nord;Vaccin Newcastle;A1;31/01/2027;1;100;100;dose');
    expect(csv).toContain('"Diarrhée; sang"'); // a ";" inside a cell is quoted
    expect(csv).toContain('Facture : 1 photo(s)');
    expect(lines.at(-1)).toContain('15000;2020');
    expect(registerFileName(r)).toBe('registre-sanitaire-ferme-pama-2026-11-01-2026-11-30.csv');
    const html = registerHtml(r, t);
    expect(html).toContain('Registre sanitaire');
    expect(html).toContain('Lot A1');
    expect(html).toContain('data-visit="visit"');
  });

  it('flags a lot already expired when it was given', () => {
    const d = data();
    d.rows.stock_movements[0].expiry_date = '2026-11-05';
    const r = healthRegister(d, farm, '2026-11-01', '2026-11-30', t, who);
    expect(r.cares[0].expired).toBe(true);
    expect(registerHtml(r, t)).toContain('déjà périmé ce jour-là');
  });
});
