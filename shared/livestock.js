// Livestock calculations, shared by the phone (screens) and the Worker (the Sunday
// report). Pure functions over plain rows, no imports: quantities are never stored,
// they are computed here from the rows, so two phones adding rows offline never lose
// anything and both places always show the same numbers.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } as built by the phone
// (public/js/data.js) or the server.

const DAY = 86400000;
const toDay = (s) => Date.parse(`${s}T00:00:00Z`);
export const addDays = (date, n) => new Date(toDay(date) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((toDay(to) - toDay(from)) / DAY);

// ---------- headcount and status ----------

const ADD = ['birth', 'purchase'];
const REMOVE = ['death', 'culling', 'consumed_or_given'];
// Statuses an event gives an animal, in order of weight (the latest event wins).
const STATUS_OF = { death: 'dead', culling: 'culled', consumed_or_given: 'consumed_or_given' };

export const eventsOf = (d, target, id) =>
  d.rows.livestock_events.filter((e) => e[target === 'batches' ? 'batch_id' : 'animal_id'] === id);

// Heads in a batch today: initial + births + purchases − deaths − culling − consumed or
// given − sold. A sale, a death or a "consumed or given" lowers it with no second entry.
export function headcount(d, batch) {
  let n = batch.initial_headcount || 0;
  for (const e of eventsOf(d, 'batches', batch.id)) {
    if (ADD.includes(e.type)) n += e.count || 0;
    if (REMOVE.includes(e.type)) n -= e.count || 0;
  }
  for (const s of d.rows.sales || []) if (s.batch_id === batch.id) n -= s.quantity_heads || 0;
  for (const m of partsMovedOut(d, batch.id)) n -= m.heads;
  return n;
}

// Moves of a batch to another building, oldest first. A move with `heads` sent part of
// the batch into a new batch: those heads leave this one.
export const movesOf = (d, batchId) =>
  (d.rows.batch_moves || []).filter((m) => m.batch_id === batchId).sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));
const partsMovedOut = (d, batchId) => movesOf(d, batchId).filter((m) => m.heads);
// The building a batch is in: the one of its last whole move, else where it arrived.
export function plotOf(d, batch) {
  const whole = movesOf(d, batch.id).filter((m) => !m.heads);
  return whole.length ? whole[whole.length - 1].to_plot_id : batch.plot_id || null;
}
// The moves of an animal to another housing, oldest first.
export const animalMovesOf = (d, animalId) =>
  (d.rows.animal_moves || []).filter((m) => m.animal_id === animalId).sort((a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0));
// The housing of a batch or an animal on a day (today when no day is given): the one of
// its last move up to that day, else where it was placed.
export function housingOf(d, target, row, day = null) {
  const moves = target === 'batches' ? movesOf(d, row.id).filter((m) => !m.heads) : animalMovesOf(d, row.id);
  const before = day ? moves.filter((m) => m.date <= day) : moves;
  return before.length ? before[before.length - 1].to_plot_id : row.plot_id || null;
}

// The status of an animal: what the owner set, unless an event took it out of the herd.
export function animalStatus(d, animal) {
  if (animal.status && animal.status !== 'present') return animal.status;
  const out = eventsOf(d, 'animals', animal.id)
    .filter((e) => STATUS_OF[e.type])
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (out) return STATUS_OF[out.type];
  if ((d.rows.sales || []).some((s) => s.animal_id === animal.id)) return 'sold';
  return 'present';
}
export const isPresent = (d, animal) => animalStatus(d, animal) === 'present';
export const isActiveBatch = (batch) => batch.status === 'active';

// ---------- age, stage, ration ----------

// Age in days on `day`: batches from their arrival (plus their age then), animals from birth.
export function ageOn(target, row, day) {
  if (target === 'batches') return row.arrival_date ? (row.age_at_arrival_days || 0) + daysBetween(row.arrival_date, day) : null;
  return row.birth_date ? daysBetween(row.birth_date, day) : null;
}
// The day an animal or batch was (or would have been) born.
const birthDay = (target, row) => (target === 'batches' ? row.arrival_date && addDays(row.arrival_date, -(row.age_at_arrival_days || 0)) : row.birth_date);

export const rationsOf = (d, speciesId) =>
  d.rows.rations.filter((r) => r.species_id === speciesId).sort((a, b) => a.day_from - b.day_from);

