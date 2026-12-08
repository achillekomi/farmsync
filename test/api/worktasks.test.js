// Day labourers' tasks: the manager creates the task and records who worked on it, only
// the owner approves or refuses, and the pay is owed (and can be paid) only after
// approval. Photos keep their time and position. Shared calculations in shared/worktasks.js.
import { describe, it, expect } from 'vitest';
import { env, admin, push, pullAll, mut, uuid, ofTable, farmTeam, catalogId, person } from './helpers.js';
import { taskState, attendanceCost, taskPayOf, distanceM, tasksToReview, cycleLabour } from '../../shared/worktasks.js';
import { workerState } from '../../shared/fieldwork.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

// The shared functions read plain rows: build the `d` the phone gives them.
function dOf(rows) {
  const tables = ['farms', 'workers', 'work_tasks', 'attendance', 'payments', 'attachments', 'fixed_charges', 'cash_entries', 'owner_expenses'];
  const d = { rows: {}, byId: {} };
  for (const t of tables) {
    d.rows[t] = rows[t] || [];
    d.byId[t] = new Map(d.rows[t].map((r) => [r.id, r]));
  }
  return d;
}

describe('day labourers’ tasks on the server', () => {
  it('the manager creates a task, adds labourers and days; only the owner approves; pay only after approval', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const maize = await catalogId('crops', farm_id, 'Maïs');
    const cash = await catalogId('money_accounts', farm_id, 'Caisse espèces');
    const task = uuid();
    const kofi = uuid();
    const r = await push(manager, [
      mut('work_tasks', task, { farm_id, date: '2026-12-01', title: 'Sarcler la parcelle B', crop_id: maize, quantity: 2000, unit: 'm²', price: 12000 }),
      mut('work_tasks', uuid(), { farm_id, date: '2026-12-01', title: 'Sans unité', quantity: 20 }),
      mut('work_tasks', uuid(), { farm_id, date: '2026-12-01', title: 'Déjà validée', review: 'approved' }),
      // A new day labourer, added by the manager on the spot; his daily rate is the owner's.
      mut('workers', kofi, { farm_id, name: 'Kofi', role: 'worker', pay_type: 'daily' }),
      mut('workers', uuid(), { farm_id, name: 'Ama', daily_rate: 5000 }),
      mut('attendance', uuid(), { farm_id, date: '2026-12-01', worker_id: kofi, days: 1, task_id: task, crop_id: maize }),
      mut('attendance', uuid(), { farm_id, date: '2026-11-30', worker_id: kofi, days: 0.5, task_id: task }),
      mut('attachments', uuid(), {
        farm_id, parent_table: 'work_tasks', parent_id: task, name: 'avant.jpg', mime: 'image/jpeg', size: 1000, kind: 'before',
        captured_at: 1764576000000, taken_at: 1764575990000, gps_lat: 6.33, gps_lng: 1.25, gps_accuracy: 12,
      }),
      // Pay before approval is refused.
      mut('payments', uuid(), { farm_id, date: '2026-12-02', worker_id: kofi, amount: 12000, account_id: cash, task_id: task }),
    ]);
    expect(codes(r)).toEqual(['unit_required', 'forbidden', 'forbidden', 'before_task', 'task_not_approved']);
    // The manager can't approve, change or delete the task.
    expect(codes(await push(manager, [mut('work_tasks', task, { review: 'approved' })]))).toEqual(['forbidden']);
    // The owner refuses without a reason: refused; then approves.
    expect(codes(await push(owner, [mut('work_tasks', task, { review: 'refused' })]))).toEqual(['refusal_reason']);
    expect((await push(owner, [mut('work_tasks', task, { review: 'approved' })])).body.rejected).toEqual([]);
    // Once checked, no more days on it; now the pay goes out.
    const after = await push(manager, [
      mut('attendance', uuid(), { farm_id, date: '2026-12-02', worker_id: kofi, days: 1, task_id: task }),
      mut('payments', uuid(), { farm_id, date: '2026-12-02', worker_id: kofi, amount: 12000, account_id: cash, task_id: task }),
    ]);
    expect(codes(after)).toEqual(['task_closed']);
    // The photo's place and time are kept and can't be changed.
    const pulled = (await pullAll(owner)).rows;
    const photo = ofTable(pulled, 'attachments').find((x) => x.parent_id === task);
    expect([photo.gps_lat, photo.gps_lng, photo.gps_accuracy, photo.kind]).toEqual([6.33, 1.25, 12, 'before']);
    expect(codes(await push(owner, [mut('attachments', photo.id, { gps_lat: 6.4 })]))).toEqual(['immutable']);
    // The viewer sees the task, the manager sees its review.
    const viewer = await person(a, { farm_id, role: 'viewer' });
    expect(ofTable((await pullAll(viewer)).rows, 'work_tasks').map((x) => x.id)).toContain(task);
    expect(ofTable((await pullAll(manager)).rows, 'work_tasks').find((x) => x.id === task).review).toBe('approved');
  });

  it('a task on a field (crop cycle) must be for that field’s crop', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const maize = await catalogId('crops', farm_id, 'Maïs');
    const other = (await env.DB.prepare('SELECT id FROM crops WHERE farm_id = ? AND id != ? AND deleted = 0').bind(farm_id, maize).first()).id;
    const cycle = uuid();
    const r = await push(manager, [
      mut('crop_cycles', cycle, { farm_id, code: 'MAIS-T-1', crop_id: maize, sowing_date: '2026-11-01', area_m2: 5000 }),
      mut('work_tasks', uuid(), { farm_id, date: '2026-12-01', title: 'Semis', cycle_id: cycle, crop_id: maize }),
      mut('work_tasks', uuid(), { farm_id, date: '2026-12-01', title: 'Semis', cycle_id: cycle, crop_id: other }),
    ]);
    expect(codes(r)).toEqual(['cycle_crop']);
  });

  it('another farm’s task can’t be used', async () => {
    const a = await admin();
    const one = await farmTeam(a);
    const two = await farmTeam(a);
    const task = uuid();
    await push(one.owner, [mut('work_tasks', task, { farm_id: one.farm_id, date: '2026-12-01', title: 'Réparer la clôture' })]);
    const w = uuid();
    const r = await push(two.manager, [
      mut('workers', w, { farm_id: two.farm_id, name: 'Yao' }),
      mut('attendance', uuid(), { farm_id: two.farm_id, date: '2026-12-01', worker_id: w, days: 1, task_id: task }),
      mut('work_tasks', task, { note: 'x' }),
    ]);
    expect(codes(r)).toEqual(['no_ref', 'forbidden']);
  });
});

