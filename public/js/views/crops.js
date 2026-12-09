// Crops and rain: the cycles from sowing to harvest, each harvest (it comes into stock by
// itself), and one line per rainy day. Reached from "Today".
import { $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { can, isCropPlot } from '../../shared/tables.js';
import { addDays } from '../../shared/livestock.js';
import { cycleState, rainBetween } from '../../shared/fieldwork.js';
import { newRecord, detailRows, editRecord } from '../ui/record.js';
import { rowName } from '../ui/fields.js';
import { historyHtml, deleteSheet } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { recordDetail } from './detail.js';
import { ui } from './animals.js';
import { newTaskSheet, proofSlot } from './tasks.js';
import { storesOf, isStore, cycleYield } from '../../shared/stores.js';
import { cycleLabour, taskCost, taskStatus } from '../../shared/worktasks.js';
import { addPhotos, proofHtml, wireProof } from '../ui/photos.js';

export const cropFarms = (d) => d.farms.filter((f) => f.module_crops !== 0);
const shownFarms = (d) => (ui.farm && cropFarms(d).some((f) => f.id === ui.farm) ? cropFarms(d).filter((f) => f.id === ui.farm) : cropFarms(d));
const farmsWhere = (d, table) => cropFarms(d).filter((f) => can(table, roleOn(f.id), 'create'));
const name = (d, table, id) => (id ? rowName(d, table, d.byId[table].get(id)) : '');

function withFarm(d, table, open) {
  const list = farmsWhere(d, table);
  const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
  if (chosen) return open(chosen.id);
  pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, open);
}
export const startRain = (d) => withFarm(d, 'rainfall', (id) => rainSheet(d, id));
export const startHarvest = (d) => withFarm(d, 'harvests', (id) => harvestSheet(d, id));
export const startSoilTest = (d) => withFarm(d, 'soil_tests', (id) => soilSheet(d, id));

const kgText = (st) => [st.kg ? t('stock.kg', { n: formatNumber(st.kg) }) : '', ...st.other.map((o) => `${formatNumber(o.quantity)} ${o.unitName}`)].filter(Boolean).join(' + ');
const withUnits = (d, st) => ({ ...st, other: st.other.map((o) => ({ ...o, unitName: name(d, 'units', o.unitId) || '?' })) });
const rainText = (r) => (r.days ? t(r.mm !== null ? 'crops.rainDaysMm' : 'crops.rainDays', { n: r.days, mm: formatNumber(r.mm) }) : t('crops.noRain'));

export function cropsView(d, content) {
  const options = [
    ['cycle', t('crops.newCycle'), 'crop_cycles'],
    ['harvest', t('crops.harvest'), 'harvests'],
    ['rain', t('crops.rain'), 'rainfall'],
    ['soil', t('soil.new'), 'soil_tests'],
  ].filter(([, , table]) => farmsWhere(d, table).length);
  setChrome({
    title: t('crops.title'),
    tab: 'crops',
    fab: options.length
      ? {
          label: t('money.record'),
          onClick: () =>
            pickSheet(t('money.record'), options.map(([k, l]) => [k, l]), null, (k) =>
              k === 'cycle' ? withFarm(d, 'crop_cycles', (id) => cycleSheet(d, id)) : k === 'harvest' ? startHarvest(d) : k === 'soil' ? startSoilTest(d) : startRain(d)
            ),
        }
      : null,
  });
  const day = today();
  const farms = shownFarms(d);
  content.innerHTML = farms
    .map((farm) => {
      const cycles = d.rows.crop_cycles.filter((c) => c.farm_id === farm.id).sort((a, b) => b.sowing_date.localeCompare(a.sowing_date));
      const open = cycles.filter((c) => c.status === 'in_progress');
      const done = cycles.filter((c) => c.status !== 'in_progress');
      const rains = d.rows.rainfall.filter((r) => r.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date));
      const week = rainBetween(d, farm.id, addDays(day, -6), day);
      const month = rainBetween(d, farm.id, `${day.slice(0, 8)}01`, day);
      const rainedToday = rains.some((r) => r.date === day);
      const soils = d.rows.soil_tests.filter((r) => r.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date));
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <div class="stat"><div class="card"><b class="small" data-rain-week>${esc(rainText(week))}</b><small>${esc(t('crops.last7'))}</small></div>
          <div class="card"><b class="small">${esc(rainText(month))}</b><small>${esc(t('crops.thisMonth'))}</small></div></div>
        ${!rainedToday && can('rainfall', roleOn(farm.id), 'create') ? `<button class="btn quiet block" data-rain="${esc(farm.id)}">${esc(t('crops.rainedToday'))}</button>` : ''}
        <div class="group-title">${esc(t('crops.inProgress'))}</div>
        ${open.length ? bySite(d, farm, open, day) : `<p class="hint" style="margin:0 4px">${esc(t('crops.noCycle'))}</p>`}
        ${done.length ? `<div class="group-title">${esc(t('crops.finished'))}</div><div class="list">${done.map((c) => cycleItem(d, c, day)).join('')}</div>` : ''}
        <div class="group-title">${esc(t('crops.rainDaysTitle'))}</div>
        ${rains.length ? `<div class="card rows">${rains.slice(0, 20).map((r) => `<button class="row" data-rainrow="${esc(r.id)}"><span class="label">${esc(formatDate(r.date))}</span><span class="value">${esc(t(`enum.${r.strength}`))}${r.mm != null ? ` · ${esc(formatNumber(r.mm))} mm` : ''}</span>${d.pending.has(r.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('crops.noRainYet'))}</p>`}
        <div class="group-title">${esc(t('soil.title'))}</div>
        ${soils.length ? `<div class="card rows">${soils.slice(0, 20).map((r) => soilRow(d, r)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('soil.none'))}</p>`}`;
    })
    .join('');
  content.onclick = null;
  $$('[data-rain]', content).forEach((b) => (b.onclick = () => rainSheet(d, b.dataset.rain)));
  $$('[data-rainrow]', content).forEach((b) => (b.onclick = () => {
    const r = d.byId.rainfall.get(b.dataset.rainrow);
    recordDetail(d, 'rainfall', r, { title: t('crops.rainOf', { date: formatDate(r.date) }) });
  }));
  wireSoil(d, content);
}

