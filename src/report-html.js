// The Sunday report as an e-mail for the owners: alerts, the week's figures, the income
// statement (week, month so far, since the start), the last weeks in bars, the margin of
// each activity, the money and the debts, then the other parts of the report (livestock,
// feed, crops, water) in short.
//
// E-mail programs drop <svg>, <style> blocks and most CSS: everything here is tables
// with inline styles, and the charts are coloured <div>s whose height or width is the
// amount, so they show the same in Gmail on a phone, on a computer and in Outlook.
import { fmtNumber, fmtMoney, fmtDate } from '../shared/report.js';
import { monthName } from '../shared/accounting.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nb = (s) => esc(s).replace(/ /g, '&nbsp;');
const num = (n) => nb(fmtNumber(Math.round(n || 0)));
const money = (n) => nb(fmtMoney(n));
const signed = (n, f = money) => (n > 0 ? `+${f(n)}` : n < 0 ? `−${f(-n)}` : f(0));

const C = { green: '#2f6b3a', income: '#2f6b3a', spending: '#d98a5f', red: '#b3261e', orange: '#a8502a', grey: '#6b6f66', line: '#e8e6df', bg: '#f1efe8' };
const colorOf = (n) => (n < 0 ? C.red : C.green);

const card = (title, body) =>
  `<div style="background:#fff;margin-top:10px;border-radius:10px;padding:12px 14px"><div style="font-weight:700;font-size:15px;margin-bottom:8px">${title}</div>${body}</div>`;

// Recettes, dépenses, résultat of the week, side by side.
function tiles(tot, t) {
  const tile = (label, value, color, last) =>
    `<td width="33%" style="padding:10px 4px;text-align:center;${last ? '' : `border-right:1px solid ${C.line}`}"><div style="font-size:12px;color:${C.grey}">${esc(label)}</div><div style="font-size:17px;font-weight:700;color:${color}">${value}</div></td>`;
  return `<table width="100%" cellspacing="0" cellpadding="0" role="presentation" style="background:#fff;border-collapse:collapse"><tr>${tile(t('rm.income'), money(tot.income), C.income)}${tile(t('rm.spending'), money(tot.spending), C.orange)}${tile(t('rm.result'), signed(tot.result), colorOf(tot.result), true)}</tr></table>`;
}

// The income statement: one line per category, three periods.
function incomeStatement(a, t) {
  const r = a.result;
  if (!r.income.length && !r.spending.length) return card(`📒 ${esc(t('rm.statement'))}`, `<div style="color:${C.grey};font-size:13px">${esc(t('rm.noMoney'))}</div>`);
  const cell = (v, extra = '') => `<td align="right" style="padding:4px 0 4px 6px;white-space:nowrap;${extra}">${v}</td>`;
  const line = (x) => `<tr><td style="padding:4px 0;${x.others ? `color:${C.grey}` : ''}">${esc(x.label)}</td>${cell(x.week ? num(x.week) : '–')}${cell(x.month ? num(x.month) : '–')}${cell(num(x.total))}</tr>`;
  const head = (label, color) => `<tr><td colspan="4" style="padding:8px 0 2px;font-weight:700;color:${color};border-bottom:1px solid ${C.line}">${esc(label)}</td></tr>`;
  const total = (label, k) => `<tr style="font-weight:600"><td style="padding:4px 0">${esc(label)}</td>${['week', 'month', 'total'].map((p) => cell(num(r.totals[p][k]))).join('')}</tr>`;
  const result = ['week', 'month', 'total'].map((p) => cell(signed(r.totals[p].result, num), `color:${colorOf(r.totals[p].result)};border-top:2px solid #333`)).join('');
  const inv = r.totals.total.investments
    ? `<tr style="color:${C.grey}"><td style="padding:6px 0 2px">${esc(t('acc.investments'))}</td>${['week', 'month', 'total'].map((p) => cell(r.totals[p].investments ? `−${num(r.totals[p].investments)}` : '–', 'padding-top:6px')).join('')}</tr>
<tr style="font-weight:600"><td style="padding:4px 0">${esc(t('rm.afterInvestments'))}</td>${['week', 'month', 'total'].map((p) => cell(signed(r.totals[p].afterInvestments, num), `color:${colorOf(r.totals[p].afterInvestments)}`)).join('')}</tr>`
    : '';
  return card(
    `📒 ${esc(t('rm.statement'))}`,
    `<table width="100%" cellspacing="0" cellpadding="0" role="presentation" style="border-collapse:collapse;font-size:13px">
<tr style="color:${C.grey};font-size:12px"><td style="padding-bottom:4px">${esc(t('rm.inF'))}</td><td align="right">${esc(t('rm.week'))}</td><td align="right">${esc(monthName(a.month, t).replace(/ \d{4}$/, ''))}</td><td align="right">${esc(t('rm.sinceStart'))}</td></tr>
${head(t('rm.income'), C.green)}${r.income.map(line).join('')}${r.income.length > 1 ? total(t('rm.totalIncome'), 'income') : ''}
${head(t('rm.spending'), C.orange)}${r.spending.map(line).join('')}${r.spending.length > 1 ? total(t('rm.totalSpending'), 'spending') : ''}
<tr style="font-weight:700"><td style="padding:6px 0;border-top:2px solid #333">${esc(t('rm.result'))}</td>${result}</tr>
${inv}</table><div style="font-size:12px;color:${C.grey};margin-top:6px">${esc(t('rm.statementHint'))}</div>`
  );
}

