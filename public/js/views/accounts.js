// The owner's accounting report of a month (shared/accounting.js): summary, charts,
// income and spending by category, accounts, credits and every operation. Download it
// for Excel, print it (or save as PDF), or send it to the farm's accountant now; the
// Worker sends it on its own on the 1st of each month.
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { apiPost, OfflineError } from '../api.js';
import { syncNow } from '../sync.js';
import { today } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { monthlyAccounts, monthlySeries, accountsCsv, accountsFileName, lastMonths, previousMonth, monthName } from '../../shared/accounting.js';
import { accountsHtml } from '../../shared/accounting-html.js';
import { boardFarms } from './board.js';

const state = { farm: null, month: null };
export function accountsView(d, farmId, content, rerender) {
  setChrome({ title: t('acc.title'), back: true });
  const farms = boardFarms(d);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('coins')}<strong>${esc(t('acc.title'))}</strong></div>`;
    return;
  }
  if (farmId) state.farm = farmId;
  const farm = farms.find((f) => f.id === state.farm) || farms[0];
  const day = today();
  const month = state.month || previousMonth(day);
  const a = monthlyAccounts(d, farm, month, t, (id) => (id ? userName(d, id) : ''));
  const series = monthlySeries(d, farm, month, t);
  const accountant = (farm.accountant_emails || '').trim();
  const canSend = ['owner', 'admin'].includes(roleOn(farm.id));

  content.innerHTML = `
    <div class="no-print" style="display:grid;gap:10px;margin-bottom:14px">
      ${farms.length > 1 ? `<button class="btn quiet block" data-farm>${icon('farm')}${esc(farm.name)}</button>` : ''}
      <button class="btn quiet block" data-month>${icon('cal')}${esc(t('acc.month'))} : ${esc(monthName(month, t))}</button>
      <button class="btn primary block" data-excel>${icon('file')}${esc(t('acc.excel'))}</button>
      <button class="btn block" data-print>${icon('file')}${esc(t('acc.print'))}</button>
      ${accountant && canSend ? `<button class="btn block" data-send>${icon('send')}${esc(t('acc.send'))}</button><p class="hint" style="margin:0 4px">${esc(t('acc.autoSend', { to: accountant }))}</p>` : `<p class="hint" style="margin:0 4px">${esc(t('acc.noAccountant'))}</p>`}
    </div>
    ${accountsHtml(a, series, t)}`;

  content.onclick = async (e) => {
    if (e.target.closest('[data-print]')) return window.print();
    if (e.target.closest('[data-month]'))
      return pickSheet(t('acc.month'), lastMonths(day, 13).map((m) => [m, monthName(m, t)]), month, (m) => {
        closeSheet();
        state.month = m;
        rerender();
      });
    if (e.target.closest('[data-farm]'))
      return pickSheet(t('common.farm'), farms.map((f) => [f.id, f.name]), farm.id, (id) => {
        closeSheet();
        state.farm = id;
        location.hash = `#/accounts/${id}`;
      });
    if (e.target.closest('[data-excel]')) {
      const url = URL.createObjectURL(new Blob([accountsCsv(a, t)], { type: 'text/csv;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: accountsFileName(a) });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return;
    }
    const send = e.target.closest('[data-send]');
    if (send && !send.disabled) {
      send.disabled = true;
      try {
        await syncNow(); // the server reads what this phone holds
        const res = await apiPost('/api/accounts/send', { farm_id: farm.id, month });
        toast(t('acc.sent', { to: res.to.join(', ') }));
      } catch (err) {
        toast(err instanceof OfflineError ? t('acc.offline') : errorText(err));
      } finally {
        send.disabled = false;
      }
    }
  };
}
