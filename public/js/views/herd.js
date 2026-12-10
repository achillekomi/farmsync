// One batch or one animal: headcount, age, stage and ration of the day, care due, its
// events, the owner's control weighings, eggs, photos, error reports and history.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, closeSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatAge, formatNumber, formatDate, formatMoney, relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, ENUMS, COUNT_EVENTS, isHousing, fillsLater, withdrawalProblem } from '../../shared/tables.js';
import {
  headcount, animalStatus, stageAt, rationToday, careDue, growthCheck, CARE_PHOTO_TYPES, scaleCheck, withdrawalUntil, eggWithdrawalUntil, withdrawalDates, lastWeighing, compareControl, birthsToRegister, eventsOf, nextTag,
  likelyFather, lineColour, eggStats, matingState, outsideFathers, broodsOf, housingOf, brokenNeedsPhoto, headcountGap, BROKEN_PHOTO_FROM,
} from '../../shared/livestock.js';
import { animalPicker } from '../ui/animal-pick.js';
import { newRecord, editRecord, detailRows } from '../ui/record.js';
import { displayValue, rowName } from '../ui/fields.js';
import { photosHtml, wirePhotos, addPhotos, proofHtml, wireProof } from '../ui/photos.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { matingSheet } from './breeding.js';
import { broodSheet, broodRow } from './broods.js';
import { moveSheet, movesHtml, animalMoveSheet, animalMovesHtml } from './moves.js';
import { feedSheet } from './today.js';
import { saleSheet, moneyDetail, payAccount, cashFirst } from './money.js';
import { visitSheet, visitsHtml, wireVisits } from './vet.js';
import { saleAmount, ownersSale } from '../../shared/money.js';
import { recordMoney } from '../../shared/report.js';
import { vetUseCost, expectedDose, wholeVials, inUsual, onlyExpired } from '../../shared/vet.js';
import { stockUnit, eggsWithheld } from '../../shared/stock.js';
import { weighingsOf, expectedCurve, weightGap, unexplained } from '../../shared/weights.js';
import { daysBetween, GROWTH_GAP } from '../../shared/livestock.js';

const KEY = { batches: 'batch_id', animals: 'animal_id' };
const BATCH_COLS = ['species_id', 'code', 'arrival_date', 'age_at_arrival_days', 'initial_headcount', 'plot_id', 'purchase_cost', 'account_id', 'status', 'note'];
const ANIMAL_COLS = ['species_id', 'tag', 'sex', 'birth_date', 'origin', 'mother_id', 'father_id', 'line_colour_id', 'plot_id', 'pen', 'status', 'note'];
// A bought animal also shows when it was bought, its price and who paid.
const PURCHASE_COLS = ['purchase_date', 'purchase_cost', 'account_id'];
// An animal that is no longer "bought" loses its purchase date, price and account
// (the server refuses them on any other origin).
const clearPurchase = (row) => (changed, merged) => {
  if (merged.origin !== 'bought') for (const c of PURCHASE_COLS) if (row[c] != null) changed[c] = null;
};
const animalCols = (row) => (row.origin === 'bought' ? ANIMAL_COLS.flatMap((c) => (c === 'origin' ? [c, ...PURCHASE_COLS] : [c])) : ANIMAL_COLS);

// The site of a housing, when the farm has more than one (otherwise it says nothing).
function siteName(d, plotId) {
  const plot = plotId && d.byId.plots.get(plotId);
  if (!plot?.site_id || d.rows.sites.filter((x) => x.farm_id === plot.farm_id).length < 2) return null;
  return d.byId.sites.get(plot.site_id)?.name || null;
}

const gone = (content, title) => {
  setChrome({ title, back: true });
  content.innerHTML = `<div class="empty">${icon('paw')}<strong>${esc(t('herd.goneTitle'))}</strong>${esc(t('herd.goneText'))}</div>`;
};

