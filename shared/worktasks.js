// Day labourers' tasks: where a task stands, what it costs, who worked on it, and what
// the owner should look at before approving it (photos missing, taken far from the farm
// or long before, a cost above the usual). Shared by the phone (screens) and the Worker
// (the Sunday report). Pure functions over plain rows; nothing here is stored.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { toKg } from './stock.js';
import { addDays, byManager } from './livestock.js';

// A photo further than this from the farm's position (beyond the GPS accuracy) is flagged.
export const FAR_FROM_FARM_M = 500;
// The "before" and "after" photos of a task further apart than this are flagged.
export const PHOTOS_APART_M = 300;
// A photo whose file is older than this when it was added came from the gallery.
export const OLD_PHOTO_MS = 30 * 60 * 1000;
// A harvest task bringing in less than this share of the usual kilos per work day.
export const LOW_PER_DAY = 0.7;
// A task costing this much more than the usual (per unit) raises an alert.
export const OVER_USUAL = 0.3;
// How many earlier approved tasks of the same kind make "the usual".
const USUAL_OF = 5;

const round = (n, p = 100) => Math.round(n * p) / p;

// A harvest made by a task: the kilos it brought in and the kilos per work day.
export function harvestPerDay(d, task) {
  const hs = (d.rows.harvests || []).filter((h) => h.task_id === task.id);
  if (!hs.length) return null;
  const kg = hs.reduce((n, h) => n + (toKg(d, h.unit_id, h.quantity) || 0), 0);
  const days = taskDays(d, task.id).reduce((n, a) => n + (a.days || 0), 0);
  return { kg: round(kg), days, perDay: days ? round(kg / days) : null };
}

// Metres between two positions (haversine).
export function distanceM(lat1, lng1, lat2, lng2) {
  const rad = (x) => (x * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}
const hasGps = (p) => p && p.gps_lat != null && p.gps_lng != null;
const hasFarmGps = (farm) => farm && farm.latitude != null && farm.longitude != null;

// "Weed the plot B " and "weed the plot b" are the same kind of task.
export const taskKey = (task) => `${String(task.title || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${String(task.unit || '').trim().toLowerCase()}`;

export const taskDays = (d, taskId) => (d.rows.attendance || []).filter((a) => a.task_id === taskId);

// What one day (or half day) on the farm costs: on an approved task with a price, its
// share of the price; on an approved task without one, or with no task, the worker's
// daily rate. Days on a task not approved yet (or refused) cost nothing.
export function attendanceCost(d, a, worker) {
  if (a.task_id) {
    const task = d.byId.work_tasks?.get(a.task_id);
    if (!task || task.review !== 'approved') return 0;
    if (task.price != null) {
      const total = taskDays(d, task.id).reduce((n, x) => n + (x.days || 0), 0);
      return total ? Math.round((task.price * (a.days || 0)) / total) : 0;
    }
  }
  return Math.round((a.days || 0) * (worker?.daily_rate || 0));
}

// The cost of a whole task: its price, else the days at each worker's rate.
export function taskCost(d, task) {
  if (task.price != null) return task.price;
  return taskDays(d, task.id).reduce((n, a) => n + Math.round((a.days || 0) * (d.byId.workers?.get(a.worker_id)?.daily_rate || 0)), 0);
}

export function taskPhotos(d, task) {
  const atts = (d.attachments || d.rows.attachments || []).filter((a) => a.parent_table === 'work_tasks' && a.parent_id === task.id);
  const by = (kind) => atts.filter((a) => a.kind === kind).sort((a, b) => (a.captured_at || a.created_at || 0) - (b.captured_at || b.created_at || 0));
  return { before: by('before'), after: by('after'), group: by('group'), all: atts };
}

// in_progress → to_review (an "after" photo was added) → approved | refused.
export function taskStatus(d, task) {
  if (task.review) return task.review;
  return taskPhotos(d, task).after.length ? 'to_review' : 'in_progress';
}

// The usual cost and days per unit of this kind of task, from the last approved ones.
function usualOf(d, task) {
  const key = taskKey(task);
  const earlier = (d.rows.work_tasks || [])
    .filter((x) => x.id !== task.id && x.farm_id === task.farm_id && x.review === 'approved' && taskKey(x) === key && (x.date < task.date || (x.date === task.date && (x.created_at || 0) < (task.created_at || 0))))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, USUAL_OF);
  if (!earlier.length) return null;
  const per = (x) => {
    const q = x.quantity || 1;
    const days = taskDays(d, x.id).reduce((n, a) => n + (a.days || 0), 0);
    return { cost: taskCost(d, x) / q, days: days / q };
  };
  const all = earlier.map(per);
  const avg = (k) => all.reduce((n, x) => n + x[k], 0) / all.length;
  return { n: all.length, cost: round(avg('cost')), days: round(avg('days'), 1000) };
}

