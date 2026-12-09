// Machines and equipment, shared by the phone (screens) and the Worker (the Sunday
// report). Nothing is stored but the machine and what happens to it (machine_events):
// its state, its hours, the next service, the fuel it should use and what it is still
// worth are computed here, so two phones adding rows offline never lose anything.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { addDays, daysBetween } from './livestock.js';
import { runHours, DEFAULT_FUEL_GAP } from './fieldwork.js';
import { investmentShare } from './money.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const round = (n, p = 100) => Math.round(n * p) / p;
const byTime = (a, b) => a.date.localeCompare(b.date) || (a.created_at || 0) - (b.created_at || 0);

// The state each kind of event leaves the machine in; other events leave it as it was.
const STATE_AFTER = { breakdown: 'broken', repaired: 'working', found: 'working', lost: 'missing', stolen: 'missing', sold_off: 'gone', scrapped: 'gone' };
// States in the order the list shows them.
export const MACHINE_STATES = ['broken', 'missing', 'working', 'gone'];
// The Saturday check: a machine with nothing recorded for this long is to be seen.
export const SEEN_DAYS = 7;
// A service is "soon" in its last 10 % of hours, or its last week.
const SOON_SHARE = 0.9;
const SOON_DAYS = 7;

export const machinesOf = (d, farmId) => rowsOf(d, 'machines', farmId).sort((a, b) => a.name.localeCompare(b.name));
export const eventsOf = (d, machineId) => (d.rows.machine_events || []).filter((e) => e.machine_id === machineId).sort(byTime);

// The day a machine is followed from: in use since, else the day it was added.
const startOf = (m) => m.since_date || (m.created_at ? new Date(m.created_at).toISOString().slice(0, 10) : null);

// { state: working | broken | missing | gone, since, event }: the last event that
// changed its state, or working since it was added.
export function machineState(d, m) {
  let out = { state: 'working', since: startOf(m), event: null };
  for (const e of eventsOf(d, m.id)) if (STATE_AFTER[e.type]) out = { state: STATE_AFTER[e.type], since: e.date, event: e };
  return out;
}
export const isGone = (d, m) => machineState(d, m).state === 'gone';

// Each time the machine ran: its own runs, and the pumping runs of the water (fuel_log)
// when it is the one that pumps. [{ date, hours, litres, row, table }]
export function machineRuns(d, m) {
  const out = eventsOf(d, m.id)
    .filter((e) => e.type === 'run')
    .map((e) => ({ date: e.date, hours: e.hours || 0, litres: e.litres ?? null, row: e, table: 'machine_events' }));
  if (m.pumps_water)
    for (const r of rowsOf(d, 'fuel_log', m.farm_id))
      if (r.operation === 'pumping' || r.operation === 'other_use') out.push({ date: r.date, hours: runHours(r) || 0, litres: r.litres ?? null, row: r, table: 'fuel_log' });
  return out.sort((a, b) => byTime(a.row, b.row));
}
export const hoursBetween = (d, m, from, to) => round(machineRuns(d, m).filter((r) => r.date >= from && r.date <= to).reduce((n, r) => n + r.hours, 0));
export const totalHours = (d, m) => round(machineRuns(d, m).reduce((n, r) => n + r.hours, 0));

// Where the service stands, or null when the owner set no interval: the last service,
// hours and days since, due, soon, the next date and the hours left.
export function serviceState(d, m, day) {
  if (!m.service_every_hours && !m.service_every_days) return null;
  const last = eventsOf(d, m.id).filter((e) => e.type === 'service' && e.date <= day).pop() || null;
  const from = last?.date || startOf(m) || day;
  const runs = machineRuns(d, m).filter((r) => r.date <= day).filter((r) => r.date > from || (last && r.date === from && r.table === 'machine_events' && (r.row.created_at || 0) > (last.created_at || 0)));
  const hoursSince = round(runs.reduce((n, r) => n + r.hours, 0));
  const daysSince = Math.max(0, daysBetween(from, day));
  const dueH = m.service_every_hours > 0 && hoursSince >= m.service_every_hours;
  const dueD = m.service_every_days > 0 && daysSince >= m.service_every_days;
  const due = dueH || dueD;
  const soon =
    !due && ((m.service_every_hours > 0 && hoursSince >= m.service_every_hours * SOON_SHARE) || (m.service_every_days > 0 && daysSince >= m.service_every_days - SOON_DAYS));
  return {
    last,
    from,
    hoursSince,
    daysSince,
    due,
    soon,
    nextDate: m.service_every_days > 0 ? addDays(from, m.service_every_days) : null,
    hoursLeft: m.service_every_hours > 0 ? round(m.service_every_hours - hoursSince) : null,
  };
}

