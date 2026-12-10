// Livestock: batches, animals, events, control weighings, matings, couple checks, eggs;
// and the shared calculations (shared/livestock.js) the phone and the report use.
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, speciesId, catalogId, batch, animal } from './helpers.js';
import {
  headcount, animalStatus, stageAt, rationToday, expectedWeight, careDue, birthsToRegister, familyProblem, nextTag, matingState, likelyFather, lineColour,
  compareControl, withdrawalUntil, addDays, headcountOn, growthCheck, careDueFor, caresDoneLate, caresWithoutPhoto,
} from '../../shared/livestock.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

describe('livestock records', () => {
  it('batches: codes are unique on a farm, the headcount is at least 1, the arrival is not in the future', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const other = await farmTeam(a);
    const sp = await speciesId(farm_id);
    expect((await push(manager, [mut('batches', uuid(), batch(farm_id, sp, { code: 'PC-2026-01' }))])).body.rejected).toEqual([]);
    const r = await push(manager, [
      mut('batches', uuid(), batch(farm_id, sp, { code: 'pc-2026-01 ' })),
      mut('batches', uuid(), batch(farm_id, sp, { initial_headcount: 0 })),
      mut('batches', uuid(), batch(farm_id, sp, { arrival_date: addDays(new Date().toISOString().slice(0, 10), 5) })),
    ]);
    expect(codes(r)).toEqual(['code_taken', 'invalid', 'future_date']);
    expect(r.body.rejected[0].details).toEqual({ value: 'PC-2026-01' });
    // The same code on another farm is fine.
    expect((await push(a, [mut('batches', uuid(), batch(other.farm_id, await speciesId(other.farm_id), { code: 'PC-2026-01' }))])).body.rejected).toEqual([]);
  });

  it('animals: tags have the right form and are unique; parents are animals of the farm', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const other = await farmTeam(a);
    const pig = await speciesId(farm_id, 'Porc');
    const mother = uuid();
    await push(owner, [mut('animals', mother, animal(farm_id, pig, { tag: 'P25-01' }))]);
    const stranger = uuid();
    await push(a, [mut('animals', stranger, animal(other.farm_id, await speciesId(other.farm_id, 'Porc'), { tag: 'P25-09', sex: 'male' }))]);
    const r = await push(manager, [
      mut('animals', uuid(), animal(farm_id, pig, { tag: 'P25-01' })),
      mut('animals', uuid(), animal(farm_id, pig, { tag: 'porc 1' })),
      mut('animals', uuid(), animal(farm_id, pig, { father_id: stranger })),
      mut('animals', uuid(), animal(farm_id, pig, { sex: 'other' })),
    ]);
    expect(codes(r)).toEqual(['tag_taken', 'invalid', 'no_ref', 'invalid']);
    const young = uuid();
    expect((await push(manager, [mut('animals', young, animal(farm_id, pig, { tag: 'P26-01', mother_id: mother, birth_date: '2026-11-20', origin: 'born_here' }))])).body.rejected).toEqual([]);
    // The manager can't change it afterwards, the owner can.
    expect(codes(await push(manager, [mut('animals', young, { sex: 'male' })]))).toEqual(['forbidden']);
    expect((await push(owner, [mut('animals', young, { sex: 'male' })])).body.rejected).toEqual([]);
    expect(codes(await push(owner, [mut('animals', young, { mother_id: young })]))).toEqual(['own_parent']);
    // A father outside the farm: kept by name, never together with a father on the farm.
    expect((await push(owner, [mut('animals', young, { outside_father: 'Bouc du vendeur' })])).body.rejected).toEqual([]);
    const buck = uuid();
    const r2 = await push(owner, [mut('animals', buck, animal(farm_id, pig, { tag: 'P24-09', sex: 'male' })), mut('animals', young, { father_id: buck })]);
    expect(codes(r2)).toEqual(['two_fathers']);
  });

  it('a bought animal: purchase date, price and the account that paid; the owner adds them later', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const other = await farmTeam(a);
    const goat = await speciesId(farm_id, 'Porc');
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const otherCash = await catalogId('money_accounts', other.farm_id, 'Caisse espèces');
    const id = uuid();
    const r = await push(manager, [
      mut('animals', id, animal(farm_id, goat, { birth_date: '2026-03-01', purchase_date: '2026-11-30', purchase_cost: 25000, account_id: cash })),
      mut('animals', uuid(), animal(farm_id, goat, { origin: 'born_here', purchase_cost: 25000, purchase_date: '2026-11-30' })),
      mut('animals', uuid(), animal(farm_id, goat, { purchase_cost: 25000 })),
      mut('animals', uuid(), animal(farm_id, goat, { birth_date: '2026-11-01', purchase_date: '2026-10-01' })),
      mut('animals', uuid(), animal(farm_id, goat, { purchase_date: addDays(new Date().toISOString().slice(0, 10), 5) })),
      mut('animals', uuid(), animal(farm_id, goat, { purchase_date: '2026-11-30', purchase_cost: 25000.5 })),
      mut('animals', uuid(), animal(farm_id, goat, { purchase_date: '2026-11-30', purchase_cost: 25000, account_id: otherCash })),
    ]);
    expect(codes(r)).toEqual(['not_bought', 'purchase_date_required', 'bought_before_birth', 'future_date', 'invalid', 'no_ref']);
    // The manager gets it back with the purchase.
    const seen = ofTable((await pullAll(manager)).rows, 'animals').find((x) => x.id === id);
    expect(seen).toMatchObject({ purchase_date: '2026-11-30', purchase_cost: 25000, account_id: cash });
    // An animal recorded before: the manager can't add the price, the owner can (with history).
    const old = uuid();
    await push(manager, [mut('animals', old, animal(farm_id, goat))]);
    expect(codes(await push(manager, [mut('animals', old, { purchase_date: '2026-11-20', purchase_cost: 30000 })]))).toEqual(['forbidden']);
    expect((await push(owner, [mut('animals', old, { purchase_date: '2026-11-20', purchase_cost: 30000, account_id: cash })])).body.rejected).toEqual([]);
    // Recorded "bought" by mistake: the origin alone can't change while the purchase stays;
    // the owner changes it together with the purchase cleared (what the app sends).
    expect(codes(await push(owner, [mut('animals', old, { origin: 'born_here' })]))).toEqual(['not_bought']);
    expect((await push(owner, [mut('animals', old, { origin: 'born_here', purchase_date: null, purchase_cost: null, account_id: null })])).body.rejected).toEqual([]);
    // A batch says which account paid it.
    expect((await push(manager, [mut('batches', uuid(), batch(farm_id, await speciesId(farm_id), { purchase_cost: 50000, account_id: cash }))])).body.rejected).toEqual([]);
  });

  it('events: one batch or one animal; heads for births and deaths; a weight for weighings', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const b = uuid();
    const pigId = uuid();
    await push(manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id))), mut('animals', pigId, animal(farm_id, await speciesId(farm_id, 'Porc')))]);
    const ev = (f) => mut('livestock_events', uuid(), { farm_id, date: '2026-11-20', ...f });
    const r = await push(manager, [
      ev({ type: 'death', count: 1 }),
      ev({ type: 'death', count: 1, batch_id: b, animal_id: pigId }),
      ev({ type: 'death', batch_id: b }),
      ev({ type: 'birth', animal_id: pigId }),
      ev({ type: 'weighing', batch_id: b }),
      ev({ type: 'vaccine', batch_id: b, withdrawal_until: '2026-11-01' }),
      ev({ type: 'sale', batch_id: b, count: 2 }),
      ev({ type: 'death', animal_id: pigId }), // a new death says why
      ev({ type: 'death', animal_id: pigId, disease_id: await catalogId('diseases', farm_id, 'Cause inconnue') }), // one animal: no count needed
      ev({ type: 'care', batch_id: b, cost: 1500 }), // money paid: from which account?
      ev({ type: 'vaccine', batch_id: b, health_plan_id: await catalogId('health_plan', farm_id, 'Vaccin Newcastle'), cost: 2500, account_id: await catalogId('money_accounts', farm_id, 'Caisse espèces'), withdrawal_until: '2026-11-27' }),
    ]);
    expect(codes(r)).toEqual(['one_target', 'one_target', 'count_required', 'count_required', 'weight_required', 'withdrawal_before', 'invalid', 'cause_required', 'account_required']);
    expect(r.body.applied.length).toBe(2);
  });

  it('control weighings and couple checks are the owner’s: never sent to the manager', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const b = uuid();
    const f = uuid();
    const m = uuid();
    const pig = await speciesId(farm_id, 'Porc');
    await push(owner, [
      mut('batches', b, batch(farm_id, await speciesId(farm_id))),
      mut('animals', f, animal(farm_id, pig, { tag: 'P24-01' })),
      mut('animals', m, animal(farm_id, pig, { tag: 'P24-02', sex: 'male' })),
    ]);
    const control = { farm_id, batch_id: b, date: '2026-11-21', sample_count: 10, average_weight_kg: 0.85 };
    const check = { farm_id, date: '2026-11-21', female_id: f, male_id: m, result: 'ok' };
    expect(codes(await push(manager, [mut('control_weighings', uuid(), control), mut('couple_checks', uuid(), check)]))).toEqual(['forbidden', 'forbidden']);
    expect((await push(owner, [mut('control_weighings', uuid(), control), mut('couple_checks', uuid(), check)])).body.rejected).toEqual([]);
    for (const who of [manager, viewer]) {
      const { rows } = await pullAll(who);
      expect(ofTable(rows, 'control_weighings')).toEqual([]);
      expect(ofTable(rows, 'couple_checks')).toEqual([]);
      expect(ofTable(rows, 'batches').length).toBe(1);
    }
    expect(ofTable((await pullAll(owner)).rows, 'control_weighings').length).toBe(1);
  });

  it('matings and egg collections; the manager reports an error on any record', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const pig = await speciesId(farm_id, 'Porc');
    const f = uuid();
    const m = uuid();
    const layers = uuid();
    await push(owner, [
      mut('animals', f, animal(farm_id, pig, { tag: 'P24-11' })),
      mut('animals', m, animal(farm_id, pig, { tag: 'P24-12', sex: 'male' })),
      mut('batches', layers, batch(farm_id, await speciesId(farm_id, 'Pondeuse'), { initial_headcount: 100 })),
    ]);
    const mating = uuid();
    const eggs = uuid();
    const r = await push(manager, [
      mut('matings', mating, { farm_id, date: '2026-11-02', female_id: f, male_id: m }),
      mut('egg_collections', eggs, { farm_id, batch_id: layers, date: '2026-11-20', eggs_collected: 80, eggs_broken: 3 }),
      mut('egg_collections', uuid(), { farm_id, batch_id: layers, date: '2026-11-20', eggs_collected: 2, eggs_broken: 3 }),
    ]);
    expect(codes(r)).toEqual(['broken_more']);
    const reports = ['batches', 'animals', 'matings', 'egg_collections'].map((table, i) =>
      mut('correction_requests', uuid(), { farm_id, record_table: table, record_id: [layers, f, mating, eggs][i], message: 'Erreur de saisie' })
    );
    expect((await push(manager, reports)).body.rejected).toEqual([]);
    // Deleting needs a reason and the owner.
    expect(codes(await push(manager, [del('matings', mating)]))).toEqual(['forbidden']);
    expect(codes(await push(owner, [mut('matings', mating, { deleted: 1 })]))).toEqual(['reason_required']);
    expect((await push(owner, [del('matings', mating)])).body.rejected).toEqual([]);
  });
});

