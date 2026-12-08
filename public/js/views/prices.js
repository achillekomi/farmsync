// Sale prices on a product's page: its reference price in each unit (the owner's, else
// the average of the last sales or of the market), the prices seen at the market, their
// curve by month and the advice to sell now or keep (shared/prices.js).
import { $, $$, esc, icon } from '../ui/dom.js';
import { t, intlLocale } from '../i18n.js';
import { today, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { referencePrice, setPrice, priceCurve, sellOrKeep, priceUnits } from '../../shared/prices.js';
import { newRecord, editRecord } from '../ui/record.js';
import { userName } from '../data.js';

const SOLD_TYPES = ['harvest', 'animal_product', 'animal', 'other'];
const unitName = (d, id) => (id ? d.byId.units.get(id)?.name || '?' : 'kg');
const monthName = (m) => new Date(Date.UTC(2026, m - 1, 15)).toLocaleDateString(intlLocale(), { month: 'long', timeZone: 'UTC' });

// The block of the product page; '' for a product that is never sold and has no price.
export function pricesHtml(d, item) {
  const known = (d.rows.item_prices || []).some((p) => p.item_id === item.id) || (d.rows.market_prices || []).some((m) => m.item_id === item.id);
  if (!SOLD_TYPES.includes(item.type) && !known) return '';
  const role = roleOn(item.farm_id);
  const owner = can('item_prices', role, 'create');
  const day = today();
  const units = priceUnits(d, item).slice(0, 4);
  const lines = units
    .map((u) => {
      const ref = referencePrice(d, item.id, u, day);
      const set = setPrice(d, item.id, u);
      const from = ref ? t(`prices.from.${ref.source}`, { k: ref.n }) : t('prices.noneYet');
      const tag = owner && (!set || set.row) ? 'button' : 'div';
      return `<${tag} class="row"${tag === 'button' ? ` data-set-price="${esc(u || '')}"` : ''}><span class="label">${esc(t('prices.perUnit', { unit: unitName(d, u) }))}<small>${esc(from)}</small></span><span class="value"><b>${esc(ref ? formatMoney(ref.price) : '—')}</b></span>${tag === 'button' ? icon('chev') : ''}</${tag}>`;
    })
    .join('');
  // The curve and the advice, in the product's usual unit (or the first unit with prices).
  const unit = units.find((u) => priceCurve(d, item.id, u, day).some((c) => c.price)) ?? null;
  const curve = unit !== undefined ? priceCurve(d, item.id, unit, day).filter((c) => c.price) : [];
  const max = Math.max(1, ...curve.map((c) => c.price));
  const advice = curve.length ? sellOrKeep(d, item, unit, day) : null;
  const adviceText = advice && t(`prices.advice.${advice.code}`, { now: formatMoney(advice.now), best: advice.best ? formatMoney(advice.best) : '', month: advice.month ? monthName(advice.month) : '', pct: advice.pct, unit: unitName(d, unit) });
  const market = (d.rows.market_prices || []).filter((m) => m.item_id === item.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  return `<div class="group-title">${esc(t('prices.title'))}</div>
    <div class="card rows" data-prices>${lines || `<div class="row"><span class="label"><small>${esc(t('prices.noneYet'))}</small></span></div>`}</div>
    ${advice ? `<div class="callout" data-advice style="margin-top:10px">${esc(adviceText)}</div>` : ''}
    ${curve.length ? `<div class="group-title">${esc(t('prices.curve', { unit: unitName(d, unit) }))}</div><div class="card" style="padding:12px"><div class="c-hbars" data-curve>${curve
      .map((c) => `<div class="c-hrow"><span class="c-hlabel">${esc(monthName(c.month))}</span><span class="c-htrack"><span class="c-in c-hbar" style="width:${Math.max(4, (c.price / max) * 100).toFixed(1)}%"></span></span><span class="c-hval">${esc(formatMoney(c.price))}</span></div>`)
      .join('')}</div><p class="hint" style="margin:8px 0 0">${esc(t('prices.curveHint'))}</p></div>` : ''}
    ${market.length ? `<div class="group-title">${esc(t('prices.market'))}</div><div class="card rows">${market
      .map((m) => `<div class="row"><span class="label">${esc(formatDate(m.date))}${m.place ? ` · ${esc(m.place)}` : ''}<small>${esc([userName(d, m.created_by), m.note].filter(Boolean).join(' · '))}</small></span><span class="value">${esc(`${formatMoney(m.price)} / ${unitName(d, m.unit_id)}`)}</span></div>`)
      .join('')}</div>` : ''}
    <div class="actions" style="margin-top:10px">
      ${can('market_prices', role, 'create') ? `<button class="btn block" data-market>${icon('plus')}${esc(t('prices.noteMarket'))}</button>` : ''}
      ${owner ? `<button class="btn quiet block" data-new-price>${esc(t('prices.setNew'))}</button>` : ''}
    </div>`;
}

export function wirePrices(d, item, content) {
  const m = $('[data-market]', content);
  if (m) m.onclick = () => marketPriceSheet(d, item.farm_id, item.id);
  const n = $('[data-new-price]', content);
  if (n) n.onclick = () => itemPriceSheet(d, item);
  $$('[data-set-price]', content).forEach((b) => (b.onclick = () => itemPriceSheet(d, item, b.dataset.setPrice || null)));
}

// The owner sets (or changes) the reference price of the product in a unit.
export function itemPriceSheet(d, item, unitId) {
  const row = unitId !== undefined ? (d.rows.item_prices || []).find((p) => p.item_id === item.id && (p.unit_id || null) === unitId) : null;
  if (row) return editRecord(d, 'item_prices', row, [['price', { hint: t('prices.setHint') }]], t('prices.setTitle', { name: item.name, unit: unitName(d, unitId) }));
  const ref = unitId !== undefined ? referencePrice(d, item.id, unitId, today()) : null;
  return newRecord(d, {
    table: 'item_prices',
    farmId: item.farm_id,
    title: t('prices.setNewTitle', { name: item.name }),
    fields: [
      ['unit_id', { required: true, value: unitId !== undefined ? unitId : item.usual_unit_id || null }],
      ['price', { required: true, value: ref?.price ?? null, hint: t('prices.setHint') }],
    ],
    fixed: { item_id: item.id },
    saved: t('prices.setSaved'),
  });
}

// A price seen at the market (approximate): by the owner or the manager.
export function marketPriceSheet(d, farmId, itemId = null) {
  const item = itemId ? d.byId.items.get(itemId) : null;
  return newRecord(d, {
    table: 'market_prices',
    farmId,
    title: t('prices.noteMarket'),
    intro: `<p class="hint" style="margin-top:-6px">${esc(t('prices.marketIntro'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['item_id', { required: true, value: itemId, filter: (i) => SOLD_TYPES.includes(i.type) }],
      ['unit_id', { required: true, value: item?.usual_unit_id || null }],
      ['price', { required: true }],
      ['place', { hint: t('prices.placeHint') }],
      ['note'],
    ],
    saved: t('prices.marketSaved'),
    mount: (sh) => {
      $('[name=item_id]', sh).addEventListener('change', (e) => {
        const it = d.byId.items.get(e.target.value);
        if (it?.usual_unit_id) $('[name=unit_id]', sh).value = it.usual_unit_id;
      });
    },
  });
}
