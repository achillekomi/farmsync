// The "Stock" tab: every product with its level (computed from the movements), an item's
// movements, adding a movement, and feed made on the farm. The owner's count gaps and
// feed control live on the Saturday control screen (control.js).
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney, relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, ENUMS } from '../../shared/tables.js';
import { stockLevel, stockUnit, formulaNeeds, photosOf, feedControl, movementsOf, eggItem, isSideExit, isWatched } from '../../shared/stock.js';
import { moneyDetail, payAccount } from './money.js';
import { harvestDetail } from './crops.js';
import { addDays, EGGS_PER_TRAY } from '../../shared/livestock.js';
import { newRecord, editRecord, detailRows } from '../ui/record.js';
import { rowName } from '../ui/fields.js';
import { photosHtml, wirePhotos, addPhotos, proofHtml, wireProof } from '../ui/photos.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { ui } from './animals.js';
import { tripItem, tripSheet, tripsHtml } from './trips.js';
import { lotsInStock, EXPIRY_WARN_DAYS } from '../../shared/vet.js';

export const stockUi = { all: false };
// Movement types in the order people think of them.
const TYPES = ['entry', 'exit', 'loss', 'consumed_or_given', 'count', 'opening_inventory'];

const farmsWhere = (d, table, op) => d.farms.filter((f) => can(table, roleOn(f.id), op));
const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
export const unitName = (d, unitId) => (unitId ? d.byId.units.get(unitId)?.name || '?' : 'kg');
export const qtyText = (d, m) => `${formatNumber(m.quantity)} ${unitName(d, m.unit_id)}`;
export const controlFarms = (d) => farmsWhere(d, 'feed_bags', 'update');

// "170 kg (3,4 sac 50 kg)", "12 kg", "8 dose"; eggs: "12 plateaux et 10 œufs (370 œufs)".
export function levelText(d, item, lv) {
  if (lv.unit.usualId && eggItem(d, item.farm_id)?.id === item.id) {
    const eggs = Math.round(lv.usual * EGGS_PER_TRAY);
    return t('stock.eggLevel', { trays: formatNumber(Math.trunc(eggs / EGGS_PER_TRAY)), rest: formatNumber(eggs % EGGS_PER_TRAY), eggs: formatNumber(eggs) });
  }
  const usual = lv.unit.usualId ? d.byId.units.get(lv.unit.usualId) : null;
  if (!lv.unit.kg) return `${formatNumber(lv.level)} ${usual?.name || ''}`.trim();
  const kg = t('stock.kg', { n: formatNumber(lv.level) });
  return usual && usual.kg_equivalent !== 1 ? `${kg} (${formatNumber(lv.usual)} ${usual.name})` : kg;
}

const targetName = (d, m) => (m.batch_id ? d.byId.batches.get(m.batch_id)?.code : m.animal_id ? d.byId.animals.get(m.animal_id)?.tag : null);