// ---------- calculations ----------

// A small farm in memory, as the phone holds it.
function farmData(rows) {
  const all = { species: [], rations: [], health_plan: [], batches: [], animals: [], livestock_events: [], matings: [], sales: [], collar_colours: [], ...rows };
  return { rows: all, byId: Object.fromEntries(Object.entries(all).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const broilers = { id: 'sp-broiler', name: 'Poulet de chair', gestation_days: 21 };
const pigs = { id: 'sp-pig', name: 'Porc', collar_letter: 'P', gestation_days: 114 };
const rations = [
  { id: 'r1', species_id: 'sp-broiler', stage: 'Démarrage', day_from: 1, day_to: 14, grams_per_day: 40, weight_start_kg: 0.04, weight_end_kg: 0.42, feed_id: 'f1' },
  { id: 'r2', species_id: 'sp-broiler', stage: 'Croissance', day_from: 15, day_to: 28, grams_per_day: 110, weight_start_kg: 0.42, weight_end_kg: 1.25 },
];

describe('livestock calculations', () => {
  it('headcount: births and purchases add, deaths, culling, consumed or given and sales remove', () => {
    const b = { id: 'b1', initial_headcount: 100 };
    const ev = (type, count) => ({ id: `${type}${count}`, batch_id: 'b1', type, count, date: '2026-11-10' });
    const d = farmData({
      batches: [b],
      livestock_events: [ev('death', 3), ev('purchase', 10), ev('consumed_or_given', 2), ev('culling', 1), ev('weighing', 50), ev('birth', 4)],
      sales: [{ id: 's1', batch_id: 'b1', quantity_heads: 20 }],
    });
    expect(headcount(d, b)).toBe(100 - 3 + 10 - 2 - 1 + 4 - 20);
  });

  it('an animal leaves the herd with a death, culling or "consumed or given" event', () => {
    const p = { id: 'a1', status: 'present' };
    expect(animalStatus(farmData({ animals: [p] }), p)).toBe('present');
    expect(animalStatus(farmData({ animals: [p], livestock_events: [{ id: 'e', animal_id: 'a1', type: 'death', date: '2026-11-01' }] }), p)).toBe('dead');
    expect(animalStatus(farmData({ animals: [p], livestock_events: [{ id: 'e', animal_id: 'a1', type: 'care', date: '2026-11-01' }] }), p)).toBe('present');
    expect(animalStatus(farmData({ animals: [{ ...p, status: 'sold' }] }), { ...p, status: 'sold' })).toBe('sold');
  });

  it('age, stage, ration of the day and next stage', () => {
    const b = { id: 'b1', species_id: 'sp-broiler', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 200 };
    const d = farmData({ species: [broilers], rations, batches: [b] });
    const s = stageAt(d, 'batches', b, '2026-11-10');
    expect(s.age).toBe(10);
    expect(s.stage.stage).toBe('Démarrage');
    expect(s.next.stage).toBe('Croissance');
    expect(s.nextDate).toBe('2026-11-15'); // day 15 of life (1 day old on arrival)
    expect(rationToday(d, 'batches', b, '2026-11-10', 200)).toMatchObject({ grams: 40, kg: 8, feedId: 'f1' });
    expect(stageAt(d, 'batches', b, '2026-12-30').stage).toBe(null);
    expect(expectedWeight(d, 'sp-broiler', 21)).toBe(0.8);
  });

  it('a control weighing is compared with the manager’s last weighing and the expected weight', () => {
    const b = { id: 'b1', species_id: 'sp-broiler', arrival_date: '2026-11-01', age_at_arrival_days: 1 };
    const d = farmData({ rations, batches: [b], livestock_events: [{ id: 'w', batch_id: 'b1', type: 'weighing', average_weight_kg: 1, date: '2026-11-20' }] });
    const c = compareControl(d, 'batches', b, { date: '2026-11-21', average_weight_kg: 0.8 });
    expect(c.manager.average_weight_kg).toBe(1);
    expect(c.gapManager).toBe(25); // the manager wrote 25 % more than the owner found
    expect(c.expected).toBe(0.8); // 21 days old
    expect(c.gapExpected).toBe(0);
  });

  it('care due from the health plan: overdue, soon, repeats, and care before arrival skipped', () => {
    const b = { id: 'b1', species_id: 'sp-broiler', arrival_date: '2026-11-01', age_at_arrival_days: 10 };
    const plan = [
      { id: 'h1', species_id: 'sp-broiler', intervention: 'Newcastle', age_days: 7 }, // before arrival
      { id: 'h2', species_id: 'sp-broiler', intervention: 'Gumboro', age_days: 14 },
      { id: 'h3', species_id: 'sp-broiler', intervention: 'Rappel', age_days: 21 },
      { id: 'h4', species_id: 'sp-broiler', intervention: 'Déparasitage', age_days: 12, repeat_every_days: 30 },
      { id: 'h5', species_id: 'sp-broiler', intervention: 'Plus tard', age_days: 60 },
    ];
    const done = { id: 'e1', batch_id: 'b1', type: 'deworming', health_plan_id: 'h4', date: '2026-11-03' };
    const d = farmData({ batches: [b], health_plan: plan, livestock_events: [done] });
    const due = careDue(d, 'batches', b, '2026-11-08'); // 17 days old
    expect(due.map((x) => [x.plan.id, x.state, x.due])).toEqual([
      ['h2', 'overdue', '2026-11-05'],
      ['h3', 'soon', '2026-11-12'],
    ]);
    expect(careDue(d, 'batches', b, '2026-11-30').find((x) => x.plan.id === 'h4')).toMatchObject({ due: '2026-12-03', state: 'soon', lastDone: '2026-11-03' });
    expect(withdrawalUntil(farmData({ livestock_events: [{ id: 'v', batch_id: 'b1', withdrawal_until: '2026-11-12' }] }), 'batches', b, '2026-11-08')).toBe('2026-11-12');
  });

  it('a sow bought grown: the piglet care is not late, a repeated care comes back at its next date', () => {
    const plan = [
      { id: 'iron', species_id: 'sp-pig', intervention: 'Fer injectable', age_days: 3 },
      { id: 'worms', species_id: 'sp-pig', intervention: 'Déparasitage', age_days: 60, repeat_every_days: 90 },
    ];
    const recorded = Date.parse('2026-10-20T09:00:00Z');
    const sow = { id: 'a1', species_id: 'sp-pig', birth_date: '2024-03-10', origin: 'bought', created_at: recorded };
    const d = farmData({ animals: [sow], health_plan: plan });
    // Deworming every 90 days from day 60 (2024-05-09): the next one after 2026-10-20 is 2026-10-26.
    expect(careDue(d, 'animals', sow, '2026-10-25').map((c) => [c.plan.id, c.due, c.state])).toEqual([['worms', '2026-10-26', 'soon']]);
    // Born on the farm: everything missed is late.
    const own = { ...sow, origin: 'born_here' };
    expect(careDue(farmData({ animals: [own], health_plan: plan }), 'animals', own, '2026-10-25').map((c) => c.plan.id)).toEqual(['iron', 'worms']);
  });

  it('births to register: late after 7 days', () => {
    const sow = { id: 'sow', sex: 'female' };
    const d = farmData({
      animals: [sow, { id: 'y1', mother_id: 'sow' }],
      livestock_events: [{ id: 'b', animal_id: 'sow', type: 'birth', count: 8, date: '2026-11-01' }],
    });
    expect(birthsToRegister(d, sow, '2026-11-05')).toEqual({ missing: 7, date: '2026-11-01', late: false });
    expect(birthsToRegister(d, sow, '2026-11-09').late).toBe(true);
    expect(birthsToRegister(farmData({ animals: [sow] }), sow, '2026-11-09')).toBe(null);
  });

  it('family check: sexes, species, parents, grandparents, brothers and sisters', () => {
    const A = (id, sex, mother_id = null, father_id = null, species_id = 'sp-pig') => ({ id, sex, mother_id, father_id, species_id });
    const animals = [
      A('gm', 'female'), A('gf', 'male'), A('m1', 'female', 'gm', 'gf'), A('f1', 'male', 'gm', 'gf'), // grandparents and their young
      A('daughter', 'female', 'm1', 'f1'), A('cousin', 'male', 'm1', 'x'), A('outsider', 'male'), A('girl2', 'female', 'other', 'f1'),
      A('goat', 'male', null, null, 'sp-goat'), A('grandson', 'male', 'daughter', 'outsider'),
    ];
    const d = farmData({ animals });
    const p = (f, m) => familyProblem(d, d.byId.animals.get(f), d.byId.animals.get(m))?.code ?? null;
    expect(p('daughter', 'outsider')).toBe(null);
    expect(p('outsider', 'daughter')).toBe('wrong_sex');
    expect(p('daughter', 'goat')).toBe('other_species');
    expect(p('daughter', 'f1')).toBe('parent_child');
    expect(p('daughter', 'gf')).toBe('grandparent');
    expect(p('m1', 'grandson')).toBe('grandparent');
    expect(p('daughter', 'cousin')).toBe('same_parent');
    expect(p('m1', 'f1')).toBe('same_parent');
    expect(p('girl2', 'cousin')).toBe('same_grandparent'); // half-cousins through f1 and m1
    expect(p('girl2', 'outsider')).toBe(null);
    expect(p('daughter', 'missing')).toBe('unknown_animal');
    // An uncle and his niece.
    const d2 = farmData({ animals: [...animals, A('c1', 'female', 'daughter', 'outsider'), A('c2', 'male', 'cousin2', 'f1'), A('cousin2', 'female', 'gm', 'zz')] });
    expect(familyProblem(d2, d2.byId.animals.get('c1'), d2.byId.animals.get('c2'))?.code).toBe('same_grandparent');
  });

  it('family check: young of the same outside father are half-siblings, whatever the spelling', () => {
    const G = (id, sex, mother_id, outside_father, species_id = 'sp-goat') => ({ id, sex, mother_id, father_id: null, outside_father, species_id });
    const d = farmData({
      animals: [
        G('doe1', 'female', null, null), G('doe2', 'female', null, null),
        G('kid1', 'female', 'doe1', 'Bouc du vendeur'), G('kid2', 'male', 'doe2', '  bouc DU vendeur '), G('kid3', 'male', 'doe2', 'Bouc de Kossi'),
        G('kid4', 'female', 'doe1', null), G('lamb', 'male', null, 'Bouc du vendeur', 'sp-sheep'), G('kid5', 'female', 'kid1', 'Autre bouc'),
      ],
    });
    const p = (f, m) => familyProblem(d, d.byId.animals.get(f), d.byId.animals.get(m))?.code ?? null;
    expect(p('kid1', 'kid2')).toBe('same_parent'); // different mothers, same outside father
    expect(p('kid1', 'kid3')).toBe(null); // another outside father
    expect(p('kid4', 'kid3')).toBe(null);
    expect(p('kid5', 'kid2')).toBe('same_grandparent'); // kid2 is the half-brother of kid5's mother
  });

  it('tags, expected births, fathers and line colours', () => {
    const d = farmData({
      species: [pigs],
      animals: [
        { id: 'a', farm_id: 'f', tag: 'P26-07' }, { id: 'b', farm_id: 'f', tag: 'P25-30' }, { id: 'c', farm_id: 'other', tag: 'P26-40' },
        { id: 'boar', farm_id: 'f', tag: 'P24-01', sex: 'male', line_colour_id: 'red' }, { id: 'sow', farm_id: 'f', tag: 'P24-02', sex: 'female', species_id: 'sp-pig' },
        { id: 'young', farm_id: 'f', tag: 'P26-08', father_id: 'boar' },
      ],
      matings: [{ id: 'm', female_id: 'sow', male_id: 'boar', date: '2026-07-01' }],
    });
    expect(nextTag(d, 'f', pigs, 2026)).toBe('P26-09');
    expect(nextTag(d, 'f', pigs, 2026, ['P26-09'])).toBe('P26-10');
    expect(nextTag(d, 'f', { name: 'Chèvre' }, 2027)).toBe('C27-01');
    expect(nextTag(d, 'f', { name: 'Âne' }, 2027)).toBe('A27-01');
    expect(matingState(d, d.rows.matings[0])).toEqual({ expected: '2026-10-23', born: false });
    expect(likelyFather(d, 'sow', '2026-10-23')).toBe('boar');
    expect(likelyFather(d, 'sow', '2026-06-01')).toBe(null);
    expect(lineColour(d, d.byId.animals.get('young'))).toBe('red');
  });
  it('growth: a weighing too far under the expected weight, and a weighing due every 14 days', () => {
    const b = { id: 'b1', farm_id: 'F', species_id: 'sp-broiler', arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 100 };
    let d = farmData({ rations, batches: [b] });
    expect(growthCheck(d, 'batches', b, '2026-11-10')).toBe(null); // 9 days on the farm
    expect(growthCheck(d, 'batches', b, '2026-11-20')).toEqual({ kind: 'weighing_due', date: '2026-11-20', last: null });
    // 0,5 kg at 18 days, 0,61 kg expected: 18 % under.
    const w = { id: 'w', farm_id: 'F', batch_id: 'b1', type: 'weighing', average_weight_kg: 0.5, date: '2026-11-18' };
    d = farmData({ rations, batches: [b], livestock_events: [w] });
    expect(growthCheck(d, 'batches', b, '2026-11-20')).toMatchObject({ kind: 'growth_low', weight: 0.5, expected: 0.61, gap: -18, by: 'manager' });
    // The owner's control weighing the day after is the latest: 0,6 kg for 0,68 expected (−12 %), fine.
    d = farmData({ rations, batches: [b], livestock_events: [w], control_weighings: [{ id: 'c', farm_id: 'F', batch_id: 'b1', date: '2026-11-19', average_weight_kg: 0.6 }] });
    expect(growthCheck(d, 'batches', b, '2026-11-20')).toBe(null);
    expect(growthCheck(d, 'batches', b, '2026-12-04')).toBe(null); // 35 days old: no growing stage left
    // Not growing (adult weights equal): never asked.
    const flat = [{ id: 'a', species_id: 'sp-pig', stage: 'Adulte', day_from: 0, day_to: 3000, grams_per_day: 2000, weight_start_kg: 150, weight_end_kg: 150 }];
    const sow = { id: 'sow', species_id: 'sp-pig', birth_date: '2024-01-01', origin: 'born_here' };
    expect(growthCheck(farmData({ rations: flat, animals: [sow] }), 'animals', sow, '2026-11-20')).toBe(null);
    expect(headcountOn(farmData({ batches: [b], livestock_events: [{ id: 'x', batch_id: 'b1', type: 'death', count: 5, date: '2026-11-05' }] }), b, '2026-11-04')).toBe(100);
  });

  it('cares done late, and vaccines without a photo of the product', () => {
    const b = { id: 'b1', farm_id: 'F', code: 'PC-1', species_id: 'sp-broiler', arrival_date: '2026-11-01', age_at_arrival_days: 1 };
    const plan = [
      { id: 'h2', species_id: 'sp-broiler', intervention: 'Gumboro', age_days: 14 }, // due 14/11
      { id: 'h4', species_id: 'sp-broiler', intervention: 'Déparasitage', age_days: 12, repeat_every_days: 30 }, // due 12/11
    ];
    const ev = (id, planId, type, date) => ({ id, farm_id: 'F', batch_id: 'b1', type, health_plan_id: planId, date });
    const events = [ev('g', 'h2', 'vaccine', '2026-11-20'), ev('w1', 'h4', 'deworming', '2026-11-13'), ev('w2', 'h4', 'deworming', '2026-12-20'), ev('c', null, 'vaccine', '2026-11-21')];
    const d = farmData({ batches: [b], health_plan: plan, livestock_events: events, attachments: [{ id: 'p', farm_id: 'F', parent_table: 'livestock_events', parent_id: 'w1' }] });
    expect(careDueFor(d, 'batches', b, events[0])).toBe('2026-11-14');
    expect(careDueFor(d, 'batches', b, events[2])).toBe('2026-12-13'); // 30 days after the first one
    expect(caresDoneLate(d, 'F', '2026-11-01', '2026-12-31').map((c) => [c.event.id, c.late])).toEqual([['w2', 7], ['g', 6]]);
    expect(caresDoneLate(d, 'F', '2026-11-01', '2026-11-30').map((c) => c.event.id)).toEqual(['g']);
    // Vaccines and deworming only; the one with its photo is fine.
    expect(caresWithoutPhoto(d, 'F', '2026-11-01', '2026-12-31').map((e) => e.id)).toEqual(['w2', 'c', 'g']);
  });
});
