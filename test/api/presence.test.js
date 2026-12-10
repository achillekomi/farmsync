// Are the day labourers really on the farm? The daily roll call with its photo of the
// group (where, when, how many people the server counted), the workers' face photos,
// days recorded late, and the owner's surprise calls (shared/worktasks.js, src/people.js).
import { describe, it, expect } from 'vitest';
import { env, admin, push, pullAll, ofTable, mut, uuid, farmTeam } from './helpers.js';
import { parseCount, countGroupPhoto, countPendingGroupPhotos, isGroupPhoto } from '../../src/people.js';
import { rollCallDay, rollCallDays, staffChecks, callPicks, weekStart, localDay, taskState } from '../../shared/worktasks.js';
import { lateEntries } from '../../shared/stock.js';
import { weeklyReport } from '../../shared/report.js';
import { translator } from '../../src/cron.js';
import { SYNCED_TABLES } from '../../shared/tables.js';

const F = 'F';
const t = translator('fr');
const farm = { id: F, name: 'Ferme', latitude: 6.3, longitude: 1.2, timezone: 'Africa/Lome' };
const at = (day, hour = 8) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
const codes = (r) => r.body.rejected.map((x) => x.code);

function data(extra = {}) {
  const rows = {
    ...Object.fromEntries(SYNCED_TABLES.map((x) => [x, []])),
    farms: [farm],
    farm_members: [{ farm_id: F, user_id: 'gerant', role: 'manager' }, { farm_id: F, user_id: 'patron', role: 'owner' }],
    workers: [
      { id: 'kofi', farm_id: F, name: 'Kofi', phone: '90000001', daily_rate: 2000 },
      { id: 'ama', farm_id: F, name: 'Ama', phone: '90000002', daily_rate: 2000 },
      { id: 'yao', farm_id: F, name: 'Yao', phone: '', daily_rate: 2000 },
    ],
    ...extra,
  };
  return { rows, byId: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, new Map(v.map((r) => [r.id, r]))])) };
}
const day = (id, worker_id, date, more = {}) => ({ id, farm_id: F, worker_id, date, days: 1, created_by: 'gerant', created_at: at(date), ...more });
const roll = (id, date) => ({ id, farm_id: F, date, created_by: 'gerant', created_at: at(date) });
const photo = (id, parent_id, more = {}) => ({
  id, farm_id: F, parent_table: 'roll_calls', parent_id, kind: 'group', mime: 'image/jpeg', name: 'g.jpg', size: 4, uploaded: 1,
  captured_at: at('2026-12-07'), taken_at: at('2026-12-07') - 60000, gps_lat: 6.3, gps_lng: 1.2, gps_accuracy: 10, ...more,
});