export function stockView(d, content, rerender) {
  const farms = shownFarms(d);
  const canMove = farmsWhere(d, 'stock_movements', 'create').length > 0;
  setChrome({ title: t('nav.stock'), tab: 'stock', fab: canMove ? { label: t('stock.add'), onClick: () => addChooser(d) } : null });
  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('box')}<strong>${esc(t('herd.waitingFarmTitle'))}</strong></div>`;
    return;
  }
  const farmIds = new Set(farms.map((f) => f.id));
  const moved = new Set([...d.rows.stock_movements, ...d.rows.harvests, ...d.rows.sales.filter((x) => !x.batch_id && !x.animal_id)].map((m) => m.item_id));
  for (const f of farms) if (d.rows.egg_collections.some((c) => c.farm_id === f.id)) moved.add(eggItem(d, f.id)?.id);
  const items = d.rows.items.filter((i) => farmIds.has(i.farm_id) && (stockUi.all || moved.has(i.id)));
  const chip = (key, label, pressed) => `<button class="chip" data-chip="${esc(key)}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const chips = `<div class="chips" role="toolbar">${chip('moved', t('stock.inUse'), !stockUi.all)}${chip('all', t('stock.allItems'), stockUi.all)}
    ${d.farms.length > 1 ? d.farms.map((f) => chip(`farm:${f.id}`, f.name, ui.farm === f.id)).join('') : ''}</div>`;

  // The owner's Saturday control, with what needs his eye.
  const control = controlFarms(d).filter((f) => farmIds.has(f.id));
  const alerts = control.reduce((n, f) => n + feedControl(d, f.id, addDays(today(), -28), today()).length, 0);
  const controlCard = control.length
    ? `<a class="card row" href="#/control" style="margin-bottom:12px">${icon('check')}<span class="label"><b style="font-weight:650">${esc(t('control.screen'))}</b><small>${esc(t('control.screenHint'))}</small></span>${alerts ? `<span class="status refused">${esc(t('control.alerts', { n: alerts }))}</span>` : ''}${icon('chev')}</a>`
    : '';

  const many = d.farms.length > 1 && !ui.farm;
  const row = (item) => {
    const has = moved.has(item.id);
    const lv = stockLevel(d, item);
    const low = has && lv.low;
    return `<a class="card item" href="#/item/${esc(item.id)}">
      <div class="item-body"><div class="item-title">${esc(item.name)}</div>
      <div class="meta"><span><b>${esc(has ? levelText(d, item, lv) : t('stock.none'))}</b></span>${low ? `<span class="late">${icon('alert')}${esc(t('stock.low'))}</span>` : ''}${many ? `<span>${icon('farm')}${esc(d.farmMap.get(item.farm_id)?.name || '')}</span>` : ''}</div></div>${icon('chev')}</a>`;
  };
  const groups = ENUMS.item_type
    .map((ty) => [ty, items.filter((i) => i.type === ty).sort((a, b) => a.name.localeCompare(b.name))])
    .filter(([, l]) => l.length);
  const body = groups.length
    ? groups.map(([ty, list]) => `<div class="group-title">${esc(t(`enum.${ty}`))}</div><div class="list">${list.map(row).join('')}</div>`).join('')
    : `<div class="empty">${icon('box')}<strong>${esc(t('stock.emptyTitle'))}</strong>${esc(canMove ? t('stock.emptyText') : '')}</div>`;
  content.innerHTML = chips + controlCard + body;
  content.onclick = (e) => {
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    const k = c.dataset.chip;
    if (k === 'moved') stockUi.all = false;
    else if (k === 'all') stockUi.all = true;
    else ui.farm = ui.farm === k.slice(5) ? null : k.slice(5);
    rerender();
  };
}

// "New movement": what kind, then (with several farms) which farm.
function addChooser(d, itemId = null, farmId = null) {
  const options = TYPES.map((ty) => [ty, t(`stock.type.${ty}`)]);
  const madeFarms = farmsWhere(d, 'feed_batches_made', 'create').filter((f) => d.rows.feed_formulas.some((x) => x.farm_id === f.id && x.made_or_bought === 'made'));
  if (!itemId && madeFarms.length) options.push(['made', t('made.new')]);
  pickSheet(t('stock.add'), options, null, (type) => {
    const open = (fid) => (type === 'made' ? madeSheet(d, fid) : movementSheet(d, fid, type, itemId));
    if (farmId) return open(farmId);
    const list = type === 'made' ? madeFarms : farmsWhere(d, 'stock_movements', 'create');
    const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
    if (chosen) return open(chosen.id);
    pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, open);
  });
}

// A movement of any kind, except feed given to animals (that one, with its bag and
// photos, starts from "Today" or the batch). The unit follows the product chosen.
export function movementSheet(d, farmId, type, itemId = null) {
  const item0 = itemId ? d.byId.items.get(itemId) : null;
  const fields = [
    ['date', { value: today() }],
    ['item_id', { required: true, value: itemId }],
    ['quantity', { label: t(type === 'count' ? 'stock.counted' : 'col.quantity') }],
    ['unit_id', { required: true, value: item0?.usual_unit_id || null }],
  ];
  if (type === 'entry' || type === 'opening_inventory') fields.push(['total_cost', { hint: t('stock.costHint') }]);
  // Health products: the lot and the expiry date written on the box (shown for them only).
  const lots = type === 'entry' || type === 'opening_inventory';
  if (lots) fields.push(['lot_number', { hint: t('stock.lotHint') }], ['expiry_date', { max: '9999-12-31' }]);
  if (type === 'entry') fields.push(['supplier_id'], ['account_id', { label: t('stock.paidWith'), hint: t('stock.paidWithHint'), filter: payAccount(farmId) }]);
  fields.push(['note']);
  // A loss, something consumed or given, or feed or eggs taken out with no batch: no bag
  // and no batch prove it, so the manager photographs it and says why (the owner sees
  // every one in his control; he may skip the photo).
  const side = ['exit', 'loss', 'consumed_or_given'].includes(type);
  const mustProve = side && !can('stock_movements', roleOn(farmId), 'update');
  const held = { file: null };
  const proofLabel = t('stock.proofPhoto');
  newRecord(d, {
    table: 'stock_movements',
    farmId,
    title: t(`stock.type.${type}`),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t(`stock.explain.${type}`))}</p>`,
    fields,
    fixed: { type },
    extra:
      type === 'count'
        ? '<p class="hint" data-level style="margin:-6px 4px 12px"></p>'
        : side
          ? proofHtml(proofLabel, t(mustProve ? 'stock.proofHint' : 'stock.proofOptional'), !isWatched(d, item0))
          : '',
    saved: t('stock.saved'),
    prepare: (f, row) => {
      // Paid from an account: only an entry with its cost.
      if (row.account_id && !row.total_cost) throw Object.assign(new Error('cost'), { code: 'paid_entry_only' });
      const vet = d.byId.items.get(row.item_id)?.type === 'vet_product';
      if (!vet) delete row.lot_number, delete row.expiry_date;
      else if (lots && !row.expiry_date) throw Object.assign(new Error('expiry'), { code: 'expiry_required' });
      if (mustProve && isSideExit(d, row)) {
        if (!String(row.note || '').trim()) throw Object.assign(new Error('note'), { code: 'side_note_required' });
        if (!held.file) throw Object.assign(new Error('photo'), { code: 'side_photo_required' });
      }
      return held.file && isWatched(d, d.byId.items.get(row.item_id)) ? [held.file] : [];
    },
    after: async (id, row, files) => {
      if (files?.length) await addPhotos('stock_movements', { id, farm_id: farmId }, files, null);
    },
    mount: (sh) => {
      const sel = $('[name=item_id]', sh);
      const unit = $('[name=unit_id]', sh);
      const level = $('[data-level]', sh);
      const box = $('[data-proofbox]', sh);
      wireProof(sh, held, proofLabel);
      const show = () => {
        const item = d.byId.items.get(sel.value);
        for (const c of ['lot_number', 'expiry_date']) $(`[name=${c}]`, sh)?.closest('.field')?.classList.toggle('hidden', item?.type !== 'vet_product');
        if (level) level.textContent = item ? t('stock.expected', { level: levelText(d, item, stockLevel(d, item)) }) : '';
        box?.classList.toggle('hidden', !isWatched(d, item));
      };
      sel.addEventListener('change', () => {
        const item = d.byId.items.get(sel.value);
        if (item?.usual_unit_id) unit.value = item.usual_unit_id;
        show();
      });
      show();
    },
  });
}

