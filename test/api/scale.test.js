// The weight read on the photos of the scale (src/scale.js) and its comparison with the
// manager's weighing (shared/livestock.js), seen by the owner only.
import { describe, it, expect } from 'vitest';
import { env, admin, push, pullAll, ofTable, mut, uuid, farmTeam, speciesId, batch } from './helpers.js';
import { parseReading, readScalePhoto, readPendingScalePhotos, isWeighingPhoto, SCALE_MODEL } from '../../src/scale.js';
import { scaleCheck, scaleChecks, SCALE_MAX_TRIES } from '../../shared/livestock.js';
import { feedControl } from '../../shared/stock.js';

// A fake Workers AI: answers `answers` in turn (an Error is thrown), and records the calls.
function fakeAI(...answers) {
  const calls = [];
  return {
    calls,
    async run(model, input) {
      calls.push({ model, input });
      const a = answers.length > 1 ? answers.shift() : answers[0];
      if (a instanceof Error) throw a;
      return { response: a };
    },
  };
}

// A manager's weighing of a new batch with `photos` photos of the scale, already uploaded.
async function weighing(photos = 1, weight = 0.3) {
  const a = await admin();
  const team = await farmTeam(a);
  const { farm_id, manager } = team;
  const b = uuid();
  const e = uuid();
  const ids = Array.from({ length: photos }, () => uuid());
  const r = await push(manager, [
    mut('batches', b, batch(farm_id, await speciesId(farm_id))),
    mut('livestock_events', e, { farm_id, batch_id: b, date: '2026-11-20', type: 'weighing', average_weight_kg: weight, count: photos || 1 }),
    ...ids.map((id) => mut('attachments', id, { farm_id, parent_table: 'livestock_events', parent_id: e, name: 'balance.jpg', mime: 'image/jpeg', size: 4, kind: 'scale' })),
  ]);
  expect(r.body.rejected).toEqual([]);
  for (const id of ids) {
    await env.FILES.put(`att/${id}`, new Uint8Array([1, 2, 3, 4]));
    await env.DB.prepare('UPDATE attachments SET uploaded = 1 WHERE id = ?').bind(id).run();
  }
  return { ...team, batch_id: b, event_id: e, ids };
}
const row = (id) => env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first();

describe('reading the scale', () => {
  it('understands the model’s answers', () => {
    expect(parseReading('12.4')).toEqual({ status: 'ok', kg: 12.4 });
    expect(parseReading(' 0,85 kg')).toEqual({ status: 'ok', kg: 0.85 });
    expect(parseReading('The scale shows 1250 g')).toEqual({ status: 'ok', kg: 1.25 });
    expect(parseReading('NONE')).toEqual({ status: 'unreadable' });
    expect(parseReading('I cannot read it')).toEqual({ status: 'unreadable' });
    expect(parseReading('0')).toEqual({ status: 'unreadable' });
    expect(parseReading('')).toEqual({ status: 'unreadable' });
  });

  it('reads a weighing photo, accepts the licence once, and keeps the weight from the manager', async () => {
    const { owner, manager, ids } = await weighing();
    const att = await row(ids[0]);
    expect(await isWeighingPhoto(env, att)).toBe(true);
    const AI = fakeAI(new Error("5016: Prior to using this model, you must submit the prompt 'agree'"), undefined, '0.25');
    const res = await readScalePhoto({ ...env, AI }, att);
    expect(res).toEqual({ status: 'ok', kg: 0.25 });
    expect(AI.calls.map((c) => c.input.prompt === 'agree')).toEqual([false, true, false]);
    expect(AI.calls[0].model).toBe(SCALE_MODEL);
    expect(AI.calls[0].input.image).toEqual([1, 2, 3, 4]);
    const after = await row(ids[0]);
    expect(after).toMatchObject({ read_status: 'ok', read_kg: 0.25, read_tries: 1 });
    expect(after.seq).toBeGreaterThan(att.seq);

    // The owner receives the reading, the manager never does.
    const mine = ofTable((await pullAll(owner)).rows, 'attachments').find((x) => x.id === ids[0]);
    expect(mine).toMatchObject({ read_kg: 0.25, read_status: 'ok' });
    const his = ofTable((await pullAll(manager)).rows, 'attachments').find((x) => x.id === ids[0]);
    expect(his.uploaded).toBe(1);
    for (const c of ['read_kg', 'read_status', 'read_at', 'read_tries']) expect(his).not.toHaveProperty(c);

    // Nobody writes a reading from a phone.
    for (const who of [manager, owner]) {
      const r = await push(who, [mut('attachments', ids[0], { read_kg: 0.3 })]);
      expect(r.body.applied).toEqual([]);
    }
    expect((await row(ids[0])).read_kg).toBe(0.25);
  });

  it('retries failed readings a few times, then gives up', async () => {
    const { ids } = await weighing();
    const broken = fakeAI(new Error('model overloaded'));
    for (let i = 0; i < SCALE_MAX_TRIES + 1; i++) await readPendingScalePhotos({ ...env, AI: broken });
    const att = await row(ids[0]);
    expect(att).toMatchObject({ read_status: 'failed', read_tries: SCALE_MAX_TRIES });
    // Photos of other farms' weighings were read in the same runs; this one stopped at the limit.
    expect(broken.calls.length).toBeGreaterThanOrEqual(SCALE_MAX_TRIES);
  });

  it('a photo of something else is not read', async () => {
    const { ids } = await weighing();
    const att = await row(ids[0]);
    expect(await isWeighingPhoto(env, { ...att, kind: 'feeders' })).toBe(false);
    expect(await isWeighingPhoto(env, { ...att, parent_table: 'batches' })).toBe(false);
  });
});