describe('the roll call and its photo of the group', () => {
  it('a manager’s roll call without a photo, with fewer people, far away, from the gallery or another day', () => {
    const d = data({
      attendance: [
        day('a1', 'kofi', '2026-12-07'), day('a2', 'ama', '2026-12-07'), day('a3', 'yao', '2026-12-07'),
        day('b1', 'kofi', '2026-12-08'),
        day('c1', 'kofi', '2026-12-09'),
        // The owner's own roll call proves nothing more: not flagged.
        day('o1', 'kofi', '2026-12-06', { created_by: 'patron' }),
        // A day on a task is checked with the task's own photos.
        day('t1', 'ama', '2026-12-08', { task_id: 'task' }),
      ],
      roll_calls: [roll('r7', '2026-12-07'), roll('r9', '2026-12-09')],
      attachments: [
        photo('p7', 'r7', { read_people: 2 }),
        // Taken 5 km away, 2 hours before being added, the day before the roll call date.
        photo('p9', 'r9', { gps_lat: 6.345, captured_at: at('2026-12-08', 20), taken_at: at('2026-12-08', 18) }),
      ],
    });
    const d7 = rollCallDay(d, F, '2026-12-07');
    expect(d7).toMatchObject({ marked: ['kofi', 'ama', 'yao'], counted: 2 });
    expect(d7.flags).toEqual([{ code: 'roll_fewer', n: 2, marked: 3 }]);
    expect(rollCallDay(d, F, '2026-12-08').flags).toEqual([{ code: 'roll_no_photo' }]);
    expect(rollCallDay(d, F, '2026-12-09').flags.map((f) => f.code)).toEqual(['roll_photo_far', 'roll_photo_old', 'roll_photo_other_day']);
    expect(rollCallDay(d, F, '2026-12-06').flags).toEqual([]);
    expect(rollCallDays(d, F, '2026-12-01', '2026-12-09').map((r) => r.date)).toEqual(['2026-12-09', '2026-12-08', '2026-12-07', '2026-12-06']);
    // The workers without a photo of their face, once each.
    const checks = staffChecks(d, F, '2026-12-01', '2026-12-09');
    expect(checks.filter((c) => c.code === 'worker_no_face').map((c) => [c.worker.id, c.date])).toEqual([['kofi', '2026-12-09'], ['ama', '2026-12-08'], ['yao', '2026-12-07']]);
    // In the Sunday report.
    const text = weeklyReport(d, farm, '2026-12-13', t).text;
    expect(text).toContain('3 jour(s) d’appel, 2 avec la photo du groupe'); // the 6th is the week before
    expect(text).toContain('1 appel(s) sans photo du groupe');
    expect(text).toContain('07/12/2026 : 2 personne(s) sur la photo pour 3 notée(s) présente(s)');
    expect(text).toContain('3 journalier(s) sans photo du visage');
  });

  it('a face photo clears the worker; a call answered "not there" is shown', () => {
    const d = data({
      attendance: [day('a1', 'kofi', '2026-12-07')],
      attachments: [{ id: 'f', farm_id: F, parent_table: 'workers', parent_id: 'kofi', kind: 'face', mime: 'image/jpeg', name: 'k.jpg', size: 4 }],
      worker_checks: [{ id: 'w', farm_id: F, date: '2026-12-09', worker_id: 'kofi', day: '2026-12-07', result: 'not_there' }],
    });
    expect(staffChecks(d, F, '2026-12-01', '2026-12-09').map((c) => c.code)).toEqual(['call_not_there', 'roll_no_photo']);
  });

  it('a task’s group photo with fewer people than the workers of that day', () => {
    const d = data({
      work_tasks: [{ id: 'task', farm_id: F, date: '2026-12-07', title: 'Sarcler' }],
      attendance: [day('a', 'kofi', '2026-12-07', { task_id: 'task' }), day('b', 'ama', '2026-12-07', { task_id: 'task' }), day('c', 'yao', '2026-12-07', { task_id: 'task' })],
      attachments: [photo('g', 'task', { parent_table: 'work_tasks', read_people: 1 })],
    });
    expect(taskState(d, d.byId.work_tasks.get('task')).flags).toContainEqual({ code: 'group_fewer', n: 1, marked: 3 });
  });

  it('days written more than 3 days after their date', () => {
    const d = data({ attendance: [day('late', 'kofi', '2026-12-01', { created_at: at('2026-12-06') }), day('ok', 'ama', '2026-12-04', { created_at: at('2026-12-06') })] });
    expect(lateEntries(d, F, '2026-11-01').map((a) => [a.table, a.row.id, a.late])).toEqual([['attendance', 'late', 5]]);
  });

  it('the farm’s own date of a photo', () => {
    expect(localDay(Date.parse('2026-12-07T23:30:00Z'), { timezone: 'Africa/Douala' })).toBe('2026-12-08');
    expect(localDay(Date.parse('2026-12-07T23:30:00Z'), { timezone: 'Africa/Lome' })).toBe('2026-12-07');
  });
});

describe('the owner’s surprise calls', () => {
  it('two workers with a phone who worked in the last days, the same all week, minus those called', () => {
    expect(weekStart('2026-12-09')).toBe('2026-12-07');
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    const base = { attendance: [day('a', 'kofi', '2026-12-05'), day('b', 'kofi', '2026-12-08'), day('c', 'ama', '2026-12-08'), day('d', 'yao', '2026-12-08'), day('e', 'ama', '2026-11-20', { worker_id: 'old' })] };
    const picks = callPicks(data(base), F, '2026-12-09');
    // Yao has no phone number.
    expect(picks.map((p) => p.worker.id).sort()).toEqual(['ama', 'kofi']);
    expect(picks.find((p) => p.worker.id === 'kofi').day).toBe('2026-12-08');
    expect(callPicks(data(base), F, '2026-12-10').map((p) => p.worker.id)).toEqual(picks.map((p) => p.worker.id));
    const one = data({ ...base, worker_checks: [{ id: 'w', farm_id: F, date: '2026-12-09', worker_id: 'kofi', day: '2026-12-08', result: 'confirmed' }] });
    expect(callPicks(one, F, '2026-12-09').map((p) => p.worker.id)).toEqual(['ama']);
    const two = data({ ...base, worker_checks: ['kofi', 'ama'].map((w) => ({ id: w, farm_id: F, date: '2026-12-08', worker_id: w, day: '2026-12-08', result: 'no_answer' })) });
    expect(callPicks(two, F, '2026-12-09')).toEqual([]);
  });
});