// One photo's problems: no position, far from the farm, an old photo.
export function photoFlags(photo, farm) {
  const out = [];
  if (!hasGps(photo)) out.push({ code: 'photo_no_gps', kind: photo.kind });
  else if (hasFarmGps(farm)) {
    const m = distanceM(photo.gps_lat, photo.gps_lng, farm.latitude, farm.longitude);
    if (m - (photo.gps_accuracy || 0) > FAR_FROM_FARM_M) out.push({ code: 'photo_far', kind: photo.kind, m });
  }
  if (photo.captured_at && photo.taken_at && photo.captured_at - photo.taken_at > OLD_PHOTO_MS) out.push({ code: 'photo_old', kind: photo.kind, minutes: Math.round((photo.captured_at - photo.taken_at) / 60000) });
  return out;
}

// Everything the owner needs about a task: status, workers and days, cost, cost per
// unit against the usual, where each photo was taken, and what to look at.
export function taskState(d, task) {
  const farm = d.byId.farms?.get(task.farm_id) || (d.farms || []).find((f) => f.id === task.farm_id) || null;
  const days = taskDays(d, task.id);
  const perWorker = new Map();
  for (const a of days) perWorker.set(a.worker_id, (perWorker.get(a.worker_id) || 0) + (a.days || 0));
  const totalDays = days.reduce((n, a) => n + (a.days || 0), 0);
  const cost = taskCost(d, task);
  const photos = taskPhotos(d, task);
  const status = taskStatus(d, task);
  const flags = [];
  if (!photos.before.length) flags.push({ code: 'no_before' });
  if (status !== 'in_progress' && !photos.after.length) flags.push({ code: 'no_after' });
  if (days.length && !photos.group.length) flags.push({ code: 'no_group' });
  if (status !== 'in_progress' && !days.length) flags.push({ code: 'no_workers' });
  for (const p of photos.all) flags.push(...photoFlags(p, farm));
  // Fewer people on a group photo than workers recorded on the task that day.
  for (const p of photos.group) {
    if (p.read_people == null || !p.captured_at) continue;
    const marked = new Set(days.filter((a) => a.date === localDay(p.captured_at, farm) && a.days > 0).map((a) => a.worker_id)).size;
    if (marked && p.read_people < marked) flags.push({ code: 'group_fewer', n: p.read_people, marked });
  }
  const b = photos.before.find(hasGps);
  const af = photos.after.find(hasGps);
  let apart = null;
  if (b && af) {
    apart = distanceM(b.gps_lat, b.gps_lng, af.gps_lat, af.gps_lng);
    if (apart - (b.gps_accuracy || 0) - (af.gps_accuracy || 0) > PHOTOS_APART_M) flags.push({ code: 'photos_apart', m: apart });
  }
  const usual = usualOf(d, task);
  const q = task.quantity || 1;
  const perUnit = { cost: round(cost / q), days: round(totalDays / q, 1000) };
  if (usual && totalDays) {
    if (usual.cost > 0 && perUnit.cost > usual.cost * (1 + OVER_USUAL)) flags.push({ code: 'cost_over_usual', pct: Math.round((perUnit.cost / usual.cost - 1) * 100), usual: usual.cost });
    else if (usual.days > 0 && perUnit.days > usual.days * (1 + OVER_USUAL)) flags.push({ code: 'days_over_usual', pct: Math.round((perUnit.days / usual.days - 1) * 100), usual: usual.days });
  }
  // A harvest task: kilos per work day against the earlier harvest tasks of the same crop.
  const harvest = harvestPerDay(d, task);
  if (harvest?.perDay) {
    const earlier = (d.rows.work_tasks || [])
      .filter((x) => x.id !== task.id && x.farm_id === task.farm_id && x.review === 'approved' && x.crop_id === task.crop_id && x.date <= task.date)
      .map((x) => harvestPerDay(d, x))
      .filter((h) => h?.perDay)
      .slice(-USUAL_OF);
    if (earlier.length) {
      const usualKg = round(earlier.reduce((n, h) => n + h.perDay, 0) / earlier.length);
      harvest.usual = usualKg;
      if (harvest.perDay < usualKg * LOW_PER_DAY) flags.push({ code: 'harvest_per_day_low', perDay: harvest.perDay, usual: usualKg });
    }
  }
  return {
    status,
    harvest,
    farmHasGps: hasFarmGps(farm),
    workers: [...perWorker].map(([workerId, n]) => ({ workerId, days: n })),
    totalDays,
    cost,
    perUnit,
    usual,
    photos,
    apart,
    flags,
  };
}

