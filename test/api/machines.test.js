// Machines and equipment: the owner adds a machine (its price, value and fuel per hour
// stay his), the manager records what happens to it (a breakdown with a reason, a repair
// or a service with what it cost, a run, a loss), only the owner says it is sold or
// scrapped. The shared calculations (shared/machines.js) give its state, its hours, the
// next service, the fuel check and what it is still worth; its costs reach the accounts,
// the margins and the Sunday alerts.
import { describe, it, expect } from 'vitest';
import { env, admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, catalogId } from './helpers.js';
import { farmData, translator } from '../../src/cron.js';
import { machineState, serviceState, fuelChecks, machineValue, machineCosts, machinesToSee, totalHours, machineSummary } from '../../shared/machines.js';
import { balances, ownerAdvances } from '../../shared/money.js';
import { alertsOf, margins } from '../../shared/report.js';

const codes = (r) => r.body.rejected.map((x) => x.code);
const t = translator('fr');
const ok = (r) => expect(r.body.rejected).toEqual([]);

describe('machines on the server', () => {
  it('the owner adds machines; the manager reads them without the price, the value or the fuel per hour', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const field = await catalogId('plots', farm_id, 'Champ 1');
    const store = uuid();
    const inv = uuid();
    const gen = uuid();
    ok(
      await push(owner, [
        mut('plots', store, { farm_id, name: 'Magasin outils', kind: 'store' }),
        mut('investments', inv, { farm_id, date: '2026-01-10', what: 'Générateur 3 kVA', type: 'water_energy', amount: 240000 }),
        mut('machines', gen, { farm_id, name: 'Générateur du forage', kind: 'generator', store_id: store, pumps_water: 1, fuel: 'petrol', l_per_hour: 0.8, service_every_hours: 50, investment_id: inv }),
      ])
    );
    const m = (f) => mut('machines', uuid(), { farm_id, ...f });
    const r = await push(owner, [
      m({ name: 'Broyeuse', kind: 'grinder', pumps_water: 1 }),
      m({ name: 'générateur du forage', kind: 'generator' }),
      m({ name: 'Moto', kind: 'motorbike', store_id: field }),
      m({ name: 'Sans sorte' }),
      m({ name: 'Bizarre', kind: 'spaceship' }),
      m({ name: 'Futur', kind: 'other', since_date: '2099-01-01' }),
    ]);
    expect(codes(r)).toEqual(['pumps_water_kind', 'machine_name_taken', 'not_a_store', 'invalid', 'invalid', 'future_date']);

    // The manager can't add or change a machine, nor set its owner's columns.
    expect(codes(await push(manager, [m({ name: 'Pompe', kind: 'water_pump' }), mut('machines', gen, { name: 'Autre nom' })]))).toEqual(['forbidden', 'forbidden']);
    const seen = ofTable((await pullAll(manager)).rows, 'machines').find((x) => x.id === gen);
    expect(seen).toMatchObject({ name: 'Générateur du forage', pumps_water: 1, service_every_hours: 50 });
    expect(seen).not.toHaveProperty('l_per_hour');
    expect(seen).not.toHaveProperty('investment_id');
    expect(seen).not.toHaveProperty('opening_value');
    const viewer = await person(a, { farm_id, role: 'viewer' });
    expect(ofTable((await pullAll(viewer)).rows, 'machines').find((x) => x.id === gen)).not.toHaveProperty('l_per_hour');

    // Another farm sees nothing and can't record on it.
    const other = await farmTeam(a);
    expect(ofTable((await pullAll(other.manager)).rows, 'machines')).toEqual([]);
    expect(codes(await push(other.manager, [mut('machine_events', uuid(), { farm_id, machine_id: gen, date: '2026-12-01', type: 'run', hours: 1 })]))).toEqual(['forbidden']);
  });

  it('events: a reason for a breakdown or a loss, hours only on a run, money from an account, sold or scrapped by the owner only', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const gen = uuid();
    ok(await push(owner, [mut('machines', gen, { farm_id, name: 'Générateur', kind: 'generator' })]));
    const ev = (f) => mut('machine_events', uuid(), { farm_id, machine_id: gen, date: '2026-12-01', ...f });
    const breakdown = uuid();
    const r = await push(manager, [
      mut('machine_events', breakdown, { farm_id, machine_id: gen, date: '2026-12-01', type: 'breakdown', note: 'Ne démarre plus' }),
      mut('attachments', uuid(), { farm_id, parent_table: 'machine_events', parent_id: breakdown, name: 'panne.jpg', mime: 'image/jpeg', size: 1000 }),
      ev({ type: 'repaired', cost: 15000, account_id: cash, note: 'Bougie changée' }),
      ev({ type: 'run', hours: 2, litres: 1.8 }),
      ev({ type: 'run', meter: 132 }),
      ev({ type: 'breakdown' }),
      ev({ type: 'stolen', note: 'x' }),
      ev({ type: 'service', hours: 3 }),
      ev({ type: 'run' }),
      ev({ type: 'breakdown', note: 'Fuite', cost: 1000, account_id: cash }),
      ev({ type: 'repaired', cost: 5000 }),
      ev({ type: 'sold_off', note: 'Vendu à Kodjo 50 000 F' }),
      ev({ type: 'run', hours: 1, date: '2099-01-01' }),
      ev({ type: 'run', hours: 1, machine_id: uuid() }),
    ]);
    expect(codes(r)).toEqual(['machine_why', 'machine_why', 'machine_not_run', 'machine_hours', 'not_paid', 'account_required', 'owner_event', 'future_date', 'no_ref']);
    expect(r.body.applied.length).toBe(5);

    // The manager never changes an event; the owner corrects, sells, and deletes with a reason.
    expect(codes(await push(manager, [mut('machine_events', breakdown, { note: 'Autre' })]))).toEqual(['forbidden']);
    ok(await push(owner, [ev({ type: 'sold_off', note: 'Vendu à Kodjo' }), mut('machine_events', breakdown, { note: 'Ne démarre plus (bougie)' })]));
    // Deleting the machine takes its events and their photos with it.
    ok(await push(owner, [del('machines', gen)]));
    const after = (await pullAll(owner)).rows;
    expect(ofTable(after, 'machine_events').filter((x) => x.machine_id === gen)).toEqual([]);
    expect(ofTable(after, 'attachments').filter((x) => x.parent_id === breakdown)).toEqual([]);
  });
});

