// Two registers kept on paper on many farms, made from what is already recorded:
// - #/register/herd: the movements of the herd (shared/herd-register.js): every arrival,
//   birth, purchase, sale, death, culling, transfer, with the heads after each line;
// - #/register/pharmacy: the stock card of the vet pharmacy (shared/pharmacy-register.js):
//   each health product and lot with its dates, start, in, out, end and store.
// Download for Excel, or print (or save as PDF) for the vet services or an inspection.
// Neither shows any money, so the manager gets them as the owner does.
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet, closeSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { today } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { herdRegister, herdCsv, herdHtml, herdFileName } from '../../shared/herd-register.js';
import { pharmacyRegister, pharmacyCsv, pharmacyHtml, pharmacyFileName } from '../../shared/pharmacy-register.js';
import { periods } from './health.js';
import { eventDetail } from './herd.js';
import { moneyDetail } from './money.js';

const state = { farm: null, period: 'month' };

const KINDS = {
  herd: {
    title: 'herdReg.title',
    explain: 'herdReg.explain',
    table: 'livestock_events',
    first: (d, farmId) => [...d.rows.batches.filter((b) => b.farm_id === farmId).map((b) => b.arrival_date), ...d.rows.livestock_events.filter((e) => e.farm_id === farmId).map((e) => e.date)],
    make: (d, farm, from, to) => herdRegister(d, farm, from, to, t, (id) => (id ? userName(d, id) : '')),
    csv: herdCsv,
    html: herdHtml,
    file: herdFileName,
  },
  pharmacy: {
    title: 'pharma.title',
    explain: 'pharma.explain',
    table: 'stock_movements',
    first: (d, farmId) => d.rows.stock_movements.filter((m) => m.farm_id === farmId).map((m) => m.date),
    make: (d, farm, from, to) => pharmacyRegister(d, farm, from, to, t),
    csv: pharmacyCsv,
    html: pharmacyHtml,
    file: pharmacyFileName,
  },
};

// Farms with animals whose register this person may read.
export const registerFarms = (d, kind) => d.farms.filter((f) => f.module_livestock !== 0 && can(KINDS[kind].table, roleOn(f.id), 'read'));

export function registerView(d, kind, farmId, content, rerender) {
  const k = KINDS[kind] || KINDS.herd;
  setChrome({ title: t(k.title), back: true });
  const farms = registerFarms(d, kind);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('paw')}<strong>${esc(t(k.title))}</strong></div>`;
    return;
  }
  if (farmId) state.farm = farmId;
  const farm = farms.find((f) => f.id === state.farm) || farms[0];
  const day = today();
  const list = periods(day);
  const [, label, from0, to] = list.find((p) => p[0] === state.period) || list[0];
  // "Since the start": from the first thing noted on the farm.
  const from = from0 === '0000-01-01' ? k.first(d, farm.id).filter(Boolean).reduce((m, x) => (x < m ? x : m), day) : from0;
  const r = k.make(d, farm, from, to);

  content.innerHTML = `
    <div class="no-print" style="display:grid;gap:10px;margin-bottom:14px">
      <p class="hint" style="margin:0 4px">${esc(t(k.explain))}</p>
      ${farms.length > 1 ? `<button class="btn quiet block" data-farm>${icon('farm')}${esc(farm.name)}</button>` : ''}
      <button class="btn quiet block" data-period>${icon('cal')}${esc(t('health.periodPick'))} : ${esc(label)}</button>
      <button class="btn primary block" data-excel>${icon('file')}${esc(t('acc.excel'))}</button>
      <button class="btn block" data-print>${icon('file')}${esc(t('acc.print'))}</button>
    </div>
    ${k.html(r, t)}`;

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
        location.hash = `#/register/${kind}/${id}`;
      });
    if (e.target.closest('[data-excel]')) {
      const url = URL.createObjectURL(new Blob([k.csv(r, t)], { type: 'text/csv;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: k.file(r) });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return;
    }
    // A line opens what it was read from: the event, the sale, the batch or the animal.
    const line = e.target.closest('[data-line]');
    if (line) {
      const [table, id] = line.dataset.line.split(':');
      if (table === 'livestock_events') return eventDetail(d, d.byId.livestock_events.get(id));
      if (table === 'sales') return moneyDetail(d, 'sales', d.byId.sales.get(id));
      if (table === 'batches') return (location.hash = `#/batch/${id}`);
      if (table === 'animals') return (location.hash = `#/animal/${id}`);
      if (table === 'batch_moves') return (location.hash = `#/batch/${d.byId.batch_moves.get(id)?.batch_id}`);
      if (table === 'animal_moves') return (location.hash = `#/animal/${d.byId.animal_moves.get(id)?.animal_id}`);
    }
    const item = e.target.closest('[data-item]');
    if (item) location.hash = `#/item/${item.dataset.item}`;
  };
}
