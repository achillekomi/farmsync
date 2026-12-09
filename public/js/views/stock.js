// The "Stock" tab: every product with its level (computed from the movements), an item's
// movements, adding a movement, and feed made on the farm. The owner's count gaps and
// feed control live on the Saturday control screen (control.js).
import { pricesHtml, wirePrices } from './prices.js';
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
import { stockLevel, stockUnit, averageCost, formulaNeeds, photosOf, groupOf, feedControl, movementsOf, eggItem, isSideExit, isWatched } from '../../shared/stock.js';
import { moneyDetail, payAccount } from './money.js';
import { harvestDetail } from './crops.js';
import { addDays, EGGS_PER_TRAY } from '../../shared/livestock.js';
import { newRecord, editRecord, detailRows } from '../ui/record.js';
import { rowName, fieldHtml } from '../ui/fields.js';
import { photosHtml, wirePhotos, addPhotos, proofHtml, wireProof } from '../ui/photos.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { ui } from './animals.js';
import { tripItem, tripSheet, tripsHtml } from './trips.js';
import { lotsInStock, EXPIRY_WARN_DAYS } from '../../shared/vet.js';
import { storesOf, isStore, byStore } from '../../shared/stores.js';

export const stockUi = { all: false };
// Movement types in the order people think of them.
const TYPES = ['entry', 'exit', 'loss', 'consumed_or_given', 'count', 'opening_inventory', 'transfer'];