export function herdView(d, target, id, content) {
  const row = d.rows[target].find((r) => r.id === id);
  if (!row) return gone(content, t('nav.animals'));
  const day = today();
  const role = roleOn(row.farm_id);
  const farm = d.farmMap.get(row.farm_id);
  const sp = d.byId.species.get(row.species_id);
  const isBatch = target === 'batches';
  setChrome({ title: isBatch ? t('herd.batchTitle', { code: row.code }) : t('herd.animalTitle', { tag: row.tag }), back: true });

  const heads = isBatch ? headcount(d, row) : null;
  const st = stageAt(d, target, row, day);
  const ration = rationToday(d, target, row, day, heads);
  const status = isBatch ? row.status : animalStatus(d, row);
  const care = careDue(d, target, row, day);
  const withdrawal = withdrawalUntil(d, target, row, day);
  const eggWithdrawal = isBatch && farm?.module_layers ? eggWithdrawalUntil(d, row, day) : null;
  const weighing = lastWeighing(d, target, row);
  const growth = status === 'active' || status === 'present' ? growthCheck(d, target, row, day) : null;
  const canEvent = can('livestock_events', role, 'create');
  const owner = can('control_weighings', role, 'create');

  const stats = `<div class="stat">
    ${isBatch ? `<div class="card"><b data-heads>${esc(formatNumber(heads))}</b><small>${esc(t('herd.headsNow'))}</small></div>` : `<div class="card"><b>${esc(t(`enum.${row.sex}`))}</b><small>${esc(t(`enum.${status}`))}</small></div>`}
    <div class="card"><b>${esc(st.age === null ? '—' : formatAge(st.age))}</b><small>${esc(t('herd.age'))}</small></div>
    <div class="card"><b class="small">${esc(st.stage?.stage || '—')}</b><small>${esc(t('herd.stage'))}</small></div></div>`;

  const feed = ration && (status === 'active' || status === 'present')
    ? `<div class="card rows">
        <div class="row"><span class="label">${esc(t('herd.rationToday'))}<small>${esc(ration.feedId ? rowName(d, 'items', d.byId.items.get(ration.feedId)) : '')}</small></span>
          <span class="value"><b data-ration>${esc(isBatch ? t('herd.kg', { n: formatNumber(ration.kg) }) : t('herd.grams', { n: formatNumber(ration.grams) }))}</b>${isBatch ? `<small>${esc(t('herd.gramsPerHead', { n: formatNumber(ration.grams) }))}</small>` : ''}</span></div>
        ${st.next ? `<div class="row"><span class="label">${esc(t('herd.nextStage', { stage: st.next.stage }))}</span><span class="value">${esc(formatDate(st.nextDate))}</span></div>` : ''}
        ${weighing ? `<div class="row"><span class="label">${esc(t('herd.lastWeighing', { date: formatDate(weighing.event.date) }))}</span><span class="value">${esc(t('herd.kgEach', { n: formatNumber(weighing.weight) }))}${weighing.gap !== null ? `<small class="${Math.abs(weighing.gap) > 15 ? 'late' : ''}">${esc(t('herd.vsExpected', { gap: signed(weighing.gap), kg: formatNumber(weighing.expected) }))}</small>` : ''}</span></div>` : ''}
      ${can('stock_movements', role, 'create') ? `<div class="row"><button class="btn primary block" data-give>${esc(t('today.giveFeed'))}</button></div>` : ''}
      </div>`
    : '';

  const alerts = [
    ...care.map((c) => `<div class="row"><span class="label">${esc(c.plan.intervention)}<small>${esc(c.lastDone ? t('herd.careLast', { date: formatDate(c.lastDone) }) : '')}</small></span>
      <span class="status ${c.state === 'overdue' ? 'refused' : 'pending'}">${esc(t(c.state === 'overdue' ? 'herd.overdueOn' : 'herd.dueOn', { date: formatDate(c.due) }))}</span>
      ${canEvent ? `<button class="btn small" data-care="${esc(c.plan.id)}">${esc(t('herd.careDone'))}</button>` : ''}</div>`),
    withdrawal ? `<div class="row"><span class="label">${icon('alert')} ${esc(t('herd.noSaleBefore', { date: formatDate(withdrawal) }))}</span></div>` : '',
    eggWithdrawal ? `<div class="row"><span class="label">${icon('alert')} ${esc(t('herd.eggsWithheld', { date: formatDate(eggWithdrawal) }))}</span></div>` : '',
    growth ? growthRow(growth, canEvent) : '',
  ].filter(Boolean);

  const births = !isBatch && birthsToRegister(d, row, day);
  const young = !isBatch ? d.rows.animals.filter((a) => a.mother_id === row.id || a.father_id === row.id) : [];
  const matings = !isBatch ? d.rows.matings.filter((m) => m.female_id === row.id || m.male_id === row.id).sort((a, b) => b.date.localeCompare(a.date)) : [];

  const events = eventsOf(d, target, id).sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at);
  const controls = owner ? d.rows.control_weighings.filter((c) => c[KEY[target]] === id).sort((a, b) => b.date.localeCompare(a.date)) : [];
  const sales = d.rows.sales.filter((x) => x[KEY[target]] === id).sort((a, b) => b.date.localeCompare(a.date));
  const canSell = can('sales', role, 'create') && (status === 'active' || status === 'present') && (!isBatch || heads > 0);
  const broods = isBatch && sp?.group_name === 'poultry' ? broodsOf(d, id) : null;
  const hatchedFrom = isBatch ? d.rows.broods.find((b) => b.chicks_batch_id === id) : null;
  const eggs = isBatch && farm?.module_layers ? d.rows.egg_collections.filter((e) => e.batch_id === id).sort((a, b) => b.date.localeCompare(a.date)) : null;

  content.innerHTML = `
    ${d.rows.correction_requests.some((r) => r.record_id === id && r.status === 'open') ? `<p class="flag-note">${icon('flag')}${esc(t('reports.flag'))}</p>` : ''}
    <div class="detail-title">${esc(isBatch ? row.code : row.tag)}<small class="sub">${esc([sp?.name, housingOf(d, target, row) ? displayValue(d, target, 'plot_id', housingOf(d, target, row)) : null, siteName(d, housingOf(d, target, row))].filter(Boolean).join(' · '))}</small></div>
    ${stats}
    ${births ? `<div class="callout ${births.late ? 'bad' : ''}"><b>${esc(t('herd.youngToRegister', { n: births.missing }))}</b>${esc(births.late ? ` ${t('herd.youngLate', { date: formatDate(births.date) })}` : '')}
      ${can('animals', role, 'create') ? `<button class="btn primary block" style="margin-top:10px" data-register>${esc(t('herd.registerYoung'))}</button>` : ''}</div>` : ''}
    ${feed}
    ${alerts.length ? `<div class="group-title">${esc(t('herd.toDo'))}</div><div class="card rows">${alerts.join('')}</div>` : ''}
    ${canEvent ? `<button class="btn primary block big" style="margin-top:16px" data-event>${icon('plus')}${esc(t('herd.addEvent'))}</button>` : ''}
    ${canSell ? `<button class="btn quiet block" style="margin-top:8px" data-sell>${icon('tag')}${esc(t('money.sell'))}</button>` : ''}
    ${eggs ? `<button class="btn quiet block" style="margin-top:8px" data-eggs>${esc(t('eggs.add'))}</button>` : ''}
    ${isBatch && can('batch_moves', role, 'create') && status === 'active' && heads > 0 ? `<button class="btn quiet block" style="margin-top:8px" data-move>${esc(t('move.button'))}</button>` : ''}
    ${!isBatch && can('animal_moves', role, 'create') && status === 'present' ? `<button class="btn quiet block" style="margin-top:8px" data-amove>${esc(t('amove.button'))}</button>` : ''}
    ${broods && can('broods', role, 'create') && status === 'active' ? `<button class="btn quiet block" style="margin-top:8px" data-brood>${esc(t('brood.setEggs'))}</button>` : ''}
    ${owner ? `<button class="btn quiet block" style="margin-top:8px" data-control>${icon('scale')}${esc(t('control.add'))}</button>` : ''}
    ${!isBatch && row.sex === 'female' && can('matings', role, 'create') ? `<button class="btn quiet block" style="margin-top:8px" data-mating>${icon('heart')}${esc(t('breeding.new'))}</button>` : ''}

    ${weightHtml(d, target, row, explainable(d, target, row, role))}
    <div class="group-title">${esc(t('herd.events'))}</div>
    ${events.length ? `<div class="card rows">${events.map((e) => eventRow(d, e)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('herd.noEvents'))}</p>`}
    ${sales.length ? `<div class="group-title">${esc(t('money.salesOf'))}</div><div class="card rows">${sales
      .map((x) => `<button class="row" data-sale="${esc(x.id)}"><span class="label">${esc(formatDate(x.date))}<small>${esc([x.quantity_heads ? t('money.headsN', { n: x.quantity_heads }) : '', x.customer_id ? rowName(d, 'customers', d.byId.customers.get(x.customer_id)) : ''].filter(Boolean).join(' · '))}</small></span><span class="value">${ownersSale(x) ? `<small>${esc(t('money.ownersAccount'))}</small>` : esc(formatMoney(saleAmount(x)))}</span>${icon('chev')}</button>`)
      .join('')}</div>` : ''}
    ${visitsHtml(d, KEY[target], id)}
    ${can('owner_expenses', role, 'read') ? moneyHtml(d, target, row) : ''}
    ${controls.length ? `<div class="group-title">${esc(t('control.title'))}</div><div class="card rows">${controls.map((c) => controlRow(d, target, row, c)).join('')}</div>` : ''}
    ${eggs && eggs.length ? `<div class="group-title">${esc(t('eggs.title'))}</div><div class="card rows">${eggs.slice(0, 14).map((e) => eggRow(d, row, heads, e)).join('')}</div>` : ''}
    ${broods && broods.length ? `<div class="group-title">${esc(t('brood.title'))}</div><div class="card rows">${broods.slice(0, 10).map((b) => broodRow(d, b, day)).join('')}</div>` : ''}
    ${isBatch ? movesHtml(d, row) : animalMovesHtml(d, row)}
    ${hatchedFrom ? `<div class="card rows" style="margin-top:12px"><a class="row" href="#/brood/${esc(hatchedFrom.id)}"><span class="label">${esc(t('brood.bornFrom'))}<small>${esc(t('brood.titleOn', { date: formatDate(hatchedFrom.set_date) }))}</small></span>${icon('chev')}</a></div>` : ''}
    ${!isBatch && (young.length || matings.length) ? familyHtml(d, row, young, matings) : ''}

    <div class="group-title">${esc(t('herd.details'))}</div>
    <div class="card rows">${detailRows(d, target, row, isBatch ? BATCH_COLS : animalCols(row))}
      ${!isBatch && lineColour(d, row) && !row.line_colour_id ? `<div class="row"><span class="label">${esc(t('herd.lineFromFather'))}</span><span class="value">${esc(rowName(d, 'collar_colours', d.byId.collar_colours.get(lineColour(d, row))))}</span></div>` : ''}
    </div>
    ${photosHtml(d, target, id, row.farm_id)}
    ${reportsBlockHtml(d, target, id, row.farm_id)}
    ${historyHtml(d, target, id)}
    ${can(target, role, 'delete') ? `<button class="btn danger block" style="margin-top:24px" data-delete>${esc(isBatch ? t('herd.deleteBatch') : t('herd.deleteAnimal'))}</button>` : ''}
    <p class="hint" style="text-align:center;margin-top:16px">${esc(t('herd.createdBy', { who: userName(d, row.created_by), when: relTime(row.created_at) }))}${d.pending.has(id) ? ` ${esc(t('herd.notSent'))}` : ''}</p>`;

  content.onclick = null;
  $$('[data-edit]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const col = b.dataset.edit;
        const sh = editRecord(d, target, row, [[col, editOptions(target, col, row)]], undefined, target === 'animals' && col === 'origin' ? { prepare: clearPurchase(row) } : {});
        // A parent is chosen by its photo, among the animals of the same species.
        if (col === 'mother_id' || col === 'father_id') animalPicker(d, $(`[name=${col}]`, sh), { species: () => row.species_id });
      })
  );
  const on = (sel, fn) => $(sel, content) && ($(sel, content).onclick = fn);
  on('[data-event]', () => eventChooser(d, target, row));
  on('[data-give]', () => feedSheet(d, target, row));
  on('[data-control]', () => controlSheet(d, target, row));
  on('[data-eggs]', () => eggSheet(d, row));
  on('[data-brood]', () => broodSheet(d, row.farm_id, row));
  on('[data-move]', () => moveSheet(d, row));
  on('[data-amove]', () => animalMoveSheet(d, row));
  on('[data-sell]', () => saleSheet(d, row.farm_id, { [KEY[target]]: id }));
  $$('[data-sale]', content).forEach((b) => (b.onclick = () => moneyDetail(d, 'sales', d.byId.sales.get(b.dataset.sale))));
  on('[data-register]', () => registerYoung(d, row));
  on('[data-mating]', () => matingSheet(d, row.farm_id, { female_id: row.id }));
  const weigh = $('[data-weighnow]', content);
  if (weigh) weigh.onclick = () => eventSheet(d, target, row, 'weighing');
  on('[data-explain]', () => explainSheet(d, target, row));
  $$('[data-care]', content).forEach((b) => (b.onclick = () => careSheet(d, target, row, b.dataset.care)));
  $$('[data-event-id]', content).forEach((b) => (b.onclick = () => eventDetail(d, d.byId.livestock_events.get(b.dataset.eventId))));
  $$('[data-egg-id]', content).forEach((b) => (b.onclick = () => eggDetail(d, d.byId.egg_collections.get(b.dataset.eggId))));
  on('[data-delete]', () =>
    deleteSheet(target, id, isBatch ? row.code : row.tag, () => {
      toast(t('herd.deleted'));
      location.hash = '#/animals';
    })
  );
  wireVisits(d, content);
  wirePhotos(d, content, target, row);
  wireReports(d, content, target, row);
}