describe('on the server', () => {
  it('the manager sends the roll call photo and a face photo; the calls and the count stay the owner’s', async () => {
    const a = await admin();
    const { farm_id, owner, manager } = await farmTeam(a);
    const kofi = uuid();
    const call = uuid();
    const group = uuid();
    const face = uuid();
    const r = await push(manager, [
      mut('workers', kofi, { farm_id, name: 'Kofi', role: 'worker', pay_type: 'daily', phone: '90000001' }),
      mut('attendance', uuid(), { farm_id, date: '2026-12-08', worker_id: kofi, days: 1 }),
      mut('roll_calls', call, { farm_id, date: '2026-12-08' }),
      mut('roll_calls', uuid(), { farm_id, date: '2999-01-01' }),
      mut('attachments', group, { farm_id, parent_table: 'roll_calls', parent_id: call, name: 'g.jpg', mime: 'image/jpeg', size: 4, kind: 'group', captured_at: at('2026-12-08'), gps_lat: 6.3, gps_lng: 1.2 }),
      mut('attachments', face, { farm_id, parent_table: 'workers', parent_id: kofi, name: 'k.jpg', mime: 'image/jpeg', size: 4, kind: 'face' }),
      // The manager can't record a check call.
      mut('worker_checks', uuid(), { farm_id, date: '2026-12-09', worker_id: kofi, day: '2026-12-08', result: 'confirmed' }),
    ]);
    expect(codes(r)).toEqual(['future_date', 'forbidden']);
    const okCheck = uuid();
    const o = await push(owner, [
      mut('worker_checks', okCheck, { farm_id, date: '2026-12-09', worker_id: kofi, day: '2026-12-08', result: 'not_there' }),
      mut('worker_checks', uuid(), { farm_id, date: '2026-12-09', worker_id: kofi, day: '2026-12-08', result: 'maybe' }),
      mut('worker_checks', uuid(), { farm_id, date: '2026-12-09', worker_id: kofi, result: 'confirmed' }),
    ]);
    expect(o.body.rejected.length).toBe(2);

    // The server counts the people once the photo is in R2.
    await env.FILES.put(`att/${group}`, new Uint8Array([1, 2, 3, 4]));
    await env.DB.prepare('UPDATE attachments SET uploaded = 1 WHERE id = ?').bind(group).run();
    const att = await env.DB.prepare('SELECT * FROM attachments WHERE id = ?').bind(group).first();
    expect(isGroupPhoto(att)).toBe(true);
    expect(isGroupPhoto({ ...att, kind: 'face', parent_table: 'workers' })).toBe(false);
    const AI = { calls: [], async run(model, input) { this.calls.push(input); return { response: '3' }; } };
    expect(await countGroupPhoto({ ...env, AI }, att)).toEqual({ status: 'ok', n: 3 });
    expect(await countPendingGroupPhotos({ ...env, AI })).toEqual([]);

    const mine = (await pullAll(owner)).rows;
    expect(ofTable(mine, 'attachments').find((x) => x.id === group)).toMatchObject({ read_people: 3, read_status: 'ok' });
    expect(ofTable(mine, 'worker_checks').map((x) => x.id)).toEqual([okCheck]);
    const his = (await pullAll(manager)).rows;
    expect(ofTable(his, 'attachments').find((x) => x.id === group)).not.toHaveProperty('read_people');
    expect(ofTable(his, 'worker_checks')).toEqual([]);
    expect(ofTable(his, 'roll_calls').map((x) => x.id)).toEqual([call]);
    // Nobody writes a count from a phone.
    const w = await push(owner, [mut('attachments', group, { read_people: 9 })]);
    expect(w.body.applied).toEqual([]);
  });

  it('understands the model’s answers', () => {
    expect(parseCount('7')).toEqual({ status: 'ok', n: 7 });
    expect(parseCount('There are 12 people.')).toEqual({ status: 'ok', n: 12 });
    expect(parseCount('NONE')).toEqual({ status: 'unreadable' });
    expect(parseCount('many')).toEqual({ status: 'unreadable' });
    expect(parseCount('500')).toEqual({ status: 'unreadable' });
  });
});