// ---------- comparison (pure) ----------

const F = 'F';
function data({ events, attachments = [], members = [] }) {
  const rows = {
    batches: [{ id: 'b', farm_id: F, code: 'PC-1' }],
    animals: [{ id: 'a', farm_id: F, tag: 'C26-01' }],
    livestock_events: events,
    attachments,
    farm_members: members,
    control_weighings: [],
    stock_movements: [],
    feed_bags: [],
    items: [],
  };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const ev = (extra) => ({ id: 'e', farm_id: F, type: 'weighing', date: '2026-11-20', created_by: 'm', ...extra });
const photo = (extra) => ({ id: uuid(), farm_id: F, parent_table: 'livestock_events', parent_id: 'e', kind: 'scale', ...extra });

describe('weight typed against the weight read', () => {
  it('an animal: alert above 5 %', () => {
    const ok = data({ events: [ev({ animal_id: 'a', average_weight_kg: 31 })], attachments: [photo({ read_status: 'ok', read_kg: 30 })] });
    expect(scaleCheck(ok, ok.rows.livestock_events[0])).toMatchObject({ state: 'ok', readKg: 30, gap: 3, alert: false });
    const bad = data({ events: [ev({ animal_id: 'a', average_weight_kg: 34 })], attachments: [photo({ read_status: 'ok', read_kg: 30 })] });
    expect(scaleCheck(bad, bad.rows.livestock_events[0])).toMatchObject({ state: 'gap', gap: 13, alert: true });
    const [alert] = scaleChecks(bad, F, '2026-11-01', '2026-11-30');
    expect(alert).toMatchObject({ code: 'scale_gap', target: 'animals', row: { tag: 'C26-01' } });
    // It shows in the owner's control list too.
    expect(feedControl(bad, F, '2026-11-01').map((x) => x.code)).toContain('scale_gap');
  });

  it('a batch: the average of the photos read, alert above 10 %', () => {
    const photos = [photo({ read_status: 'ok', read_kg: 2.0 }), photo({ read_status: 'ok', read_kg: 2.2 }), photo({ read_status: 'unreadable' })];
    const ok = data({ events: [ev({ batch_id: 'b', average_weight_kg: 2.3 })], attachments: photos });
    expect(scaleCheck(ok, ok.rows.livestock_events[0])).toMatchObject({ state: 'ok', readKg: 2.1, read: 2, photos: 3 });
    const bad = data({ events: [ev({ batch_id: 'b', average_weight_kg: 2.5 })], attachments: photos });
    expect(scaleCheck(bad, bad.rows.livestock_events[0])).toMatchObject({ state: 'gap', gap: 19 });
  });

  it('small weights: 50 g of slack for the scale', () => {
    const d = data({ events: [ev({ batch_id: 'b', average_weight_kg: 0.35 })], attachments: [photo({ read_status: 'ok', read_kg: 0.3 })] });
    expect(scaleCheck(d, d.rows.livestock_events[0]).alert).toBe(false);
  });

  it('no photo: an alert when the manager weighed, not when the owner did', () => {
    const members = [{ farm_id: F, user_id: 'm', role: 'manager' }, { farm_id: F, user_id: 'o', role: 'owner' }];
    const byManager = data({ events: [ev({ batch_id: 'b', average_weight_kg: 1 })], members });
    expect(scaleChecks(byManager, F, '2026-11-01', '2026-11-30').map((x) => x.code)).toEqual(['weighing_no_photo']);
    const byOwner = data({ events: [ev({ batch_id: 'b', average_weight_kg: 1, created_by: 'o' })], members });
    expect(scaleChecks(byOwner, F, '2026-11-01', '2026-11-30')).toEqual([]);
  });

  it('not read yet: no alert; unreadable or given up: an alert to look at the photo', () => {
    const state = (extra) => {
      const d = data({ events: [ev({ batch_id: 'b', average_weight_kg: 1 })], attachments: [photo(extra)] });
      return scaleCheck(d, d.rows.livestock_events[0]);
    };
    expect(state({})).toMatchObject({ state: 'pending', alert: false });
    expect(state({ read_status: 'failed', read_tries: 1 })).toMatchObject({ state: 'pending', alert: false });
    expect(state({ read_status: 'failed', read_tries: SCALE_MAX_TRIES })).toMatchObject({ state: 'unreadable', alert: true });
    expect(state({ read_status: 'unreadable' })).toMatchObject({ state: 'unreadable', alert: true });
  });
});