// The feeding stage at an age, the stage after it, and the date it starts.
export function stageAt(d, target, row, day) {
  const age = ageOn(target, row, day);
  if (age === null) return { age, stage: null, next: null, nextDate: null };
  const list = rationsOf(d, row.species_id);
  const stage = list.find((r) => r.day_from <= age && age <= r.day_to) || null;
  const next = list.find((r) => r.day_from > age) || null;
  return { age, stage, next, nextDate: next ? addDays(birthDay(target, row), next.day_from) : null };
}

// Feed of the day: grams per head and kg for the batch (or the animal).
export function rationToday(d, target, row, day, heads) {
  const { stage } = stageAt(d, target, row, day);
  if (!stage || stage.grams_per_day == null) return null;
  const n = target === 'batches' ? heads : 1;
  return { stage, grams: stage.grams_per_day, kg: Math.round((stage.grams_per_day * n) / 10) / 100, feedId: stage.feed_id };
}

// Weight expected at an age: along the stage, from its start weight to its end weight.
export function expectedWeight(d, speciesId, age) {
  const s = rationsOf(d, speciesId).find((r) => r.day_from <= age && age <= r.day_to);
  if (!s || s.weight_start_kg == null || s.weight_end_kg == null) return null;
  const span = Math.max(1, s.day_to - s.day_from);
  return Math.round((s.weight_start_kg + ((s.weight_end_kg - s.weight_start_kg) * (age - s.day_from)) / span) * 100) / 100;
}

// The last manager weighing, and how far it is from the expected weight (%).
export function lastWeighing(d, target, row) {
  const w = eventsOf(d, target, row.id)
    .filter((e) => e.type === 'weighing' && e.average_weight_kg)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (!w) return null;
  const age = ageOn(target, row, w.date);
  const expected = age === null ? null : expectedWeight(d, row.species_id, age);
  return { event: w, weight: w.average_weight_kg, expected, gap: expected ? Math.round(((w.average_weight_kg - expected) / expected) * 100) : null };
}

