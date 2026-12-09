// What the farm owes the owner (shared/money.js ownerAdvances): everything he paid
// himself and the money he brought in, less what the farm gave back ("Retrait du
// propriétaire"). Each payment has a box "to pay back": unticked, it is left out
// (an owner_waivers row). Owner and admin only, like the dashboard.
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { formatDate, formatMoney } from '../format.js';
import { mutate, uuid } from '../sync.js';
import { rowName } from '../ui/fields.js';
import { ownerAdvances, OWNER_OUT } from '../../shared/money.js';
import { targetOf } from '../../shared/vet.js';
import { boardFarms } from './board.js';
import { cashSheet } from './money.js';

const state = { farm: null };

// What a payment was, in a few words.
function label(d, line) {
  const r = line.row;
  const name = (tb, id) => (id ? rowName(d, tb, d.byId[tb]?.get(id)) : '');
  switch (line.table) {
    case 'owner_expenses':
      return `${name('categories', r.category_id)} · ${t('money.tile.owner')}`;
    case 'cash_entries':
      return name('categories', r.category_id);
    case 'investments':
      return `${t('adv.investment')} · ${r.what}`;
    case 'fuel_log':
      return t('water.buyFuel');
    case 'payments':
      return `${t('money.wages')} · ${name('workers', r.worker_id)}`;
    case 'batches':
      return `${t('money.batchBought')} · ${r.code}`;
    case 'animals':
      return `${t('money.animalBought')} · ${r.tag}`;
    case 'vet_visits':
      return `${t('vet.visit')} · ${r.vet_name}`;
    case 'stock_movements':
      return `${t('money.stockBought')} · ${name('items', r.item_id)}`;
    case 'machine_events':
      return `${t(`enum.${r.type}`)} · ${name('machines', r.machine_id)}`;
    default: {
      const target = targetOf(d, r);
      return `${t(`enum.${r.type}`)}${target ? ` · ${target.code || target.tag}` : ''}`;
    }
  }
}

export function advancesView(d, farmId, content, rerender) {
  setChrome({ title: t('adv.title'), back: true });
  const farms = boardFarms(d);
  if (!farms.length) return (content.innerHTML = `<div class="empty">${icon('coins')}<strong>${esc(t('adv.title'))}</strong></div>`);
  if (farmId) state.farm = farmId;
  const farm = farms.find((f) => f.id === state.farm) || farms[0];
  const a = ownerAdvances(d, farm.id);
  const waiverOf = new Map(d.rows.owner_waivers.filter((w) => w.farm_id === farm.id).map((w) => [w.source_id, w]));
  const refundCat = d.rows.categories.find((c) => c.farm_id === farm.id && c.direction !== 'in' && OWNER_OUT.test(c.name));

  const line = (l) => `<label class="row" data-line="${esc(l.table)}:${esc(l.row.id)}">
      <span class="label">${esc(label(d, l))}<small>${esc(l.date ? formatDate(l.date) : '—')}${l.account_id ? ` · ${esc(rowName(d, 'money_accounts', d.byId.money_accounts.get(l.account_id)))}` : ''}</small></span>
      <span class="value${l.waived ? ' muted' : ''}">${l.waived ? `<s>${esc(formatMoney(l.amount))}</s>` : esc(formatMoney(l.amount))}</span>
      <input type="checkbox" data-refund aria-label="${esc(t('adv.toPayBack'))}" ${l.waived ? '' : 'checked'}></label>`;
  const refund = (c) => `<div class="row"><span class="label">${esc(rowName(d, 'categories', d.byId.categories.get(c.category_id)))}<small>${esc(formatDate(c.date))} · ${esc(rowName(d, 'money_accounts', d.byId.money_accounts.get(c.account_id)))}</small></span><span class="value">− ${esc(formatMoney(c.amount))}</span></div>`;

  content.innerHTML = `
    ${farms.length > 1 ? `<button class="btn quiet block" style="margin-bottom:12px" data-farm>${icon('farm')}${esc(farm.name)}</button>` : ''}
    <div class="stat"><div class="card"><b data-owed>${esc(formatMoney(a.owed))}</b><small>${esc(t('adv.owed'))}</small></div>
      <div class="card"><b>${esc(formatMoney(a.refunded))}</b><small>${esc(t('adv.refunded'))}</small></div></div>
    ${a.beyond ? `<div class="callout">${esc(t('adv.beyond', { n: formatMoney(a.beyond) }))}</div>` : ''}
    <p class="hint" style="margin:8px 4px 0">${esc(t('adv.hint', { advanced: formatMoney(a.advanced) }))}</p>
    ${refundCat ? `<button class="btn primary block big" style="margin-top:14px" data-pay>${esc(t('adv.payBack'))}</button>` : ''}
    <div class="group-title">${esc(t('adv.payments'))}</div>
    ${a.lines.length ? `<div class="card rows">${a.lines.map(line).join('')}</div><p class="hint" style="margin:8px 4px 0">${esc(t('adv.boxHint'))}</p>` : `<p class="hint" style="margin:0 4px">${esc(t('adv.none'))}</p>`}
    ${a.waived ? `<p class="hint" style="margin:8px 4px 0">${esc(t('adv.waived', { n: formatMoney(a.waived) }))}</p>` : ''}
    <div class="group-title">${esc(t('adv.refunds'))}</div>
    ${a.refunds.length ? `<div class="card rows">${a.refunds.map(refund).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('adv.noRefund'))}</p>`}`;

  content.onclick = (e) => {
    if (e.target.closest('[data-farm]')) {
      return pickSheet(t('herd.whichFarm'), farms.map((f) => [f.id, f.name]), farm.id, (id) => {
        state.farm = id;
        rerender();
      });
    }
    if (e.target.closest('[data-pay]')) return cashSheet(d, farm.id, 'out', { category_id: refundCat.id, amount: a.owed || null }, { title: t('adv.payBack') });
  };
  content.onchange = async (e) => {
    const box = e.target.closest('[data-refund]');
    if (!box) return;
    const [table, id] = box.closest('[data-line]').dataset.line.split(':');
    try {
      const w = waiverOf.get(id);
      if (box.checked && w) await mutate('owner_waivers', w.id, { deleted: 1 });
      else if (!box.checked && !w) await mutate('owner_waivers', uuid(), { farm_id: farm.id, source_table: table, source_id: id });
    } catch (err) {
      toast(errorText(err));
    }
  };
}