// What a worker is owed for an approved task, and what was paid for it.
export function taskPayOf(d, task, workerId) {
  const w = d.byId.workers?.get(workerId);
  const owed = taskDays(d, task.id).filter((a) => a.worker_id === workerId).reduce((n, a) => n + attendanceCost(d, a, w), 0);
  const paid = (d.rows.payments || []).filter((p) => p.task_id === task.id && p.worker_id === workerId).reduce((n, p) => n + p.amount, 0);
  return { owed, paid, left: owed - paid };
}

// Distance of a photo from the farm, or null when either has no position.
export function photoDistance(photo, farm) {
  return hasGps(photo) && hasFarmGps(farm) ? distanceM(photo.gps_lat, photo.gps_lng, farm.latitude, farm.longitude) : null;
}

// Tasks of a farm waiting for the owner (an "after" photo, not approved or refused).
export const tasksToReview = (d, farmId) => (d.rows.work_tasks || []).filter((x) => x.farm_id === farmId && taskStatus(d, x) === 'to_review');

// The labour of a crop cycle (one field, one season): its tasks, what the approved ones
// cost, what is still waiting for the owner, and the cost per hectare of the field.
export function cycleLabour(d, cycle) {
  const tasks = (d.rows.work_tasks || []).filter((x) => x.cycle_id === cycle.id).sort((a, b) => a.date.localeCompare(b.date));
  let approved = 0;
  let waiting = 0;
  for (const x of tasks) {
    if (x.review === 'approved') approved += taskCost(d, x);
    else if (!x.review) waiting += taskCost(d, x);
  }
  const ha = cycle.area_m2 > 0 ? cycle.area_m2 / 10000 : null;
  return { tasks, approved, waiting, perHa: ha ? Math.round(approved / ha) : null };
}

// ---------- the daily roll call: are the workers really on the farm? ----------

// The date of a moment in the farm's time zone (Lomé, Douala).
export function localDay(ms, farm) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: farm?.timezone || 'Africa/Lome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

// The group photos of the roll calls of a farm on a date.
export function rollPhotos(d, farmId, date) {
  const calls = new Set((d.rows.roll_calls || []).filter((r) => r.farm_id === farmId && r.date === date).map((r) => r.id));
  return (d.attachments || d.rows.attachments || [])
    .filter((a) => a.parent_table === 'roll_calls' && calls.has(a.parent_id) && a.kind === 'group')
    .sort((a, b) => (a.captured_at || 0) - (b.captured_at || 0));
}

