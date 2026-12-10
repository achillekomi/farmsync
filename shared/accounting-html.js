// The accounting report as HTML with its charts (inline SVG): the same page on the
// owner's phone (screen and print / PDF) and in the file the Worker attaches to the
// accountant's e-mail, which opens in any browser and prints the same way.
import { fmtMoney as formatMoney, fmtDate } from './report.js';
import { monthName } from './accounting.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => esc(formatMoney(n)).replace(/ /g, '&nbsp;');
const abbr = (month, t) => t(`acc.s${Number(month.slice(5, 7))}`);
const short = (n) => (Math.abs(n) >= 1e6 ? `${Math.round(n / 1e5) / 10} M` : Math.abs(n) >= 1e3 ? `${Math.round(n / 1e3)} k` : String(Math.round(n)));

// Income and spending of the last months, side by side, rounded at the top.
function barsChart(series, t) {
  const W = 340;
  const H = 170;
  const top = 18;
  const base = 140;
  const max = Math.max(1, ...series.flatMap((s) => [s.income, s.spending]));
  const step = (W - 20) / series.length;
  const bw = Math.min(16, step / 2 - 4);
  const y = (v) => base - ((base - top) * v) / max;
  const bar = (x, v, cls, label) => {
    const h = base - y(v);
    const r = Math.min(4, h);
    return v > 0 ? `<path class="${cls}" d="M${x},${base} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z"><title>${esc(label)}</title></path>` : '';
  };
  const marks = series
    .map((s, i) => {
      const x = 20 + i * step + step / 2 - bw - 1;
      const m = monthName(s.month, t);
      return `${bar(x, s.income, 'c-in', `${m} · ${t('acc.income')} : ${formatMoney(s.income)}`)}${bar(x + bw + 2, s.spending, 'c-out', `${m} · ${t('acc.spending')} : ${formatMoney(s.spending)}`)}
        <text x="${x + bw + 1}" y="${base + 16}" text-anchor="middle" class="c-axis">${esc(abbr(s.month, t))}</text>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(t('acc.chartMonths'))}">
    <line x1="16" x2="${W - 4}" y1="${base}" y2="${base}" class="c-base"/>
    <text x="16" y="12" class="c-axis">${esc(short(max))} F</text>
    ${marks}
  </svg>
  <div class="c-legend"><span><i class="c-in"></i>${esc(t('acc.income'))}</span><span><i class="c-out"></i>${esc(t('acc.spending'))}</span></div>`;
}

// Spending of the month by category: one bar each, longest first.
function categoryChart(list) {
  const max = Math.max(...list.map((x) => x.amount));
  return `<div class="c-hbars">${list
    .slice(0, 8)
    .map((x) => `<div class="c-hrow"><span class="c-hlabel">${esc(x.label)}</span><span class="c-htrack"><span class="c-out c-hbar" style="width:${Math.max(2, (x.amount / max) * 100).toFixed(1)}%"></span></span><span class="c-hval">${money(x.amount)}</span></div>`)
    .join('')}</div>`;
}

// Money in the accounts at the end of each month.
function cashChart(series, t) {
  const W = 340;
  const H = 130;
  const top = 22;
  const base = 104;
  const vals = series.map((s) => s.cash);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(1, ...vals);
  const step = (W - 48) / Math.max(1, series.length - 1);
  const x = (i) => 24 + i * step;
  const y = (v) => base - ((base - top) * (v - lo)) / (hi - lo || 1);
  const pts = series.map((s, i) => `${x(i)},${y(s.cash)}`).join(' ');
  const last = series[series.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(t('acc.chartCash'))}">
    <line x1="16" x2="${W - 4}" y1="${y(0)}" y2="${y(0)}" class="c-base"/>
    <polyline points="${pts}" class="c-line"/>
    ${series
      .map((s, i) => `<circle cx="${x(i)}" cy="${y(s.cash)}" r="4" class="c-dot"><title>${esc(`${monthName(s.month, t)} : ${formatMoney(s.cash)}`)}</title></circle>
      <text x="${x(i)}" y="${base + 18}" text-anchor="middle" class="c-axis">${esc(abbr(s.month, t))}</text>`)
      .join('')}
    <text x="${x(series.length - 1) + 6}" y="${y(last.cash) - 10}" text-anchor="end" class="c-val">${esc(formatMoney(last.cash))}</text>
  </svg>`;
}

// The key figures of the month, big, at the top.
function kpis(a, t) {
  const result = a.totals.income - a.totals.spending;
  const tile = (label, value, cls = '') => `<div class="acc-kpi ${cls}"><small>${esc(label)}</small><b>${money(value)}</b></div>`;
  return `<div class="acc-kpis">${tile(t('acc.income'), a.totals.income, 'in')}${tile(t('acc.spending'), a.totals.spending, 'out')}${tile(t('acc.kpiResult'), result, result < 0 ? 'neg' : 'pos')}${a.staff ? tile(t('acc.kpiStaff'), a.staff.cost) : ''}</div>`;
}

// Each site: what it cost and what it sold, on the same scale, and its result.
function siteChart(sites, t) {
  const max = Math.max(1, ...sites.flatMap((x) => [x.cost, x.sold]));
  const w = (v) => (v > 0 ? Math.max(2, (v / max) * 100).toFixed(1) : 0);
  return `<div class="c-sites">${sites
    .map((x) => `<div class="c-site" data-site-chart><div class="c-site-head"><span>${esc(x.site ? x.site.name : t('sites.loose'))}</span><b class="${x.result < 0 ? 'neg' : 'pos'}">${money(x.result)}</b></div>
      <div class="c-hrow"><span class="c-hlabel">${esc(t('acc.siteSold'))}</span><span class="c-htrack"><span class="c-in c-hbar" style="width:${w(x.sold)}%"></span></span><span class="c-hval">${money(x.sold)}</span></div>
      <div class="c-hrow"><span class="c-hlabel">${esc(t('acc.siteCost'))}</span><span class="c-htrack"><span class="c-out c-hbar" style="width:${w(x.cost)}%"></span></span><span class="c-hval">${money(x.cost)}</span></div></div>`)
    .join('')}</div>
  <p class="hint">${esc(t('acc.bySiteHint'))}</p>`;
}

// What the staff cost month by month, and its share of the month's spending.
function staffChart(a, series, t) {
  const W = 340;
  const H = 130;
  const top = 18;
  const base = 104;
  const max = Math.max(1, ...series.map((s) => s.staff || 0));
  const step = (W - 20) / series.length;
  const bw = Math.min(26, step - 10);
  const marks = series
    .map((s, i) => {
      const v = s.staff || 0;
      const h = ((base - top) * v) / max;
      const x = 20 + i * step + (step - bw) / 2;
      const r = Math.min(4, h);
      const last = i === series.length - 1;
      return `${v > 0 ? `<path class="c-staff${last ? ' now' : ''}" d="M${x},${base} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z"><title>${esc(`${monthName(s.month, t)} : ${formatMoney(v)}`)}</title></path>` : ''}
        <text x="${x + bw / 2}" y="${base + 16}" text-anchor="middle" class="c-axis">${esc(abbr(s.month, t))}</text>`;
    })
    .join('');
  const pct = a.totals.spending ? (a.staff.cost / a.totals.spending) * 100 : null;
  const share = pct === null ? null : pct > 0 && pct < 1 ? '< 1' : Math.round(pct);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(t('acc.staffMonths'))}">
    <line x1="16" x2="${W - 4}" y1="${base}" y2="${base}" class="c-base"/>
    <text x="16" y="12" class="c-axis">${esc(short(max))} F</text>
    ${marks}
  </svg>
  ${share === null ? '' : `<p class="hint">${esc(t('acc.staffShare', { n: share }))}</p>`}`;
}

// The report itself: summary, charts, tables, the operations of the month.
export function accountsHtml(a, series, t) {
  const line = (label, value, cls = '') => `<div class="acc-line ${cls}"><span>${esc(label)}</span><span>${value}</span></div>`;
  const none = `<p class="hint">${esc(t('acc.noOps'))}</p>`;
  const table = (rows) => (rows.length ? rows.map((x) => line(x.label, money(x.amount))).join('') : none);
  const j = a.journal;
  return `<div class="acc-paper">
      <div class="receipt-head"><b>${esc(a.farm)}</b><small>${esc(t('acc.title'))} · ${esc(monthName(a.month, t))}</small></div>
      ${kpis(a, t)}
      <h4>${esc(t('acc.summary'))}</h4>
      ${line(t('acc.sales'), `${money(a.totals.sales)}${a.totals.salesOnCredit ? `<small>${esc(t('acc.salesCredit', { n: formatMoney(a.totals.salesOnCredit) }))}</small>` : ''}`)}
      ${line(t('acc.repayments'), money(a.totals.repayments))}
      ${line(t('acc.income'), money(a.totals.income), 'strong')}
      ${line(t('acc.spending'), money(a.totals.spending), 'strong')}
      ${line(t('acc.result'), money(a.totals.income - a.totals.spending), 'strong')}
      ${a.margin === null ? '' : line(t('acc.margin'), money(a.margin))}
      ${a.staff ? line(t('acc.staff'), `${money(a.staff.cost)}<small>${esc(t('acc.staffDetail', { days: String(a.staff.days).replace('.', ','), paid: formatMoney(a.staff.paid), owed: formatMoney(a.staff.owed) }))}</small>`) : ''}
      <h4>${esc(t('acc.chartMonths'))}</h4>
      ${barsChart(series, t)}
      ${a.sites && a.sites.length ? `<h4>${esc(t('acc.bySite'))}</h4>${siteChart(a.sites, t)}` : ''}
      ${a.staff && series.some((s) => s.staff) ? `<h4>${esc(t('acc.staffMonths'))}</h4>${staffChart(a, series, t)}` : ''}
      <h4>${esc(t('acc.spendingBy'))}</h4>
      ${a.spending.length ? categoryChart(a.spending) : none}
      <h4>${esc(t('acc.incomeBy'))}</h4>
      ${table(a.income)}
      <h4>${esc(t('acc.chartCash'))}</h4>
      ${cashChart(series, t)}
      <h4>${esc(t('acc.accounts'))}</h4>
      ${a.accounts.map((x) => line(x.name, `${money(x.start)} → ${money(x.end)}`)).join('') || none}
      <h4>${esc(t('acc.owed'))}</h4>
      ${line(t('acc.receivables'), money(a.receivables.total), 'strong')}
      ${a.receivables.list.slice(0, 10).map((r) => line(r.name, money(r.amount), 'sub')).join('')}
      ${line(t('acc.debt'), money(a.supplierDebt), 'strong')}
      ${a.totals.internalIn || a.totals.internalOut ? `<p class="hint">${esc(t('acc.internal', { in: formatMoney(a.totals.internalIn), out: formatMoney(a.totals.internalOut) })).replace(/(\d) (\d)/g, '$1&nbsp;$2').replace(/ F\b/g, '&nbsp;F')}</p>` : ''}
      <h4>${esc(t('acc.journal', { n: a.operations.length }))}</h4>
      ${
        a.operations.length
          ? `<table class="receipt-items acc-ops"><thead><tr><th>${esc(t('acc.col.date'))}</th><th>${esc(t('acc.col.label'))}</th><th>${esc(t('acc.col.in'))}</th><th>${esc(t('acc.col.out'))}</th>${j ? `<th>${esc(t('acc.col.balance'))}</th>` : ''}</tr></thead><tbody>${
              j ? `<tr><td>${esc(fmtDate(a.from).slice(0, 5))}</td><td>${esc(t('acc.journalStart'))}</td><td></td><td></td><td><b>${money(j.start)}</b></td></tr>` : ''
            }${a.operations
              .map(
                (o) =>
                  `<tr><td>${esc(fmtDate(o.date).slice(0, 5))}</td><td>${esc(o.category)}${o.label ? `<small>${esc(o.label)}</small>` : ''}<small>${esc([o.account ? t('acc.paidBy', { account: o.account }) : '', o.credit ? t('acc.onCredit', { n: formatMoney(o.credit) }) : '', o.by].filter(Boolean).join(' · '))}</small></td><td>${o.in ? money(o.in) : ''}</td><td>${o.out ? money(o.out) : ''}</td>${j ? `<td class="${o.balance < 0 ? 'neg' : ''}">${money(o.balance)}</td>` : ''}</tr>`
              )
              .join('')}</tbody></table>${j ? `<p class="hint">${esc(t('acc.balanceHint'))}</p>` : ''}`
          : none
      }
    </div>`;
}

// A whole page for the e-mail attachment: white paper, its own styles, no script.
const PAGE_CSS = `body{font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#111;background:#fff;margin:0;padding:16px;--chart-in:#1a7f5f;--chart-out:#c47d00;--ink:#111;--ink-2:#555;--line:#bbb;--surface:#fff}
.acc-paper{max-width:720px;margin:0 auto}.receipt-head{text-align:center;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:10px}.receipt-head b{display:block;font-size:22px}.receipt-head small{color:#555}
h4{margin:18px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#555}.hint{color:#555;font-size:14px}
.acc-line{display:flex;justify-content:space-between;gap:12px;padding:3px 0}.acc-line span:last-child{text-align:right}.acc-line small{display:block;font-size:12px;color:#555}.acc-line.strong{font-weight:700}.acc-line.sub{font-size:14px;color:#555;padding-left:12px}
.receipt-items{width:100%;border-collapse:collapse;margin:10px 0;font-size:14px}.receipt-items th,.receipt-items td{padding:6px 4px;border-bottom:1px dashed #999;text-align:right;vertical-align:top}.receipt-items th:first-child,.receipt-items td:first-child,.receipt-items td:nth-child(2),.receipt-items th:nth-child(2){text-align:left}.receipt-items th{font-size:12px;color:#555}.acc-ops td small{display:block;font-size:11px;color:#555}
.chart{width:100%;max-width:520px;height:auto;display:block}.c-in{fill:#1a7f5f;background:#1a7f5f}.c-out{fill:#c47d00;background:#c47d00}.c-base{stroke:#bbb}.c-axis{fill:#555;font-size:11px}.c-val{fill:#111;font-size:12px;font-weight:600}.c-line{fill:none;stroke:#1a7f5f;stroke-width:2}.c-dot{fill:#1a7f5f;stroke:#fff;stroke-width:2}
.c-legend{display:flex;gap:16px;font-size:13px;color:#555;margin:4px 0}.c-legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
.c-hbars{display:grid;gap:6px;max-width:520px}.c-hrow{display:grid;grid-template-columns:minmax(70px,34%) 1fr auto;align-items:center;gap:8px;font-size:13px}.c-htrack{height:12px}.c-hbar{display:block;height:12px;border-radius:0 4px 4px 0}
.acc-kpis{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:4px 0 6px}.acc-kpi{border:1px solid #ddd;border-radius:10px;padding:8px 10px}.acc-kpi small{display:block;font-size:12px;color:#555}.acc-kpi b{font-size:19px;font-variant-numeric:tabular-nums}.acc-kpi.in b,.pos{color:#1a7f5f}.acc-kpi.out b{color:#c47d00}.acc-kpi.neg b,.neg{color:#b3261e}
.c-sites{display:grid;gap:12px;max-width:520px}.c-site{display:grid;gap:4px}.c-site-head{display:flex;justify-content:space-between;font-weight:600}.c-staff{fill:#8a9a93}.c-staff.now{fill:#1a7f5f}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}@media print{body{padding:0}h4,.chart,.c-hbars,.acc-line{break-inside:avoid}}`;

export function accountsPage(a, series, t) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`${a.farm} · ${t('acc.title')} · ${monthName(a.month, t)}`)}</title><style>${PAGE_CSS}</style></head><body>${accountsHtml(a, series, t)}</body></html>`;
}