const signed = (n) => (n > 0 ? `+${n}` : String(n));
// The owner's result of a batch or an animal since the start: what it cost, what it brought.
function moneyHtml(d, target, row) {
  const m = recordMoney(d, target, row, today());
  if (!m.cost && !m.sold) return '';
  const line = (key, n, extra = '') => `<div class="row"><span class="label">${esc(t(key))}</span><span class="value${extra}">${esc(formatMoney(n))}</span></div>`;
  return `<div class="group-title">${esc(t('herd.money'))}</div>
    <div class="card rows" data-money>${line('herd.moneyPurchase', m.purchase)}${line('herd.moneyFeed', m.feed)}${line('herd.moneyCare', m.care)}${m.other ? line('herd.moneyOther', m.other) : ''}
      ${target === 'batches' && m.perHead ? `<div class="row"><span class="label">${esc(t('herd.moneyCost'))}<small>${esc(t('board.costPerHead', { n: formatMoney(m.perHead) }))}</small></span><span class="value">${esc(formatMoney(m.cost))}</span></div>` : line('herd.moneyCost', m.cost)}
      ${line('herd.moneySold', m.sold, ' pos')}
      <div class="row"><span class="label"><b>${esc(t('herd.moneyResult'))}</b></span><span class="value"><b data-result class="${m.result < 0 ? 'neg' : 'pos'}">${esc(formatMoney(m.result))}</b></span></div></div>
    <p class="hint" style="margin:8px 4px 0">${esc(t('herd.moneyHint'))}</p>`;
}

const editOptions = (target, col, row) =>
  col === 'origin' && row?.origin === 'bought' && PURCHASE_COLS.some((c) => row[c])
    ? { hint: t('herd.originClearsPurchase') }
    : col === 'plot_id' ? { filter: isHousing } : col === 'mother_id' ? { filter: (a) => a.sex === 'female' } : col === 'father_id' ? { filter: (a) => a.sex === 'male' } : col === 'species_id' ? { filter: (s) => (target === 'batches' ? s.tracking !== 'individual' : s.tracking !== 'batch') } : {};

