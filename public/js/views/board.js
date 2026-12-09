// The owner's dashboard: what to check, money, livestock, crops, water, margins per
// activity since the start, and this week's report with "Share on WhatsApp". Computed on
// the phone from local data (shared/report.js), so it works offline; the Worker e-mails
// the same report every Sunday.
import { $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { apiPost, OfflineError } from '../api.js';
import { syncNow } from '../sync.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { headcount, isActiveBatch } from '../../shared/livestock.js';
import { receivables, managerCash, supplierDebt, saleAmount } from '../../shared/money.js';
import { advancesCard } from './money.js';
import { cycleState } from '../../shared/fieldwork.js';
import { alertsOf, margins, activityName, herdSummary, batchMoney, readyToSell, weeklyReport, lossSummary, causesText } from '../../shared/report.js';
import { addDays } from '../../shared/livestock.js';
import { toolReturn } from '../../shared/roi.js';
import { waterSummary } from './water.js';
import { controlFarms } from './stock.js';
import { ui } from './animals.js';

// Keeps "50 000 F" on one line in the alert texts (escaped first).
const keep = (s) => esc(s).replace(/(\d) (?=\d{3}\b)/g, '$1&nbsp;').replace(/(\d) F\b/g, '$1&nbsp;F');

// Who sees the dashboard: the owner and the admin (margins and control data are theirs).
export const boardFarms = (d) => d.farms.filter((f) => can('owner_expenses', roleOn(f.id), 'read'));

export function boardView(d, content) {
  setChrome({ title: t('board.title'), back: true });
  const list = boardFarms(d);
  const farms = ui.farm && list.some((f) => f.id === ui.farm) ? list.filter((f) => f.id === ui.farm) : list;
  const day = today();
  const reports = new Map(farms.map((f) => [f.id, weeklyReport(d, f, day, t)]));
  content.innerHTML = farms.map((farm) => farmBoard(d, farm, day, reports.get(farm.id), farms.length > 1)).join('');
  content.onclick = null;
  $$('[data-test-mail]', content).forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.disabled) return;
        b.disabled = true;
        try {
          // The server builds the report from what it has: send pending work first.
          await syncNow().catch(() => {});
          const res = await apiPost('/api/report/test', { farm_id: b.dataset.testMail });
          toast(t('board.testSent', { to: res.to.join(', ') }));
        } catch (e) {
          toast(e instanceof OfflineError ? t('board.testOffline') : errorText(e));
        } finally {
          b.disabled = false;
        }
      })
  );
  $$('[data-copy]', content).forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await navigator.clipboard.writeText(reports.get(b.dataset.copy).text);
          toast(t('board.copied'));
        } catch {
          /* no clipboard (old phone): the text stays selectable on the screen */
        }
      })
  );
}