// One day of the roll call (days outside a task, which has its own photos): who was
// marked present, the group photos, how many people the server counted on them, and
// what to look at. `checked`: the manager recorded it (the owner's own entries prove
// nothing more and are not flagged).
export function rollCallDay(d, farmId, date) {
  const farm = d.byId.farms?.get(farmId) || (d.farms || []).find((f) => f.id === farmId) || null;
  const rows = (d.rows.attendance || []).filter((a) => a.farm_id === farmId && a.date === date && !a.task_id && a.days > 0);
  const marked = [...new Set(rows.map((a) => a.worker_id))];
  const photos = rollPhotos(d, farmId, date);
  const counts = photos.filter((p) => p.read_people != null).map((p) => p.read_people);
  const counted = counts.length ? Math.max(...counts) : null;
  const checked = rows.some((a) => byManager(d, a));
  const flags = [];
  if (checked && marked.length) {
    if (!photos.length) flags.push({ code: 'roll_no_photo' });
    for (const p of photos) {
      for (const f of photoFlags(p, farm)) flags.push({ ...f, code: `roll_${f.code}` });
      if (p.captured_at && localDay(p.captured_at, farm) !== date) flags.push({ code: 'roll_photo_other_day', day: localDay(p.captured_at, farm) });
    }
    if (counted !== null && counted < marked.length) flags.push({ code: 'roll_fewer', n: counted, marked: marked.length });
  }
  return { date, marked, photos, counted, flags };
}

// The days with a roll call between `from` and `to`, newest first.
export function rollCallDays(d, farmId, from, to) {
  const dates = [...new Set((d.rows.attendance || []).filter((a) => a.farm_id === farmId && !a.task_id && a.date >= from && a.date <= to).map((a) => a.date))];
  return dates.sort((a, b) => b.localeCompare(a)).map((date) => rollCallDay(d, farmId, date));
}

const facePhotos = (d, workerId) => (d.attachments || d.rows.attachments || []).filter((a) => a.parent_table === 'workers' && a.parent_id === workerId && a.kind === 'face');
export const hasFace = (d, workerId) => facePhotos(d, workerId).length > 0;
export const facePhoto = (d, workerId) => facePhotos(d, workerId).sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0] || null;

// What the owner should look at about the workers' presence since `since`: roll calls
// without a group photo (or with a photo taken far away, on another day, from the
// gallery, or with fewer people than workers marked), workers paid by the day with no
// photo of their face, and surprise calls answered "he was not there".
export function staffChecks(d, farmId, since, day) {
  const out = [];
  for (const r of rollCallDays(d, farmId, since, day)) for (const f of r.flags) out.push({ ...f, date: r.date, roll: r });
  const worked = new Map();
  for (const a of d.rows.attendance || []) if (a.farm_id === farmId && a.date >= since && a.date <= day && (worked.get(a.worker_id) || '') < a.date) worked.set(a.worker_id, a.date);
  for (const [workerId, last] of worked) {
    const w = d.byId.workers?.get(workerId);
    if (w && !hasFace(d, workerId)) out.push({ code: 'worker_no_face', date: last, worker: w });
  }
  for (const c of d.rows.worker_checks || []) {
    if (c.farm_id !== farmId || c.date < since || c.result !== 'not_there') continue;
    out.push({ code: 'call_not_there', date: c.date, check: c, worker: d.byId.workers?.get(c.worker_id) || null });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// ---------- the owner's surprise calls ----------

// How many workers to call each week, and how far back the day asked about can be.
export const CALLS_PER_WEEK = 2;
export const CALL_BACK_DAYS = 7;

// Monday of the week of `day`.
export function weekStart(day) {
  const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}
// A stable "random" order: the same picks all week, different ones the next week.
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

// The workers to call this week: picked at random among those with a phone number who
// worked in the last days, minus those already called this week. Each comes with the
// last day he is recorded as having worked (the day to ask him about).
export function callPicks(d, farmId, day, n = CALLS_PER_WEEK) {
  const monday = weekStart(day);
  const done = (d.rows.worker_checks || []).filter((c) => c.farm_id === farmId && c.date >= monday && c.date <= day);
  const left = n - done.length;
  if (left <= 0) return [];
  const called = new Set(done.map((c) => c.worker_id));
  const from = addDays(day, -CALL_BACK_DAYS);
  const last = new Map();
  for (const a of d.rows.attendance || []) if (a.farm_id === farmId && a.date >= from && a.date <= day && a.days > 0 && (last.get(a.worker_id) || '') < a.date) last.set(a.worker_id, a.date);
  return [...last]
    .map(([id, date]) => ({ worker: d.byId.workers?.get(id), day: date }))
    .filter((x) => x.worker && String(x.worker.phone || '').trim() && !called.has(x.worker.id))
    .sort((a, b) => hash(`${monday}${a.worker.id}`) - hash(`${monday}${b.worker.id}`))
    .slice(0, left);
}