// One line of the event list: date, what, how many, details.
function eventRow(d, e) {
  const bits = [];
  const b = e.type === 'headcount' && e.batch_id ? d.byId.batches.get(e.batch_id) : null;
  if (b) {
    const g = headcountGap(d, b, e);
    bits.push(t('herd.headcountLine', { n: formatNumber(g.counted), expected: formatNumber(g.expected), gap: g.gap > 0 ? `+${g.gap}` : g.gap }));
  } else if (e.count) bits.push(t('herd.nHeads', { n: formatNumber(e.count) }));
  if (e.average_weight_kg) bits.push(t('herd.kgEach', { n: formatNumber(e.average_weight_kg) }));
  if (e.growth_cause) bits.push(t(`enum.${e.growth_cause}`));
  if (e.health_plan_id) bits.push(d.byId.health_plan.get(e.health_plan_id)?.intervention || '');
  if (e.disease_id) bits.push(rowName(d, 'diseases', d.byId.diseases.get(e.disease_id)));
  if (e.product_id) bits.push(rowName(d, 'items', d.byId.items.get(e.product_id)));
  if (e.cost) bits.push(formatMoney(e.cost));
  if (e.note) bits.push(e.note);
  const flag = d.rows.correction_requests.some((r) => r.record_id === e.id && r.status === 'open');
  return `<button class="row" data-event-id="${esc(e.id)}"><span class="label"><b>${esc(t(`enum.${e.type}`))}</b> ${esc(formatDate(e.date))}${flag ? ` ${icon('flag')}` : ''}
    <small>${esc(bits.filter(Boolean).join(' · '))}</small></span>${d.pending.has(e.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

function controlRow(d, target, row, c) {
  const cmp = compareControl(d, target, row, c);
  const parts = [];
  if (cmp.manager) parts.push(t('control.vsManager', { kg: formatNumber(cmp.manager.average_weight_kg), date: formatDate(cmp.manager.date), gap: signed(cmp.gapManager) }));
  if (cmp.expected) parts.push(t('control.vsExpected', { kg: formatNumber(cmp.expected), gap: signed(cmp.gapExpected) }));
  const bad = Math.abs(cmp.gapManager ?? 0) > 15;
  return `<div class="row"><span class="label"><b>${esc(t('herd.kgEach', { n: formatNumber(c.average_weight_kg) }))}</b> ${esc(formatDate(c.date))}${c.sample_count ? ` · ${esc(t('control.sample', { n: c.sample_count }))}` : ''}
    <small class="${bad ? 'late' : ''}">${esc(parts.join(' · '))}</small></span></div>`;
}

function eggRow(d, batch, heads, e) {
  const s = eggStats(d, batch, heads, e);
  const photo = d.attachments.some((a) => a.parent_table === 'egg_collections' && a.parent_id === e.id);
  const held = eggsWithheld(d, e);
  return `<button class="row" data-egg-id="${esc(e.id)}"><span class="label">${esc(formatDate(e.date))}${photo ? ` ${icon('camera')}` : ''}<small>${esc(t('eggs.line', { good: s.good, broken: e.eggs_broken || 0, trays: s.trays }))}${held ? ` · ${esc(t('eggs.withheldShort'))}` : ''}</small></span>
    <span class="value">${s.rate !== null ? esc(t('eggs.rate', { pct: Math.round(s.rate * 100) })) : ''}</span>${icon('chev')}</button>`;
}

// A collection: its numbers, the photo of the broken eggs, reports and history.
export function eggDetail(d, e) {
  if (!e) return;
  const cols = ['date', 'eggs_collected', 'eggs_broken', 'note'].filter((c) => e[c] !== null && e[c] !== undefined && e[c] !== '');
  const sh = openSheet(
    `<h3>${esc(t('eggs.title'))}, ${esc(formatDate(e.date))}</h3>
     <div class="card rows">${detailRows(d, 'egg_collections', e, cols)}</div>
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, e.created_by), when: relTime(e.created_at) }))}</p>
     ${photosHtml(d, 'egg_collections', e.id, e.farm_id)}
     ${reportsBlockHtml(d, 'egg_collections', e.id, e.farm_id)}
     ${historyHtml(d, 'egg_collections', e.id)}`
  );
  $$('[data-edit]', sh).forEach((b) => (b.onclick = () => editRecord(d, 'egg_collections', e, [[b.dataset.edit]])));
  wirePhotos(d, sh, 'egg_collections', e);
  wireReports(d, sh, 'egg_collections', e);
}

function familyHtml(d, row, young, matings) {
  const name = (id) => d.byId.animals.get(id)?.tag || '?';
  return `<div class="group-title">${esc(t('herd.family'))}</div><div class="card rows">
    ${matings
      .map((m) => {
        const s = matingState(d, m);
        const other = m.female_id === row.id ? m.male_id : m.female_id;
        return `<a class="row" href="#/animal/${esc(other)}"><span class="label">${esc(t('breeding.matingWith', { tag: name(other), date: formatDate(m.date) }))}
          <small>${esc(s.born ? t('breeding.born') : s.expected ? t('breeding.expected', { date: formatDate(s.expected) }) : '')}</small></span>${icon('chev')}</a>`;
      })
      .join('')}
    ${young.length ? `<div class="row"><span class="label">${esc(t('herd.young', { n: young.length }))}<small>${esc(young.map((a) => a.tag).sort().join(', '))}</small></span></div>` : ''}
  </div>`;
}

// A weighing to do, or a weight too far under the expected one.
function growthRow(g, canEvent) {
  const text =
    g.kind === 'growth_low'
      ? t('herd.growthLow', { gap: g.gap, kg: formatNumber(g.weight), expected: formatNumber(g.expected) })
      : g.last
        ? t('herd.weighingDue', { date: formatDate(g.last) })
        : t('herd.neverWeighed');
  return `<div class="row"><span class="label">${icon('scale')} ${esc(text)}</span>
    <span class="status ${g.kind === 'growth_low' ? 'refused' : 'pending'}">${esc(t(g.kind === 'growth_low' ? 'herd.growthCheck' : 'herd.toWeigh'))}</span>
    ${canEvent && g.kind === 'weighing_due' ? `<button class="btn small" data-weighnow>${esc(t('herd.weighNow'))}</button>` : ''}</div>`;
}

// The manager's latest weighing when it is far under the expected weight (the owner's
// control weighing may be the latest of all: the explanation is the manager's).
function lowEvent(d, target, row) {
  const last = weighingsOf(d, target, row).filter((w) => w.by === 'manager').pop();
  return last && last.gap !== null && last.gap < -GROWTH_GAP ? last.event : null;
}

// Can this person give the explanation of the last low weighing (the manager, later)?
function explainable(d, target, row, role) {
  const later = fillsLater('livestock_events', role);
  return !!(later?.includes('growth_cause') && unexplained(d, target, row));
}

// The manager explains, once, why the last weighing is far under the expected weight.
function explainSheet(d, target, row) {
  const w = unexplained(d, target, row);
  if (!w) return;
  editRecord(d, 'livestock_events', w.event, [['growth_cause', { required: true }], ['growth_note']], t('weights.explainTitle', { kg: formatNumber(w.kg), expected: formatNumber(w.expected), gap: w.gap }));
}

// ---------- weight curve ----------

// The weight curve of a batch or an animal: the manager's weighings, the owner's control
// weighings (when this phone holds them) and the expected weight, with the gain per day.
function weightHtml(d, target, row, canExplain) {
  const list = weighingsOf(d, target, row);
  if (!list.length) return '';
  const mine = list.filter((w) => w.by === 'manager');
  const last = mine[mine.length - 1];
  const first = mine[0];
  const lines = [];
  if (last?.gain !== null && last?.gain !== undefined)
    lines.push(t('weights.lastGain', { n: signed(last.gain), date: formatDate(mine[mine.length - 2].date), expected: last.expectedGain !== null ? t('weights.expectedPart', { n: last.expectedGain }) : '' }));
  if (mine.length > 2) {
    const days = daysBetween(first.date, last.date);
    const gain = days > 0 ? Math.round(((last.kg - first.kg) * 1000) / days) : null;
    const exp = days > 0 && first.expected !== null && last.expected !== null ? Math.round(((last.expected - first.expected) * 1000) / days) : null;
    if (gain !== null) lines.push(t('weights.allGain', { n: signed(gain), date: formatDate(first.date), expected: exp !== null ? t('weights.expectedPart', { n: exp }) : '' }));
  }
  // The manager's last weighing far under the expected weight: his explanation, or a
  // button for him to give it.
  const ev = lowEvent(d, target, row);
  const why = ev
    ? `<div class="callout${ev.growth_cause ? '' : ' bad'}" data-why style="margin:10px 0 0">${esc(t('weights.lowLine', { kg: formatNumber(last.kg), expected: formatNumber(last.expected), gap: last.gap, date: formatDate(last.date) }))}<br>${esc(
        ev.growth_cause ? t('weights.causeLine', { cause: t(`enum.${ev.growth_cause}`), note: ev.growth_note || '' }).replace(/ · $/, '') : t('weights.noCause')
      )}${canExplain ? `<button class="btn small block" style="margin-top:8px" data-explain>${esc(t('weights.explain'))}</button>` : ''}</div>`
    : '';
  return `<div class="group-title">${esc(t('weights.title'))}</div>
    <div class="card" data-weight-chart style="padding:12px 14px">${weightChart(d, target, row, list)}
      ${lines.map((l) => `<p class="hint" style="margin:6px 0 0">${esc(l)}</p>`).join('')}${why}</div>`;
}

function weightChart(d, target, row, list) {
  const W = 340;
  const H = 180;
  const left = 34;
  const right = W - 10;
  const top = 14;
  const base = 146;
  // Along the age when it is known, otherwise along the days since the first weighing.
  const byAge = list.every((w) => w.age !== null);
  const xOf = (w) => (byAge ? w.age : daysBetween(list[0].date, w.date));
  const x0 = Math.min(...list.map(xOf));
  const x1 = Math.max(...list.map(xOf));
  const curve = byAge ? expectedCurve(d, row.species_id, x0, x1) : [];
  const kgs = [...list.map((w) => w.kg), ...curve.map((p) => p.kg)];
  const lo = Math.max(0, Math.min(...kgs) * 0.9);
  const hi = Math.max(...kgs) * 1.05 || 1;
  const x = (v) => (x1 === x0 ? (left + right) / 2 : left + ((right - left) * (v - x0)) / (x1 - x0));
  const y = (kg) => base - ((base - top) * (kg - lo)) / (hi - lo || 1);
  const mine = list.filter((w) => w.by === 'manager');
  const owner = list.filter((w) => w.by === 'owner');
  const tip = (w) => `${formatDate(w.date)} : ${t('herd.kg', { n: formatNumber(w.kg) })}${w.expected ? ` (${t('weights.expectedShort', { v: t('herd.kg', { n: formatNumber(w.expected) }) })})` : ''}`;
  const xLabel = (w) => (byAge ? t('weights.ageDays', { n: w.age }) : formatDate(w.date).slice(0, 5));
  const ends = [list[0], list[list.length - 1]].filter((w, i, a) => i === 0 || xOf(w) !== xOf(a[0]));
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="${esc(t('weights.title'))}">
    <line x1="${left}" x2="${right}" y1="${base}" y2="${base}" class="c-base"/>
    <text x="0" y="${top + 4}" class="c-axis">${esc(formatNumber(Math.round(hi * 10) / 10))}</text>
    <text x="0" y="${base}" class="c-axis">${esc(formatNumber(Math.round(lo * 10) / 10))}</text>
    <text x="0" y="${base + 30}" class="c-axis">kg</text>
    ${curve.length > 1 ? `<polyline points="${curve.map((p) => `${x(p.age)},${y(p.kg)}`).join(' ')}" class="c-exp"/>` : ''}
    ${mine.length > 1 && x1 > x0 ? `<polyline points="${mine.map((w) => `${x(xOf(w))},${y(w.kg)}`).join(' ')}" class="c-line"/>` : ''}
    ${mine.map((w) => `<circle cx="${x(xOf(w))}" cy="${y(w.kg)}" r="4" class="c-dot${w.gap !== null && w.gap < -GROWTH_GAP ? ' low' : ''}"><title>${esc(tip(w))}</title></circle>`).join('')}
    ${owner.map((w) => `<rect x="${x(xOf(w)) - 4}" y="${y(w.kg) - 4}" width="8" height="8" class="c-ctl"><title>${esc(`${t('weights.byOwner')} · ${tip(w)}`)}</title></rect>`).join('')}
    ${ends.map((w, i) => `<text x="${x(xOf(w))}" y="${base + 16}" text-anchor="${ends.length === 1 ? 'middle' : i === 0 ? 'start' : 'end'}" class="c-axis">${esc(xLabel(w))}</text>`).join('')}
    ${mine.length ? `<text x="${x(xOf(mine[mine.length - 1]))}" y="${y(mine[mine.length - 1].kg) - 9}" text-anchor="end" class="c-val">${esc(t('herd.kg', { n: formatNumber(mine[mine.length - 1].kg) }))}</text>` : ''}
  </svg>
  <div class="c-legend"><span><i class="c-in"></i>${esc(t('weights.legendWeighed'))}</span>${curve.length > 1 ? `<span><i class="c-exp"></i>${esc(t('weights.legendExpected'))}</span>` : ''}${owner.length ? `<span><i class="c-out"></i>${esc(t('weights.legendControl'))}</span>` : ''}</div>`;
}

