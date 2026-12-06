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
import { weeklyAccounts } from '../shared/accounting.js';
import { weeklyReportHtml } from './report-html.js';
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
    // The members say who recorded what (a weighing by the manager needs its photo).
    if (def.scope !== 'farm_id' || (def.serverManaged && !['farm_members', 'weather_forecasts'].includes(table))) continue;
    const { results } = await env.DB.prepare(`SELECT * FROM ${table} WHERE farm_id = ? AND deleted = 0`).bind(farmId).all();
    rows[table] = results;
    byId[table] = new Map(results.map((r) => [r.id, r]));
  }
  return { rows, byId };
}

export async function buildWeeklyReport(env, farm, now) {
  const day = iso(now);
  const d = await farmData(env, farm.id);
  const t = translator(farm.default_language);
  const report = weeklyReport(d, farm, day, t);
  // The e-mail goes to the owners only: the money part replaces the text's "Money" and
  // "Margins" parts, shown with the income statement and the charts.
  const html = weeklyReportHtml(report, weeklyAccounts(d, farm, day, t), t, { skip: [t('report.s.money'), t('report.s.margins')] });
  return { farm_id: farm.id, farm: farm.name, week: weekStart(now), day, alerts: report.alerts.length, entries: report.entries, text: report.text, html };
}

export async function weeklyReports(env, now = Date.now()) {
  const { results: farms } = await env.DB.prepare('SELECT * FROM farms WHERE deleted = 0 AND is_template = 0 ORDER BY name').all();
  const reports = [];
  for (const farm of farms) {
    // One farm failing must not stop the others.
    try {
      const report = await buildWeeklyReport(env, farm, now);
      await env.FILES.put(`reports/${farm.id}/${report.day}.txt`, report.text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
      await env.FILES.put(`reports/${farm.id}/${report.day}.html`, report.html, { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
      const mail = await sendReport(env, farm, report.text, { html: report.html });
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

// Test e-mails a farm may send: one a minute and MAIL_TEST_PER_DAY a day, so the
// button can't be used to flood the recipients or spend the account's sending quota.
// The counter lives in login_failures (the table of every rate counter), key
// mailtest:<farm>: failures = sent today, updated_at = last one sent.
const MAIL_TEST_GAP_MS = 60 * 1000;
const MAIL_TEST_PER_DAY = 10;

export async function mailTestWait(env, farmId, now, kind = 'mailtest') {
  const row = await env.DB.prepare('SELECT failures, updated_at FROM login_failures WHERE key = ?').bind(`${kind}:${farmId}`).first();
  if (!row) return 0;
  if (now - row.updated_at < MAIL_TEST_GAP_MS) return row.updated_at + MAIL_TEST_GAP_MS - now;
  if (iso(row.updated_at) === iso(now) && row.failures >= MAIL_TEST_PER_DAY) return Date.parse(`${iso(now + DAY)}T00:00:00Z`) - now;
  return 0;
}

export const mailTestSent = (env, farmId, now, kind = 'mailtest') =>
  env.DB.prepare(
    `INSERT INTO login_failures (key, failures, locked_until, next_lock_ms, updated_at) VALUES (?1, 1, 0, 0, ?2)
     ON CONFLICT (key) DO UPDATE SET failures = CASE WHEN date(updated_at / 1000, 'unixepoch') = date(?2 / 1000, 'unixepoch') THEN failures + 1 ELSE 1 END, updated_at = ?2`
  )
    .bind(`${kind}:${farmId}`, now)
    .run();

// "Send a test e-mail" (owners and admins, online): this week's report as the server
// sees it now, sent at once to the farm's recipients with [Test] in the subject.
export async function reportRoutes(req, env, ctx, path, method) {
  if (path !== '/api/report/test' || method !== 'POST') return null;
  const { farm_id } = await readJson(req);
  if (!isId(farm_id) || !['admin', 'owner'].includes(ctx.roleOn(farm_id))) return fail(403, 'forbidden', 'Only the farm’s owner or an admin can send the report');
  const farm = await env.DB.prepare('SELECT * FROM farms WHERE id = ? AND deleted = 0 AND is_template = 0').bind(farm_id).first();
  if (!farm) return fail(404, 'not_found', 'Farm not found');
  const now = Date.now();
  const wait = await mailTestWait(env, farm.id, now);
  if (wait) {
    const minutes = Math.max(1, Math.ceil(wait / 60000));
    return fail(429, 'locked', `Too many test e-mails. Try again in ${minutes} minutes.`, { retry_after_minutes: minutes });
  }
  const report = await buildWeeklyReport(env, farm, now);
  const mail = await sendReport(env, farm, report.text, { test: true, html: report.html });
  if (mail.sent) await mailTestSent(env, farm.id, now);
  if (!mail.sent) return fail(409, mail.code, `The test e-mail was not sent (${mail.detail || mail.code})`, { detail: mail.detail || '' });
  return json({ sent: true, to: mail.to });
}
