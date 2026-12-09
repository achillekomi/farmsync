// Farm settings, catalogs, the template farm, change history and error reports.
import { describe, it, expect } from 'vitest';
import { call, admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, env, speciesId, batch } from './helpers.js';
import { CATALOG_TABLES, TEMPLATE_FARM_ID } from '../../shared/tables.js';

const rowsOf = async (table, farmId) => (await env.DB.prepare(`SELECT * FROM ${table} WHERE farm_id = ? AND deleted = 0`).bind(farmId).all()).results;
const rejectedCode = (r) => r.body.rejected[0]?.code;

describe('template farm', () => {
  it('a new farm gets its own copy of every catalog, with references rewired', async () => {
    const a = await admin();
    const { farm_id } = await farmTeam(a);
    for (const t of CATALOG_TABLES) {
      const tpl = await rowsOf(t, TEMPLATE_FARM_ID);
      const mine = await rowsOf(t, farm_id);
      expect(mine.length, t).toBe(tpl.length);
      expect(mine.every((r) => !r.id.startsWith('tpl-')), t).toBe(true);
    }
    const species = new Set((await rowsOf('species', farm_id)).map((r) => r.id));
    const items = new Set((await rowsOf('items', farm_id)).map((r) => r.id));
    const rations = await rowsOf('rations', farm_id);
    expect(rations.length).toBeGreaterThan(30);
    expect(rations.every((r) => species.has(r.species_id) && items.has(r.feed_id))).toBe(true);
    // Every copied row has its own seq.
    const seqs = (await Promise.all(CATALOG_TABLES.map((t) => rowsOf(t, farm_id)))).flat().map((r) => r.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('a new farm takes the template settings it was not given', async () => {
    const a = await admin();
    const id = uuid();
    const r = await push(a, [mut('farms', id, { name: 'Ferme B', tank_count: 3 })]);
    expect(r.body.rejected).toEqual([]);
    const f = await env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(id).first();
    expect(f).toMatchObject({ tank_count: 3, tank_capacity_l: 1000, cash_alert_threshold: 50000, pump_type: 'generator', is_template: 0, module_layers: 0 });
  });

  it('a farm in Cameroon growing crops only: time zone Africa/Douala, no livestock module', async () => {
    const a = await admin();
    const id = uuid();
    const r = await push(a, [mut('farms', id, { name: "Terre d'Evasion Moundi", timezone: 'Africa/Douala', module_livestock: 0, module_crops: 1 })]);
    expect(r.body.rejected).toEqual([]);
    const f = await env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(id).first();
    expect(f).toMatchObject({ timezone: 'Africa/Douala', module_livestock: 0, module_crops: 1 });
    expect(rejectedCode(await push(a, [mut('farms', id, { timezone: 'Europe/Paris' })]))).toBeTruthy();
    // The farms so far keep their animals.
    const other = uuid();
    await push(a, [mut('farms', other, { name: 'Ferme C' })]);
    expect(await env.DB.prepare('SELECT module_livestock, timezone FROM farms WHERE id = ?').bind(other).first()).toEqual({ module_livestock: 1, timezone: 'Africa/Lome' });
  });

  it('a farm created in Cameroon gets no Togo accounts, sowing months nor languages', async () => {
    const a = await admin();
    const id = uuid();
    expect((await push(a, [mut('farms', id, { name: "Terre d'Evasion Moundi", location: 'Bertoua', timezone: 'Africa/Douala' })])).body.rejected).toEqual([]);
    const f = await env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(id).first();
    expect(f).toMatchObject({ timezone: 'Africa/Douala', sowing1_from: 3, sowing1_to: 4, sowing2_from: 8, sowing2_to: 9, languages: 'fr,en' });
    const accounts = (await rowsOf('money_accounts', id)).map((r) => r.name);
    expect(accounts).toEqual(expect.arrayContaining(['MTN Mobile Money', 'Orange Money', 'Caisse espèces']));
    expect(accounts.some((n) => /flooz|t-money/i.test(n))).toBe(false);
    const crops = await rowsOf('crops', id);
    const units = new Map((await rowsOf('units', id)).map((u) => [u.id, u.name]));
    const plantain = crops.find((c) => c.name === 'Plantain');
    expect(plantain).toMatchObject({ crop_type: 'tree_crop' });
    expect(units.get(plantain.harvest_unit_id)).toBe('régime');
    expect(crops.some((c) => c.name === 'Macabo') && crops.some((c) => c.name === 'Maïs')).toBe(true);
    expect(crops.every((c) => !c.id.startsWith('cc-'))).toBe(true);
    // A farm in Togo keeps the template as it is.
    const tg = uuid();
    await push(a, [mut('farms', tg, { name: 'Ferme D' })]);
    expect((await rowsOf('money_accounts', tg)).map((r) => r.name)).toContain('Flooz');
    expect((await rowsOf('crops', tg)).some((c) => c.name === 'Macabo')).toBe(false);
    expect(await env.DB.prepare('SELECT languages FROM farms WHERE id = ?').bind(tg).first()).toEqual({ languages: null });
  });

  it('a farm moved to Cameroon in its settings takes Cameroon’s defaults, and back', async () => {
    const a = await admin();
    const id = uuid();
    await push(a, [mut('farms', id, { name: 'Ferme E' })]);
    const farm = () => env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(id).first();
    const names = async () => (await rowsOf('money_accounts', id)).map((r) => r.name);
    expect(await names()).toContain('T-Money');
    // The owner had changed the second season: it stays.
    await push(a, [mut('farms', id, { sowing2_from: 7 })]);
    const before = (await farm()).seq;
    expect((await push(a, [mut('farms', id, { timezone: 'Africa/Douala' })])).body.rejected).toEqual([]);
    expect(await farm()).toMatchObject({ timezone: 'Africa/Douala', sowing1_from: 3, sowing1_to: 4, sowing2_from: 7, sowing2_to: 9, languages: 'fr,en' });
    expect(await names()).toEqual(expect.arrayContaining(['MTN Mobile Money', 'Orange Money']));
    expect((await names()).some((n) => /flooz|t-money/i.test(n))).toBe(false);
    const momo = (await rowsOf('money_accounts', id)).find((r) => r.name === 'Orange Money');
    expect(momo.seq).toBeGreaterThan(before); // the phones get the new name
    const crops = await rowsOf('crops', id);
    const units = new Map((await rowsOf('units', id)).map((u) => [u.id, u.name]));
    expect(units.get(crops.find((c) => c.name === 'Plantain').harvest_unit_id)).toBe('régime');
    // Setting the same country again changes nothing (no second set of crops).
    await push(a, [mut('farms', id, { timezone: 'Africa/Douala' })]);
    expect((await rowsOf('crops', id)).length).toBe(crops.length);
    // Back to Togo: the Togo names and sowing months; the added crops stay.
    await push(a, [mut('farms', id, { timezone: 'Africa/Lome' })]);
    expect(await names()).toEqual(expect.arrayContaining(['Flooz', 'T-Money']));
    expect(await farm()).toMatchObject({ sowing1_to: 5, sowing2_from: 7, languages: null });
    expect((await rowsOf('crops', id)).length).toBe(crops.length);
  });

  it('only admins see the template; nobody can be given access to it; it cannot be deleted', async () => {
    const a = await admin();
    const { owner } = await farmTeam(a);
    const ownerRows = (await pullAll(owner)).rows;
    expect(ownerRows.some((r) => r.farm_id === TEMPLATE_FARM_ID || r.id === TEMPLATE_FARM_ID)).toBe(false);
    const adminFarms = ofTable((await pullAll(a)).rows, 'farms');
    expect(adminFarms.find((f) => f.id === TEMPLATE_FARM_ID)).toMatchObject({ is_template: 1, name: 'Modèle' });

    const add = await call('POST', '/api/people', {
      token: a.token,
      body: { name: 'X', phone: '+22890000001', secret_kind: 'pin', secret: '1234', farm_id: TEMPLATE_FARM_ID, role: 'manager' },
    });
    expect(add.body.code).toBe('no_farm');
    const put = await call('PUT', `/api/people/${owner.id}/farms/${TEMPLATE_FARM_ID}`, { token: a.token, body: { role: 'owner' } });
    expect(put.body.code).toBe('no_farm');
    expect(rejectedCode(await push(a, [del('farms', TEMPLATE_FARM_ID)]))).toBe('template_farm');
    // The admin can change the template's catalogs.
    const r = await push(a, [mut('diseases', uuid(), { farm_id: TEMPLATE_FARM_ID, name: 'Nouvelle maladie' })]);
    expect(r.body.rejected).toEqual([]);
  });
});

describe('settings and catalogs', () => {
  it('the owner changes settings; the manager reads them without the report recipients', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const ok = await push(owner, [mut('farms', farm_id, { report_recipients: 'owner@farm.test, komi@farm.test', tank_count: 3, area_ha: 1 })]);
    expect(ok.body.rejected).toEqual([]);
    expect(rejectedCode(await push(owner, [mut('farms', farm_id, { report_recipients: 'not an address' })]))).toBe('invalid');
    expect(rejectedCode(await push(manager, [mut('farms', farm_id, { tank_count: 9 })]))).toBe('forbidden');
    const seen = ofTable((await pullAll(manager)).rows, 'farms')[0];
    expect(seen.tank_count).toBe(3);
    expect('report_recipients' in seen).toBe(false);
    expect(ofTable((await pullAll(owner)).rows, 'farms')[0].report_recipients).toBe('owner@farm.test, komi@farm.test');
  });

  it('catalogs: owner writes, manager and viewer read; the manager may add a customer only', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const viewer = await person(a, { farm_id, role: 'viewer' });
    const sp = uuid();
    expect((await push(owner, [mut('species', sp, { farm_id, name: 'Dinde', group_name: 'poultry', tracking: 'batch' })])).body.rejected).toEqual([]);
    expect(rejectedCode(await push(manager, [mut('species', uuid(), { farm_id, name: 'Autruche', group_name: 'poultry' })]))).toBe('forbidden');
    expect(rejectedCode(await push(viewer, [mut('species', sp, { name: 'X' })]))).toBe('forbidden');
    expect(rejectedCode(await push(manager, [mut('species', sp, { name: 'X' })]))).toBe('forbidden');

    const c = uuid();
    expect((await push(manager, [mut('customers', c, { farm_id, name: 'Ama, marché' })])).body.rejected).toEqual([]);
    expect(rejectedCode(await push(manager, [mut('customers', c, { name: 'Ama' })]))).toBe('forbidden');
    expect(ofTable((await pullAll(viewer)).rows, 'species').some((r) => r.id === sp)).toBe(true);
  });

  it('validates enums, numbers, money and references', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const other = await farmTeam(a);
    const otherUnit = (await rowsOf('units', other.farm_id))[0].id;
    const unit = (await rowsOf('units', farm_id))[0].id;
    const item = (fields) => push(owner, [mut('items', uuid(), { farm_id, name: 'Test', type: 'input', ...fields })]);
    expect(rejectedCode(await item({ type: 'gold' }))).toBe('invalid');
    expect(rejectedCode(await item({ reference_price: 12.5 }))).toBe('invalid');
    expect(rejectedCode(await item({ reference_price: -1 }))).toBe('invalid');
    expect(rejectedCode(await item({ usual_unit_id: otherUnit }))).toBe('no_ref');
    expect(rejectedCode(await item({ usual_unit_id: uuid() }))).toBe('no_ref');
    expect((await item({ usual_unit_id: unit, reference_price: 15000 })).body.rejected).toEqual([]);
    expect(rejectedCode(await push(owner, [mut('species', uuid(), { farm_id, name: 'X', group_name: 'poultry', collar_letter: 'p1' })]))).toBe('invalid');
  });

  it('feeding stages of a species must not overlap; formulas must make 100 %', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    const pig = (await rowsOf('species', farm_id)).find((s) => s.name === 'Porc').id;
    const stage = (from, to) => mut('rations', uuid(), { farm_id, species_id: pig, stage: 'Test', day_from: from, day_to: to, grams_per_day: 100 });
    const r = await push(owner, [stage(200, 260)]);
    expect(r.body.rejected[0]).toMatchObject({ code: 'stage_overlap' });
    expect(r.body.rejected[0].reason).toMatch(/Finition/);
    expect(rejectedCode(await push(owner, [stage(50, 40)]))).toBe('stage_days');
    // Two new stages in one push are checked against each other too.
    const dog = uuid();
    const both = await push(owner, [
      mut('species', dog, { farm_id, name: 'Chien', group_name: 'other' }),
      mut('rations', uuid(), { farm_id, species_id: dog, stage: 'A', day_from: 1, day_to: 30 }),
      mut('rations', uuid(), { farm_id, species_id: dog, stage: 'B', day_from: 30, day_to: 60 }),
    ]);
    expect(both.body.rejected.map((x) => x.code)).toEqual(['stage_overlap']);

    const feed = (await rowsOf('items', farm_id)).find((i) => i.type === 'feed').id;
    const formula = (fields) => push(owner, [mut('feed_formulas', uuid(), { farm_id, feed_id: feed, ...fields })]);
    expect(rejectedCode(await formula({ made_or_bought: 'made', pct_maize: 60, pct_bran: 30 }))).toBe('formula_total');
    expect((await formula({ made_or_bought: 'made', pct_maize: 60, pct_bran: 30, pct_soy_cake: 9.75, pct_salt: 0.25 })).body.rejected).toEqual([]);
    expect((await formula({ made_or_bought: 'bought', bag_price: 16000 })).body.rejected).toEqual([]);
  });
});