// ---------- events ----------

// The columns asked for each kind of event (beyond the date).
function eventFields(d, target, row, type) {
  const heads = target === 'batches';
  const count = (label) => ['count', { required: heads && COUNT_EVENTS.includes(type), label }];
  const plan = ['health_plan_id', { filter: (p) => p.species_id === row.species_id, label: t('event.planLabel') }];
  const date = ['date', { value: today() }];
  // Money paid now for it leaves an account (a product taken from the stock is not paid
  // again: its quantity is asked below the form, and it is costed at its average price).
  const paid = [['cost', { hint: t('event.costHint') }], ['account_id', { label: t('herd.paidWith'), value: null, filter: payAccount(row.farm_id) }]];
  // The "do not sell before" dates (filled in from the product's withdrawal periods);
  // the eggs' one only for a batch on a farm with layers.
  const withdrawal = [['withdrawal_until'], ...(heads && d.farmMap.get(row.farm_id)?.module_layers ? [['egg_withdrawal_until']] : [])];
  switch (type) {
    case 'birth':
      return [date, ['count', { required: true, label: t('event.youngBorn') }], ['note']];
    case 'death':
      return [date, ...(heads ? [count(t('event.deadCount'))] : []), ['disease_id', { label: t('event.cause'), required: true, hint: t('event.causeHint') }], ['symptoms'], ['note']];
    case 'illness':
      return [date, ...(heads ? [count(t('event.sickCount'))] : []), ['disease_id'], ['symptoms'], ['product_id', { filter: (i) => i.type === 'vet_product' }], ...paid, ...withdrawal, ['note']];
    case 'vaccine':
    case 'deworming':
    case 'care':
      return [date, plan, ['product_id', { filter: (i) => i.type === 'vet_product' }], ...(heads ? [count(t('event.treatedCount'))] : []), ...paid, ...withdrawal, ['note']];
    case 'weighing':
      return [date, ['average_weight_kg', { required: true }], ...(heads ? [['count', { label: t('event.weighedCount') }]] : []), ['growth_cause'], ['growth_note'], ['note']];
    case 'purchase':
      return [date, count(t('event.boughtCount')), ['cost'], ['account_id', { label: t('herd.paidWith'), value: cashFirst(d, row.farm_id), filter: payAccount(row.farm_id) }], ['note']];
    case 'headcount':
      return [date, ['count', { required: true, label: t('event.countedHeads'), hint: t('event.countedHint') }], ['note']];
    default: // culling, consumed or given
      return [date, ...(heads ? [count()] : []), ['note']];
  }
}

// Which kinds of event make sense here: births only on a female.
function eventTypes(target, row) {
  return ENUMS.event_type.filter((ty) => (ty === 'birth' ? target === 'animals' && row.sex === 'female' : ty === 'purchase' || ty === 'headcount' ? target === 'batches' : true));
}

function eventChooser(d, target, row) {
  const options = eventTypes(target, row).map((ty) => [ty, t(`enum.${ty}`)]);
  if (can('vet_visits', roleOn(row.farm_id), 'create')) options.push(['vet_visit', t('vet.visit')]);
  pickSheet(t('herd.addEvent'), options, null, (type) =>
    type === 'vet_visit' ? visitSheet(d, row.farm_id, { [KEY[target]]: row.id, species_id: row.species_id }) : eventSheet(d, target, row, type)
  );
}

