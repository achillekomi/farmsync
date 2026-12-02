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
import { cycleState } from '../../shared/fieldwork.js';
import { alertsOf, margins, activityName, herdSummary, batchMoney, readyToSell, weeklyReport } from '../../shared/report.js';
import { waterSummary } from './water.js';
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

    <div class="group-title">${esc(t('board.money'))}</div>
    <div class="stat"><a class="card" href="#/money"><b class="${cash < 0 ? 'neg' : ''}">${esc(formatMoney(cash))}</b><small>${esc(t('board.cash'))}</small></a>
      <div class="card"><b>${esc(formatMoney(salesMonth))}</b><small>${esc(t('board.salesMonth'))}</small></div></div>
    <div class="stat"><div class="card"><b>${esc(formatMoney(credits))}</b><small>${esc(t('board.credits'))}</small></div>
      <div class="card"><b>${esc(formatMoney(debt))}</b><small>${esc(t('board.debt'))}</small></div></div>

    <div class="group-title">${esc(t('board.herd'))}</div>
    ${herd.length ? `<div class="card rows">${herd.map((h) => `<div class="row"><span class="label">${esc(h.species.name)}<small>${esc(t(`enum.${h.group}`))}</small></span><span class="value"><b>${esc(formatNumber(h.heads))}</b></span></div>`).join('')}</div>` : ''}
    ${batches.length ? `<div class="card rows" style="margin-top:8px">${batches.map((b) => batchRow(d, b, day)).join('')}</div>` : ''}

    ${farm.module_crops !== 0 && cycles.length ? `<div class="group-title">${esc(t('board.crops'))}</div><div class="card rows">${cycles.map((c) => {
      const st = cycleState(d, c, day);
      return `<a class="row" href="#/cycle/${esc(c.id)}"><span class="label">${esc(c.code)}<small class="${st.daysToHarvest !== null && st.daysToHarvest < 0 ? 'late' : ''}">${esc(st.expected ? t('crops.harvestOn', { date: formatDate(st.expected) }) : '')}</small></span><span class="value">${esc(st.kg ? t('stock.kg', { n: formatNumber(st.kg) }) : '')}</span>${icon('chev')}</a>`;
    }).join('')}</div>` : ''}

    <div class="group-title">${esc(t('board.water'))}</div>
    <div class="card rows"><a class="row" href="#/water"><span class="label ${water.low ? 'late' : ''}">${esc(water.text)}</span>${icon('chev')}</a></div>

    <div class="group-title">${esc(t('board.margins'))}</div>
    ${m.length ? `<div class="card rows" data-margins>${m.map((a) => `<div class="row"><span class="label">${esc(activityName(d, a.key, t))}<small>${esc(t('board.income'))} ${esc(formatMoney(a.income))} · ${esc(t('board.costs'))} ${esc(formatMoney(a.costs))}</small></span><span class="value"><b class="${a.margin < 0 ? 'neg' : 'pos'}">${esc(formatMoney(a.margin))}</b></span></div>`).join('')}</div>` : ''}
    <p class="hint" style="margin:8px 4px 0">${esc(t('board.marginsHint'))}</p>

    <div class="group-title">${esc(t('board.report'))}</div>
    <pre class="card report-text" data-report>${esc(report.text)}</pre>
    <a class="btn primary block" style="margin-top:10px" href="https://wa.me/?text=${encodeURIComponent(report.text)}" target="_blank" rel="noopener">${icon('share')}${esc(t('board.share'))}</a>
    <button class="btn quiet block" style="margin-top:8px" data-copy="${esc(farm.id)}">${esc(t('board.copy'))}</button>
    ${['owner', 'admin'].includes(roleOn(farm.id)) ? `<button class="btn quiet block" style="margin-top:8px" data-test-mail="${esc(farm.id)}">${esc(t('board.testMail'))}</button>` : ''}
    <p class="hint" style="margin:8px 4px 0">${esc(t('board.reportHint'))}</p>`;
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