function farmBoard(d, farm, day, report, many) {
  const month = `${day.slice(0, 8)}01`;
  const alerts = alertsOf(d, farm, day, t);
  const credits = receivables(d, farm.id, day).reduce((n, r) => n + Math.max(0, r.credit), 0);
  const debt = supplierDebt(d, farm.id, day);
  const cash = managerCash(d, farm.id, day);
  const salesMonth = d.rows.sales.filter((s) => s.farm_id === farm.id && s.date >= month).reduce((n, s) => n + saleAmount(s), 0);
  const herd = herdSummary(d, farm.id, month, day);
  const batches = d.rows.batches.filter((b) => b.farm_id === farm.id && isActiveBatch(b)).sort((a, b) => a.code.localeCompare(b.code));
  const cycles = d.rows.crop_cycles.filter((c) => c.farm_id === farm.id && c.status === 'in_progress');
  const water = waterSummary(d, farm, day);
  const m = margins(d, farm, day).filter((a) => a.income || a.costs);
  const levelIcon = { bad: 'alert', warn: 'alert', info: 'tag' };
  return `${many ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
    <div class="group-title">${esc(t('board.toDo'))}</div>
    ${alerts.length
      ? `<div class="card rows" data-alerts>${alerts.map((a) => `<${a.href ? `a href="${esc(a.href)}"` : 'div'} class="row"><span class="label ${a.level === 'bad' ? 'late' : ''}">${icon(levelIcon[a.level])} ${keep(a.text)}</span>${a.href ? icon('chev') : ''}</${a.href ? 'a' : 'div'}>`).join('')}</div>`
      : `<p class="hint" style="margin:0 4px">${esc(t('board.nothing'))}</p>`}
    ${controlFarms(d).some((f) => f.id === farm.id) ? `<a class="card row" href="#/control" data-control style="margin-top:8px">${icon('check')}<span class="label"><b style="font-weight:650">${esc(t('control.screen'))}</b><small>${esc(t('control.screenHint'))}</small></span>${icon('chev')}</a>` : ''}

    <div class="group-title">${esc(t('board.money'))}</div>
    <div class="stat"><a class="card" href="#/money"><b class="${cash < 0 ? 'neg' : ''}">${esc(formatMoney(cash))}</b><small>${esc(t('board.cash'))}</small></a>
      <div class="card"><b>${esc(formatMoney(salesMonth))}</b><small>${esc(t('board.salesMonth'))}</small></div></div>
    <div class="stat"><div class="card"><b>${esc(formatMoney(credits))}</b><small>${esc(t('board.credits'))}</small></div>
      <div class="card"><b>${esc(formatMoney(debt))}</b><small>${esc(t('board.debt'))}</small></div></div>
    ${advancesCard(d, farm)}

    ${farm.module_livestock !== 0 ? `<div class="group-title">${esc(t('board.herd'))}</div>` : ''}
    ${herd.length ? `<div class="card rows">${herd.map((h) => `<div class="row"><span class="label">${esc(h.species.name)}<small>${esc(t(`enum.${h.group}`))}</small></span><span class="value"><b>${esc(formatNumber(h.heads))}</b></span></div>`).join('')}</div>` : ''}
    ${batches.length ? `<div class="card rows" style="margin-top:8px">${batches.map((b) => batchRow(d, b, day)).join('')}</div>` : ''}

    ${lossesHtml(d, farm, day)}

    ${farm.module_crops !== 0 && cycles.length ? `<div class="group-title">${esc(t('board.crops'))}</div><div class="card rows">${cycles.map((c) => {
      const st = cycleState(d, c, day);
      return `<a class="row" href="#/cycle/${esc(c.id)}"><span class="label">${esc(c.code)}<small class="${st.daysToHarvest !== null && st.daysToHarvest < 0 ? 'late' : ''}">${esc(st.expected ? t('crops.harvestOn', { date: formatDate(st.expected) }) : '')}</small></span><span class="value">${esc(st.kg ? t('stock.kg', { n: formatNumber(st.kg) }) : '')}</span>${icon('chev')}</a>`;
    }).join('')}</div>` : ''}

    <div class="group-title">${esc(t('board.water'))}</div>
    <div class="card rows"><a class="row" href="#/water"><span class="label ${water.low ? 'late' : ''}">${esc(water.text)}</span>${icon('chev')}</a></div>

    <div class="group-title">${esc(t('board.margins'))}</div>
    ${m.length ? `<div class="card rows" data-margins>${m.map((a) => `<div class="row"><span class="label">${esc(activityName(d, a.key, t))}<small>${esc(t('board.income'))} ${esc(formatMoney(a.income))} · ${esc(t('board.costs'))} ${esc(formatMoney(a.costs))}</small></span><span class="value"><b class="${a.margin < 0 ? 'neg' : 'pos'}">${esc(formatMoney(a.margin))}</b></span></div>`).join('')}</div>` : ''}
    <p class="hint" style="margin:8px 4px 0">${esc(t('board.marginsHint'))}</p>

    <a class="btn block" style="margin-top:10px" href="#/accounts/${esc(farm.id)}">${icon('coins')}${esc(t('acc.open'))}</a>

    ${roiHtml(d, farm, day)}

    <div class="group-title">${esc(t('board.report'))}</div>
    <pre class="card report-text" data-report>${esc(report.text)}</pre>
    <a class="btn primary block" style="margin-top:10px" href="https://wa.me/?text=${encodeURIComponent(report.text)}" target="_blank" rel="noopener">${icon('share')}${esc(t('board.share'))}</a>
    <button class="btn quiet block" style="margin-top:8px" data-copy="${esc(farm.id)}">${esc(t('board.copy'))}</button>
    ${['owner', 'admin'].includes(roleOn(farm.id)) ? `<button class="btn quiet block" style="margin-top:8px" data-test-mail="${esc(farm.id)}">${esc(t('board.testMail'))}</button>` : ''}
    <p class="hint" style="margin:8px 4px 0">${esc(t('board.reportHint'))}</p>`;
}