describe('change history', () => {
  it('records corrections with old and new values; deletions need a reason', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const item = (await rowsOf('items', farm_id)).find((i) => i.name === 'Tourteau de soja');
    expect((await push(owner, [mut('items', item.id, { reference_price: 24000, name: item.name })])).body.rejected).toEqual([]);
    const plot = (await rowsOf('plots', farm_id))[0];
    expect(rejectedCode(await push(owner, [mut('plots', plot.id, { deleted: 1 })]))).toBe('reason_required');
    expect(rejectedCode(await push(owner, [del('plots', plot.id, '  ')]))).toBe('reason_required');
    expect((await push(owner, [del('plots', plot.id, 'Parcelle vendue')])).body.rejected).toEqual([]);

    const log = ofTable((await pullAll(owner)).rows, 'change_log');
    const upd = log.find((l) => l.row_id === item.id);
    expect(upd).toMatchObject({ table_name: 'items', op: 'update', created_by: owner.id, reason: null });
    expect(JSON.parse(upd.changes)).toEqual({ reference_price: [item.reference_price, 24000] }); // unchanged name not logged
    const gone = log.find((l) => l.row_id === plot.id);
    expect(gone).toMatchObject({ op: 'delete', reason: 'Parcelle vendue' });
    expect(JSON.parse(gone.changes).name).toEqual([plot.name, null]);

    // The manager never receives the history.
    expect(ofTable((await pullAll(manager)).rows, 'change_log')).toEqual([]);
    expect(rejectedCode(await push(owner, [mut('change_log', uuid(), { farm_id, table_name: 'x', row_id: uuid(), op: 'update' })]))).toBe('readonly_table');
  });
});

