// The weekly report by e-mail, through Cloudflare Email Service (the `EMAIL`
// send_email binding in wrangler.toml; no API key, no outside provider).
//
// Each farm sends from its own address (farms.report_from, e.g.
// rapport@sepopo.efermes.com), with the farm's name as the sender name. The Worker
// variable REPORT_FROM is only the fallback for a farm that has none.
//
// On the Workers Free plan Cloudflare delivers only to "verified destination
// addresses" (each recipient clicks a confirmation link once, in Email Routing).
// Other recipients are refused with E_RECIPIENT_PLAN_RESTRICTED.

import { splitEmails } from '../shared/validate.js';

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The WhatsApp-style text as a simple HTML e-mail: *bold* lines, kept line breaks.
export function reportHtml(text) {
  const body = escHtml(text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  return `<!doctype html><html><body style="margin:0;padding:16px;background:#f6f5f0"><div style="max-width:560px;margin:0 auto;padding:16px;background:#fff;border-radius:8px;font:15px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1f2a1f;white-space:pre-wrap">${body}</div></body></html>`;
}

// The subject: the report's first line without the WhatsApp stars.
export const reportSubject = (text) => text.split('\n')[0].replace(/\*/g, '').trim();

// The plain reasons a report e-mail was not sent, as error codes the app translates.
function reasonOf(cfCode) {
  if (['E_RECIPIENT_PLAN_RESTRICTED', 'E_RECIPIENT_NOT_ALLOWED'].includes(cfCode)) return 'mail_recipient_unverified';
  if (['E_SENDER_NOT_VERIFIED', 'E_SENDER_DOMAIN_NOT_AVAILABLE', 'E_SENDER_DOMAIN_NOT_CONFIGURED', 'E_EMAIL_SENDING_NOT_READY'].includes(cfCode))
    return 'mail_sender_not_ready';
  return 'mail_failed';
}

// Sends an e-mail from a farm's address. Returns { sent: true, to } or { sent: false, code, detail }.
export async function sendFarmMail(env, farm, { to, cc = [], subject, text, html, attachments }) {
  const from = farm.report_from || env.REPORT_FROM || '';
  if (!to.length) return { sent: false, code: 'mail_no_recipients' };
  if (!from) return { sent: false, code: 'mail_no_sender' };
  if (!env.EMAIL) return { sent: false, code: 'mail_sender_not_ready', detail: 'no EMAIL binding' };
  const copy = cc.filter((x) => !to.includes(x));
  try {
    await env.EMAIL.send({ from: { email: from, name: farm.name || 'FarmSync' }, to, ...(copy.length ? { cc: copy } : {}), subject, text, html: html || reportHtml(text), ...(attachments ? { attachments } : {}) });
    return { sent: true, to: [...to, ...copy] };
  } catch (err) {
    console.error('farm e-mail refused', farm.id, err?.code, err?.message);
    return { sent: false, code: reasonOf(err?.code), detail: err?.code || String(err?.message || err) };
  }
}

// Sends a farm's weekly report text to its report recipients.
// `html`: the e-mail with its charts (src/report-html.js); without it, the text as HTML.
export function sendReport(env, farm, text, { test = false, html } = {}) {
  return sendFarmMail(env, farm, { to: splitEmails(farm.report_recipients || ''), subject: `${test ? '[Test] ' : ''}${reportSubject(text)}`, text, html });
}