// A control weighing against the manager's last weighing before it and the expected weight.
export function compareControl(d, target, row, control) {
  const field = target === 'batches' ? 'batch_id' : 'animal_id';
  const before = d.rows.livestock_events
    .filter((e) => e[field] === row.id && e.type === 'weighing' && e.average_weight_kg && e.date <= control.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  const age = ageOn(target, row, control.date);
  const expected = age === null ? null : expectedWeight(d, row.species_id, age);
  const pct = (a, b) => (a && b ? Math.round(((a - b) / b) * 100) : null);
  return { manager: before || null, gapManager: pct(before?.average_weight_kg, control.average_weight_kg), expected, gapExpected: pct(control.average_weight_kg, expected) };
}

// Heads in a batch at the end of `day` (only what happened up to that day counts).
export function headcountOn(d, batch, day) {
  if (batch.arrival_date && batch.arrival_date > day) return 0;
  let n = batch.initial_headcount || 0;
  for (const e of eventsOf(d, 'batches', batch.id)) {
    if (e.date > day) continue;
    if (ADD.includes(e.type)) n += e.count || 0;
    if (REMOVE.includes(e.type)) n -= e.count || 0;
  }
  for (const s of d.rows.sales || []) if (s.batch_id === batch.id && s.date <= day) n -= s.quantity_heads || 0;
  for (const m of partsMovedOut(d, batch.id)) if (m.date <= day) n -= m.heads;
  return Math.max(0, n);
}

// A weighing that shows a growth problem is above this gap with the expected weight (%).
export const GROWTH_GAP = 15;
// A growing batch or animal should be weighed at least this often (days).
export const WEIGH_EVERY_DAYS = 14;

// The day a batch or an animal started on this farm: arrival, birth, or when a bought
// animal was recorded.
function onFarmSince(target, row) {
  if (target === 'batches') return row.arrival_date || null;
  if (row.origin === 'born_here' && row.birth_date) return row.birth_date;
  return row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : row.birth_date || null;
}

// Growth on `day`: the latest weighing (the manager's or the owner's control weighing),
// how far it is from the expected weight, and whether a weighing is due. Only for a
// batch or an animal in a growing stage (its end weight is above its start weight).
// { kind: 'growth_low' | 'weighing_due', ... } or null.
export function growthCheck(d, target, row, day) {
  const age = ageOn(target, row, day);
  if (age === null) return null;
  const stage = rationsOf(d, row.species_id).find((r) => r.day_from <= age && age <= r.day_to);
  if (!stage || stage.weight_start_kg == null || stage.weight_end_kg == null || !(stage.weight_end_kg > stage.weight_start_kg)) return null;
  const field = target === 'batches' ? 'batch_id' : 'animal_id';
  const weighings = [
    ...eventsOf(d, target, row.id).filter((e) => e.type === 'weighing' && e.average_weight_kg && e.date <= day).map((e) => ({ date: e.date, weight: e.average_weight_kg, by: 'manager', event: e })),
    ...(d.rows.control_weighings || []).filter((c) => c[field] === row.id && c.date <= day).map((c) => ({ date: c.date, weight: c.average_weight_kg, by: 'owner' })),
  ].sort((a, b) => b.date.localeCompare(a.date) || (a.by === 'owner' ? -1 : 1));
  const last = weighings[0] || null;
  if (last && daysBetween(last.date, day) <= WEIGHING_RECENT_DAYS) {
    const expected = expectedWeight(d, row.species_id, ageOn(target, row, last.date));
    const gap = expected ? Math.round(((last.weight - expected) / expected) * 100) : null;
    if (gap !== null && gap < -GROWTH_GAP) return { kind: 'growth_low', date: last.date, weight: last.weight, expected, gap, by: last.by, event: last.event || null };
  }
  const since = onFarmSince(target, row);
  const from = last ? last.date : since;
  if (from && daysBetween(from, day) > WEIGH_EVERY_DAYS) return { kind: 'weighing_due', date: day, last: last?.date || null };
  return null;
}
// A weighing older than this no longer says how the animals grow now (days).
const WEIGHING_RECENT_DAYS = 28;

// ---------- health plan ----------

// The next care of each line of the health plan: done earlier (and when), due, overdue
// or soon. A care due before a batch arrived, or before a bought animal was recorded,
// counts as done before.
export function careDue(d, target, row, day, soonDays = 7) {
  const age = ageOn(target, row, day);
  if (age === null) return [];
  const start = birthDay(target, row);
  const arrivedAt = target === 'batches' ? row.age_at_arrival_days || 0 : 0;
  const since = target === 'animals' && row.origin !== 'born_here' && row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : null;
  const events = eventsOf(d, target, row.id);
  const out = [];
  for (const plan of d.rows.health_plan.filter((p) => p.species_id === row.species_id)) {
    const done = events.filter((e) => e.health_plan_id === plan.id).sort((a, b) => b.date.localeCompare(a.date))[0];
    let due;
    if (done) {
      if (!plan.repeat_every_days) continue;
      due = addDays(done.date, plan.repeat_every_days);
    } else {
      if (plan.age_days < arrivedAt) continue;
      due = addDays(start, plan.age_days);
      // An animal bought or recorded when already grown: care that fell before it was
      // recorded was done elsewhere (or no longer applies); a repeated care comes back
      // at its next date after that.
      if (since && due < since) {
        if (!plan.repeat_every_days) continue;
        due = addDays(due, Math.ceil(daysBetween(due, since) / plan.repeat_every_days) * plan.repeat_every_days);
      }
    }
    const left = daysBetween(day, due);
    if (left > soonDays) continue;
    out.push({ plan, due, state: left < 0 ? 'overdue' : 'soon', lastDone: done?.date || null });
  }
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

// When a care of the health plan, recorded by `event`, was due: after the same care
// done before it (plus its repeat), otherwise at the plan's age (as careDue). Null when
// it was not due (an extra dose, a care that fell before the batch arrived).
export function careDueFor(d, target, row, event) {
  const plan = d.byId.health_plan?.get(event.health_plan_id);
  if (!plan) return null;
  const before = eventsOf(d, target, row.id)
    .filter((e) => e.id !== event.id && e.health_plan_id === plan.id && e.date < event.date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (before) return plan.repeat_every_days ? addDays(before.date, plan.repeat_every_days) : null;
  const arrivedAt = target === 'batches' ? row.age_at_arrival_days || 0 : 0;
  if (plan.age_days < arrivedAt) return null;
  const start = birthDay(target, row);
  if (!start) return null;
  let due = addDays(start, plan.age_days);
  const since = target === 'animals' && row.origin !== 'born_here' && row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : null;
  if (since && due < since) {
    if (!plan.repeat_every_days) return null;
    due = addDays(due, Math.ceil(daysBetween(due, since) / plan.repeat_every_days) * plan.repeat_every_days);
  }
  return due;
}

// A care is "done late" when it was recorded more than this many days after its date.
export const CARE_LATE_DAYS = 3;

// Cares of the health plan done late between `from` and `to`, on a farm:
// [{ target, row, event, plan, due, late (days) }].
export function caresDoneLate(d, farmId, from, to) {
  const out = [];
  for (const e of d.rows.livestock_events) {
    if (e.farm_id !== farmId || !e.health_plan_id || e.date < from || e.date > to) continue;
    const target = e.batch_id ? 'batches' : 'animals';
    const row = d.byId[target]?.get(e.batch_id || e.animal_id);
    if (!row) continue;
    const due = careDueFor(d, target, row, e);
    if (!due) continue;
    const late = daysBetween(due, e.date);
    if (late > CARE_LATE_DAYS) out.push({ target, row, event: e, plan: d.byId.health_plan.get(e.health_plan_id), due, late });
  }
  return out.sort((a, b) => b.event.date.localeCompare(a.event.date));
}

// Vaccines and deworming done without a photo of the product (the manager takes one;
// the server keeps a care without it and the owner sees it).
export const CARE_PHOTO_TYPES = ['vaccine', 'deworming'];
// Deaths declared without a photo of the dead animals (the manager must take one).
export function deathsWithoutPhoto(d, farmId, from, to) {
  const withPhoto = new Set((d.rows.attachments || []).filter((a) => a.parent_table === 'livestock_events').map((a) => a.parent_id));
  return d.rows.livestock_events
    .filter((e) => e.farm_id === farmId && e.type === 'death' && e.date >= from && e.date <= to && !withPhoto.has(e.id))
    .sort((a, b) => b.date.localeCompare(a.date));
}
export function caresWithoutPhoto(d, farmId, from, to) {
  const withPhoto = new Set((d.rows.attachments || []).filter((a) => a.parent_table === 'livestock_events').map((a) => a.parent_id));
  return d.rows.livestock_events
    .filter((e) => e.farm_id === farmId && CARE_PHOTO_TYPES.includes(e.type) && e.date >= from && e.date <= to && !withPhoto.has(e.id))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// ---------- weight read on the photo of the scale ----------

// The manager photographs each animal weighed on the scale; the server reads the weight
// on each photo (src/scale.js: read_status, read_kg, owner's eyes only). The weight
// typed is the average of the photos read, give or take this much (%): an animal alone
// is weighed once, a batch's sample varies more. Within SCALE_SLACK_KG (50 g) it is the scale.
export const SCALE_GAP = { animals: 5, batches: 10 };
export const SCALE_SLACK_KG = 0.05;
// The server tries a photo this many times before giving up (src/scale.js).
export const SCALE_MAX_TRIES = 3;

export const scalePhotosOf = (d, eventId) =>
  (d.rows.attachments || []).filter((a) => a.parent_table === 'livestock_events' && a.parent_id === eventId && a.kind === 'scale');

// Was this row recorded by the farm's manager (who must prove what he records)? Without
// the members list, assume so.
export function byManager(d, e) {
  const members = d.rows.farm_members;
  if (!members?.length) return true;
  return members.some((m) => m.farm_id === e.farm_id && m.user_id === e.created_by && m.role === 'manager');
}

// One weighing against its photos: { state, photos, read, readKg, gap (%), alert }.
// state: 'no_photo', 'pending' (not read yet), 'unreadable', 'ok' or 'gap'.
export function scaleCheck(d, e) {
  const photos = scalePhotosOf(d, e.id);
  const base = { photos: photos.length, read: 0, readKg: null, gap: null, alert: false };
  if (!photos.length) return { ...base, state: 'no_photo', alert: byManager(d, e) };
  const read = photos.filter((a) => a.read_status === 'ok' && a.read_kg > 0);
  if (!read.length) {
    const waiting = photos.some((a) => !a.read_status || (a.read_status === 'failed' && (a.read_tries || 0) < SCALE_MAX_TRIES));
    return { ...base, state: waiting ? 'pending' : 'unreadable', alert: !waiting };
  }
  const readKg = Math.round((read.reduce((n, a) => n + a.read_kg, 0) / read.length) * 1000) / 1000;
  const typed = e.average_weight_kg || 0;
  const gap = Math.round(((typed - readKg) / readKg) * 100);
  const tolerance = Math.max((readKg * SCALE_GAP[e.batch_id ? 'batches' : 'animals']) / 100, SCALE_SLACK_KG);
  const alert = Math.abs(typed - readKg) > tolerance;
  return { ...base, read: read.length, readKg, gap, alert, state: alert ? 'gap' : 'ok' };
}

// The weighings of a farm between `from` and `to` that need the owner's eye:
// [{ code: 'scale_gap' | 'scale_unreadable' | 'weighing_no_photo', date, event, target, row, check }].
export function scaleChecks(d, farmId, from, to) {
  const out = [];
  for (const e of d.rows.livestock_events) {
    if (e.farm_id !== farmId || e.type !== 'weighing' || e.date < from || e.date > to) continue;
    const check = scaleCheck(d, e);
    if (!check.alert) continue;
    const target = e.batch_id ? 'batches' : 'animals';
    const row = d.byId[target]?.get(e.batch_id || e.animal_id);
    if (!row) continue;
    const code = { gap: 'scale_gap', unreadable: 'scale_unreadable', no_photo: 'weighing_no_photo' }[check.state];
    out.push({ code, date: e.date, event: e, target, row, check });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// The latest "do not sell before" date still to come on `day`, if any (from the cares
// given up to that day). `col`: 'egg_withdrawal_until' for the eggs of a batch.
export function withdrawalUntil(d, target, row, day, col = 'withdrawal_until') {
  const dates = eventsOf(d, target, row.id)
    .filter((e) => !e.date || e.date <= day)
    .map((e) => e[col])
    .filter((x) => x && x >= day);
  return dates.sort().pop() || null;
}
export const eggWithdrawalUntil = (d, batch, day) => withdrawalUntil(d, 'batches', batch, day, 'egg_withdrawal_until');
// The "do not sell before" dates of a care given on `date` with `item`, from the
// product's withdrawal periods (days): { meat, eggs }, each null when it has none.
// Nothing is sold up to that date included (withdrawalUntil), so one day to spare.
export function withdrawalDates(item, date) {
  const end = (days) => (days > 0 && date ? addDays(date, days) : null);
  return { meat: end(item?.withdrawal_days), eggs: end(item?.egg_withdrawal_days) };
}

// Abnormal mortality in a batch: one day with at least DEATH_SPIKE of its heads dead
// (counted at the start of that day), or DEATH_WEEK over the last 7 days; never below
// DEATH_MIN dead, so a few chicks don't raise an alarm. Returns the worst day too.
export const DEATH_SPIKE = 0.01;
export const DEATH_WEEK = 0.03;
export const DEATH_MIN = 3;
export function mortalityCheck(d, batch, day) {
  const from = addDays(day, -7);
  const byDay = new Map();
  for (const e of eventsOf(d, 'batches', batch.id)) if (e.type === 'death' && e.date > from && e.date <= day) byDay.set(e.date, (byDay.get(e.date) || 0) + (e.count || 0));
  if (!byDay.size) return null;
  let spike = null;
  for (const [date, n] of [...byDay].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))) {
    const before = headcountOn(d, batch, addDays(date, -1));
    if (n >= DEATH_MIN && before > 0 && n / before >= DEATH_SPIKE) {
      spike = { date, n, pct: Math.round((n / before) * 1000) / 10 };
      break;
    }
  }
  const week = [...byDay.values()].reduce((a, b) => a + b, 0);
  const start = headcountOn(d, batch, from);
  const weekHigh = week >= DEATH_MIN && start > 0 && week / start >= DEATH_WEEK;
  return { week, weekPct: start > 0 ? Math.round((week / start) * 1000) / 10 : null, spike, abnormal: !!spike || weekHigh };
}

export function deathsSince(d, target, row, day, days = 7) {
  const from = addDays(day, -days);
  return eventsOf(d, target, row.id)
    .filter((e) => e.type === 'death' && e.date > from)
    .reduce((n, e) => n + (e.count || 1), 0);
}

// ---------- births and breeding ----------

// Young born from `mother` (registered as animals) against the births recorded on her.
// A birth not registered after 7 days is late.
export function birthsToRegister(d, mother, day) {
  const births = eventsOf(d, 'animals', mother.id).filter((e) => e.type === 'birth');
  if (!births.length) return null;
  const born = births.reduce((n, e) => n + (e.count || 0), 0);
  const registered = d.rows.animals.filter((a) => a.mother_id === mother.id).length;
  const missing = born - registered;
  if (missing <= 0) return null;
  const last = births.sort((a, b) => b.date.localeCompare(a.date))[0];
  return { missing, date: last.date, late: daysBetween(last.date, day) > 7 };
}

// The name of an outside father, written the same way whatever the spelling
// ("Bouc du vendeur" = "bouc  du vendeur" = "BOUC DU VENDEUR").
export const outsideFatherKey = (name) =>
  String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Parents and grandparents of an animal (ids). An outside father counts as a parent
// shared by every young of the same species that names him.
function parents(d, a) {
  const outside = outsideFatherKey(a?.outside_father);
  return [a?.mother_id, a?.father_id || (outside ? `outside:${a.species_id}:${outside}` : null)].filter(Boolean);
}

// Outside fathers already named on a farm, for the suggestions under the field.
export const outsideFathers = (d, farmId, speciesId = null) => [
  ...new Set(d.rows.animals.filter((a) => a.farm_id === farmId && a.outside_father && (!speciesId || a.species_id === speciesId)).map((a) => a.outside_father.trim())),
].sort((a, b) => a.localeCompare(b));
function grandparents(d, a) {
  return parents(d, a).flatMap((id) => parents(d, d.byId.animals.get(id)));
}

// "Check a couple": null when the pair may breed, otherwise why not. Refused when the
// sexes are wrong, the species differ, one is the parent or grandparent of the other,
// or they share a parent or a grandparent (an uncle and his niece included).
export function familyProblem(d, female, male) {
  if (!female || !male) return { code: 'unknown_animal' };
  if (female.sex !== 'female' || male.sex !== 'male') return { code: 'wrong_sex' };
  if (female.species_id !== male.species_id) return { code: 'other_species' };
  const fp = parents(d, female);
  const mp = parents(d, male);
  if (fp.includes(male.id) || mp.includes(female.id)) return { code: 'parent_child' };
  const fg = grandparents(d, female);
  const mg = grandparents(d, male);
  if (fg.includes(male.id) || mg.includes(female.id)) return { code: 'grandparent' };
  if (fp.some((p) => mp.includes(p))) return { code: 'same_parent' };
  // A shared grandparent, or an uncle and his niece (one's parent is the other's grandparent).
  const fa = [...fp, ...fg];
  if ([...mp, ...mg].some((x) => fa.includes(x))) return { code: 'same_grandparent' };
  return null;
}

// Expected birth date of a mating, and whether the birth was recorded since.
export function matingState(d, mating) {
  const female = d.byId.animals.get(mating.female_id);
  const species = female && d.byId.species.get(female.species_id);
  const expected = species?.gestation_days ? addDays(mating.date, species.gestation_days) : null;
  const born = d.rows.livestock_events.some((e) => e.animal_id === mating.female_id && e.type === 'birth' && e.date >= mating.date);
  return { expected, born };
}

// A brood (eggs set to hatch): its expected hatch (set date + the species' incubation),
// the hatch rate once hatched, and whether the hatch is late (BROOD_LATE days past the
// expected day with nothing recorded).
export const BROOD_LATE = 3;
export function broodState(d, brood, day) {
  const species = d.byId.species.get(brood.species_id);
  const expected = species?.gestation_days ? addDays(brood.set_date, species.gestation_days) : null;
  const hatched = brood.hatch_date != null && brood.chicks_hatched != null;
  const rate = hatched && brood.eggs_set ? Math.round((brood.chicks_hatched / brood.eggs_set) * 100) : null;
  const daysLeft = expected && !hatched ? daysBetween(day, expected) : null;
  return { expected, hatched, rate, daysLeft, late: daysLeft !== null && daysLeft < -BROOD_LATE };
}
// The broods of a batch (eggs from it), newest first.
export const broodsOf = (d, batchId) => (d.rows.broods || []).filter((b) => b.batch_id === batchId).sort((a, b) => b.set_date.localeCompare(a.set_date) || (b.created_at || 0) - (a.created_at || 0));

// The father of a mother's young: the male of her latest mating before the birth.
export function likelyFather(d, motherId, birthDate) {
  const m = d.rows.matings
    .filter((x) => x.female_id === motherId && x.date <= birthDate)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return m ? m.male_id : null;
}

// The line colour of an animal: a breeding male's own collar, otherwise his father's.
export function lineColour(d, animal) {
  if (!animal) return null;
  if (animal.line_colour_id) return animal.line_colour_id;
  return d.byId.animals.get(animal.father_id)?.line_colour_id || null;
}

// The species letter for tags ("P" for pigs), from the species or its name.
export function speciesLetter(species) {
  const l = (species?.collar_letter || '').trim().toUpperCase();
  if (l) return l;
  const first = (species?.name || 'A').normalize('NFD').replace(/[^A-Za-z]/g, '').charAt(0).toUpperCase();
  return first || 'A';
}

// The next free tag for a species and a birth year: "P26-07", "P26-08"…
export function nextTag(d, farmId, species, year, skip = []) {
  const prefix = `${speciesLetter(species)}${String(year).slice(-2)}-`;
  const used = d.rows.animals
    .filter((a) => a.farm_id === farmId)
    .map((a) => a.tag)
    .concat(skip)
    .filter((tg) => tg?.startsWith(prefix))
    .map((tg) => parseInt(tg.slice(prefix.length), 10))
    .filter(Number.isFinite);
  const n = (used.length ? Math.max(...used) : 0) + 1;
  return `${prefix}${String(n).padStart(2, '0')}`;
}

// ---------- eggs ----------

export const EGGS_PER_TRAY = 30;
// A laying rate this many points under the week before is a drop worth an alert.
export const LAYING_DROP = 10;

export function eggStats(d, batch, heads, collection) {
  const good = collection.eggs_collected - (collection.eggs_broken || 0);
  return { good, trays: Math.floor(good / EGGS_PER_TRAY), rate: heads > 0 ? Math.round((good / heads) * 100) / 100 : null };
}

// The laying rate of a batch from `from` to `to`: good eggs per hen, on the days with a
// collection (several collections on one day add up, the hens count once).
export function layingRate(d, batch, from, to) {
  const perDay = new Map();
  for (const c of d.rows.egg_collections || []) {
    if (c.batch_id !== batch.id || c.date < from || c.date > to) continue;
    perDay.set(c.date, (perDay.get(c.date) || 0) + c.eggs_collected - (c.eggs_broken || 0));
  }
  let eggs = 0;
  let hens = 0;
  for (const [date, good] of perDay) {
    const h = headcountOn(d, batch, date);
    if (!h) continue;
    eggs += good;
    hens += h;
  }
  return hens ? { rate: eggs / hens, eggs, days: perDay.size } : null;
}

// The laying of a batch over the 7 days ending on `day`, against the farm's alert
// threshold and the week before: { pct, before, low, drop }, or null with no collection.
export function layingCheck(d, farm, batch, day) {
  const now = layingRate(d, batch, addDays(day, -6), day);
  if (!now) return null;
  const prev = layingRate(d, batch, addDays(day, -13), addDays(day, -7));
  const pct = Math.round(now.rate * 100);
  const before = prev ? Math.round(prev.rate * 100) : null;
  const low = farm.laying_alert_threshold != null && now.rate < farm.laying_alert_threshold;
  const drop = before !== null && before - pct >= LAYING_DROP;
  // A slow slide (a few eggs set aside every week) never drops 10 points in one week:
  // the best of the 4 weeks before is compared too.
  let best = null;
  for (let w = 1; w <= 4; w++) {
    const r = layingRate(d, batch, addDays(day, -6 - 7 * w), addDays(day, -7 * w));
    if (r && (best === null || r.rate > best)) best = r.rate;
  }
  best = best === null ? null : Math.round(best * 100);
  const slide = !drop && best !== null && best - pct >= LAYING_DROP;
  return { pct, before, low, drop, best, slide };
}

// Broken eggs over the 7 days ending on `day`: above BROKEN_RATE of the eggs collected
// (and at least BROKEN_MIN_EGGS collected, so a few eggs say nothing) is an alert, since
// an egg declared broken leaves the stock with no other trace.
export const BROKEN_RATE = 0.03;
const BROKEN_MIN_EGGS = 100;
export function brokenCheck(d, batch, day) {
  const from = addDays(day, -6);
  let collected = 0;
  let broken = 0;
  for (const c of d.rows.egg_collections || []) {
    if (c.batch_id !== batch.id || c.date < from || c.date > day) continue;
    collected += c.eggs_collected || 0;
    broken += c.eggs_broken || 0;
  }
  if (collected < BROKEN_MIN_EGGS) return null;
  const rate = broken / collected;
  return { collected, broken, pct: Math.round(rate * 1000) / 10, alert: rate > BROKEN_RATE };
}
// More broken eggs than this in one collection: the manager photographs them.
export const BROKEN_PHOTO_FROM = 10;
export const brokenNeedsPhoto = (c) => (c.eggs_broken || 0) > BROKEN_PHOTO_FROM;

// ---------- head counts ----------

// A head count of a batch (an event "headcount", by the owner or the manager) against
// the heads computed for that day. A gap of more than HEAD_GAP of the heads (at least
// one head) is an alert: animals gone with no death, sale or move recorded.
export const HEAD_GAP = 0.01;
// A batch should be counted at least this often (days).
export const HEADCOUNT_EVERY_DAYS = 30;
export function headcountGap(d, batch, e) {
  const expected = headcountOn(d, batch, e.date);
  const gap = (e.count || 0) - expected;
  return { expected, counted: e.count || 0, gap, alert: Math.abs(gap) >= Math.max(1, Math.round(expected * HEAD_GAP)) };
}
// The last head count of a batch, or null.
export const lastHeadcount = (d, batch) =>
  eventsOf(d, 'batches', batch.id)
    .filter((e) => e.type === 'headcount')
    .sort((a, b) => b.date.localeCompare(a.date))[0] || null;

// ---------- entries to check ----------

// The day an animal came to the farm, when the record says it: its birth for one born
// here, its purchase date for one bought. Null when unknown.
const arrivedOn = (a) => (a.origin === 'born_here' ? a.birth_date || null : a.origin === 'bought' ? a.purchase_date || null : null);

// Animal records that look wrong and skew the alerts or the margins, for the owner:
// - origin_mother: bought or a gift, but its mother is on the farm and it was born
//   after she arrived (so born here; a bought animal's earlier care counts as done);
// - twins_origin: young of the same mother born the same day, with different origins;
// - no_birth_date: no birth date, so no care of the health plan can be planned;
// - no_purchase: bought with no price or no purchase date (the margins miss it);
// - before_mother: born here before its mother arrived on the farm;
// - mother_young: its mother was too young (or not born) when it was born.
// Returns [{ kind, animal, ... }] for the animals present on the farm, sorted by tag.
export function entryChecks(d, farmId) {
  const animals = d.rows.animals.filter((a) => a.farm_id === farmId && isPresent(d, a)).sort((a, b) => a.tag.localeCompare(b.tag));
  const out = [];
  const flagged = new Set();
  for (const a of animals) {
    const mother = a.mother_id ? d.byId.animals.get(a.mother_id) : null;
    const motherIn = mother && mother.farm_id === farmId ? arrivedOn(mother) : null;
    if (mother && mother.farm_id === farmId && a.origin !== 'born_here' && !(a.birth_date && motherIn && a.birth_date < motherIn)) {
      out.push({ kind: 'origin_mother', animal: a, mother });
      flagged.add(a.id);
    }
    if (!a.birth_date) out.push({ kind: 'no_birth_date', animal: a });
    if (a.origin === 'bought' && (!a.purchase_cost || !a.purchase_date)) out.push({ kind: 'no_purchase', animal: a });
    if (mother && a.birth_date) {
      if (a.origin === 'born_here' && motherIn && a.birth_date < motherIn) out.push({ kind: 'before_mother', animal: a, mother, date: motherIn });
      const sp = d.byId.species?.get(a.species_id);
      const min = Math.max(sp?.breeding_age_days || 0, sp?.gestation_days || 0);
      const age = mother.birth_date ? daysBetween(mother.birth_date, a.birth_date) : null;
      if (age !== null && age < min) out.push({ kind: 'mother_young', animal: a, mother, age });
    }
  }
  // Twins with different origins, once per litter, unless already flagged above.
  const litters = new Map();
  for (const a of animals.filter((x) => x.mother_id && x.birth_date)) {
    const k = `${a.mother_id}|${a.birth_date}`;
    litters.set(k, [...(litters.get(k) || []), a]);
  }
  for (const young of litters.values()) {
    if (new Set(young.map((a) => a.origin)).size < 2 || young.some((a) => flagged.has(a.id))) continue;
    const odd = young.find((a) => a.origin !== 'born_here') || young[0];
    out.push({ kind: 'twins_origin', animal: odd, others: young.filter((a) => a !== odd) });
  }
  return out;
}
