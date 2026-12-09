// Broods: eggs set to hatch under a hen or in an incubator, the expected hatch (set date
// + the species' incubation), and the hatch day, which starts the chicks' batch.
import { $, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, TABLES, isHousing } from '../../shared/tables.js';
import { broodState } from '../../shared/livestock.js';
import { eggItem } from '../../shared/stock.js';
import { newRecord, detailRows, editRecord } from '../ui/record.js';
import { fieldHtml, readFields, siblingProblem } from '../ui/fields.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';

const DETAIL_COLS = ['species_id', 'batch_id', 'method', 'set_date', 'eggs_set', 'from_egg_stock', 'hatch_date', 'chicks_hatched', 'note'];
const poultry = () => (s) => s.group_name === 'poultry';

// Farms where broods make sense: poultry kept, or broods already recorded.
export const broodFarms = (d) =>
  d.farms.filter((f) => can('broods', roleOn(f.id), 'read') && (d.rows.broods.some((b) => b.farm_id === f.id) || d.rows.batches.some((b) => b.farm_id === f.id && d.byId.species.get(b.species_id)?.group_name === 'poultry')));

// What a brood line says: eggs, how, species; then when it hatches or how it went.
function broodStateText(d, b, s) {
  if (s.hatched) return t('brood.hatchedLine', { n: formatNumber(b.chicks_hatched), pct: s.rate, date: formatDate(b.hatch_date) });
  if (!s.expected) return t('brood.noIncubation');
  if (s.late) return t('brood.late', { date: formatDate(s.expected) });
  if (s.daysLeft <= 0) return t('brood.dueToday', { date: formatDate(s.expected) });
  return t('brood.expected', { date: formatDate(s.expected), n: s.daysLeft });
}
export function broodRow(d, b, day) {
  const s = broodState(d, b, day);
  const sp = d.byId.species.get(b.species_id)?.name || '?';
  return `<a class="row" href="#/brood/${esc(b.id)}"><span class="label"><b>${esc(t('brood.eggsN', { n: formatNumber(b.eggs_set) }))}</b> ${esc([t(`enum.${b.method}`), sp].join(' · '))}
    <small class="${s.late ? 'late' : ''}">${esc(`${formatDate(b.set_date)} · ${broodStateText(d, b, s)}`)}</small></span>
    ${d.pending.has(b.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
}

// All the broods of the farms: those under way first, then the last hatches.
export function broodsView(d, content) {
  setChrome({ title: t('brood.title'), back: true });
  const farms = broodFarms(d);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('basket')}<strong>${esc(t('brood.noneTitle'))}</strong>${esc(t('brood.noneText'))}</div>`;
    return;
  }
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const list = d.rows.broods.filter((b) => b.farm_id === farm.id).sort((a, b) => b.set_date.localeCompare(a.set_date) || (b.created_at || 0) - (a.created_at || 0));
      const going = list.filter((b) => !broodState(d, b, day).hatched);
      const done = list.filter((b) => broodState(d, b, day).hatched).slice(0, 30);
      const hatched = done.reduce((n, b) => n + b.chicks_hatched, 0);
      const set = done.reduce((n, b) => n + b.eggs_set, 0);
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <p class="hint" style="margin:0 4px 12px">${esc(t('brood.explain'))}</p>
        ${can('broods', roleOn(farm.id), 'create') ? `<button class="btn primary block big" data-new="${esc(farm.id)}">${icon('plus')}${esc(t('brood.new'))}</button>` : ''}
        <div class="group-title">${esc(t('brood.going'))}</div>
        ${going.length ? `<div class="card rows">${going.map((b) => broodRow(d, b, day)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('brood.noneGoing'))}</p>`}
        ${done.length ? `<div class="group-title">${esc(t('brood.done'))}</div>
          <p class="hint" style="margin:0 4px 8px">${esc(t('brood.overall', { n: formatNumber(hatched), eggs: formatNumber(set), pct: set ? Math.round((hatched / set) * 100) : 0 }))}</p>
          <div class="card rows">${done.map((b) => broodRow(d, b, day)).join('')}</div>` : ''}`;
    })
    .join('');
  content.onclick = (e) => {
    const b = e.target.closest('[data-new]');
    if (b) broodSheet(d, b.dataset.new);
  };
}

// Set eggs to hatch. From a batch's page, the eggs are that batch's (its species); from
// the list, the person picks the species and, if any, the batch the eggs come from.
export function broodSheet(d, farmId, batch = null) {
  const eggs = eggItem(d, farmId);
  const laid = batch && d.rows.egg_collections.some((c) => c.batch_id === batch.id);
  newRecord(d, {
    table: 'broods',
    farmId,
    title: batch ? t('brood.newFor', { code: batch.code }) : t('brood.new'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('brood.explain'))}</p>`,
    fields: [
      ...(batch
        ? []
        : [
            ['species_id', { filter: poultry(d) }],
            ['batch_id', { filter: (b) => b.status === 'active' && d.byId.species.get(b.species_id)?.group_name === 'poultry', hint: t('brood.batchHint') }],
          ]),
      ['method', { value: 'hen' }],
      ['set_date', { value: today() }],
      ['eggs_set'],
      ...(eggs ? [['from_egg_stock', { value: laid ? 1 : 0, hint: t('brood.fromStockHint') }]] : []),
      ['note'],
    ],
    fixed: batch ? { batch_id: batch.id, species_id: batch.species_id } : {},
    saved: t('brood.saved'),
    after: (id) => (location.hash = `#/brood/${id}`),
  });
}