describe('machines: shared calculations', () => {
  it('state, hours with the pumpings, the service, the fuel check, the value, the money and the alerts', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const ownerPaid = await catalogId('money_accounts', farm_id, 'Payé par le propriétaire');
    const sp = await catalogId('species', farm_id, 'Porc');
    const inv = uuid();
    const gen = uuid();
    const grinder = uuid();
    const moto = uuid();
    ok(
      await push(owner, [
        mut('investments', inv, { farm_id, date: '2026-01-15', what: 'Générateur', type: 'water_energy', amount: 120000, useful_life_years: 5 }),
        mut('machines', gen, { farm_id, name: 'Générateur', kind: 'generator', pumps_water: 1, l_per_hour: 1, service_every_hours: 10, service_what: 'Vidange', investment_id: inv, since_date: '2026-11-01' }),
        mut('machines', grinder, { farm_id, name: 'Broyeuse', kind: 'grinder', species_id: sp, l_per_hour: 1, service_every_days: 30, opening_value: 80000, since_date: '2026-11-01' }),
        mut('machines', moto, { farm_id, name: 'Moto', kind: 'motorbike', since_date: '2026-11-01' }),
      ])
    );
    const ev = (machine_id, f) => mut('machine_events', uuid(), { farm_id, machine_id, ...f });
    ok(
      await push(manager, [
        // Pumping runs count as the generator's hours (it pumps the water).
        mut('fuel_log', uuid(), { farm_id, date: '2026-12-01', operation: 'pumping', tanks_filled: 2, pumping_hours: 4 }),
        mut('fuel_log', uuid(), { farm_id, date: '2026-12-02', operation: 'pumping', tanks_filled: 2, pumping_hours: 4 }),
        ev(gen, { date: '2026-12-03', type: 'run', hours: 3, litres: 3 }),
        // The grinder: a run with too much fuel, its repair paid from the cash; then broken.
        ev(grinder, { date: '2026-12-02', type: 'run', hours: 2, litres: 4, cost: 3000, account_id: cash }),
        ev(grinder, { date: '2026-12-03', type: 'breakdown', note: 'Courroie cassée' }),
        ev(grinder, { date: '2026-12-04', type: 'repaired', cost: 12000, account_id: cash, note: 'Courroie neuve' }),
        ev(grinder, { date: '2026-12-05', type: 'breakdown', note: 'Moteur chauffe' }),
        ev(moto, { date: '2026-12-05', type: 'stolen', note: 'Volée la nuit devant le magasin' }),
      ])
    );
    // The owner pays a service of the generator himself.
    ok(await push(owner, [ev(gen, { date: '2026-12-06', type: 'service', cost: 8000, account_id: ownerPaid, note: 'Vidange' })]));
    const d = await farmData(env, farm_id);
    const farm = await env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(farm_id).first();
    const day = '2026-12-07';
    const [g, b, m] = [gen, grinder, moto].map((id) => d.byId.machines.get(id));

    expect(machineState(d, g).state).toBe('working');
    expect(machineState(d, b)).toMatchObject({ state: 'broken', since: '2026-12-05' });
    expect(machineState(d, m)).toMatchObject({ state: 'missing', since: '2026-12-05' });
    expect(totalHours(d, g)).toBe(11);
    // The service of the 6th starts the count again: due before it, not after.
    expect(serviceState(d, g, '2026-12-05')).toMatchObject({ due: true, hoursSince: 11 });
    expect(serviceState(d, g, day)).toMatchObject({ due: false, hoursSince: 0, hoursLeft: 10 });
    expect(serviceState(d, b, day)).toMatchObject({ due: true, daysSince: 36 });
    expect(serviceState(d, m, day)).toBe(null);
    expect(fuelChecks(d, farm, b).map((f) => [f.over, f.expected, f.gapPct])).toEqual([[true, 2, 100]]);
    expect(fuelChecks(d, farm, g).every((f) => !f.over)).toBe(true);
    // Value: the investment spread over 5 years (11 months counted by 7/12), else the value given.
    expect(machineValue(d, g, day)).toMatchObject({ bought: 120000, left: 98000, perMonth: 2000, years: 5 });
    expect(machineValue(d, b, day)).toMatchObject({ bought: null, left: 80000 });
    expect(machineValue(d, m, day)).toBe(null);
    expect(machineCosts(d, b)).toMatchObject({ total: 15000, repairs: 12000, fuel: 3000 });

    // Money: the cash paid 15 000; the owner's service is an advance; the grinder's costs
    // go to the pigs, the generator's to the whole farm.
    expect(balances(d, farm_id, day).find((x) => x.account.id === cash).balance).toBe(-15000);
    expect(ownerAdvances(d, farm_id, day).lines.map((l) => [l.table, l.amount])).toContainEqual(['machine_events', 8000]);
    const mg = margins(d, farm, day);
    expect(mg.find((x) => x.key === `species:${sp}`).spent).toBe(15000);
    expect(mg.find((x) => x.key === 'general').spent).toBeGreaterThanOrEqual(8000);

    // The Sunday alerts: broken, stolen, the grinder's service due, too much fuel.
    const texts = alertsOf(d, farm, day, t).map((x) => x.text);
    expect(texts).toContain('Broyeuse en panne depuis le 05/12/2026 (2 j)');
    expect(texts).toContain('Moto volée le 05/12/2026');
    expect(texts).toContain('Broyeuse : entretien à faire');
    expect(texts).toContain('Broyeuse : 4 L de carburant le 02/12/2026 pour 2 L prévus (+100 %)');
    expect(machineSummary(d, farm_id, day)).toEqual({ total: 3, broken: 1, missing: 1, service: 1 });

    // Saturday: the moto is missing (not to see); the others had something this week.
    expect(machinesToSee(d, farm_id, day).map((x) => x.name)).toEqual([]);
    expect(machinesToSee(d, farm_id, '2026-12-20').map((x) => x.name)).toEqual(['Broyeuse', 'Générateur']);
  });
});
