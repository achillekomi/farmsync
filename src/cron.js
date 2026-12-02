// Scheduled jobs, Sunday 19:00 Africa/Lome (UTC+0):
// - the weekly report of each farm (shared/report.js, the same text as the owner's
//   preview on the phone), kept in R2 under reports/<farm>/<date>.txt and e-mailed to
//   the farm's report recipients from the farm's own address (src/mail.js,
//   Cloudflare Email Service);
// - a backup of every table to R2 under backup/<date>/<table>.json (it replaces the
//   Apps Script backup of the spreadsheet).

import { TABLES } from '../shared/tables.js';
import { weeklyReport } from '../shared/report.js';
import { DICTS } from '../public/js/i18n.js';
import { sendReport } from './mail.js';
import { json, fail, readJson } from './http.js';
import { isId } from '../shared/validate.js';

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// Monday (YYYY-MM-DD) of the week containing `now`, in Africa/Lome (UTC+0).
export function weekStart(now) {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

// The translator of a language; French fills what is missing (Ewe is written by the farm).
export function translator(lang) {
  const dict = DICTS[lang] || DICTS.fr;
  return (key, vars) => (dict[key] || DICTS.fr[key] || key).replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] !== undefined ? vars[k] : `{${k}}`));
}

// Every live row of a farm, in the shape the shared calculations expect.
export async function farmData(env, farmId) {
  const rows = {};
  const byId = {};
  for (const [table, def] of Object.entries(TABLES)) {
    if (def.scope !== 'farm_id' || def.serverManaged) continue;
    const { results } = await env.DB.prepare(`SELECT * FROM ${table} WHERE farm_id = ? AND deleted = 0`).bind(farmId).all();
    rows[table] = results;
    byId[table] = new Map(results.map((r) => [r.id, r]));
  }
  return { rows, byId };
}

export async function buildWeeklyReport(env, farm, now) {
  const day = iso(now);
  const d = await farmData(env, farm.id);
  const report = weeklyReport(d, farm, day, translator(farm.default_language));
  return { farm_id: farm.id, farm: farm.name, week: weekStart(now), day, alerts: report.alerts.length, entries: report.entries, text: report.text };
}

export async function weeklyReports(env, now = Date.now()) {
  const { results: farms } = await env.DB.prepare('SELECT * FROM farms WHERE deleted = 0 AND is_template = 0 ORDER BY name').all();
  const reports = [];
  for (const farm of farms) {
    // One farm failing must not stop the others.
    try {
      const report = await buildWeeklyReport(env, farm, now);
      await env.FILES.put(`reports/${farm.id}/${report.day}.txt`, report.text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
      const mail = await sendReport(env, farm, report.text);
      report.sent = mail.sent;
      report.mail = mail;
      reports.push(report);
      console.log('weekly report', report.farm_id, report.day, mail.sent ? 'sent' : `not sent (${mail.code} ${mail.detail || ''})`);
    } catch (err) {
      console.error('weekly report failed', farm.id, err);
    }
  }
  return reports;
}

// A copy of every table (deleted rows included, so history survives) as JSON in R2.
// Rows are read 2,000 at a time by id, so a big table never fills the memory at once.
export async function weeklyBackup(env, now = Date.now()) {
  const day = iso(now);
  const tables = ['users', 'counters', ...Object.keys(TABLES)];
  const done = {};
  for (const table of tables) {
    const all = [];
    let after = '';
    for (;;) {
      const key = table === 'counters' ? 'name' : 'id';
      const { results } = await env.DB.prepare(`SELECT * FROM ${table} WHERE ${key} > ? ORDER BY ${key} LIMIT 2000`).bind(after).all();
      all.push(...results);
      if (results.length < 2000) break;
      const last = results[results.length - 1];
      after = last[key];
    }
    await env.FILES.put(`backup/${day}/${table}.json`, JSON.stringify(all), { httpMetadata: { contentType: 'application/json' } });
    done[table] = all.length;
  }
  return { day, tables: done };
}

// Old backups: keep one a week for a year.
export async function pruneBackups(env, now = Date.now(), keepDays = 366) {
  const limit = iso(now - keepDays * DAY);
  let cursor;
  let removed = 0;
  do {
    const list = await env.FILES.list({ prefix: 'backup/', cursor });
    const old = list.objects.filter((o) => o.key.slice(7, 17) < limit).map((o) => o.key);
    if (old.length) await env.FILES.delete(old);
    removed += old.length;
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
  return removed;
}

export async function sundayJobs(env, now = Date.now()) {
  const reports = await weeklyReports(env, now);
  try {
    await weeklyBackup(env, now);
    await pruneBackups(env, now);
  } catch (err) {
    console.error('weekly backup failed', err);
  }
  return reports;
}

// "Send a test e-mail" (owners and admins, online): this week's report as the server
// sees it now, sent at once to the farm's recipients with [Test] in the subject.
export async function reportRoutes(req, env, ctx, path, method) {
  if (path !== '/api/report/test' || method !== 'POST') return null;
  const { farm_id } = await readJson(req);
  if (!isId(farm_id) || !(ctx.isAdmin || ctx.roles.get(farm_id) === 'owner')) return fail(403, 'forbidden', 'Only the farm’s owner or an admin can send the report');
  const farm = await env.DB.prepare('SELECT * FROM farms WHERE id = ? AND deleted = 0 AND is_template = 0').bind(farm_id).first();
  if (!farm) return fail(404, 'not_found', 'Farm not found');
  const report = await buildWeeklyReport(env, farm, Date.now());
  const mail = await sendReport(env, farm, report.text, { test: true });
  if (!mail.sent) return fail(409, mail.code, `The test e-mail was not sent (${mail.detail || mail.code})`, { detail: mail.detail || '' });
  return json({ sent: true, to: mail.to });
}