describe('error reports', () => {
  it('the manager reports, the owner answers, the manager sees the answer', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const ev = uuid();
    const b = uuid();
    await push(manager, [mut('batches', b, batch(farm_id, await speciesId(farm_id))), mut('livestock_events', ev, { farm_id, batch_id: b, date: '2026-11-20', type: 'weighing', average_weight_kg: 10 })]);
    const req = uuid();
    const report = { farm_id, record_table: 'livestock_events', record_id: ev, message: 'J’ai tapé 10 kg au lieu de 7 kg', proposed_value: '7 kg' };
    // The manager can't set the status or answer, or change the report once sent.
    expect(rejectedCode(await push(manager, [mut('correction_requests', uuid(), { ...report, status: 'corrected' })]))).toBe('forbidden');
    expect((await push(manager, [mut('correction_requests', req, report)])).body.rejected).toEqual([]);
    expect(rejectedCode(await push(manager, [mut('correction_requests', req, { answer: 'ok' })]))).toBe('forbidden');
    // A photo can go with it; the manager can't remove a photo once sent.
    const photo = uuid();
    const att = { farm_id, parent_table: 'correction_requests', parent_id: req, name: 'recu.jpg', mime: 'image/jpeg', size: 1000 };
    expect((await push(manager, [mut('attachments', photo, att)])).body.rejected).toEqual([]);
    expect(rejectedCode(await push(manager, [del('attachments', photo)]))).toBe('forbidden');

    expect(ofTable((await pullAll(owner)).rows, 'correction_requests').find((r) => r.id === req)).toMatchObject({ status: 'open', created_by: manager.id });
    expect((await push(owner, [mut('correction_requests', req, { status: 'corrected', answer: 'Corrigé à 7 kg' })])).body.rejected).toEqual([]);
    expect(rejectedCode(await push(owner, [mut('correction_requests', req, { message: 'autre' })]))).toBe('immutable');
    const seen = ofTable((await pullAll(manager)).rows, 'correction_requests').find((r) => r.id === req);
    expect(seen).toMatchObject({ status: 'corrected', answer: 'Corrigé à 7 kg', updated_by: owner.id });
  });

  it('a report must point to a record of the same farm', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const other = await farmTeam(a);
    const task = uuid();
    await push(other.owner, [mut('batches', task, batch(other.farm_id, await speciesId(other.farm_id)))]);
    const r = await push(manager, [mut('correction_requests', uuid(), { farm_id, record_table: 'batches', record_id: task, message: 'Erreur' })]);
    expect(rejectedCode(r)).toBe('invalid');
    expect(rejectedCode(await push(manager, [mut('correction_requests', uuid(), { farm_id, record_table: 'batches', record_id: uuid(), message: 'Erreur' })]))).toBe('no_parent');
  });
});