// ---------- soil analyses (optional) ----------

const soilSummary = (r) => [r.ph != null ? `pH ${formatNumber(r.ph, 1)}` : '', r.organic_matter != null ? t('soil.om', { n: formatNumber(Math.round(r.organic_matter * 10000) / 100) }) : ''].filter(Boolean).join(' · ');
const soilRow = (d, r) =>
  `<button class="row" data-soil="${esc(r.id)}"><span class="label">${esc(formatDate(r.date))}<small>${esc([name(d, 'plots', r.plot_id), r.lab].filter(Boolean).join(' · '))}</small></span><span class="value">${esc(soilSummary(r))}</span>${d.pending.has(r.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
const wireSoil = (d, content) =>
  $$('[data-soil]', content).forEach((b) => (b.onclick = () => {
    const r = d.byId.soil_tests.get(b.dataset.soil);
    recordDetail(d, 'soil_tests', r, { title: t('soil.of', { date: formatDate(r.date) }) });
  }));

// Cycles under way, site by site (the main site first) when the farm has several sites.
function bySite(d, farm, cycles, day) {
  const sites = d.rows.sites.filter((x) => x.farm_id === farm.id).sort((a, b) => b.id.startsWith('site-main-') - a.id.startsWith('site-main-') || a.name.localeCompare(b.name));
  const list = (l) => `<div class="list">${l.map((c) => cycleItem(d, c, day)).join('')}</div>`;
  if (sites.length < 2) return list(cycles);
  const siteOf = (c) => d.byId.plots.get(c.plot_id)?.site_id;
  const ids = new Set(sites.map((x) => x.id));
  const blocks = sites.map((x) => [x.name, cycles.filter((c) => siteOf(c) === x.id)]);
  blocks.push([t('sites.noSite'), cycles.filter((c) => !ids.has(siteOf(c)))]);
  return blocks
    .filter(([, l]) => l.length)
    .map(([title, l]) => `<div class="site-head"><div class="group-title site-name">${esc(title)}</div><span class="hint">${esc(t('herd.count', { n: l.length }))}</span></div>${list(l)}`)
    .join('');
}

function cycleItem(d, c, day) {
  const st = withUnits(d, cycleState(d, c, day));
  const meta = [name(d, 'crops', c.crop_id), name(d, 'plots', c.plot_id), t('crops.days', { n: st.age })].filter(Boolean).map((x) => `<span>${esc(x)}</span>`);
  if (st.harvests.length) meta.push(`<span><b>${esc(kgText(st))}</b></span>`);
  if (c.status !== 'in_progress') meta.push(`<span>${esc(t(`enum.${c.status}`))}</span>`);
  else if (st.late) meta.push(`<span class="late">${icon('alert')}${esc(t('crops.lateHarvest'))}</span>`);
  else if (st.expected) meta.push(`<span>${esc(t('crops.harvestOn', { date: formatDate(st.expected) }))}</span>`);
  return `<a class="card item" href="#/cycle/${esc(c.id)}"><div class="item-body"><div class="item-title">${esc(c.code)}</div><div class="meta">${meta.join('')}</div></div>${d.pending.has(c.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
}

// ---------- a cycle ----------

export function cycleView(d, id, content) {
  const c = d.byId.crop_cycles.get(id);
  setChrome({ title: c ? c.code : t('crops.title'), back: true });
  if (!c) return (content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`);
  const role = roleOn(c.farm_id);
  const day = today();
  const st = withUnits(d, cycleState(d, c, day));
  const soil = c.plot_id ? d.rows.soil_tests.filter((r) => r.plot_id === c.plot_id).sort((a, b) => b.date.localeCompare(a.date))[0] : null;
  content.innerHTML = `
    <div class="detail-title">${esc(c.code)}<small class="sub">${esc([name(d, 'crops', c.crop_id), name(d, 'plots', c.plot_id)].filter(Boolean).join(' · '))}</small></div>
    <div class="stat"><div class="card"><b>${esc(t('crops.days', { n: st.age }))}</b><small>${esc(t('crops.sinceSowing'))}</small></div>
      <div class="card"><b class="small ${st.late ? 'neg' : ''}">${esc(st.expected ? formatDate(st.expected) : '—')}</b><small>${esc(t('crops.expected'))}</small></div></div>
    <div class="stat"><div class="card"><b class="small" data-harvested>${esc(kgText(st) || '0')}</b><small>${esc(t('crops.harvested'))}</small></div>
      <div class="card"><b class="small">${esc(rainText(st.rain))}</b><small>${esc(t('crops.rainSinceSowing'))}</small></div></div>
    ${st.late ? `<div class="callout bad">${esc(t('crops.lateText'))}</div>` : ''}
    ${can('harvests', role, 'create') && c.status === 'in_progress' ? `<button class="btn primary block big" style="margin-top:16px" data-harvest>${icon('plus')}${esc(t('crops.harvest'))}</button>` : ''}
    <div class="group-title">${esc(t('crops.harvests'))}</div>
    ${st.harvests.length ? `<div class="card rows">${st.harvests.slice().reverse().map((h) => `<button class="row" data-h="${esc(h.id)}"><span class="label">${esc(formatDate(h.date))}<small>${esc(name(d, 'items', h.item_id))}</small></span><span class="value">${esc(formatNumber(h.quantity))} ${esc(h.unit_id ? name(d, 'units', h.unit_id) : 'kg')}</span>${d.pending.has(h.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('crops.noHarvest'))}</p>`}
    ${yieldHtml(d, c)}
    ${labourHtml(d, c)}
    ${soil ? `<div class="group-title">${esc(t('soil.last'))}</div><div class="card rows">${soilRow(d, soil)}</div>` : ''}
    <div class="group-title">${esc(t('herd.details'))}</div>
    <div class="card rows">${detailRows(d, 'crop_cycles', c, ['code', 'crop_id', 'plot_id', 'sowing_date', 'area_m2', 'beds', 'status', 'note'].filter((k) => c[k] != null && c[k] !== '' || can('crop_cycles', role, 'update')))}</div>
    ${reportsBlockHtml(d, 'crop_cycles', c.id, c.farm_id)}
    ${historyHtml(d, 'crop_cycles', c.id)}
    ${can('crop_cycles', role, 'delete') ? `<button class="btn danger block" style="margin-top:24px" data-delete>${esc(t('crops.delete'))}</button>` : ''}`;
  content.onclick = null;
  const on = (sel, fn) => content.querySelector(sel) && (content.querySelector(sel).onclick = fn);
  on('[data-harvest]', () => harvestSheet(d, c.farm_id, { cycle_id: c.id }));
  on('[data-delete]', () => deleteSheet('crop_cycles', c.id, c.code, () => (location.hash = '#/crops')));
  $$('[data-h]', content).forEach((b) => (b.onclick = () => harvestDetail(d, d.byId.harvests.get(b.dataset.h))));
  $$('[data-edit]', content).forEach((b) => (b.onclick = () => editRecord(d, 'crop_cycles', c, [[b.dataset.edit, {}]])));
  wireSoil(d, content);
  wireReports(d, content, 'crop_cycles', c);
  on('[data-new-task]', () => newTaskSheet(d, c.farm_id, { cycle_id: c.id, crop_id: c.crop_id, plot_id: c.plot_id }));
}

// Kilos per hectare against the crop's expected yield (or the earlier seasons).
function yieldHtml(d, c) {
  const y = cycleYield(d, c);
  if (y.perHa === null || !y.kg) return '';
  return `<div class="card rows" style="margin-top:8px" data-yield><div class="row"><span class="label">${esc(t('stores.yield'))}${y.expected ? `<small class="${y.low ? 'late' : ''}">${esc(t('stores.yieldExpected', { n: formatNumber(y.expected, 0), pct: y.pct }))}</small>` : ''}</span><span class="value">${esc(t('stores.perHa', { n: formatNumber(y.perHa, 0) }))}</span></div></div>
    ${y.low ? `<div class="callout bad">${esc(t('stores.lowYield', { pct: y.pct }))}</div>` : ''}`;
}

// The day labourers' work on this field: each task, its state and cost, the total
// approved and its cost per hectare (shared/worktasks.js).
function labourHtml(d, c) {
  const role = roleOn(c.farm_id);
  if (!can('work_tasks', role, 'read')) return '';
  const lab = cycleLabour(d, c);
  const add = can('work_tasks', role, 'create') && c.status === 'in_progress';
  if (!lab.tasks.length && !add) return '';
  return `<div class="group-title">${esc(t('tasks.labour'))}</div>
    ${lab.tasks.length ? `<div class="card rows" data-labour>${lab.tasks.map((x) => `<a class="row" href="#/task/${esc(x.id)}"><span class="label">${esc(x.title)}<small>${esc(formatDate(x.date))} · ${esc(t(`tasks.status.${taskStatus(d, x)}`))}</small></span><span class="value">${esc(formatMoney(taskCost(d, x)))}</span>${icon('chev')}</a>`).join('')}
      <div class="row"><span class="label"><b>${esc(t('tasks.labourApproved'))}</b>${lab.waiting ? `<small>${esc(t('tasks.labourWaiting', { n: formatMoney(lab.waiting) }))}</small>` : ''}</span><span class="value"><b>${esc(formatMoney(lab.approved))}</b></span></div>
      ${lab.perHa !== null ? `<div class="row"><span class="label">${esc(t('tasks.perHa'))}</span><span class="value">${esc(formatMoney(lab.perHa))}</span></div>` : ''}</div>` : ''}
    ${add ? `<button class="btn quiet block" style="margin-top:8px" data-new-task>${icon('plus')}${esc(t('tasks.newOnField'))}</button>` : ''}`;
}

export function harvestDetail(d, h) {
  if (!h) return;
  recordDetail(d, 'harvests', h, { title: t('crops.harvestOf', { date: formatDate(h.date) }) });
}

// ---------- forms ----------

export function cycleSheet(d, farmId) {
  const year = today().slice(0, 4);
  const taken = new Set(d.rows.crop_cycles.filter((c) => c.farm_id === farmId).map((c) => c.code.toUpperCase()));
  newRecord(d, {
    table: 'crop_cycles',
    farmId,
    title: t('crops.newCycle'),
    fields: [['crop_id'], ['code', { hint: t('crops.codeHint') }], ['plot_id', { filter: isCropPlot }], ['sowing_date', { value: today() }], ['area_m2'], ['beds'], ['note']],
    mount: (sh) => {
      const crop = sh.querySelector('[name=crop_id]');
      const code = sh.querySelector('[name=code]');
      let touched = !!code.value;
      code.addEventListener('input', () => (touched = true));
      crop.addEventListener('change', () => {
        if (touched || !crop.value) return;
        const base = `${name(d, 'crops', crop.value).normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 5).toUpperCase()}-${year}-`;
        let n = 1;
        while (taken.has(`${base}${n}`)) n++;
        code.value = `${base}${n}`;
      });
    },
    saved: t('crops.cycleSaved'),
    after: (id) => (location.hash = `#/cycle/${id}`),
  });
}

// A harvest: the cycle, the product (the crop's own by default) and the quantity, in the
// crop's harvest unit (basin, heap…). It goes into the stock by itself.
export function harvestSheet(d, farmId, { cycle_id = null } = {}) {
  const open = (c) => c.status === 'in_progress';
  const items = d.rows.items.filter((i) => i.farm_id === farmId && i.type === 'harvest');
  const defaults = (cycleId) => {
    const c = cycleId ? d.byId.crop_cycles.get(cycleId) : null;
    const crop = c ? d.byId.crops.get(c.crop_id) : null;
    const item = crop && items.find((i) => i.name.toLowerCase().startsWith(crop.name.toLowerCase()));
    return { item_id: item?.id || null, unit_id: crop?.harvest_unit_id || item?.usual_unit_id || null };
  };
  const first = defaults(cycle_id);
  // The manager photographs the heap or the bags, on the spot (time and position kept).
  const manager = !can('harvests', roleOn(farmId), 'update');
  const held = { file: null, fields: null };
  let slot = null;
  const stores = storesOf(d, farmId);
  const tasksOf = (cycleId) => (x) => !x.review && (!cycleId || x.cycle_id === cycleId || !x.cycle_id);
  newRecord(d, {
    table: 'harvests',
    farmId,
    title: cycle_id ? t('crops.harvestFor', { code: d.byId.crop_cycles.get(cycle_id)?.code }) : t('crops.harvest'),
    fields: [
      ['date', { value: today() }],
      ['cycle_id', { value: cycle_id, filter: open }],
      ['item_id', { value: first.item_id, filter: (i) => ['harvest', 'animal_product', 'other'].includes(i.type) }],
      ['quantity'],
      ['unit_id', { value: first.unit_id, hint: t('crops.unitHint') }],
      ...(stores.length ? [['store_id', { label: t('stores.into'), filter: isStore, value: stores.length === 1 ? stores[0].id : null, hint: t('stores.harvestHint') }]] : []),
      ...(d.rows.work_tasks.some((x) => x.farm_id === farmId && !x.review) ? [['task_id', { label: t('stores.byTask'), filter: tasksOf(cycle_id), hint: t('stores.byTaskHint') }]] : []),
      ['note'],
    ],
    extra: proofHtml(t('tasks.photo.harvest'), t(manager ? 'stores.harvestPhotoHint' : 'stock.proofOptional')),
    prepare: () => {
      if (manager && !held.file) throw Object.assign(new Error('photo'), { code: 'harvest_photo_required' });
    },
    summary: () => (held.file ? [[t('tasks.photo.harvest'), t('tasks.photoTaken')]] : []),
    after: async (id) => {
      if (held.file) await addPhotos('harvests', { id, farm_id: farmId }, [held.file], null, slot.fields());
    },
    saved: t('crops.harvestSaved'),
    mount: (sh) => {
      slot?.at.stop();
      slot = proofSlot(sh, 'harvest', held);
      const cyc = sh.querySelector('[name=cycle_id]');
      cyc.addEventListener('change', () => {
        const v = defaults(cyc.value);
        if (v.item_id) sh.querySelector('[name=item_id]').value = v.item_id;
        if (v.unit_id) sh.querySelector('[name=unit_id]').value = v.unit_id;
      });
    },
  });
}

// One line per rainy day: how strong, and the millimetres when there is a rain gauge.
export function rainSheet(d, farmId) {
  newRecord(d, {
    table: 'rainfall',
    farmId,
    title: t('crops.rain'),
    fields: [['date', { value: today() }], ['strength', { value: 'medium' }], ['mm', { hint: t('crops.mmHint') }], ['note']],
    saved: t('crops.rainSaved'),
  });
}

// A soil analysis (optional): the plot, the lab's main results as on its bulletin, and a
// photo of the bulletin, which is enough on its own.
export function soilSheet(d, farmId) {
  const held = { file: null };
  const label = t('soil.photo');
  newRecord(d, {
    table: 'soil_tests',
    farmId,
    title: t('soil.new'),
    intro: `<p class="hint" style="margin-top:-6px">${esc(t('soil.intro'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['plot_id', { filter: isCropPlot }],
      ['lab'],
      ['ph'],
      ['organic_matter'],
      ['nitrogen', { hint: t('soil.asWritten') }],
      ['phosphorus'],
      ['potassium'],
      ['note'],
    ],
    extra: proofHtml(label, t('soil.photoHint')),
    mount: (sh) => wireProof(sh, held, label),
    prepare: () => (held.file ? [held.file] : []),
    saved: t('soil.saved'),
    after: async (id, row, files) => {
      if (files?.length) await addPhotos('soil_tests', { id, farm_id: farmId }, files, null);
    },
  });
}