// The fuel of each run against its hours x the litres per hour (the owner's setting:
// null on the manager's phone). Over: more than the farm's alert share above it.
export function fuelChecks(d, farm, m) {
  const lph = m.l_per_hour > 0 ? m.l_per_hour : null;
  if (!lph) return [];
  const ratio = farm?.fuel_gap_alert_ratio ?? DEFAULT_FUEL_GAP;
  return eventsOf(d, m.id)
    .filter((e) => e.type === 'run' && e.hours > 0 && e.litres != null)
    .map((e) => {
      const expected = round(e.hours * lph, 10);
      const over = e.litres > expected * (1 + ratio) && e.litres - expected >= 0.5;
      return { event: e, expected, declared: e.litres, over, gapPct: over ? Math.round(((e.litres - expected) / expected) * 100) : null };
    });
}

// What was paid for the machine (repairs, services, fuel of its runs), all and since
// `from`. The manager's phone gets no amount for what the owner's accounts paid.
export function machineCosts(d, m, from = null) {
  const paid = eventsOf(d, m.id).filter((e) => e.cost > 0);
  const sum = (list) => list.reduce((n, e) => n + e.cost, 0);
  const repairs = paid.filter((e) => e.type !== 'run');
  return { paid, total: sum(paid), repairs: sum(repairs), fuel: sum(paid.filter((e) => e.type === 'run')), since: from ? sum(paid.filter((e) => e.date >= from)) : null };
}

// What the machine is still worth (the owner's): its purchase in the investments spread
// over its useful life, else the value given when the app started. null: unknown.
export function machineValue(d, m, day) {
  const inv = m.investment_id ? d.byId.investments?.get(m.investment_id) : null;
  if (inv) {
    const s = investmentShare(inv, day);
    return { bought: inv.amount, date: inv.date, years: s.years, left: s.left, perMonth: s.perMonth };
  }
  if (m.opening_value != null) return { bought: null, date: null, years: null, left: m.opening_value, perMonth: null };
  return null;
}

// The last day something was recorded on the machine (an event, or a pumping run).
export function lastSeen(d, m) {
  const dates = [...eventsOf(d, m.id).map((e) => e.date), ...machineRuns(d, m).map((r) => r.date)];
  return dates.sort().pop() || null;
}

// Machines of the farm to look at on Saturday: still on the farm (not sold, scrapped,
// lost or stolen) with nothing recorded for SEEN_DAYS. Buildings are left out.
export function machinesToSee(d, farmId, day) {
  const since = addDays(day, -(SEEN_DAYS - 1));
  return machinesOf(d, farmId).filter((m) => {
    if (m.kind === 'building') return false;
    const st = machineState(d, m).state;
    if (st === 'gone' || st === 'missing') return false;
    const seen = lastSeen(d, m);
    return !seen || seen < since;
  });
}

// What the owner should know: broken (and since when), lost or stolen, a service due,
// too much fuel on a run in the last week. [{ kind, machine, ... }]
export function machineAlerts(d, farm, day) {
  const out = [];
  const week = addDays(day, -6);
  for (const m of machinesOf(d, farm.id)) {
    const st = machineState(d, m);
    if (st.state === 'gone') continue;
    if (st.state === 'broken') out.push({ kind: 'broken', machine: m, since: st.since, days: Math.max(0, daysBetween(st.since, day)) });
    if (st.state === 'missing') out.push({ kind: st.event.type, machine: m, since: st.since, recent: st.since >= week });
    if (st.state === 'missing') continue;
    const sv = serviceState(d, m, day);
    if (sv?.due) out.push({ kind: 'service', machine: m, service: sv });
    for (const f of fuelChecks(d, farm, m)) if (f.over && f.event.date >= week) out.push({ kind: 'fuel', machine: m, check: f });
  }
  return out;
}

// Counts for a line on Today: broken, missing, service due or soon.
export function machineSummary(d, farmId, day) {
  const out = { total: 0, broken: 0, missing: 0, service: 0 };
  for (const m of machinesOf(d, farmId)) {
    const st = machineState(d, m).state;
    if (st === 'gone') continue;
    out.total++;
    if (st === 'broken') out.broken++;
    if (st === 'missing') out.missing++;
    else if (serviceState(d, m, day)?.due) out.service++;
  }
  return out;
}
