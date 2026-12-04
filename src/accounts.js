// The monthly accounting report (shared/accounting.js) sent to each farm's accountant:
// - on the 1st of the month, with the evening job (WEATHER_CRON, 18:00 Africa/Lome),
//   the report of the month that just ended, for every farm with an accountant's e-mail;
// - at once when the owner presses "Envoyer au comptable" (POST /api/accounts/send),
//   one a minute and 10 a day per farm.
// The e-mail holds the summary as text, the operations as a CSV file for Excel and the
// report with its charts as an HTML file (opens in any browser, prints to PDF). The CSV
// is also kept in R2 under accounts/<farm>/<month>.csv. The farm's report recipients
// (the owners) get a copy.
import { monthlyAccounts, monthlySeries, accountsText, accountsCsv, accountsFileName, previousMonth, monthName } from '../shared/accounting.js';
import { accountsPage } from '../shared/accounting-html.js';
import { splitEmails, isId } from '../shared/validate.js';
import { farmData, translator, mailTestWait, mailTestSent } from './cron.js';
import { sendFarmMail } from './mail.js';
import { json, fail, readJson, selectIn } from './http.js';

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const base64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

// The report of a farm for a month, as the server sees it now.
export async function buildAccounts(env, farm, month) {
  const t = translator(farm.default_language);
  const d = await farmData(env, farm.id);
  const ids = new Set(Object.values(d.rows).flatMap((rows) => rows.map((r) => r.created_by)).filter(Boolean));
  const users = new Map((await selectIn(env.DB, 'SELECT id, name FROM users WHERE id IN (?)', ids)).map((u) => [u.id, u.name]));
  const a = monthlyAccounts(d, farm, month, t, (id) => users.get(id) || '');
  const series = monthlySeries(d, farm, month, t);
  return { t, a, text: accountsText(a, t), csv: accountsCsv(a, t), html: accountsPage(a, series, t) };
}

// Builds, keeps and e-mails a month's report. Returns the mail result.
export async function sendAccounts(env, farm, month) {
  const to = splitEmails(farm.accountant_emails || '');
  if (!to.length) return { sent: false, code: 'mail_no_accountant' };
  const { t, a, text, csv, html } = await buildAccounts(env, farm, month);
  const file = accountsFileName(a);
  await env.FILES.put(`accounts/${farm.id}/${month}.csv`, csv, { httpMetadata: { contentType: 'text/csv; charset=utf-8' } });
  return sendFarmMail(env, farm, {
    to,
    cc: splitEmails(farm.report_recipients || ''),
    subject: t('acc.mailTitle', { farm: farm.name, month: monthName(month, t) }).replace(/\*/g, ''),
    text,
    attachments: [
      { content: base64(csv), filename: file, type: 'text/csv', disposition: 'attachment' },
      { content: base64(html), filename: file.replace(/\.csv$/, '.html'), type: 'text/html', disposition: 'attachment' },
    ],
  });
}

// On the 1st of the month: last month's report to every farm's accountant.
export async function monthlyAccountsJob(env, now = Date.now()) {
  const day = iso(now);
  if (!day.endsWith('-01')) return [];
  const month = previousMonth(day);
  const { results: farms } = await env.DB.prepare("SELECT * FROM farms WHERE deleted = 0 AND is_template = 0 AND accountant_emails IS NOT NULL AND accountant_emails <> ''").all();
  const out = [];
  for (const farm of farms) {
    // One farm failing must not stop the others.
    try {
      const mail = await sendAccounts(env, farm, month);
      out.push({ farm_id: farm.id, month, ...mail });
      console.log('accounts', farm.id, month, mail.sent ? 'sent' : `not sent (${mail.code} ${mail.detail || ''})`);
    } catch (err) {
      console.error('accounts failed', farm.id, err);
    }
  }
  return out;
}

// "Envoyer au comptable" (owners and admins, online): a month's report sent now.
export async function accountsRoutes(req, env, ctx, path, method) {
  if (path !== '/api/accounts/send' || method !== 'POST') return null;
  const { farm_id, month } = await readJson(req);
  if (!isId(farm_id) || !['admin', 'owner'].includes(ctx.roleOn(farm_id))) return fail(403, 'forbidden', 'Only the farm’s owner or an admin can send the accounts');
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > iso(Date.now()).slice(0, 7)) return fail(400, 'invalid', 'month must be YYYY-MM, not in the future');
  const farm = await env.DB.prepare('SELECT * FROM farms WHERE id = ? AND deleted = 0 AND is_template = 0').bind(farm_id).first();
  if (!farm) return fail(404, 'not_found', 'Farm not found');
  if (!splitEmails(farm.accountant_emails || '').length) return fail(409, 'mail_no_accountant', 'This farm has no accountant e-mail');
  const now = Date.now();
  const wait = await mailTestWait(env, farm.id, now, 'accounts');
  if (wait) {
    const minutes = Math.max(1, Math.ceil(wait / 60000));
    return fail(429, 'locked', `Too many e-mails. Try again in ${minutes} minutes.`, { retry_after_minutes: minutes });
  }
  const mail = await sendAccounts(env, farm, month);
  if (mail.sent) await mailTestSent(env, farm.id, now, 'accounts');
  if (!mail.sent) return fail(409, mail.code, `The e-mail was not sent (${mail.detail || mail.code})`, { detail: mail.detail || '' });
  return json({ sent: true, to: mail.to });
}
