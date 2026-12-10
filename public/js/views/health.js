// The health register (registre sanitaire) of a farm for a period (shared/health-register.js):
// every vaccine, deworming, care and illness with the product, its lot and expiry, the
// dose and the quantity taken from the stock, then every visit of the vet. Download it
// for Excel, or print it (or save it as PDF) for the vet services or an inspection.
// The owner sees what each care and visit cost and the account that paid; the manager
// gets the same register without any money.
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet, closeSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { today } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { addDays } from '../../shared/livestock.js';
import { lastMonths, monthName } from '../../shared/accounting.js';
import { healthRegister, registerCsv, registerHtml, registerFileName } from '../../shared/health-register.js';
import { eventDetail } from './herd.js';
import { movementDetail } from './stock.js';
import { visitDetail } from './vet.js';

const state = { farm: null, period: 'month' };
export const healthFarms = (d) => d.farms.filter((f) => f.module_livestock !== 0 && can('livestock_events', roleOn(f.id), 'read'));
const withMoney = (farmId) => can('owner_expenses', roleOn(farmId), 'read');

// The periods offered: a few spans, then each of the last 12 months.
export function periods(day) {
  const year = day.slice(0, 4);
  const list = [
    ['month', t('health.pMonth'), `${day.slice(0, 7)}-01`, day],
    ['30', t('health.p30'), addDays(day, -29), day],
    ['90', t('health.p90'), addDays(day, -89), day],
    ['year', t('health.pYear'), `${year}-01-01`, day],
    ['lastYear', t('health.pLastYear'), `${Number(year) - 1}-01-01`, `${Number(year) - 1}-12-31`],
    ['all', t('health.pAll'), '0000-01-01', day],
  ];
  for (const m of lastMonths(day, 13).slice(1)) list.push([m, monthName(m, t), `${m}-01`, addDays(`${addDays(`${m}-28`, 7).slice(0, 7)}-01`, -1)]);
  return list;
}

export function healthView(d, farmId, content, rerender) {
  setChrome({ title: t('health.title'), back: true });
  const farms = healthFarms(d);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('paw')}<strong>${esc(t('health.title'))}</strong></div>`;
    return;
  }
  if (farmId) state.farm = farmId;
  const farm = farms.find((f) => f.id === state.farm) || farms[0];
  const day = today();
  const list = periods(day);
  const [, label, from0, to] = list.find((p) => p[0] === state.period) || list[0];
  // "Since the start": from the first thing noted on the farm.
  const from = from0 === '0000-01-01' ? [...d.rows.livestock_events, ...d.rows.vet_visits].filter((r) => r.farm_id === farm.id).reduce((m, r) => (r.date < m ? r.date : m), day) : from0;
  const money = withMoney(farm.id);
  const r = healthRegister(d, farm, from, to, t, (id) => (id ? userName(d, id) : ''), { money });

  content.innerHTML = `
    <div class="no-print" style="display:grid;gap:10px;margin-bottom:14px">
      <p class="hint" style="margin:0 4px">${esc(t(money ? 'health.explain' : 'health.explainNoMoney'))}</p>
      ${farms.length > 1 ? `<button class="btn quiet block" data-farm>${icon('farm')}${esc(farm.name)}</button>` : ''}
      <button class="btn quiet block" data-period>${icon('cal')}${esc(t('health.periodPick'))} : ${esc(label)}</button>
      <button class="btn primary block" data-excel>${icon('file')}${esc(t('acc.excel'))}</button>
      <button class="btn block" data-print>${icon('file')}${esc(t('acc.print'))}</button>
    </div>
    ${registerHtml(r, t)}`;

  content.onclick = (e) => {
    if (e.target.closest('[data-print]')) return window.print();
    if (e.target.closest('[data-period]'))
      return pickSheet(t('health.periodPick'), list.map(([id, name]) => [id, name]), state.period, (id) => {
        closeSheet();
        state.period = id;
        rerender();
      });
    if (e.target.closest('[data-farm]'))
      return pickSheet(t('common.farm'), farms.map((f) => [f.id, f.name]), farm.id, (id) => {
        closeSheet();
        state.farm = id;
        location.hash = `#/health/${id}`;
      });
    if (e.target.closest('[data-excel]')) {
      const url = URL.createObjectURL(new Blob([registerCsv(r, t)], { type: 'text/csv;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: registerFileName(r) });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return;
    }
    // A line opens the care, the stock exit or the visit (with the bill's photo).
    const care = e.target.closest('[data-care]');
    if (care) {
      const [table, id] = care.dataset.care.split(':');
      return table === 'stock_movements' ? movementDetail(d, d.byId.stock_movements.get(id)) : eventDetail(d, d.byId.livestock_events.get(id));
    }
    const visit = e.target.closest('[data-visit]');
    if (visit) visitDetail(d, d.byId.vet_visits.get(visit.dataset.visit));
  };
}