// Feed made on the farm: the formula says what leaves the stock; the feed made comes in.
export function madeSheet(d, farmId) {
  const formulas = (f) => f.made_or_bought === 'made';
  const preview = (sh) => {
    const formula = d.byId.feed_formulas.get($('[name=formula_id]', sh).value);
    const kg = Number(String($('[name=quantity_kg]', sh).value).replace(',', '.'));
    const box = $('[data-needs]', sh);
    if (!formula || !(kg > 0)) return (box.innerHTML = '');
    const lines = formulaNeeds(d, farmId, formula, kg);
    const cost = lines.reduce((s, l) => s + (l.cost || 0), 0);
    box.innerHTML = `<div class="group-title" style="margin-top:0">${esc(t('made.needs'))}</div><div class="card rows">${lines
      .map(
        (l) => `<div class="row"><span class="label">${esc(l.item ? l.item.name : t(`enum.${l.ingredient}`))}${!l.item ? `<small class="late">${esc(t('made.noItem'))}</small>` : l.available !== null && l.available <= 0 ? `<small class="warn">${esc(t('made.noStock'))}</small>` : l.available !== null && l.available < l.kg ? `<small class="warn">${esc(t('made.short', { kg: formatNumber(l.available) }))}</small>` : ''}</span><span class="value">${esc(t('stock.kg', { n: formatNumber(l.kg) }))}</span></div>`
      )
      .join('')}
      ${cost ? `<div class="row"><span class="label">${esc(t('made.cost'))}</span><span class="value"><b>${esc(formatMoney(cost))}</b></span></div>` : ''}</div>`;
  };
  newRecord(d, {
    table: 'feed_batches_made',
    farmId,
    title: t('made.new'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('made.explain'))}</p>`,
    fields: [['date', { value: today() }], ['formula_id', { required: true, filter: formulas }], ['quantity_kg'], ['note']],
    extra: '<div data-needs style="margin-bottom:14px"></div>',
    saved: t('made.saved'),
    mount: (sh) => {
      $('[name=formula_id]', sh).addEventListener('change', () => preview(sh));
      $('[name=quantity_kg]', sh).addEventListener('input', () => preview(sh));
      preview(sh);
    },
    prepare: (f, row) => {
      const formula = d.byId.feed_formulas.get(row.formula_id);
      row.feed_id = formula.feed_id;
      const lines = formulaNeeds(d, farmId, formula, row.quantity_kg);
      const known = lines.filter((l) => l.cost !== null);
      row.total_cost = known.length ? known.reduce((s, l) => s + l.cost, 0) : null;
      return lines;
    },
    // The feed made comes into stock and the ingredients go out, linked to this row.
    after: async (id, row, lines) => {
      const base = { farm_id: farmId, date: row.date, feed_batch_id: id, unit_id: null };
      await mutate('stock_movements', uuid(), { ...base, type: 'entry', item_id: row.feed_id, quantity: row.quantity_kg, total_cost: row.total_cost });
      for (const l of lines.filter((x) => x.item && x.kg > 0)) await mutate('stock_movements', uuid(), { ...base, type: 'exit', item_id: l.item.id, quantity: l.kg });
    },
  });
}

// One product: its level, its movements (newest first), adding one.
export function itemView(d, id, content) {
  const item = d.rows.items.find((i) => i.id === id);
  if (!item) {
    setChrome({ title: t('nav.stock'), back: true });
    content.innerHTML = `<div class="empty">${icon('box')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`;
    return;
  }
  setChrome({ title: item.name, back: true });
  const role = roleOn(item.farm_id);
  const lv = stockLevel(d, item);
  const owner = can('feed_bags', role, 'update');
  const moves = movementsOf(d, id).reverse();
  const su = stockUnit(d, item);
  content.innerHTML = `
    <div class="detail-title">${esc(item.name)}<small class="sub">${esc(t(`enum.${item.type}`))}</small></div>
    <div class="stat"><div class="card"><b class="small" data-level>${esc(levelText(d, item, lv))}</b><small>${esc(t('stock.inStore'))}</small></div>
      ${item.stock_alert_threshold != null ? `<div class="card"><b class="small">${esc(`${formatNumber(item.stock_alert_threshold)} ${unitName(d, su.usualId)}`)}</b><small>${esc(t('stock.alertAt'))}</small></div>` : ''}</div>
    ${moves.length && lv.low ? `<div class="callout bad"><b>${esc(t('stock.lowText'))}</b></div>` : ''}
    ${lv.skipped ? `<p class="hint">${esc(t('stock.skipped', { n: lv.skipped }))}</p>` : ''}
    ${can('stock_movements', role, 'create') ? `<button class="btn primary block big" style="margin-top:16px" data-add>${icon('plus')}${esc(t('stock.add'))}</button>` : ''}
    ${tripItem(item) && can('town_trips', role, 'create') ? `<button class="btn block" style="margin-top:10px" data-trip>${icon('share')}${esc(t('trip.newButton'))}</button>` : ''}
    ${tripsHtml(d, item)}
    ${lotsHtml(d, item)}
    ${owner && lv.counts.length ? `<div class="group-title">${esc(t('stock.counts'))}</div><div class="card rows">${lv.counts
      .slice()
      .reverse()
      .map((c) => `<div class="row"><span class="label">${esc(formatDate(c.movement.date))}<small class="${c.alert ? 'late' : ''}">${esc(t('stock.countLine', { counted: formatNumber(c.counted), expected: formatNumber(c.before), gap: signed(c.gap), pct: c.pct === null ? '—' : signed(c.pct) }))}</small></span></div>`)
      .join('')}</div>` : ''}
    <div class="group-title">${esc(t('stock.movements'))}</div>
    ${moves.length ? `<div class="card rows">${moves.map((m) => movementRow(d, m)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('stock.noMovements'))}</p>`}`;
  content.onclick = null;
  const add = $('[data-add]', content);
  if (add) add.onclick = () => addChooser(d, id, item.farm_id);
  const trip = $('[data-trip]', content);
  if (trip) trip.onclick = () => tripSheet(d, item);
  $$('[data-move]', content).forEach((b) => (b.onclick = () => openMovement(d, b.dataset.src, b.dataset.move)));
}

// A line of the stock may be a movement, a harvest, an egg collection or a sale: each
// opens its own record (a collection, its batch; eggs set to hatch, their brood).
function openMovement(d, source = 'stock_movements', id) {
  if (source === 'egg_collections') return void (location.hash = `#/batch/${d.byId.egg_collections.get(id)?.batch_id}`);
  if (source === 'broods') return void (location.hash = `#/brood/${id}`);
  if (source === 'harvests') return harvestDetail(d, d.byId.harvests.get(id));
  if (source === 'town_trips') return void (location.hash = `#/trip/${id}`);
  if (source === 'sales') return moneyDetail(d, 'sales', d.byId.sales.get(id));
  movementDetail(d, d.byId.stock_movements.get(id));
}

const signed = (n) => (n > 0 ? `+${formatNumber(n)}` : formatNumber(n));

export function movementRow(d, m, { withItem = false } = {}) {
  const bits = [qtyText(d, m)];
  if (withItem) bits.unshift(d.byId.items.get(m.item_id)?.name || '?');
  const target = targetName(d, m);
  if (m.source === 'egg_collections') bits.splice(0, 1, t('stock.eggsIn', { n: formatNumber(m.eggs_collected - (m.eggs_broken || 0)) }), t('stock.fromBatch', { name: target || '?' }));
  else if (m.source === 'broods') bits.splice(0, 1, t('stock.eggsSet', { n: formatNumber(m.eggs_set) }), ...(target ? [t('stock.fromBatch', { name: target })] : []));
  else if (target) bits.push(t('stock.for', { name: target }));
  if (m.bag_number) bits.push(t('stock.bagNo', { n: m.bag_number }));
  const photos = photosOf(d, m.id).length;
  if (photos) bits.push(t('stock.photos', { n: photos }));
  if (m.feed_batch_id) bits.push(t('made.short_tag'));
  if (m.cycle_id) bits.push(rowName(d, 'crop_cycles', d.byId.crop_cycles.get(m.cycle_id)));
  if (m.source === 'sales' && m.customer_id) bits.push(rowName(d, 'customers', d.byId.customers.get(m.customer_id)));
  if (m.total_cost) bits.push(formatMoney(m.total_cost));
  if (m.note) bits.push(m.note);
  const flag = d.rows.correction_requests.some((r) => r.record_id === m.id && r.status === 'open');
  return `<button class="row" data-move="${esc(m.id)}"${m.source ? ` data-src="${m.source}"` : ''}><span class="label"><b>${esc(t(`enum.${m.type}`))}</b> ${esc(formatDate(m.date))}${flag ? ` ${icon('flag')}` : ''}
    <small>${esc(bits.join(' · '))}</small></span>${d.pending.has(m.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

// A health product's lots still in stock, the earliest expiry first (used first).
function lotsHtml(d, item) {
  if (item.type !== 'vet_product') return '';
  const day = today();
  const lots = lotsInStock(d, item, day).filter((l) => l.expiry || l.lot);
  if (!lots.length) return '';
  const unit = unitName(d, item.usual_unit_id);
  return `<div class="group-title">${esc(t('stock.lots'))}</div><div class="card rows">${lots
    .map((l) => {
      const cls = l.expiry && l.expiry < day ? 'late' : l.expiry && l.expiry <= addDays(day, EXPIRY_WARN_DAYS) ? 'warn' : '';
      return `<div class="row"><span class="label">${esc(l.lot ? t('stock.lotN', { lot: l.lot }) : t('stock.lotUnknown'))}<small class="${cls}">${esc(l.expiry ? t(l.expiry < day ? 'stock.expiredOn' : 'stock.expiresOn', { date: formatDate(l.expiry) }) : '')}</small></span><span class="value">${esc(`${formatNumber(l.left)} ${unit}`.trim())}</span></div>`;
    })
    .join('')}</div>`;
}

// A movement: its details, photos, when and where it was taken, reports, history.
export function movementDetail(d, m) {
  if (!m) return;
  const role = roleOn(m.farm_id);
  const made = m.feed_batch_id ? d.byId.feed_batches_made.get(m.feed_batch_id) : null;
  const cols = ['date', 'type', 'item_id', 'quantity', 'unit_id', 'total_cost', 'account_id', 'lot_number', 'expiry_date', 'supplier_id', 'batch_id', 'animal_id', 'bag_number', 'note'].filter(
    (c) => m[c] !== null && m[c] !== undefined && m[c] !== ''
  );
  const where = [];
  if (m.captured_at) where.push(`<div class="row"><span class="label">${esc(t('stock.capturedAt'))}</span><span class="value">${esc(new Date(m.captured_at).toLocaleString())}</span></div>`);
  if (m.gps_lat != null) where.push(`<div class="row"><span class="label">${esc(t('stock.gps'))}</span><span class="value">${esc(`${m.gps_lat.toFixed(5)}, ${m.gps_lng.toFixed(5)}`)}${m.gps_accuracy ? `<small>± ${esc(Math.round(m.gps_accuracy))} m</small>` : ''}</span></div>`);
  if (m.received_at) where.push(`<div class="row"><span class="label">${esc(t('stock.receivedAt'))}</span><span class="value">${esc(relTime(m.received_at))}</span></div>`);
  const sh = openSheet(
    `<h3>${esc(t(`enum.${m.type}`))}, ${esc(formatDate(m.date))}</h3>
     ${made ? `<p class="hint" style="margin-top:-8px">${esc(t('made.partOf', { date: formatDate(made.date), kg: formatNumber(made.quantity_kg), feed: d.byId.items.get(made.feed_id)?.name || '' }))}</p>` : ''}
     <div class="card rows">${detailRows(d, 'stock_movements', m, made ? cols.filter((c) => c === 'note') : cols, { labels: { item_id: t('col.item_id') } })}
       ${made ? cols.filter((c) => c !== 'note').map((c) => `<div class="row"><span class="label">${esc(t(`col.${c}`))}</span><span class="value">${esc(c === 'type' ? t(`enum.${m.type}`) : c === 'item_id' ? d.byId.items.get(m.item_id)?.name || '' : c === 'unit_id' ? unitName(d, m.unit_id) : c === 'total_cost' ? formatMoney(m.total_cost) : c === 'date' ? formatDate(m.date) : formatNumber(m[c]))}</span></div>`).join('') : ''}
       ${where.join('')}</div>
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, m.created_by), when: relTime(m.created_at) }))}</p>
     ${photosHtml(d, 'stock_movements', m.id, m.farm_id)}
     ${reportsBlockHtml(d, made ? 'feed_batches_made' : 'stock_movements', made ? made.id : m.id, m.farm_id)}
     ${historyHtml(d, 'stock_movements', m.id)}
     ${made && can('feed_batches_made', role, 'delete') ? `<button class="btn danger block" style="margin-top:16px" data-del-made>${esc(t('made.delete'))}</button>` : ''}
     ${!made && can('stock_movements', role, 'delete') ? `<button class="btn danger block" style="margin-top:16px" data-del>${esc(t('stock.delete'))}</button>` : ''}`
  );
  $$('[data-edit]', sh).forEach((b) => (b.onclick = () => editRecord(d, 'stock_movements', m, [[b.dataset.edit, b.dataset.edit === 'type' ? { values: ENUMS.stock_type } : {}]])));
  const del = $('[data-del]', sh);
  if (del) del.onclick = () => deleteSheet('stock_movements', m.id, `${t(`enum.${m.type}`)}, ${formatDate(m.date)}`, () => toast(t('stock.deleted')));
  const delMade = $('[data-del-made]', sh);
  if (delMade) delMade.onclick = () => deleteSheet('feed_batches_made', made.id, `${t('made.title')}, ${formatDate(made.date)}`, () => toast(t('made.deleted')));
  wirePhotos(d, sh, 'stock_movements', m);
  wireReports(d, sh, made ? 'feed_batches_made' : 'stock_movements', made || m);
}

export const itemLabel = (d, id) => rowName(d, 'items', d.byId.items.get(id));