export function eventSheet(d, target, row, type, values = {}) {
  // A vaccine or a deworming: a photo of the product (vial, box) as proof. A weighing:
  // a photo of each animal on the scale (the server reads the weight for the owner).
  // The manager must take them; the owner may.
  // A death: a photo of the dead animals, so the owner sees them from afar.
  const weighing = type === 'weighing';
  const death = type === 'death';
  const proof = weighing || death || CARE_PHOTO_TYPES.includes(type);
  const role = roleOn(row.farm_id);
  const mustProve = proof && (!can('livestock_events', role, 'update') || !!fillsLater('livestock_events', role));
  const held = { files: [] };
  const slotText = () => (weighing ? (held.files.length ? t('event.scalePhotos', { n: held.files.length }) : t('event.scalePhoto')) : death ? t('event.deathPhoto') : t('event.photo'));
  const showHeld = (sh) => {
    const slot = $('[data-kind=proof]', sh);
    if (!slot) return;
    const last = held.files[held.files.length - 1];
    slot.classList.toggle('done', !!last);
    $('img', slot)?.remove();
    $('span', slot).textContent = slotText();
    if (last) {
      const img = new Image();
      img.alt = slotText();
      img.src = URL.createObjectURL(last);
      slot.prepend(img);
    }
  };
  const hint = weighing ? (mustProve ? 'event.scaleHint' : 'event.scaleOptional') : death ? (mustProve ? 'event.deathPhotoHint' : 'event.deathPhotoOptional') : mustProve ? 'event.photoHint' : 'event.photoOptional';
  // A care with a product: how much of it was taken from the stock (it leaves the stock
  // and its average price counts in the cost of the batch or the animal).
  const care = ['illness', 'vaccine', 'deworming', 'care'].includes(type) && can('stock_movements', roleOn(row.farm_id), 'create');
  const stockHtml = care
    ? `<label class="field"><span data-stock-label>${esc(t('event.fromStock'))}</span><input class="input" type="number" inputmode="decimal" min="0" step="any" data-stock-qty></label><p class="hint" data-dose style="margin:-6px 4px 8px"></p><p class="hint" data-stock-hint style="margin:0 4px 14px">${esc(t('event.fromStockHint'))}</p>`
    : '';
  newRecord(d, {
    table: 'livestock_events',
    farmId: row.farm_id,
    title: t('event.title', { what: t(`enum.${type}`), name: target === 'batches' ? row.code : row.tag }),
    fields: eventFields(d, target, row, type),
    fixed: { [KEY[target]]: row.id, type },
    values,
    extra: stockHtml + (proof
      ? `<div class="files photo-pair"><label class="tile add photo-slot" data-kind="proof">${icon('camera')}<span>${esc(slotText())}</span><input type="file" accept="image/*" capture="environment" class="hidden" data-proof></label></div><p class="hint" style="margin:6px 4px 14px">${esc(t(hint))}</p>`
      : ''),
    mount: (sh) => {
      const product = $('[name=product_id]', sh);
      const qty = $('[data-stock-qty]', sh);
      if (product && qty) {
        // The unit of the product chosen, the dose expected for the heads treated (whole
        // vials proposed), and how long an opened vial keeps.
        let proposed = null;
        const showUnit = () => {
          const item = d.byId.items.get(product.value);
          const unit = item?.usual_unit_id ? rowName(d, 'units', d.byId.units.get(item.usual_unit_id)) : '';
          $('[data-stock-label]', sh).textContent = unit ? t('event.fromStockUnit', { unit }) : t('event.fromStock');
          const ev = { product_id: product.value || null, health_plan_id: $('[name=health_plan_id]', sh)?.value || null, count: Number($('[name=count]', sh)?.value) || null, [KEY[target]]: row.id };
          const expected = item ? expectedDose(d, ev) : null;
          const vials = expected && item.doses_per_vial ? wholeVials(item, expected) : null;
          const bits = [];
          if (expected) bits.push(t('event.doseExpected', { n: formatNumber(expected), unit }));
          if (vials) bits.push(t('event.doseVials', { vials: vials / item.doses_per_vial, n: formatNumber(vials), lost: formatNumber(Math.round((vials - expected) * 100) / 100) }));
          if (item?.use_within_hours) bits.push(t('event.vialHours', { h: item.use_within_hours }));
          $('[data-dose]', sh).textContent = bits.join(' ');
          // Propose the whole vials (or the dose) until the person types their own.
          const want = vials || expected;
          if (want && (!qty.value || qty.value === proposed)) qty.value = proposed = String(want);
        };
        product.addEventListener('change', showUnit);
        $('[name=count]', sh)?.addEventListener('input', showUnit);
        $('[name=health_plan_id]', sh)?.addEventListener('change', showUnit);
        showUnit();
      }
      wireWithdrawal(d, sh);
      if (weighing) wireGrowthCause(d, target, row, sh, mustProve);
      const inp = $('[data-proof]', sh);
      if (inp)
        inp.onchange = () => {
          const file = inp.files[0];
          inp.value = '';
          // A weighing keeps every photo (one per animal); a care keeps the last one.
          if (file) held.files = weighing ? [...held.files, file] : [file];
          $('.form-error', sh)?.classList.add('hidden');
          showHeld(sh);
        };
      showHeld(sh);
    },
    prepare: (f, ev, sh) => {
      if (mustProve && !held.files.length) throw Object.assign(new Error('photo'), { code: weighing ? 'scale_photo_required' : death ? 'death_photo_required' : 'care_photo_required' });
      // A weight far under the expected one: the manager says why.
      if (weighing && mustProve && !ev.growth_cause && weightGap(d, target, row, ev.date, ev.average_weight_kg).low) throw Object.assign(new Error('cause'), { code: 'growth_cause_required' });
      const raw = $('[data-stock-qty]', sh)?.value?.replace(',', '.');
      const qty = raw ? Number(raw) : 0;
      if (raw && !(qty > 0)) throw Object.assign(new Error('qty'), { code: 'quantity_required' });
      if (qty && !ev.product_id) throw Object.assign(new Error('product'), { code: 'stock_product_required' });
      // The withdrawal dates can be later than the product's periods, never earlier.
      const short = withdrawalProblem(ev, d.byId.items.get(ev.product_id));
      if (short) throw Object.assign(new Error('withdrawal'), short, { until: formatDate(short.until) });
      // An expired product is not given: it goes out of the stock as a loss.
      const expired = qty && onlyExpired(d, d.byId.items.get(ev.product_id), ev.date || today());
      if (expired) throw Object.assign(new Error('expired'), { code: 'product_expired', lot: expired[0].lot || '—', date: formatDate(expired[0].expiry) });
      return { files: held.files, qty };
    },
    saved: t('event.saved'),
    after: async (id, saved, { files, qty } = {}) => {
      // The product taken from the stock: an exit towards this batch or animal.
      if (qty && saved.product_id) {
        const item = d.byId.items.get(saved.product_id);
        await mutate('stock_movements', uuid(), {
          farm_id: row.farm_id, date: saved.date, type: 'exit', item_id: saved.product_id, quantity: qty, unit_id: item?.usual_unit_id || null,
          [KEY[target]]: row.id, event_id: id, note: t(`enum.${type}`),
        });
      }
      if (files?.length) await addPhotos('livestock_events', { id, farm_id: row.farm_id }, files, null, weighing ? { kind: 'scale' } : {});
      // A birth: register the young right away (also offered later on the mother).
      if (type === 'birth') setTimeout(() => registerYoung(d, row, saved), 300);
    },
  });
}