// The hatch: chicks born, and the batch they start (none when no egg hatched).
export function hatchSheet(d, brood) {
  const day = today();
  const s = broodState(d, brood, day);
  const year = day.slice(0, 4);
  const n = d.rows.batches.filter((b) => b.farm_id === brood.farm_id && b.arrival_date?.startsWith(year)).length + 1;
  const date = s.expected && s.expected < day ? s.expected : day;
  formSheet(
    t('brood.hatchTitle', { n: formatNumber(brood.eggs_set) }),
    `<p class="hint" style="margin-top:-8px">${esc(t('brood.hatchExplain'))}</p>
     ${fieldHtml(d, 'broods', 'hatch_date', date, brood.farm_id, { required: true, max: day })}
     ${fieldHtml(d, 'broods', 'chicks_hatched', null, brood.farm_id, { required: true })}
     ${fieldHtml(d, 'batches', 'code', `L-${year}-${String(n).padStart(2, '0')}`, brood.farm_id, { label: t('brood.newBatchCode'), hint: t('brood.newBatchHint') })}
     ${fieldHtml(d, 'batches', 'plot_id', d.byId.batches.get(brood.batch_id)?.plot_id || null, brood.farm_id, { filter: isHousing })}`,
    t('brood.hatchSave'),
    async (f) => {
      const hatch = readFields('broods', ['hatch_date', 'chicks_hatched'], f, null, ['hatch_date', 'chicks_hatched']);
      const merged = { ...brood, ...hatch };
      const problem = TABLES.broods.check(merged);
      if (problem) throw problem;
      let batchId = null;
      if (hatch.chicks_hatched > 0) {
        const { code, plot_id } = readFields('batches', ['code', 'plot_id'], f, null, ['code']);
        const batch = {
          farm_id: brood.farm_id, code, species_id: brood.species_id, plot_id, arrival_date: hatch.hatch_date, age_at_arrival_days: 0,
          initial_headcount: hatch.chicks_hatched, status: 'active', note: t('brood.batchNote', { date: formatDate(brood.set_date) }),
        };
        const taken = siblingProblem(d, 'batches', batch, null);
        if (taken) throw taken;
        batchId = uuid();
        await mutate('batches', batchId, batch); // the batch first: the brood refers to it
      }
      await mutate('broods', brood.id, { ...hatch, chicks_batch_id: batchId });
      closeSheet();
      toast(batchId ? t('brood.hatchedSaved', { n: hatch.chicks_hatched }) : t('brood.hatchNone'));
    }
  );
}