// What the app brings against what it costs (shared/roi.js). The dashboard is the
// owner's (and the admin's) only, and the server never sends these settings to others.
const monthName = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString(document.documentElement.lang || 'fr', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const signed = (n) => `${n > 0 ? '+' : ''}${formatMoney(n)}`;
function roiHtml(d, farm, day) {
  const r = toolReturn(d, farm, day);
  const setUp = `#/settings/${esc(farm.id)}`;
  const title = `<div class="group-title">${esc(t('roi.title'))}</div>`;
  if (!r) return '';
  if (!farm.roi_tool_cost_year) return `${title}<div class="card rows"><a class="row" href="${setUp}"><span class="label">${esc(t('roi.setUp'))}<small>${esc(t('roi.setUpHint'))}</small></span>${icon('chev')}</a></div>`;
  const tot = r.total;
  const line = (key, gain, sub) =>
    `<div class="row"><span class="label">${esc(t(`roi.${key}`))}<small>${esc(sub)}</small></span><span class="value"><b class="${gain === null ? '' : gain < 0 ? 'neg' : 'pos'}">${esc(gain === null ? t('roi.notMeasured') : signed(gain))}</b></span></div>`;
  const lostEggs = r.months.reduce((n, m) => n + (m.eggs?.lost || 0), 0);
  const eggCounts = r.months.reduce((n, m) => n + (m.eggs?.counted || 0), 0);
  const feedKg = r.months.reduce((n, m) => n + (m.feed?.lostKg || 0), 0);
  const feedCounts = r.months.reduce((n, m) => n + (m.feed?.counted || 0), 0);
  const deaths = r.months.reduce((n, m) => n + (m.hens?.deaths || 0), 0);
  const lines = [
    r.months.some((m) => m.eggs) ? line('eggs', tot.eggs, eggCounts ? t('roi.eggsSub', { n: formatNumber(Math.round(lostEggs * 10) / 10), counts: eggCounts }) : t('roi.noCount')) : '',
    r.months.some((m) => m.feed) ? line('feed', tot.feed, feedCounts ? t('roi.feedSub', { n: formatNumber(Math.round(feedKg)), counts: feedCounts }) : t('roi.noCount')) : '',
    r.months.some((m) => m.hens) ? line('hens', tot.hens, t('roi.hensSub', { n: formatNumber(deaths) })) : '',
    line('debts', tot.debts, t('roi.debtsSub')),
  ].join('');
  const pct = (x) => (x === null ? '–' : `${Math.round(x * 100)} %`);
  return `${title}
    <div class="stat"><div class="card"><b class="${tot.gain < 0 ? 'neg' : 'pos'}" data-roi-gain>${esc(formatMoney(tot.gain))}</b><small>${esc(t('roi.gained', { date: formatDate(r.start) }))}</small></div>
      <div class="card"><b>${esc(formatMoney(tot.cost))}</b><small>${esc(t('roi.cost'))}</small></div></div>
    <p class="hint callout" data-roi-ratio>${esc(tot.ratio === null ? t('roi.noCost') : t('roi.ratio', { n: formatNumber(Math.round(tot.ratio * 10) / 10) }))}</p>
    <div class="card rows" data-roi>${lines}</div>
    ${r.laying.now !== null || r.laying.before !== null ? `<div class="card rows" style="margin-top:8px"><div class="row"><span class="label">${esc(t('roi.laying'))}<small>${esc(t('roi.layingSub'))}</small></span><span class="value">${esc(t('roi.layingValue', { before: pct(r.laying.before), now: pct(r.laying.now) }))}</span></div></div>` : ''}
    <div class="card rows" style="margin-top:8px">${r.months.slice().reverse().map((m) => `<div class="row"><span class="label">${esc(monthName(m.month))}<small>${esc(t('roi.monthSub', { cost: formatMoney(m.cost) }))}</small></span><span class="value"><b class="${m.gain < 0 ? 'neg' : 'pos'}">${esc(signed(m.gain))}</b></span></div>`).join('')}</div>
    ${r.missing.length ? `<p class="hint" style="margin:8px 4px 0">${esc(t('roi.missing', { list: r.missing.map((c) => t(`col.${c}`)).join(', ') }))}</p>` : ''}
    <p class="hint" style="margin:8px 4px 0">${esc(t('roi.hint'))}</p>
    <a class="btn quiet block" style="margin-top:8px" href="${setUp}">${esc(t('roi.edit'))}</a>`;
}

// Deaths by species (how many, the mortality, why, what they had cost) and stock lost,
// over the last 30 days (shared/report.js lossSummary).
function lossesHtml(d, farm, day) {
  const l = lossSummary(d, farm.id, addDays(day, -29), day);
  const title = `<div class="group-title">${esc(t('board.losses'))}</div>`;
  if (!l.species.length && !l.stock.length) return `${title}<p class="hint" style="margin:0 4px" data-losses>${esc(t('board.noLoss'))}</p>`;
  const row = (label, sub, value) =>
    `<div class="row"><span class="label">${esc(label)}<small>${keep(sub)}</small></span><span class="value"><b class="${value ? 'neg' : ''}">${esc(formatMoney(value))}</b></span></div>`;
  const lines = [
    ...l.species.map((x) => row(x.species.name, t('board.lossSub', { n: formatNumber(x.deaths), pct: x.rate === null ? '–' : formatNumber(x.rate), causes: causesText(x.causes, t) }), x.value)),
    ...l.stock.map((x) => row(t('board.stockLoss', { item: x.item.name }), t('board.stockLossSub', { n: x.n }), x.value)),
  ];
  return `${title}<div class="card rows" data-losses>${lines.join('')}</div>
    <p class="hint" style="margin:8px 4px 0">${esc(t('board.lossHint'))}</p>`;
}

function batchRow(d, b, day) {
  const heads = headcount(d, b);
  const money = batchMoney(d, b, day);
  const ready = readyToSell(d, 'batches', b, day, heads);
  const bits = [t('herd.heads', { n: formatNumber(heads) })];
  if (money.perHead) bits.push(t('board.costPerHead', { n: formatMoney(money.perHead) }));
  if (money.sold) bits.push(t('board.sold', { n: formatMoney(money.sold) }));
  return `<a class="row" href="#/batch/${esc(b.id)}"><span class="label">${esc(b.code)}<small>${esc(bits.join(' · '))}</small></span>${ready ? `<span class="status done">${esc(t('board.readyToSell'))}</span>` : ''}${icon('chev')}</a>`;
}