// A care's "do not sell before" dates follow the product and the date chosen, from the
// product's withdrawal periods, until the person types another date; a line under the
// product says what they are.
function wireWithdrawal(d, sh) {
  const product = $('[name=product_id]', sh);
  const date = $('[name=date]', sh);
  const inputs = { meat: $('[name=withdrawal_until]', sh), eggs: $('[name=egg_withdrawal_until]', sh) };
  if (!product || !inputs.meat) return;
  const note = document.createElement('p');
  note.className = 'hint';
  note.style.margin = '-6px 4px 12px';
  inputs.meat.closest('.field').before(note);
  const proposed = { meat: '', eggs: '' };
  const fill = () => {
    const item = d.byId.items.get(product.value);
    const dates = withdrawalDates(item, date?.value || today());
    for (const k of ['meat', 'eggs']) {
      const el = inputs[k];
      if (!el) continue;
      if (!el.value || el.value === proposed[k]) el.value = proposed[k] = dates[k] || '';
    }
    const bits = [];
    if (item?.withdrawal_days) bits.push(t('event.withdrawalMeat', { n: item.withdrawal_days, date: formatDate(dates.meat) }));
    if (item?.egg_withdrawal_days && inputs.eggs) bits.push(t('event.withdrawalEggs', { n: item.egg_withdrawal_days, date: formatDate(dates.eggs) }));
    note.textContent = bits.join(' ');
    note.classList.toggle('hidden', !bits.length);
  };
  product.addEventListener('change', fill);
  date?.addEventListener('change', fill);
  fill();
}

// The weighing form: when the weight typed is far under the expected weight, a callout
// says so and the cause and its explanation appear (required from the manager).
function wireGrowthCause(d, target, row, sh, required) {
  const kg = $('[name=average_weight_kg]', sh);
  const date = $('[name=date]', sh);
  const cause = $('[name=growth_cause]', sh);
  const note = $('[name=growth_note]', sh);
  if (!kg || !cause) return;
  const boxes = [cause, note].filter(Boolean).map((el) => el.closest('.field'));
  // Required from the manager: not marked optional (the form checks it when the weight is low).
  if (required) boxes[0].querySelector('.optional')?.remove();
  const callout = document.createElement('div');
  callout.className = 'callout bad hidden';
  callout.dataset.growthLow = '';
  callout.style.margin = '0 0 12px';
  boxes[0].before(callout);
  const show = () => {
    const n = Number(String(kg.value).replace(/\s/g, '').replace(',', '.'));
    const g = n > 0 ? weightGap(d, target, row, date?.value || today(), n) : { low: false };
    callout.classList.toggle('hidden', !g.low);
    if (g.low) callout.textContent = t(required ? 'weights.lowAsk' : 'weights.lowAskOwner', { kg: formatNumber(n), expected: formatNumber(g.expected), gap: g.gap });
    for (const b of boxes) b.classList.toggle('hidden', !g.low);
    if (!g.low) {
      cause.value = '';
      if (note) note.value = '';
    }
  };
  kg.addEventListener('input', show);
  date?.addEventListener('change', show);
  show();
}

// A care of the health plan, done today.
function careSheet(d, target, row, planId) {
  const plan = d.byId.health_plan.get(planId);
  const type = /vers|parasit|deworm/i.test(plan?.intervention || '') ? 'deworming' : /vaccin/i.test(plan?.intervention || '') ? 'vaccine' : 'care';
  eventSheet(d, target, row, type, { health_plan_id: planId, product_id: plan?.product_id || null, count: target === 'batches' ? headcount(d, row) : null });
}

export function eventDetail(d, e) {
  if (!e) return;
  const role = roleOn(e.farm_id);
  const cols = ['date', 'type', 'count', 'average_weight_kg', 'growth_cause', 'growth_note', 'health_plan_id', 'product_id', 'disease_id', 'symptoms', 'cost', 'account_id', 'withdrawal_until', 'egg_withdrawal_until', 'note'].filter(
    (c) => e[c] !== null && e[c] !== undefined && e[c] !== ''
  );
  const sh = openSheet(
    `<h3>${esc(t(`enum.${e.type}`))}, ${esc(formatDate(e.date))}</h3>
     <div class="card rows">${detailRows(d, 'livestock_events', e, cols)}${stockUsedHtml(d, e)}</div>
     ${e.type === 'weighing' && can('control_weighings', role, 'read') ? scaleCallout(scaleCheck(d, e), e) : ''}
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, e.created_by), when: relTime(e.created_at) }))}</p>
     ${photosHtml(d, 'livestock_events', e.id, e.farm_id)}
     ${reportsBlockHtml(d, 'livestock_events', e.id, e.farm_id)}
     ${historyHtml(d, 'livestock_events', e.id)}
     ${can('livestock_events', role, 'delete') ? `<button class="btn danger block" style="margin-top:16px" data-del>${esc(t('event.delete'))}</button>` : ''}`
  );
  $$('[data-edit]', sh).forEach((b) => (b.onclick = () => editRecord(d, 'livestock_events', e, [[b.dataset.edit, b.dataset.edit === 'type' ? { values: ENUMS.event_type } : {}]])));
  const del = $('[data-del]', sh);
  if (del) del.onclick = () => deleteSheet('livestock_events', e.id, `${t(`enum.${e.type}`)}, ${formatDate(e.date)}`, () => toast(t('event.deleted')));
  wirePhotos(d, sh, 'livestock_events', e);
  wireReports(d, sh, 'livestock_events', e);
}

// The products a care took from the stock, and what they cost (the owner's eyes only).
function stockUsedHtml(d, e) {
  const owner = can('owner_expenses', roleOn(e.farm_id), 'read');
  const item = e.product_id ? d.byId.items.get(e.product_id) : null;
  const expected = item ? expectedDose(d, e) : null;
  const used = d.rows.stock_movements.filter((m) => m.event_id === e.id).reduce((n, m) => n + (inUsual(d, item, m) || 0), 0);
  const unit = item?.usual_unit_id ? rowName(d, 'units', d.byId.units.get(item.usual_unit_id)) : '';
  const dose = expected
    ? `<div class="row"><span class="label">${esc(t('event.doseCheck'))}</span><span class="value${used < expected * 0.95 ? ' neg' : ''}">${esc(t('event.doseUsed', { used: formatNumber(used), expected: formatNumber(expected), unit }))}</span></div>`
    : '';
  return dose + d.rows.stock_movements
    .filter((m) => m.event_id === e.id)
    .map((m) => {
      const item = d.byId.items.get(m.item_id);
      const unit = m.unit_id ? rowName(d, 'units', d.byId.units.get(m.unit_id)) : stockUnit(d, item).kg ? 'kg' : '';
      const cost = owner ? vetUseCost(d, m) : null;
      return `<div class="row"><span class="label">${esc(t('event.tookFromStock'))}<small>${esc(rowName(d, 'items', item))}</small></span><span class="value">${esc(`${formatNumber(m.quantity)} ${unit}`.trim())}${cost !== null ? `<small>${esc(formatMoney(cost))}</small>` : ''}</span></div>`;
    })
    .join('');
}