// Income and spending of the last weeks, two bars a week.
function weeksChart(a, t) {
  const max = Math.max(...a.weeks.flatMap((w) => [w.income, w.spending]));
  if (!max) return '';
  const H = 100;
  const bar = (v, color, label) => `<div title="${esc(label)}" style="width:12px;height:${Math.max(v > 0 ? 2 : 0, Math.round((H * v) / max))}px;background:${color};border-radius:3px 3px 0 0;font-size:0;line-height:0">&nbsp;</div>`;
  const cols = a.weeks
    .map(
      (w) =>
        `<td valign="bottom" style="padding:0 4px"><table cellspacing="0" cellpadding="0" role="presentation"><tr><td valign="bottom" style="padding-right:2px">${bar(w.income, C.income, fmtMoney(w.income))}</td><td valign="bottom">${bar(w.spending, C.spending, fmtMoney(w.spending))}</td></tr></table></td>`
    )
    .join('');
  const labels = a.weeks.map((w, i) => `<td align="center" style="padding-top:3px;font-size:10px;color:${C.grey};${i === a.weeks.length - 1 ? 'font-weight:700' : ''}">${esc(fmtDate(w.from).slice(0, 5))}</td>`).join('');
  return card(
    `📊 ${esc(t('rm.weeksChart', { n: a.weeks.length }))}`,
    `<table cellspacing="0" cellpadding="0" role="presentation" style="border-collapse:collapse"><tr style="height:${H}px">${cols}</tr><tr>${labels}</tr></table>
<div style="font-size:12px;margin-top:8px"><span style="color:${C.income}">■</span> ${esc(t('rm.income'))} &nbsp; <span style="color:${C.spending}">■</span> ${esc(t('rm.spending'))} &nbsp; <span style="color:${C.grey}">${esc(t('rm.weekOf'))}</span></div>`
  );
}

// The margin of each activity since the start, in bars: green earns, red loses.
function marginsChart(a, t) {
  if (!a.margins.length) return '';
  const max = Math.max(1, ...a.margins.map((m) => Math.abs(m.margin)));
  const rows = a.margins
    .map((m) => {
      const w = Math.max(m.margin ? 2 : 0, Math.round((100 * Math.abs(m.margin)) / max));
      return `<tr><td width="34%" style="padding:4px 6px 4px 0;font-size:13px">${esc(m.name)}</td><td width="38%" style="padding:4px 0"><div style="width:${w}%;height:14px;background:${colorOf(m.margin)};border-radius:3px;font-size:0;line-height:0">&nbsp;</div></td><td align="right" style="padding:4px 0 4px 6px;font-size:13px;white-space:nowrap;color:${colorOf(m.margin)}">${signed(m.margin)}</td></tr>
<tr><td></td><td colspan="2" style="padding:0 0 4px;font-size:11px;color:${C.grey}">${esc(t('rm.marginDetail', { income: fmtMoney(m.income), costs: fmtMoney(m.costs) }))}</td></tr>`;
    })
    .join('');
  const total = a.margins.reduce((s, m) => s + m.margin, 0);
  return card(
    `📈 ${esc(t('rm.margins'))}`,
    `<table width="100%" cellspacing="0" cellpadding="0" role="presentation" style="border-collapse:collapse">${rows}
<tr><td style="padding:6px 0;font-weight:700;border-top:1px solid ${C.line}">${esc(t('rm.marginTotal'))}</td><td style="border-top:1px solid ${C.line}"></td><td align="right" style="padding:6px 0;font-weight:700;white-space:nowrap;border-top:1px solid ${C.line};color:${colorOf(total)}">${signed(total)}</td></tr></table>
<div style="font-size:12px;color:${C.grey};margin-top:4px">${esc(t('rm.marginsHint'))}</div>`
  );
}