const farmsWhere = (d, table, op) => d.farms.filter((f) => can(table, roleOn(f.id), op));
const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
export const unitName = (d, unitId) => (unitId ? d.byId.units.get(unitId)?.name || '?' : 'kg');
export const qtyText = (d, m) => `${formatNumber(m.quantity)} ${unitName(d, m.unit_id)}`;
// The Saturday control (feed bags, head counts, weighings, feed): animals only.
export const controlFarms = (d) => farmsWhere(d, 'feed_bags', 'update').filter((f) => f.module_livestock !== 0);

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
  const grindFarms = farmsWhere(d, 'feed_batches_made', 'create');
  if (!itemId && madeFarms.length) options.push(['made', t('made.new')]);
  if (!itemId && grindFarms.length) options.push(['grind', t('grind.new')]);
  pickSheet(t('stock.add'), options, null, (type) => {
    const open = (fid) => (type === 'made' ? madeSheet(d, fid) : type === 'grind' ? grindSheet(d, fid) : movementSheet(d, fid, type, itemId));
    if (farmId) return open(farmId);
    const list = type === 'made' ? madeFarms : type === 'grind' ? grindFarms : farmsWhere(d, 'stock_movements', 'create');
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
  // Stores (magasins, greniers): where it goes in or comes out; a transfer names both.
  const stores = storesOf(d, farmId);
  if (stores.length || type === 'transfer') {
    fields.push(['store_id', { label: t(type === 'transfer' ? 'stores.from' : ['entry', 'opening_inventory'].includes(type) ? 'stores.into' : type === 'count' ? 'stores.counted' : 'stores.outOf'), filter: isStore, required: type === 'transfer', hint: type === 'count' ? t('stores.countHint') : undefined }]);
    if (type === 'transfer') fields.push(['to_store_id', { label: t('stores.to'), filter: isStore, required: true, hint: stores.length < 2 ? t('stores.needTwo') : undefined }]);
  }
  if (type === 'loss') fields.push(['loss_cause']);
  fields.push(['note']);
  // A loss, something consumed or given, or feed or eggs taken out with no batch: no bag
  // and no batch prove it, so the manager photographs it and says why (the owner sees
  // every one in his control; he may skip the photo).
  const side = ['exit', 'loss', 'consumed_or_given'].includes(type);
  const manager = !can('stock_movements', roleOn(farmId), 'update');
  const mustProve = side && manager;
  // A transfer, and a loss of a harvest (weevils, mould…), are photographed too.
  const proofFor = (item) => isWatched(d, item) || type === 'transfer' || (type === 'loss' && item?.type === 'harvest');
  const storeProof = (row) => type === 'transfer' || (type === 'loss' && (d.byId.items.get(row.item_id)?.type === 'harvest' || !!row.store_id));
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
        : side || type === 'transfer'
          ? proofHtml(proofLabel, t(manager ? 'stock.proofHint' : 'stock.proofOptional'), !proofFor(item0))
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
      if (manager && storeProof(row) && !held.file) throw Object.assign(new Error('photo'), { code: 'side_photo_required' });
      return held.file && (isWatched(d, d.byId.items.get(row.item_id)) || storeProof(row)) ? [held.file] : [];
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
        box?.classList.toggle('hidden', !proofFor(item));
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

// A mix ground in the farm's machine: products bought for feed (and harvests) go out of
// the stock, plants grown on the farm go in free, and the mix comes in at the weight it
// came out of the machine. Its price per kg is what was bought, spread over that weight.
const GRIND_TYPES = ['feed_ingredient', 'feed', 'harvest'];
export function grindSheet(d, farmId) {
  const products = d.rows.items
    .filter((i) => i.farm_id === farmId && GRIND_TYPES.includes(i.type) && stockUnit(d, i).kg)
    .sort((a, b) => GRIND_TYPES.indexOf(a.type) - GRIND_TYPES.indexOf(b.type) || a.name.localeCompare(b.name));
  const mixes = d.rows.items.filter((i) => i.farm_id === farmId && i.type === 'feed');
  const usual = mixes.find((i) => /m[ée]lange|broy/i.test(i.name)) || (mixes.length === 1 ? mixes[0] : null);
  const seesCost = can('stock_movements', roleOn(farmId), 'update');
  const lines = [{ item_id: '', kg: '' }];
  // What was typed below the lines, kept when the manager goes back to correct.
  const typed = { farm_plants_kg: '', quantity_kg: '', note: '' };
  const num = (v) => Number(String(v ?? '').replace(',', '.').replace(/\s/g, ''));
  const filled = () => lines.filter((l) => l.item_id && num(l.kg) > 0).map((l) => ({ item: d.byId.items.get(l.item_id), kg: num(l.kg) }));
  const lineHtml = (l, i) =>
    `<div class="grind-line" data-line="${i}"><select class="input" data-item aria-label="${esc(t('grind.product'))}"><option value="">${esc(t('grind.choose'))}</option>${products
      .map((p) => `<option value="${esc(p.id)}" ${p.id === l.item_id ? 'selected' : ''}>${esc(p.name)}</option>`)
      .join('')}</select><input class="input" data-kg inputmode="decimal" placeholder="kg" aria-label="${esc(t('grind.kg'))}" value="${esc(l.kg)}">${
      lines.length > 1 ? `<button type="button" class="btn quiet" data-remove aria-label="${esc(t('grind.remove'))}">${icon('x')}</button>` : ''
    }</div>`;
  const render = (sh) => {
    $('[data-lines]', sh).innerHTML = lines.map(lineHtml).join('');
    preview(sh);
  };
  const preview = (sh) => {
    const ins = filled();
    const plants = num($('[name=farm_plants_kg]', sh).value) || 0;
    const weight = num($('[name=quantity_kg]', sh).value) || 0;
    const putIn = ins.reduce((n, l) => n + l.kg, 0) + plants;
    const rows = ins.map((l) => {
      const lv = stockLevel(d, l.item).level;
      const warn = lv !== null && lv < l.kg ? `<small class="warn">${esc(lv <= 0 ? t('made.noStock') : t('made.short', { kg: formatNumber(lv) }))}</small>` : '';
      return `<div class="row"><span class="label">${esc(l.item.name)}${warn}</span><span class="value">${esc(t('stock.kg', { n: formatNumber(l.kg) }))}</span></div>`;
    });
    if (plants) rows.push(`<div class="row"><span class="label">${esc(t('grind.plants'))}<small>${esc(t('grind.free'))}</small></span><span class="value">${esc(t('stock.kg', { n: formatNumber(plants) }))}</span></div>`);
    if (putIn) rows.push(`<div class="row"><span class="label">${esc(t('grind.putIn'))}</span><span class="value"><b>${esc(t('stock.kg', { n: formatNumber(putIn) }))}</b></span></div>`);
    const known = ins.map((l) => ({ l, per: averageCost(d, l.item) })).filter((x) => x.per !== null);
    const cost = known.length ? Math.round(known.reduce((n, x) => n + x.l.kg * x.per, 0)) : null;
    const out = weight || putIn;
    if (seesCost && cost !== null) {
      rows.push(`<div class="row"><span class="label">${esc(t('grind.cost'))}</span><span class="value"><b>${esc(formatMoney(cost))}</b></span></div>`);
      if (out) rows.push(`<div class="row"><span class="label">${esc(t('grind.perKg'))}</span><span class="value">${esc(formatMoney(Math.round(cost / out)))}</span></div>`);
    }
    $('[data-sum]', sh).innerHTML = rows.length ? `<div class="card rows">${rows.join('')}</div>` : '';
  };
  newRecord(d, {
    table: 'feed_batches_made',
    farmId,
    title: t('grind.new'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('grind.explain'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['feed_id', { required: true, label: t('grind.mix'), hint: t(mixes.length ? 'grind.mixHint' : 'grind.noMix'), value: usual?.id || null, filter: (i) => i.type === 'feed' }],
    ],
    extra: `<div class="group-title" style="margin-top:0">${esc(t('grind.inMachine'))}</div><div data-lines></div>
      <button type="button" class="btn quiet block" data-add style="margin:4px 0 14px">${icon('plus')} ${esc(t('grind.add'))}</button>
      ${fieldHtml(d, 'feed_batches_made', 'farm_plants_kg', null, farmId, { label: t('grind.plantsKg'), hint: t('grind.plantsHint') })}
      ${fieldHtml(d, 'feed_batches_made', 'quantity_kg', null, farmId, { label: t('grind.weight'), hint: t('grind.weightHint'), required: false })}
      ${fieldHtml(d, 'feed_batches_made', 'note', null, farmId)}
      <div data-sum style="margin-bottom:14px"></div>`,
    saved: t('grind.saved'),
    mount: (sh) => {
      const box = $('[data-lines]', sh);
      box.addEventListener('change', (e) => {
        const i = Number(e.target.closest('[data-line]')?.dataset.line);
        if (e.target.matches('[data-item]')) lines[i].item_id = e.target.value;
        preview(sh);
      });
      box.addEventListener('input', (e) => {
        if (!e.target.matches('[data-kg]')) return;
        lines[Number(e.target.closest('[data-line]').dataset.line)].kg = e.target.value;
        preview(sh);
      });
      box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-remove]');
        if (!b) return;
        lines.splice(Number(b.closest('[data-line]').dataset.line), 1);
        render(sh);
      });
      $('[data-add]', sh).onclick = () => {
        lines.push({ item_id: '', kg: '' });
        render(sh);
        $(`[data-line="${lines.length - 1}"] [data-item]`, sh)?.focus();
      };
      for (const n of Object.keys(typed)) {
        const input = $(`[name=${n}]`, sh);
        input.value = typed[n];
        input.addEventListener('input', () => {
          typed[n] = input.value;
          preview(sh);
        });
      }
      render(sh);
    },
    prepare: (f, row) => {
      const ins = filled();
      const plants = num(f.farm_plants_kg) || 0;
      if (!ins.length && !plants) throw Object.assign(new Error('empty'), { code: 'grind_empty' });
      if (f.farm_plants_kg) row.farm_plants_kg = plants;
      const weight = num(f.quantity_kg);
      if (String(f.quantity_kg || '').trim() && !(weight > 0)) throw Object.assign(new Error('weight'), { code: 'invalid' });
      row.quantity_kg = weight > 0 ? weight : Math.round((ins.reduce((n, l) => n + l.kg, 0) + plants) * 1000) / 1000;
      if (f.note) row.note = String(f.note).trim().slice(0, 500) || undefined;
      const known = ins.map((l) => ({ l, per: averageCost(d, l.item) })).filter((x) => x.per !== null);
      row.total_cost = known.length ? Math.round(known.reduce((n, x) => n + x.l.kg * x.per, 0)) : null;
      return ins;
    },
    // The manager's summary before saving: what goes in the machine and what comes out.
    summary: (row, ins) =>
      [
        ...ins.map((l) => [l.item.name, t('stock.kg', { n: formatNumber(l.kg) })]),
        ...(row.farm_plants_kg ? [[t('grind.plants'), t('stock.kg', { n: formatNumber(row.farm_plants_kg) })]] : []),
        [t('grind.weight'), t('stock.kg', { n: formatNumber(row.quantity_kg) })],
      ],
    // The mix comes into stock and what was put in the machine goes out, linked to it.
    after: async (id, row, ins) => {
      const base = { farm_id: farmId, date: row.date, feed_batch_id: id, unit_id: null };
      await mutate('stock_movements', uuid(), { ...base, type: 'entry', item_id: row.feed_id, quantity: row.quantity_kg, total_cost: row.total_cost });
      for (const l of ins) await mutate('stock_movements', uuid(), { ...base, type: 'exit', item_id: l.item.id, quantity: l.kg });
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
    ${storesHtml(d, item)}
    ${pricesHtml(d, item)}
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
  wirePrices(d, item, content);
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
  const storeName = (id) => d.byId.plots.get(id)?.name || '?';
  if (m.type === 'transfer') bits.push(`${storeName(m.store_id)} → ${storeName(m.to_store_id)}`);
  else if (m.store_id) bits.push(storeName(m.store_id));
  if (m.loss_cause) bits.push(t(`enum.${m.loss_cause}`));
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

// What each store holds of a product, and for a product that keeps a few days, the
// day its oldest lot passes (shared/stores.js).
function storesHtml(d, item) {
  const list = byStore(d, item);
  if (!list.length || (list.length === 1 && !list[0].storeId && !item.keeps_days)) return '';
  const day = today();
  const unit = () => (stockUnit(d, item).kg ? 'kg' : unitName(d, item.usual_unit_id));
  return `<div class="group-title">${esc(t('stores.title'))}</div><div class="card rows" data-stores>${list
    .map((s) => {
      const oldest = s.lots[0];
      const until = item.keeps_days && oldest ? addDays(oldest.date, item.keeps_days) : null;
      const cls = until && until < day ? 'late' : until && until <= addDays(day, 2) ? 'warn' : '';
      return `<div class="row"><span class="label">${esc(s.store?.name || t('stores.none'))}${until ? `<small class="${cls}">${esc(t(until < day ? 'stores.spoiledSince' : 'stores.keepsUntil', { date: formatDate(until) }))}</small>` : ''}</span><span class="value">${esc(`${formatNumber(s.qty)} ${unit()}`.trim())}</span></div>`;
    })
    .join('')}</div>`;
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
  // Feed given to several batches at once: its photos are on one exit of the group.
  const group = groupOf(d, m);
  const photoRow = group.find((x) => d.rows.attachments.some((a) => a.parent_table === 'stock_movements' && a.parent_id === x.id)) || m;
  const cols = ['date', 'type', 'item_id', 'quantity', 'unit_id', 'total_cost', 'account_id', 'lot_number', 'expiry_date', 'supplier_id', 'batch_id', 'animal_id', 'bag_number', 'note'].filter(
    (c) => m[c] !== null && m[c] !== undefined && m[c] !== ''
  );
  const where = [];
  if (m.captured_at) where.push(`<div class="row"><span class="label">${esc(t('stock.capturedAt'))}</span><span class="value">${esc(new Date(m.captured_at).toLocaleString())}</span></div>`);
  if (m.gps_lat != null) where.push(`<div class="row"><span class="label">${esc(t('stock.gps'))}</span><span class="value">${esc(`${m.gps_lat.toFixed(5)}, ${m.gps_lng.toFixed(5)}`)}${m.gps_accuracy ? `<small>± ${esc(Math.round(m.gps_accuracy))} m</small>` : ''}</span></div>`);
  if (m.received_at) where.push(`<div class="row"><span class="label">${esc(t('stock.receivedAt'))}</span><span class="value">${esc(relTime(m.received_at))}</span></div>`);
  const sh = openSheet(
    `<h3>${esc(t(`enum.${m.type}`))}, ${esc(formatDate(m.date))}</h3>
     ${made ? `<p class="hint" style="margin-top:-8px">${esc(t('made.partOf', { date: formatDate(made.date), kg: formatNumber(made.quantity_kg), feed: d.byId.items.get(made.feed_id)?.name || '' }))}${made.farm_plants_kg ? ` ${esc(t('grind.plantsIn', { kg: formatNumber(made.farm_plants_kg) }))}` : ''}</p>` : ''}
     <div class="card rows">${detailRows(d, 'stock_movements', m, made ? cols.filter((c) => c === 'note') : cols, { labels: { item_id: t('col.item_id') } })}
       ${made ? cols.filter((c) => c !== 'note').map((c) => `<div class="row"><span class="label">${esc(t(`col.${c}`))}</span><span class="value">${esc(c === 'type' ? t(`enum.${m.type}`) : c === 'item_id' ? d.byId.items.get(m.item_id)?.name || '' : c === 'unit_id' ? unitName(d, m.unit_id) : c === 'total_cost' ? formatMoney(m.total_cost) : c === 'date' ? formatDate(m.date) : formatNumber(m[c]))}</span></div>`).join('') : ''}
       ${where.join('')}</div>
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, m.created_by), when: relTime(m.created_at) }))}</p>
     ${group.length > 1 ? `<p class="hint" style="margin:10px 4px 0">${esc(t('group.partOf', { n: group.length, kg: formatNumber(Math.round(group.reduce((n, x) => n + x.quantity, 0) * 100) / 100) }))}</p>` : ''}
     ${photosHtml(d, 'stock_movements', photoRow.id, m.farm_id)}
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
  wirePhotos(d, sh, 'stock_movements', photoRow);
  wireReports(d, sh, made ? 'feed_batches_made' : 'stock_movements', made || m);
}

export const itemLabel = (d, id) => rowName(d, 'items', d.byId.items.get(id));
