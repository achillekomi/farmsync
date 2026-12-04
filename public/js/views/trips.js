// Products taken out of the stock to be sold in town by the owner (eggs, mostly). The
// trip takes the trays out of the stock; the sales made in town point to it; when it
// comes back, the unsold trays return to the stock and the broken ones are noted. The
// balance shows what is missing (shared/stock.js tripBalance).
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney, relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate } from '../sync.js';
import { can, TABLES } from '../../shared/tables.js';
import { stockLevel, tripBalance, tripsOf, eggItem } from '../../shared/stock.js';
import { newRecord, detailRows, editRecord } from '../ui/record.js';
import { fieldHtml, readFields } from '../ui/fields.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { levelText, unitName } from './stock.js';
import { saleSheet, moneyDetail, cashSheet, ownerExpenseSheet } from './money.js';

const qty = (d, n, unitId) => `${formatNumber(n)} ${unitName(d, unitId)}`;
const bad = (code, vars = {}) => Object.assign(new Error(code), { code, ...vars });

// Products that can go to town: what the farm produces and sells.
export const tripItem = (item) => ['animal_product', 'harvest'].includes(item?.type);

// "Take to town": the date, how much, a note (who carries it, where to).
export function tripSheet(d, item) {
  const lv = stockLevel(d, item);
  newRecord(d, {
    table: 'town_trips',
    farmId: item.farm_id,
    title: t('trip.new', { name: item.name }),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('trip.explain', { level: levelText(d, item, lv) }))}</p>`,
    fields: [['date', { value: today() }], ['quantity', { required: true }], ['unit_id', { required: true, value: item.usual_unit_id || null }], ['note', { hint: t('trip.noteHint') }]],
    fixed: { item_id: item.id },
    saved: t('trip.saved'),
  });
}

// Back at the farm: the day, the unsold part (back into the stock), what broke.
function backSheet(d, trip) {
  const b = tripBalance(d, trip);
  const unit = unitName(d, trip.unit_id);
  const sh = formSheet(
    t('trip.backTitle'),
    `<p class="hint" style="margin-top:-8px">${esc(t('trip.backExplain', { out: qty(d, b.out, trip.unit_id), sold: qty(d, b.sold, trip.unit_id) }))}</p>
     ${fieldHtml(d, 'town_trips', 'back_date', trip.back_date || today(), trip.farm_id, { required: true, max: today() })}
     ${fieldHtml(d, 'town_trips', 'returned', trip.returned ?? null, trip.farm_id, { hint: t('trip.returnedHint', { unit }) })}
     ${fieldHtml(d, 'town_trips', 'broken', trip.broken ?? null, trip.farm_id, { hint: t('trip.brokenHint', { unit }) })}
     <p class="hint" data-left style="margin:-4px 4px 12px"></p>`,
    t('trip.backSave'),
    async (f) => {
      const back = readFields('town_trips', ['back_date', 'returned', 'broken'], f, null, ['back_date']);
      const merged = { ...trip, ...back };
      const problem = TABLES.town_trips.check(merged);
      if (problem) throw problem;
      if ((back.returned || 0) + (back.broken || 0) > round(trip.quantity - b.sold)) throw bad('trip_more_back');
      await mutate('town_trips', trip.id, { back_date: back.back_date, returned: back.returned ?? 0, broken: back.broken ?? 0 });
      closeSheet();
      const after = tripBalance(d, { ...trip, ...back });
      toast(after.missing ? t('trip.backMissing', { n: qty(d, after.missing, trip.unit_id) }) : t('trip.backSaved'));
    }
  );
  // What is left unaccounted for, while typing.
  const form = $('form', sh);
  const num = (v) => Number(String(v).replace(/\s/g, '').replace(',', '.')) || 0;
  const show = () => {
    const left = round(trip.quantity - b.sold - num(form.returned.value) - num(form.broken.value));
    $('[data-left]', sh).innerHTML = left > 0 ? `<b class="late">${esc(t('trip.leftMissing', { n: qty(d, left, trip.unit_id) }))}</b>` : left < 0 ? `<b class="late">${esc(t('trip.leftTooMany', { n: qty(d, -left, trip.unit_id) }))}</b>` : esc(t('trip.leftNone'));
  };
  form.returned.oninput = show;
  form.broken.oninput = show;
  show();
}
const round = (n) => Math.round(n * 100) / 100;

// One line per trip: its date, what left, and where it stands.
export function tripRow(d, trip) {
  const b = tripBalance(d, trip);
  const state = !b.back
    ? t('trip.stateOpen', { sold: qty(d, b.sold, trip.unit_id) })
    : b.missing
      ? t('trip.stateMissing', { n: qty(d, b.missing, trip.unit_id) })
      : t('trip.stateDone');
  return `<a class="row" href="#/trip/${esc(trip.id)}"><span class="label">${esc(formatDate(trip.date))} · ${esc(qty(d, trip.quantity, trip.unit_id))}<small class="${b.missing || b.oversold ? 'late' : ''}">${esc(state)}${b.amount ? ` · ${esc(formatMoney(b.amount))}` : ''}</small></span>${d.pending.has(trip.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
}

// The trips of a product, newest first, for its stock page.
export function tripsHtml(d, item) {
  const trips = tripsOf(d, item.id).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || 0) - (a.created_at || 0));
  if (!trips.length) return '';
  return `<div class="group-title">${esc(t('trip.list'))}</div><div class="card rows" data-trips>${trips.slice(0, 12).map((x) => tripRow(d, x)).join('')}</div>`;
}