// One brood: what was set, when it should hatch, how it went, and the chicks' batch.
export function broodView(d, id, content) {
  const b = d.byId.broods.get(id);
  setChrome({ title: t('brood.one'), back: true });
  if (!b) {
    content.innerHTML = `<div class="empty">${icon('paw')}<strong>${esc(t('herd.goneTitle'))}</strong>${esc(t('herd.goneText'))}</div>`;
    return;
  }
  const day = today();
  const role = roleOn(b.farm_id);
  const s = broodState(d, b, day);
  const chicks = b.chicks_batch_id ? d.byId.batches.get(b.chicks_batch_id) : null;
  const source = b.batch_id ? d.byId.batches.get(b.batch_id) : null;
  const canHatch = !s.hatched && can('broods', role, 'update') && can('batches', role, 'create');
  const owner = can('broods', role, 'delete');
  content.innerHTML = `
    ${d.rows.correction_requests.some((r) => r.record_id === id && r.status === 'open') ? `<p class="flag-note">${icon('flag')}${esc(t('reports.flag'))}</p>` : ''}
    <div class="stat">
      <div class="card"><b>${esc(formatNumber(b.eggs_set))}</b><small>${esc(t('brood.eggsSetShort'))}</small></div>
      <div class="card"><b class="small">${esc(s.hatched ? formatDate(b.hatch_date).slice(0, 5) : s.expected ? formatDate(s.expected).slice(0, 5) : '—')}</b><small>${esc(t(s.hatched ? 'brood.hatchedOn' : 'brood.expectedShort'))}</small></div>
      <div class="card"><b>${esc(s.rate === null ? '—' : `${s.rate} %`)}</b><small>${esc(t('brood.rate'))}</small></div></div>
    ${!s.hatched ? `<div class="callout ${s.late ? 'bad' : ''}"><b>${esc(broodStateText(d, b, s))}</b>
      ${canHatch ? `<button class="btn primary block" style="margin-top:10px" data-hatch>${esc(t('brood.hatch'))}</button>` : ''}</div>` : ''}
    ${chicks ? `<div class="card rows" style="margin-top:12px"><a class="row" href="#/batch/${esc(chicks.id)}"><span class="label">${esc(t('brood.chicksBatch'))}<small>${esc(chicks.code)}</small></span>${icon('chev')}</a></div>` : ''}
    ${source ? `<div class="card rows" style="margin-top:12px"><a class="row" href="#/batch/${esc(source.id)}"><span class="label">${esc(t('brood.fromBatch'))}<small>${esc(source.code)}</small></span>${icon('chev')}</a></div>` : ''}
    <div class="group-title">${esc(t('herd.details'))}</div>
    <div class="card rows">${detailRows(d, 'broods', b, DETAIL_COLS.filter((c) => b[c] != null || !['hatch_date', 'chicks_hatched', 'batch_id'].includes(c)))}</div>
    ${reportsBlockHtml(d, 'broods', id, b.farm_id)}
    ${historyHtml(d, 'broods', id)}
    ${owner ? `<button class="btn danger block" style="margin-top:24px" data-delete>${esc(t('brood.delete'))}</button>` : ''}
    <p class="hint" style="text-align:center;margin-top:16px">${esc(t('herd.createdBy', { who: userName(d, b.created_by), when: relTime(b.created_at) }))}${d.pending.has(id) ? ` ${esc(t('herd.notSent'))}` : ''}</p>`;
  content.onclick = null;
  const hatchBtn = $('[data-hatch]', content);
  if (hatchBtn) hatchBtn.onclick = () => hatchSheet(d, b);
  content.querySelectorAll('[data-edit]').forEach((btn) => (btn.onclick = () => editRecord(d, 'broods', b, [[btn.dataset.edit, btn.dataset.edit === 'species_id' ? { filter: poultry(d) } : {}]])));
  const del = $('[data-delete]', content);
  if (del) del.onclick = () => deleteSheet('broods', id, t('brood.titleOn', { date: formatDate(b.set_date) }), () => {
    toast(t('brood.deleted'));
    location.hash = '#/broods';
  });
  wireReports(d, content, 'broods', b);
}