// The money in the accounts and what is owed either way.
function moneyCard(a, t) {
  const m = a.money;
  const row = (label, value, color = '', bold = false, top = false) =>
    `<tr style="${bold ? 'font-weight:700;' : ''}"><td style="padding:4px 0;${top ? `border-top:1px solid ${C.line}` : ''}">${label}</td><td align="right" style="padding:4px 0 4px 6px;white-space:nowrap;${color ? `color:${color};` : ''}${top ? `border-top:1px solid ${C.line}` : ''}">${value}</td></tr>`;
  const credits = m.credits.list.slice(0, 5).map((c) => row(`<span style="color:${C.grey};padding-left:12px">${esc(c.name)}</span>`, `<span style="color:${C.grey}">${money(c.amount)}</span>`)).join('');
  const more = m.credits.list.length > 5 ? row(`<span style="color:${C.grey};padding-left:12px">${esc(t('rm.others', { n: m.credits.list.length - 5 }))}</span>`, '') : '';
  const body = [
    ...m.accounts.map((x) => row(esc(x.name), money(x.amount), x.amount < 0 ? C.red : '')),
    row(esc(t('rm.available')), money(m.available), m.available < 0 ? C.red : '', true, true),
    row(esc(t('rm.credits', { n: m.credits.list.length })), money(m.credits.total), C.green, false, true),
    credits,
    more,
    row(esc(t('rm.supplierDebt')), money(m.supplierDebt), m.supplierDebt ? C.orange : ''),
    row(esc(t('rm.ownerOwed')), money(m.ownerOwed), m.ownerOwed ? C.orange : ''),
    m.staff.owed ? row(esc(t('rm.staffOwed')), money(m.staff.owed), C.orange) : '',
    row(esc(t('rm.chargesLeft', { month: monthName(a.month, t).replace(/ \d{4}$/, '') })), money(m.chargesLeft), m.chargesLeft ? C.orange : ''),
  ].join('');
  return card(`🏦 ${esc(t('rm.money', { date: fmtDate(a.to).slice(0, 5) }))}`, `<table width="100%" cellspacing="0" cellpadding="0" role="presentation" style="border-collapse:collapse;font-size:13px">${body}</table>`);
}

// The Sunday report (shared/report.js weeklyReport) and its money part
// (shared/accounting.js weeklyAccounts) as one HTML e-mail.
export function weeklyReportHtml(report, a, t, { skip = [] } = {}) {
  const title = t('report.title', { farm: report.farm.name, from: fmtDate(report.from), to: fmtDate(report.to) });
  const alerts = report.alerts.length
    ? `<div style="background:#fdecea;border-left:5px solid ${C.red};padding:10px 14px;color:#8e2418;font-size:14px"><b>${esc(t('rm.toCheck', { n: report.alerts.length }))}</b>${report.alerts.map((x) => `<br>• ${esc(x.text)}`).join('')}</div>`
    : `<div style="background:#e8f3ea;border-left:5px solid ${C.green};padding:10px 14px;color:#1f4d29;font-size:14px"><b>${esc(t('report.nothingUrgent'))}</b></div>`;
  // The other parts of the report, as written in the WhatsApp text.
  const others = report.sections
    .filter((s) => !skip.includes(s.title))
    .map((s) => card(esc(s.title), `<div style="font-size:13px;line-height:1.5">${s.lines.map((l) => `• ${esc(l)}`).join('<br>')}</div>`))
    .join('');
  const foot = `<div style="font-size:12px;color:${C.grey};text-align:center;margin:14px 8px 4px">${esc(report.entries ? t('report.entries', { n: report.entries }) : t('report.noEntries'))}<br>${esc(t('rm.foot'))}</div>`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:12px 8px;background:${C.bg};font:14px/1.45 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#1f2a1f">
<div style="max-width:560px;margin:0 auto">
<div style="background:${C.green};color:#fff;border-radius:10px 10px 0 0;padding:14px 16px;font-size:18px;font-weight:700">${esc(title)}</div>
${alerts}
${tiles(a.result.totals.week, t)}
${incomeStatement(a, t)}
${weeksChart(a, t)}
${marginsChart(a, t)}
${moneyCard(a, t)}
${others}
${foot}
</div></body></html>`;
}