// A transport cost of the trip (fuel, taxi-moto, toll…): from an account, or from the
// owner's pocket. Category "Transport" and the eggs' species are proposed.
function costSheet(d, trip) {
  const role = roleOn(trip.farm_id);
  const category = d.rows.categories.find((c) => c.farm_id === trip.farm_id && /^transport/i.test(c.name))?.id || null;
  // The eggs count against the laying hens: the species of the batches that lay.
  let species_id = null;
  if (eggItem(d, trip.farm_id)?.id === trip.item_id) {
    const n = new Map();
    for (const c of d.rows.egg_collections.filter((x) => x.farm_id === trip.farm_id)) {
      const sp = d.byId.batches.get(c.batch_id)?.species_id;
      if (sp) n.set(sp, (n.get(sp) || 0) + 1);
    }
    species_id = [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  }
  const values = { date: trip.back_date || trip.date, category_id: category, species_id };
  const opts = { fixed: { trip_id: trip.id }, title: t('trip.costTitle') };
  const ways = [];
  if (can('cash_entries', role, 'create')) ways.push(['account', t('trip.costFromAccount')]);
  if (can('owner_expenses', role, 'create')) ways.push(['owner', t('trip.costFromPocket')]);
  const open = (w) => (w === 'owner' ? ownerExpenseSheet(d, trip.farm_id, values, opts) : cashSheet(d, trip.farm_id, 'out', values, opts));
  if (ways.length === 1) return open(ways[0][0]);
  pickSheet(t('trip.costHow'), ways, null, open);
}

const DETAIL_COLS = ['date', 'item_id', 'quantity', 'unit_id', 'back_date', 'returned', 'broken', 'note'];

export function tripView(d, id, content) {
  const trip = d.byId.town_trips?.get(id);
  setChrome({ title: t('trip.one'), back: true });
  if (!trip) {
    content.innerHTML = `<div class="empty">${icon('box')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`;
    return;
  }
  const role = roleOn(trip.farm_id);
  const item = d.byId.items.get(trip.item_id);
  const b = tripBalance(d, trip);
  const u = trip.unit_id;
  const stat = (n, label, cls = '') => `<div class="card"><b class="${cls}">${esc(formatNumber(n))}</b><small>${esc(label)}</small></div>`;
  const sales = b.sales.slice().sort((x, y) => x.date.localeCompare(y.date));
  content.innerHTML = `
    ${d.rows.correction_requests.some((r) => r.record_id === id && r.status === 'open') ? `<p class="flag-note">${icon('flag')}${esc(t('reports.flag'))}</p>` : ''}
    <div class="detail-title">${esc(item?.name || '?')}<small class="sub">${esc(t('trip.leftOn', { date: formatDate(trip.date), n: qty(d, trip.quantity, u) }))}</small></div>
    <div class="stat" data-balance>
      ${stat(b.sold, t('trip.sold'))}${stat(b.broken, t('trip.broken'))}${stat(b.returned, t('trip.returned'))}
      ${b.back ? stat(b.missing, t('trip.missing'), b.missing ? 'neg' : '') : stat(Math.max(0, b.left), t('trip.stillOut'))}</div>
    ${b.oversold ? `<div class="callout bad"><b>${esc(t('trip.oversold', { n: qty(d, b.oversold, u) }))}</b></div>` : ''}
    ${b.back && b.missing ? `<div class="callout bad"><b>${esc(t('trip.missingText', { n: qty(d, b.missing, u) }))}</b></div>` : ''}
    ${!b.back ? `<div class="callout"><b>${esc(t('trip.openText', { n: qty(d, Math.max(0, b.left), u) }))}</b></div>` : ''}
    <div style="display:grid;gap:10px;margin-top:14px">
      ${can('sales', role, 'create') && !b.back ? `<button class="btn primary block big" data-sale>${icon('coins')}${esc(t('trip.sale'))}</button>` : ''}
      ${can('town_trips', role, 'update') ? `<button class="btn block" data-back>${icon('box')}${esc(t(b.back ? 'trip.backEdit' : 'trip.back'))}</button>` : ''}
    </div>
    <div class="group-title">${esc(t('trip.result'))}</div>
    <div class="card rows" data-result>
      <div class="row"><span class="label">${esc(t('trip.salesTotal'))}</span><span class="value">${esc(formatMoney(b.amount))}</span></div>
      <div class="row"><span class="label">${esc(t('trip.transport'))}</span><span class="value">${esc(b.transport ? `- ${formatMoney(b.transport)}` : formatMoney(0))}</span></div>
      <div class="row"><span class="label"><b>${esc(t('trip.net'))}</b></span><span class="value"><b class="${b.net < 0 ? 'neg' : ''}">${esc(formatMoney(b.net))}</b></span></div>
      ${b.farmValue !== null ? `<div class="row"><span class="label">${esc(t('trip.atFarm'))}<small>${esc(t('trip.atFarmHow', { n: qty(d, b.sold + b.broken + b.missing, u), price: formatMoney(b.farmPrice) }))}</small></span><span class="value">${esc(formatMoney(b.farmValue))}</span></div>
      <div class="row"><span class="label"><b>${esc(t(b.gain >= 0 ? 'trip.gainMore' : 'trip.gainLess'))}</b></span><span class="value"><b class="${b.gain < 0 ? 'neg' : 'pos'}" data-gain>${esc(formatMoney(Math.abs(b.gain)))}</b></span></div>` : `<div class="row"><span class="label"><small>${esc(t('trip.noFarmPrice'))}</small></span></div>`}
    </div>
    <div class="group-title">${esc(t('trip.costs', { n: formatMoney(b.transport) }))}</div>
    ${b.costs.length ? `<div class="card rows">${b.costs
      .map((c) => {
        const table = c.direction ? 'cash_entries' : 'owner_expenses';
        return `<button class="row" data-cost="${table}:${esc(c.id)}"><span class="label">${esc(formatDate(c.date))} · ${esc(d.byId.categories.get(c.category_id)?.name || '')}<small>${esc([c.direction ? d.byId.money_accounts.get(c.account_id)?.name : t('money.byOwner'), c.note].filter(Boolean).join(' · '))}</small></span><span class="value">${esc(formatMoney(c.amount))}</span>${d.pending.has(c.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
      })
      .join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('trip.noCosts'))}</p>`}
    ${can('cash_entries', role, 'create') || can('owner_expenses', role, 'create') ? `<button class="btn quiet block" style="margin-top:10px" data-cost-add>${icon('plus')}${esc(t('trip.costAdd'))}</button>` : ''}
    <div class="group-title">${esc(t('trip.sales', { n: formatMoney(b.amount) }))}</div>
    ${sales.length ? `<div class="card rows">${sales
      .map((s) => `<button class="row" data-sale-id="${esc(s.id)}"><span class="label">${esc(formatDate(s.date))} · ${esc(qty(d, s.quantity, s.unit_id))}<small>${esc([t('trip.price', { n: formatMoney(s.unit_price) }), s.customer_id ? d.byId.customers.get(s.customer_id)?.name : ''].filter(Boolean).join(' · '))}</small></span><span class="value">${esc(formatMoney(Math.round(s.quantity * s.unit_price)))}</span>${d.pending.has(s.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`)
      .join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('trip.noSales'))}</p>`}
    <div class="group-title">${esc(t('herd.details'))}</div>
    <div class="card rows">${detailRows(d, 'town_trips', trip, DETAIL_COLS.filter((c) => trip[c] != null && trip[c] !== ''))}</div>
    ${reportsBlockHtml(d, 'town_trips', id, trip.farm_id)}
    ${historyHtml(d, 'town_trips', id)}
    ${can('town_trips', role, 'delete') ? `<button class="btn danger block" style="margin-top:24px" data-delete>${esc(t('trip.delete'))}</button>` : ''}
    <p class="hint" style="text-align:center;margin-top:16px">${esc(t('herd.createdBy', { who: userName(d, trip.created_by), when: relTime(trip.created_at) }))}${d.pending.has(id) ? ` ${esc(t('herd.notSent'))}` : ''}</p>`;
  content.onclick = null;
  const sale = $('[data-sale]', content);
  if (sale) sale.onclick = () => saleSheet(d, trip.farm_id, { trip });
  const back = $('[data-back]', content);
  if (back) back.onclick = () => backSheet(d, trip);
  const costAdd = $('[data-cost-add]', content);
  if (costAdd) costAdd.onclick = () => costSheet(d, trip);
  $$('[data-cost]', content).forEach((x) => {
    const [table, cid] = x.dataset.cost.split(':');
    x.onclick = () => moneyDetail(d, table, d.byId[table].get(cid));
  });
  $$('[data-sale-id]', content).forEach((x) => (x.onclick = () => moneyDetail(d, 'sales', d.byId.sales.get(x.dataset.saleId))));
  $$('[data-edit]', content).forEach((x) => (x.onclick = () => editRecord(d, 'town_trips', trip, [[x.dataset.edit, {}]])));
  const del = $('[data-delete]', content);
  if (del)
    del.onclick = () =>
      deleteSheet('town_trips', id, t('trip.titleOn', { date: formatDate(trip.date) }), () => {
        toast(t('trip.deleted'));
        history.back();
      });
  wireReports(d, content, 'town_trips', trip);
}