describe('day labourers’ tasks: shared calculations', () => {
  const farm = { id: 'f', latitude: 6.3333, longitude: 1.25 };
  const w1 = { id: 'w1', farm_id: 'f', name: 'A', daily_rate: 2000 };
  const w2 = { id: 'w2', farm_id: 'f', name: 'B', daily_rate: 3000 };
  const day = (id, worker_id, task_id, days = 1, date = '2026-12-01') => ({ id, farm_id: 'f', worker_id, task_id, days, date });
  const photo = (id, task, kind, extra = {}) => ({ id, farm_id: 'f', parent_table: 'work_tasks', parent_id: task, kind, ...extra });

  it('days on a task cost nothing until approved; a price is shared by days', () => {
    const t1 = { id: 't1', farm_id: 'f', date: '2026-12-01', title: 'Sarcler', price: 9000 };
    const rows = { farms: [farm], workers: [w1, w2], work_tasks: [t1], attendance: [day('a1', 'w1', 't1', 1), day('a2', 'w2', 't1', 0.5), day('a3', 'w1', null, 1, '2026-11-30')] };
    let d = dOf(rows);
    expect(workerState(d, w1, '2026-12-05')).toMatchObject({ waiting: 1, due: 2000 });
    t1.review = 'approved';
    d = dOf(rows);
    expect(attendanceCost(d, rows.attendance[0], w1)).toBe(6000);
    expect(attendanceCost(d, rows.attendance[1], w2)).toBe(3000);
    expect(workerState(d, w1, '2026-12-05')).toMatchObject({ waiting: 0, due: 8000 });
    expect(taskPayOf(d, t1, 'w2')).toEqual({ owed: 3000, paid: 0, left: 3000 });
    t1.review = 'refused';
    expect(workerState(dOf(rows), w2, '2026-12-05').due).toBe(0);
  });

  it('a field’s labour: approved cost, waiting, per hectare', () => {
    const cycle = { id: 'c1', farm_id: 'f', area_m2: 5000 };
    const rows = {
      farms: [farm],
      workers: [w1],
      work_tasks: [
        { id: 't1', farm_id: 'f', date: '2026-11-02', title: 'Semis', cycle_id: 'c1', price: 10000, review: 'approved' },
        { id: 't2', farm_id: 'f', date: '2026-11-20', title: 'Sarcler', cycle_id: 'c1', price: 15000 },
        { id: 't3', farm_id: 'f', date: '2026-11-21', title: 'Refusée', cycle_id: 'c1', price: 9000, review: 'refused' },
      ],
    };
    expect(cycleLabour(dOf(rows), cycle)).toMatchObject({ approved: 10000, waiting: 15000, perHa: 20000 });
  });

  it('flags: missing photos, no position, far from the farm, old photo, photos apart, cost above usual', () => {
    const old = { id: 't0', farm_id: 'f', date: '2026-11-01', title: 'Sarcler ', unit: 'm²', quantity: 1000, price: 5000, review: 'approved', created_at: 1 };
    const now = { id: 't1', farm_id: 'f', date: '2026-12-01', title: 'sarcler', unit: 'M²', quantity: 1000, price: 9000, created_at: 2 };
    const t = 1764576000000;
    const rows = {
      farms: [farm],
      workers: [w1],
      work_tasks: [old, now],
      attendance: [day('a0', 'w1', 't0'), day('a1', 'w1', 't1')],
      attachments: [
        photo('p1', 't1', 'before', { gps_lat: 6.3333, gps_lng: 1.25, gps_accuracy: 10, captured_at: t, taken_at: t - 1000 }),
        photo('p2', 't1', 'after', { gps_lat: 6.35, gps_lng: 1.25, gps_accuracy: 10, captured_at: t, taken_at: t - 2 * 3600 * 1000 }),
      ],
    };
    const d = dOf(rows);
    const st = taskState(d, now);
    expect(st.status).toBe('to_review');
    expect(st.flags.map((f) => f.code)).toEqual(['no_group', 'photo_far', 'photo_old', 'photos_apart', 'cost_over_usual']);
    expect(st.flags.at(-1).pct).toBe(80);
    expect(tasksToReview(d, 'f').map((x) => x.id)).toEqual(['t1']);
    // A farm without a position: no distance to it, the photos are still compared.
    const noGps = dOf({ ...rows, farms: [{ id: 'f' }] });
    expect(taskState(noGps, now).flags.map((f) => f.code)).toEqual(['no_group', 'photo_old', 'photos_apart', 'cost_over_usual']);
    expect(distanceM(6.3333, 1.25, 6.35, 1.25)).toBeGreaterThan(1800);
  });
});