// The owner's view of a weighing: the weight read on the photos of the scale.
function scaleCallout(c, e) {
  const vars = { read: formatNumber(c.readKg), typed: formatNumber(e.average_weight_kg), gap: c.gap > 0 ? `+${c.gap}` : c.gap, n: c.read, photos: c.photos };
  const cls = c.state === 'ok' ? '' : c.state === 'pending' ? '' : ' bad';
  return `<div class="callout${cls}" style="margin-top:12px" data-scale="${esc(c.state)}">${esc(t(`scale.${c.state}`, vars))}</div>`;
}

// ---------- births ----------

// Registers the young of a birth: tags proposed in order, sex, father (from the last
// mating), the line colour comes from the father.
export function registerYoung(d, mother, birth) {
  const day = today();
  const pending = birthsToRegister(d, mother, day);
  const n = Math.min(20, birth?.count ?? pending?.missing ?? 0);
  if (!n) return;
  const date = birth?.date || pending?.date || day;
  const sp = d.byId.species.get(mother.species_id);
  const father = likelyFather(d, mother.id, date);
  const tags = [];
  for (let i = 0; i < n; i++) tags.push(nextTag(d, mother.farm_id, sp, date.slice(0, 4), tags));
  const males = d.rows.animals.filter((a) => a.farm_id === mother.farm_id && a.sex === 'male' && a.species_id === mother.species_id);
  const colour = (id) => {
    const c = lineColour(d, d.byId.animals.get(id));
    return c ? rowName(d, 'collar_colours', d.byId.collar_colours.get(c)) : t('herd.noLine');
  };
  const sh = openSheet(
    `<h3>${esc(t('herd.registerTitle', { n, tag: mother.tag }))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t('herd.registerExplain'))}</p>
     <form novalidate>
       <label class="field"><span>${esc(t('herd.bornOn'))}</span><input class="input" type="date" name="birth_date" max="${esc(day)}" value="${esc(date)}"></label>
       <label class="field"><span>${esc(t('herd.father'))}</span><select class="input" name="father_id"><option value="">${esc(t('herd.fatherUnknown'))}</option>
         ${males.map((m) => `<option value="${esc(m.id)}" ${m.id === father ? 'selected' : ''}>${esc(m.tag)}</option>`).join('')}</select>
         <small class="hint" data-colour>${esc(t('herd.lineOfYoung', { colour: father ? colour(father) : t('herd.noLine') }))}</small></label>
       <label class="field"><span>${esc(t('col.outside_father'))} <em class="optional">${esc(t('common.optional'))}</em></span><input class="input" name="outside_father" maxlength="60" list="dl-young-outside" autocomplete="off">
         <datalist id="dl-young-outside">${outsideFathers(d, mother.farm_id, mother.species_id).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
         <small class="hint">${esc(t('herd.outsideFatherHint'))}</small></label>
       <div class="card rows young">${tags
         .map(
           (tag, i) => `<div class="row"><input class="input tag" name="tag${i}" value="${esc(tag)}" aria-label="${esc(t('col.tag'))} ${i + 1}">
           <select class="input" name="sex${i}" aria-label="${esc(t('col.sex'))} ${i + 1}">${ENUMS.sex.map((s) => `<option value="${s}">${esc(t(`enum.${s}`))}</option>`).join('')}</select></div>`
         )
         .join('')}</div>
       <p class="form-error hidden" role="alert"></p>
       <button class="btn primary block" type="submit" style="margin-top:14px">${esc(t('herd.registerSave', { n }))}</button>
     </form>`
  );
  const form = $('form', sh);
  animalPicker(d, form.father_id);
  form.father_id.onchange = () => ($('[data-colour]', sh).textContent = t('herd.lineOfYoung', { colour: form.father_id.value ? colour(form.father_id.value) : t('herd.noLine') }));
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $('.form-error', form);
    const f = Object.fromEntries(new FormData(form));
    const rows = tags.map((_, i) => ({
      farm_id: mother.farm_id, species_id: mother.species_id, tag: f[`tag${i}`].trim().toUpperCase(), sex: f[`sex${i}`], birth_date: f.birth_date || date,
      mother_id: mother.id, father_id: f.father_id || null, outside_father: f.father_id ? null : f.outside_father?.trim() || null, origin: 'born_here', status: 'present',
    }));
    const taken = new Set(d.rows.animals.filter((a) => a.farm_id === mother.farm_id).map((a) => a.tag.toUpperCase()));
    const seen = new Set();
    for (const r of rows) {
      const bad = !/^[A-Z]{1,2}\d{2}-\d{2,4}$/.test(r.tag) ? 'field_invalid' : taken.has(r.tag) || seen.has(r.tag) ? 'tag_taken' : null;
      if (bad) {
        err.textContent = t(`err.${bad}`, { value: r.tag, field: t('col.tag') });
        err.classList.remove('hidden');
        return;
      }
      seen.add(r.tag);
    }
    for (const r of rows) await mutate('animals', uuid(), r);
    closeSheet();
    toast(t('herd.youngSaved', { n: rows.length }));
  };
}

// ---------- control weighings and eggs ----------

export function controlSheet(d, target, row) {
  newRecord(d, {
    table: 'control_weighings',
    farmId: row.farm_id,
    title: t('control.titleFor', { name: target === 'batches' ? row.code : row.tag }),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('control.explain'))}</p>`,
    fields: [['date', { value: today() }], ['average_weight_kg'], ...(target === 'batches' ? [['sample_count']] : []), ['note']],
    fixed: { [KEY[target]]: row.id },
    saved: t('control.saved'),
  });
}

// A collection. More than BROKEN_PHOTO_FROM broken eggs: the manager photographs them
// (a broken egg leaves the stock with no other trace); the owner may.
export function eggSheet(d, batch) {
  const mustProve = !can('egg_collections', roleOn(batch.farm_id), 'update');
  const held = { file: null };
  const label = t('eggs.brokenPhoto');
  newRecord(d, {
    table: 'egg_collections',
    farmId: batch.farm_id,
    title: t('eggs.titleFor', { code: batch.code }),
    fields: [['date', { value: today() }], ['eggs_collected'], ['eggs_broken'], ['note']],
    fixed: { batch_id: batch.id },
    extra: proofHtml(label, t(mustProve ? 'eggs.brokenHint' : 'eggs.brokenOptional', { n: BROKEN_PHOTO_FROM })),
    mount: (sh) => {
      wireProof(sh, held, label);
      // Under a medicine's egg withdrawal: these eggs are thrown away, not sold.
      const date = $('[name=date]', sh);
      const callout = document.createElement('div');
      callout.className = 'callout bad hidden';
      callout.style.margin = '0 0 12px';
      $('[name=eggs_collected]', sh)?.closest('.field')?.before(callout);
      const show = () => {
        const until = eggWithdrawalUntil(d, batch, date?.value || today());
        callout.textContent = until ? t('eggs.withheld', { date: formatDate(until) }) : '';
        callout.classList.toggle('hidden', !until);
      };
      date?.addEventListener('change', show);
      show();
    },
    prepare: (f, row) => {
      if (mustProve && brokenNeedsPhoto(row) && !held.file) throw Object.assign(new Error('photo'), { code: 'broken_photo_required', n: BROKEN_PHOTO_FROM });
      return held.file && row.eggs_broken > 0 ? [held.file] : [];
    },
    after: async (id, row, files) => {
      if (files?.length) await addPhotos('egg_collections', { id, farm_id: batch.farm_id }, files, null);
    },
    saved: t('eggs.saved'),
  });
}

