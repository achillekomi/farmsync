// The "Money" tab: the manager's cash and the accounts, big tiles to record a sale, a
// repayment or money in and out, who owes what, the recent entries; for the owner also
// his own expenses, the fixed charges and the investments (never sent to the manager).
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, pickSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { siteMoney, staffCost } from '../../shared/report.js';
import { today, formatNumber, formatDate, formatMoney, parseMoney, relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, TABLES, CORRECTABLE, ENUMS, USEFUL_LIFE, OWNER_ACCOUNT_KINDS } from '../../shared/tables.js';
import { headcount, withdrawalUntil } from '../../shared/livestock.js';
import { tripBalance } from '../../shared/stock.js';
import { referencePrice, tooLow, gapPct, lowPrice } from '../../shared/prices.js';
import { storesOf, isStore } from '../../shared/stores.js';
import { saleAmount, animalPurchases, saleCredit, ownersSale, receivables, balances, managerCash, cashDay, supplierDebt, chargeState, investmentShare, OUTSIDE_CASH, ownerAdvances } from '../../shared/money.js';
import { newRecord, editRecord, detailRows, activityHint } from '../ui/record.js';
import { rowName } from '../ui/fields.js';
import { photosHtml, wirePhotos, addPhotos } from '../ui/photos.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { ui } from './animals.js';
import { paymentSheet } from './staff.js';
import { visitDetail } from './vet.js';
import { otherPayments, targetOf } from '../../shared/vet.js';

const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
const farmsWhere = (d, table) => d.farms.filter((f) => can(table, roleOn(f.id), 'create'));
const isOwner = (farmId) => can('owner_expenses', roleOn(farmId), 'read');
const bad = (code, vars = {}) => Object.assign(new Error(code), { code, ...vars });
// Where money really goes in and out: not "paid by owner" (his own expenses have their form).
const realAccount = (a) => a.kind !== 'owner_paid';
const cashAccount = (a) => !OUTSIDE_CASH.includes(a.kind);
// The manager's own money: not the owner's, not a debt, not the bank or the tontine.
const managerAccount = (a) => !!a && cashAccount(a) && !OWNER_ACCOUNT_KINDS.includes(a.kind);
export const cashFirst = (d, farmId) => d.rows.money_accounts.filter((a) => a.farm_id === farmId && a.kind === 'cash')[0]?.id || null;

// Accounts a care, a visit or a stock purchase can be paid from: the owner, any; the
// manager, his cash and the debts to suppliers.
export const payAccount = (farmId) => (a) => (isOwner(farmId) ? true : cashAccount(a) || a.kind === 'supplier_debt');

// Tiles of the "Record" block, by who may record what.
const TILES = [
  ['sale', 'sales', 'tag'],
  ['repayment', 'repayments', 'back'],
  ['out', 'cash_entries', 'send'],
  ['in', 'cash_entries', 'plus'],
  ['owner', 'owner_expenses', 'user'],
  ['charge', 'fixed_charges', 'cal'],
  ['investment', 'investments', 'farm'],
];

function openForm(d, kind, farmId, values = {}) {
  if (kind === 'sale') return saleSheet(d, farmId, values);
  if (kind === 'repayment') return repaymentSheet(d, farmId, values);
  if (kind === 'out' || kind === 'in') return cashSheet(d, farmId, kind, values);
  if (kind === 'owner') return ownerExpenseSheet(d, farmId, values);
  if (kind === 'charge') return chargeSheet(d, farmId);
  if (kind === 'investment') return investmentSheet(d, farmId);
}
// With several farms and none chosen, ask which one first.
function startForm(d, kind) {
  const table = TILES.find(([k]) => k === kind)[1];
  const list = farmsWhere(d, table);
  const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
  if (chosen) return openForm(d, kind, chosen.id);
  pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, (id) => openForm(d, kind, id));
}

export function moneyView(d, content) {
  const tiles = TILES.filter(([, table]) => farmsWhere(d, table).length);
  setChrome({ title: t(d.farms.some((f) => isOwner(f.id)) ? 'nav.money' : 'nav.cash'), tab: 'money', fab: tiles.length ? { label: t('money.record'), onClick: () => pickSheet(t('money.record'), tiles.map(([k]) => [k, t(`money.tile.${k}`)]), null, (k) => startForm(d, k)) } : null });
  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('coins')}<strong>${esc(t('herd.waitingFarmTitle'))}</strong></div>`;
    return;
  }
  const day = today();
  const farms = shownFarms(d);
  const chips = d.farms.length > 1 ? `<div class="chips">${d.farms.map((f) => `<button class="chip" data-farm="${esc(f.id)}" aria-pressed="${ui.farm === f.id}">${esc(f.name)}</button>`).join('')}</div>` : '';
  const tileHtml = `<div class="tiles">${tiles.filter(([k]) => !['charge', 'investment'].includes(k)).map(([k, , ic]) => `<button class="card tile-btn" data-tile="${k}">${icon(ic)}<span>${esc(t(`money.tile.${k}`))}</span></button>`).join('')}</div>`;
  content.innerHTML = chips + tileHtml + farms.map((f) => farmMoney(d, f, day, farms.length > 1)).join('');
  content.onclick = (e) => {
    const chip = e.target.closest('[data-farm]');
    if (chip) {
      ui.farm = ui.farm === chip.dataset.farm ? null : chip.dataset.farm;
      return moneyView(d, content);
    }
    const tile = e.target.closest('[data-tile]');
    if (tile) return startForm(d, tile.dataset.tile);
    const visit = e.target.closest('[data-visit]');
    if (visit) return visitDetail(d, d.byId.vet_visits.get(visit.dataset.visit));
    const rec = e.target.closest('[data-rec]');
    if (rec) {
      const [table, id] = rec.dataset.rec.split(':');
      return moneyDetail(d, table, d.byId[table].get(id));
    }
    const add = e.target.closest('[data-add]');
    if (add) {
      const [kind, farmId] = add.dataset.add.split(':');
      return openForm(d, kind, farmId);
    }
  };
}

function farmMoney(d, farm, day, many) {
  const owner = isOwner(farm.id);
  const order = ENUMS.account_kind;
  const accounts = balances(d, farm.id)
    .filter((b) => b.account.kind !== 'owner_paid' && (owner || !OUTSIDE_CASH.includes(b.account.kind)))
    .sort((a, b) => order.indexOf(a.account.kind) - order.indexOf(b.account.kind) || a.account.name.localeCompare(b.account.name));
  const debt = owner ? supplierDebt(d, farm.id) : 0;
  const owing = receivables(d, farm.id, day).filter((r) => r.credit > 0);
  const cash = managerCash(d, farm.id);
  const low = farm.cash_alert_threshold != null && cash < farm.cash_alert_threshold;
  const recent = [
    ...['sales', 'repayments', 'cash_entries', 'owner_expenses', 'payments'].flatMap((table) => d.rows[table].filter((r) => r.farm_id === farm.id).map((r) => [table, r])),
    ...d.rows.fuel_log.filter((r) => r.farm_id === farm.id && r.operation === 'fuel_purchase').map((r) => ['fuel_log', r]),
    // The manager sees what left his cash (never the owner's bank or tontine); the owner sees every purchase.
    ...animalPurchases(d, farm.id).filter((p) => p.date && (owner || managerAccount(d.byId.money_accounts.get(p.account_id)))).map((p) => ['purchase', { ...p, created_at: p.row.created_at }]),
    // Cares, visits of the vet and stock paid from an account (same rule).
    ...otherPayments(d, farm.id).filter((p) => owner || managerAccount(d.byId.money_accounts.get(p.account_id))).map((p) => ['paid', { ...p, created_at: p.row.created_at }]),
  ]
    .sort((a, b) => b[1].date.localeCompare(a[1].date) || b[1].created_at - a[1].created_at)
    // The owner: the latest entries; the manager: only today's (his cash of the day).
    .filter(([, r]) => owner || r.date === day)
    .slice(0, owner ? 15 : undefined);
  if (!owner) return cashierHtml(d, farm, day, recent, owing, low, many);
  const charges = owner ? d.rows.fixed_charges.filter((c) => c.farm_id === farm.id) : [];
  const investments = owner ? d.rows.investments.filter((i) => i.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date)) : [];
  return `${many ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
    <div class="stat"><div class="card"><b data-cash class="${cash < 0 ? 'neg' : ''}">${esc(formatMoney(cash))}</b><small>${esc(t('money.managerCash'))}</small></div>
      ${owner && debt ? `<div class="card"><b>${esc(formatMoney(debt))}</b><small>${esc(t('money.supplierDebt'))}</small></div>` : ''}</div>
    ${low ? `<div class="callout bad">${esc(t('money.cashLow', { n: formatMoney(farm.cash_alert_threshold) }))}</div>` : ''}
    ${owner ? `<a class="card row" href="#/accounts/${esc(farm.id)}" data-report-link style="margin-top:12px">${icon('file')}<span class="label"><b style="font-weight:650">${esc(t('money.report'))}</b><small>${esc(t('money.reportHint'))}</small></span>${icon('chev')}</a>` : ''}
    ${owner && farm.module_livestock !== 0 ? `<a class="card row" href="#/health/${esc(farm.id)}" style="margin-top:12px">${icon('file')}<span class="label"><b style="font-weight:650">${esc(t('health.title'))}</b><small>${esc(t('health.hint'))}</small></span>${icon('chev')}</a>` : ''}
    ${owner ? advancesCard(d, farm) : ''}
    ${owner ? staffHtml(d, farm, day) : ''}
    ${owner ? sitesMoneyHtml(d, farm, day) : ''}
    <div class="group-title">${esc(t('money.accounts'))}</div>
    <div class="card rows">${accounts.map((b) => `<div class="row"><span class="label">${esc(b.account.name)}</span><span class="value${b.balance < 0 ? ' neg' : ''}">${esc(formatMoney(b.balance))}</span></div>`).join('')}</div>
    <div class="group-title">${esc(t('money.owing'))}</div>
    ${owing.length ? `<div class="card rows">${owing.map((r) => `<a class="row" href="#/customer/${esc(r.customer.id)}"><span class="label">${esc(r.customer.name)}<small class="${r.alert ? 'late' : ''}">${esc(r.lastPurchase ? t('money.lastPurchase', { date: formatDate(r.lastPurchase) }) : t('money.openingCredit'))}${r.alert ? ` · ${esc(t('money.creditOld'))}` : ''}</small></span><span class="value"><b>${esc(formatMoney(r.credit))}</b></span>${icon('chev')}</a>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('money.nobodyOwes'))}</p>`}
    ${chargesCard(d, farm, day, charges, investments)}
    <div class="group-title">${esc(t('money.recent'))}</div>
    ${recent.length ? `<div class="card rows">${recent.map(([table, r]) => recentRow(d, table, r)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('money.nothingYet'))}</p>`}`;
}

// The fixed charges and the investments, on a screen of their own: in Finances, one
// card with what is left to pay this month.
function chargesCard(d, farm, day, charges, investments) {
  const late = charges.filter((c) => {
    const st = chargeState(d, c, day);
    return !st.auto && st.left > 0;
  }).length;
  const sub = t('money.chargesCardHint', { charges: charges.length, investments: investments.length });
  return `<a class="card row" href="#/charges/${esc(farm.id)}" data-charges-link style="margin-top:12px">${icon('cal')}<span class="label"><b style="font-weight:650">${esc(t('money.chargesCard'))}</b><small>${esc(sub)}</small></span>${late ? `<span class="status refused">${esc(t('money.chargesLate', { n: late }))}</span>` : ''}${icon('chev')}</a>`;
}

// The screen of the fixed charges and the investments of a farm (the owner's).
export function chargesView(d, farmId, content) {
  const farm = d.farmMap.get(farmId);
  setChrome({ title: t('money.chargesCard'), back: true });
  if (!farm || !isOwner(farm.id)) {
    content.innerHTML = `<div class="empty">${icon('coins')}<strong>${esc(t('money.chargesCard'))}</strong></div>`;
    return;
  }
  const day = today();
  const charges = d.rows.fixed_charges.filter((c) => c.farm_id === farm.id);
  const investments = d.rows.investments.filter((i) => i.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date));
  content.innerHTML = `${d.farms.length > 1 ? `<p class="hint" style="margin:4px 4px 0">${esc(farm.name)}</p>` : ''}
    <div class="group-title">${esc(t('money.charges'))}</div>
    <div class="card rows">${charges.map((c) => chargeRow(d, c, day)).join('')}<button class="row todo" data-add="charge:${esc(farm.id)}">${icon('plus')}<span class="label">${esc(t('money.newCharge'))}</span></button></div>
    <div class="group-title">${esc(t('money.investments'))}</div>
    <div class="card rows">${investments.map((i) => investmentRow(d, i, day)).join('')}<button class="row todo" data-add="investment:${esc(farm.id)}">${icon('plus')}<span class="label">${esc(t('money.newInvestment'))}</span></button></div>`;
  content.onclick = (e) => {
    const rec = e.target.closest('[data-rec]');
    if (rec) {
      const [table, id] = rec.dataset.rec.split(':');
      return moneyDetail(d, table, d.byId[table].get(id));
    }
    const add = e.target.closest('[data-add]');
    if (add) {
      const [kind, fid] = add.dataset.add.split(':');
      return openForm(d, kind, fid);
    }
  };
}

// What the staff cost this month, what was paid and what is still owed (the owner's).
function staffHtml(d, farm, day) {
  const s = staffCost(d, farm.id, `${day.slice(0, 8)}01`, day);
  if (!s.cost && !s.paid && !s.owed) {
    return d.rows.workers.some((w) => w.farm_id === farm.id)
      ? `<a class="card row" href="#/staff" data-staff-cost style="margin-top:12px">${icon('people')}<span class="label"><b style="font-weight:650">${esc(t('staff.title'))}</b><small>${esc(t('money.staffHint'))}</small></span>${icon('chev')}</a>`
      : '';
  }
  return `<a class="card row" href="#/staff" data-staff-cost style="margin-top:12px">${icon('people')}<span class="label"><b style="font-weight:650">${esc(t('money.staff'))}</b>
    <small>${esc(t('money.staffLine', { days: formatNumber(s.days), daysCost: formatMoney(s.daysCost), monthly: formatMoney(s.monthly) }))}</small>
    <small>${esc(t('money.staffPaid', { paid: formatMoney(s.paid), owed: formatMoney(s.owed) }))}</small></span>
    <span class="value"><b>${esc(formatMoney(s.cost))}</b></span>${icon('chev')}</a>`;
}

// "My cash", the manager's Finances: his cash of the day (this morning, in, out, now),
// what came in and went out today, and who owes money (to collect it). The rest of the
// farm's money is the owner's.
function cashierHtml(d, farm, day, recent, owing, low, many) {
  const c = cashDay(d, farm.id, day);
  const line = (key, n, sign = '') => `<div class="row"><span class="label">${esc(t(key))}</span><span class="value${n < 0 ? ' neg' : ''}">${sign}${esc(formatMoney(n))}</span></div>`;
  return `${many ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
    <div class="stat"><div class="card"><b data-cash class="${c.now < 0 ? 'neg' : ''}">${esc(formatMoney(c.now))}</b><small>${esc(t('cashier.now'))}</small></div></div>
    ${low ? `<div class="callout bad">${esc(t('money.cashLow', { n: formatMoney(farm.cash_alert_threshold) }))}</div>` : ''}
    <div class="group-title">${esc(t('cashier.day', { date: formatDate(day) }))}</div>
    <div class="card rows" data-cash-day>${line('cashier.start', c.start)}${line('cashier.in', c.in, c.in ? '+ ' : '')}${line('cashier.out', c.out, c.out ? '− ' : '')}
      <div class="row"><span class="label"><b>${esc(t('cashier.end'))}</b></span><span class="value${c.now < 0 ? ' neg' : ''}"><b>${esc(formatMoney(c.now))}</b></span></div></div>
    <div class="group-title">${esc(t('cashier.today'))}</div>
    ${recent.length ? `<div class="card rows">${recent.map(([table, r]) => recentRow(d, table, r)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('cashier.nothingToday'))}</p>`}
    <div class="group-title">${esc(t('money.owing'))}</div>
    ${owing.length ? `<div class="card rows">${owing.map((r) => `<a class="row" href="#/customer/${esc(r.customer.id)}"><span class="label">${esc(r.customer.name)}<small class="${r.alert ? 'late' : ''}">${esc(r.lastPurchase ? t('money.lastPurchase', { date: formatDate(r.lastPurchase) }) : t('money.openingCredit'))}${r.alert ? ` · ${esc(t('money.creditOld'))}` : ''}</small></span><span class="value"><b>${esc(formatMoney(r.credit))}</b></span>${icon('chev')}</a>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('money.nobodyOwes'))}</p>`}`;
}

// The month site by site (the owner's: costs and results).
function sitesMoneyHtml(d, farm, day) {
  const list = siteMoney(d, farm.id, `${day.slice(0, 8)}01`, day);
  if (!list.some((x) => x.cost || x.sold)) return '';
  return `<div class="group-title">${esc(t('money.bySite'))}</div>
    <div class="card rows">${list
      .map((x) => `<div class="row" data-site-money><span class="label">${esc(x.site ? x.site.name : t('sites.loose'))}<small>${esc(t('money.siteLine', { cost: formatMoney(x.cost), sold: formatMoney(x.sold) }))}${x.labour || x.fuel ? `<br>${esc(t('money.siteDetail', { labour: formatMoney(x.labour), fuel: formatMoney(x.fuel) }))}` : ''}</small></span><span class="value${x.result < 0 ? ' neg' : ''}"><b>${esc(formatMoney(x.result))}</b></span></div>`)
      .join('')}</div>
    <p class="hint" style="margin:6px 4px 0">${esc(t('money.bySiteHint'))}</p>`;
}

// What the farm owes the owner: opens the list of what he paid (owner and admin only).
export function advancesCard(d, farm) {
  const a = ownerAdvances(d, farm.id);
  return `<a class="card row" href="#/advances/${esc(farm.id)}" data-advances style="margin-top:12px">${icon('user')}<span class="label"><b style="font-weight:650">${esc(t('adv.owedShort'))}</b><small>${esc(t('adv.cardHint'))}</small></span><span class="value"><b>${esc(formatMoney(a.owed))}</b></span>${icon('chev')}</a>`;
}

function chargeRow(d, c, day) {
  const st = chargeState(d, c, day);
  const status = st.auto ? `<span class="status">${esc(t('money.paidByOwner'))}</span>` : st.left > 0 ? `<span class="status refused">${esc(t('money.leftToPay', { n: formatMoney(st.left) }))}</span>` : `<span class="status done">${esc(t('money.upToDate'))}</span>`;
  return `<button class="row" data-rec="fixed_charges:${esc(c.id)}"><span class="label">${esc(c.name)}<small>${esc(t('money.perMonth', { n: formatMoney(c.amount_per_month) }))}${st.next ? ` · ${esc(t('money.nextDue', { date: formatDate(st.next) }))}` : ''}</small></span>${status}${icon('chev')}</button>`;
}
function investmentRow(d, i, day) {
  const s = investmentShare(i, day);
  return `<button class="row" data-rec="investments:${esc(i.id)}"><span class="label">${esc(i.what)}<small>${esc(t('money.spread', { month: formatMoney(s.perMonth), years: s.years, left: formatMoney(s.left) }))}</small></span><span class="value">${esc(formatMoney(i.amount))}</span>${icon('chev')}</button>`;
}

// One line of the recent entries: what, how much, where.
function recentRow(d, table, r) {
  const name = (tb, id) => (id ? rowName(d, tb, d.byId[tb].get(id)) : '');
  // An animal or a batch bought: opens its page.
  if (table === 'purchase') {
    const animal = r.table === 'animals';
    const label = `${t(animal ? 'money.animalBought' : 'money.batchBought')} · ${animal ? r.row.tag : r.row.code}`;
    const paid = r.account_id ? ` · ${name('money_accounts', r.account_id)}` : '';
    return `<a class="row" href="#/${animal ? 'animal' : 'batch'}/${esc(r.row.id)}"><span class="label">${esc(label)}<small>${esc(formatDate(r.date))}${esc(paid)}</small></span>
    <span class="value">− ${esc(formatMoney(r.amount))}</span>${d.pending.has(r.row.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
  }
  // A care, a visit of the vet, stock bought: opens the batch, the visit, the product.
  if (table === 'paid') {
    const target = targetOf(d, r.row);
    const what =
      r.kind === 'stock'
        ? `${t('money.stockBought')} · ${name('items', r.row.item_id)}`
        : r.kind === 'machine'
          ? `${t(`enum.${r.row.type}`)} · ${name('machines', r.row.machine_id)}`
          : r.kind === 'vet'
          ? `${t('vet.visit')} · ${r.row.vet_name}`
          : `${t(`enum.${r.row.type}`)}${target ? ` · ${target.code || target.tag}` : ''}`;
    const href = r.kind === 'stock' ? `#/item/${r.row.item_id}` : r.kind === 'machine' ? `#/machine/${r.row.machine_id}` : r.kind === 'vet' ? null : target ? `#/${r.row.batch_id ? 'batch' : 'animal'}/${target.id}` : null;
    const inner = `<span class="label">${esc(what)}<small>${esc(formatDate(r.date))} · ${esc(name('money_accounts', r.account_id))}</small></span>
    <span class="value">− ${esc(formatMoney(r.amount))}</span>${d.pending.has(r.row.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}`;
    return href ? `<a class="row" href="${esc(href)}">${inner}</a>` : `<button class="row" data-visit="${esc(r.row.id)}">${inner}</button>`;
  }
  let what;
  let amount;
  let sign;
  if (table === 'sales') {
    what = `${t('money.sale')} · ${name('items', r.item_id)}${r.customer_id ? ` · ${name('customers', r.customer_id)}` : ''}`;
    amount = saleAmount(r);
    sign = '+';
  } else if (table === 'repayments') {
    what = `${t('money.repayment')} · ${name('customers', r.customer_id)}`;
    amount = r.amount;
    sign = '+';
  } else if (table === 'payments') {
    what = `${t('money.wages')} · ${name('workers', r.worker_id)}`;
    amount = r.amount;
    sign = '−';
  } else if (table === 'fuel_log') {
    what = t('water.buyFuel');
    amount = r.purchase_cost;
    sign = '−';
  } else {
    what = `${name('categories', r.category_id)}${table === 'owner_expenses' ? ` · ${t('money.byOwner')}` : ''}`;
    amount = r.amount;
    sign = r.direction === 'in' ? '+' : '−';
  }
  const hidden = table === 'sales' && ownersSale(r);
  const credit = table === 'sales' && saleCredit(r) ? ` · ${t('money.onCredit', { n: formatMoney(saleCredit(r)) })}` : '';
  const flag = d.rows.correction_requests.some((x) => x.record_id === r.id && x.status === 'open');
  return `<button class="row" data-rec="${table}:${esc(r.id)}"><span class="label">${esc(what)}${flag ? ` ${icon('flag')}` : ''}<small>${esc(formatDate(r.date))}${esc(credit)}</small></span>
    <span class="value ${sign === '+' && !hidden ? 'pos' : ''}">${hidden ? `<small>${esc(t('money.ownersAccount'))}</small>` : `${sign} ${esc(formatMoney(amount))}`}</span>${d.pending.has(r.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

// ---------- a customer ----------

export function customerView(d, id, content) {
  const c = d.rows.customers.find((x) => x.id === id);
  setChrome({ title: c?.name || t('money.customer'), back: true });
  if (!c) return (content.innerHTML = `<div class="empty">${icon('people')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`);
  const day = today();
  const r = receivables(d, c.farm_id, day).find((x) => x.customer.id === id);
  const rows = [...d.rows.sales.filter((s) => s.customer_id === id).map((s) => ['sales', s]), ...d.rows.repayments.filter((p) => p.customer_id === id).map((p) => ['repayments', p])].sort(
    (a, b) => b[1].date.localeCompare(a[1].date) || b[1].created_at - a[1].created_at
  );
  content.innerHTML = `<div class="detail-title">${esc(c.name)}${c.phone ? `<small class="sub">${esc(c.phone)}</small>` : ''}</div>
    <div class="stat"><div class="card"><b data-credit>${esc(formatMoney(r.credit))}</b><small>${esc(t('money.owes'))}</small></div>
      <div class="card"><b class="small">${esc(r.lastPurchase ? formatDate(r.lastPurchase) : '—')}</b><small>${esc(t('money.lastPurchaseShort'))}</small></div></div>
    ${r.alert ? `<div class="callout bad">${esc(t('money.creditOldText'))}</div>` : ''}
    ${can('repayments', roleOn(c.farm_id), 'create') ? `<button class="btn primary block big" style="margin-top:16px" data-repay>${esc(t('money.tile.repayment'))}</button>` : ''}
    <div class="group-title">${esc(t('money.history'))}</div>
    ${rows.length ? `<div class="card rows">${rows.map(([table, x]) => recentRow(d, table, x)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('money.nothingYet'))}</p>`}
    ${c.opening_credit ? `<p class="hint" style="margin:10px 4px">${esc(t('money.openingCreditWas', { n: formatMoney(c.opening_credit) }))}</p>` : ''}`;
  content.onclick = (e) => {
    if (e.target.closest('[data-repay]')) return repaymentSheet(d, c.farm_id, { customer_id: id });
    const rec = e.target.closest('[data-rec]');
    if (rec) {
      const [table, rid] = rec.dataset.rec.split(':');
      moneyDetail(d, table, d.byId[table].get(rid));
    }
  };
}

// ---------- forms ----------

// The optional photo of a receipt, kept until the record is saved.
function receiptSlot(held) {
  return {
    html: `<div class="files photo-pair" style="margin-bottom:14px"><label class="tile add photo-slot" data-kind="receipt">${icon('camera')}<span>${esc(t('money.receipt'))}</span><input type="file" accept="image/*" capture="environment" class="hidden" data-receipt></label></div>`,
    mount: (sh) => {
      const slot = $('[data-kind=receipt]', sh);
      const show = () => {
        slot.classList.toggle('done', !!held.file);
        $('img', slot)?.remove();
        if (held.file) {
          const img = new Image();
          img.alt = t('money.receipt');
          img.src = URL.createObjectURL(held.file);
          slot.prepend(img);
        }
      };
      $('[data-receipt]', sh).onchange = (e) => {
        held.file = e.target.files[0] || held.file;
        e.target.value = '';
        show();
      };
      show();
    },
    after: (table, id, farmId) => held.file && addPhotos(table, { id, farm_id: farmId }, [held.file]),
  };
}

// A sale: product, quantity, price; paid now is the amount unless changed, and the rest
// becomes the customer's credit. From a batch it asks how many animals; from an animal it
// is that animal. Refused above the headcount or during a medicine's withdrawal period.
export function saleSheet(d, farmId, { batch_id = null, animal_id = null, trip = null } = {}) {
  const day = today();
  const batch = batch_id ? d.byId.batches.get(batch_id) : null;
  const animal = animal_id ? d.byId.animals.get(animal_id) : null;
  const target = batch || animal;
  const sp = target ? d.byId.species.get(target.species_id) : null;
  const items = d.rows.items.filter((i) => i.farm_id === farmId);
  const item = trip ? d.byId.items.get(trip.item_id) : (sp && items.find((i) => i.type === 'animal' && i.name === sp.name)) || null;
  // In town the price is not the farm's: the last price of a sale in town comes first.
  const townPrice = trip ? d.rows.sales.filter((x) => x.trip_id && x.item_id === trip.item_id && x.unit_id === trip.unit_id).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || 0) - (a.created_at || 0))[0]?.unit_price : null;
  const tripLeft = trip ? tripBalance(d, trip).left : null;
  const headUnit = d.rows.units.find((u) => u.farm_id === farmId && u.kg_equivalent == null && /^t[êe]te$/i.test(u.name))?.id || null;
  // The reference price of the product in the unit chosen (shared/prices.js): the
  // owner's price, else the last sales, else the market. Under it, the manager says why.
  const refOf = (itemId, unitId) => referencePrice(d, itemId, unitId || null, day);
  const unit0 = target ? headUnit : trip ? trip.unit_id : item?.usual_unit_id || null;
  const ref0 = item ? refOf(item.id, unit0) : null;
  // A product sold from the farm can say which store it comes out of.
  const stores = !target && !trip ? storesOf(d, farmId) : [];
  const fields = [
    ['date', { value: day }],
    ['item_id', { required: true, value: item?.id || null, filter: target ? (i) => i.type === 'animal' : trip ? (i) => i.id === trip.item_id : null }],
    ['quantity', { label: t(target ? 'money.quantityHeadsOrKg' : 'col.quantity'), value: animal ? 1 : null, hint: trip ? t('trip.saleLeft', { n: `${formatNumber(Math.max(0, tripLeft))} ${d.byId.units.get(trip.unit_id)?.name || 'kg'}` }) : undefined }],
    ['unit_id', { required: true, value: unit0 }],
    ['unit_price', { value: townPrice ?? ref0?.price ?? null, hint: trip ? t('trip.priceHint') : undefined }],
    ['low_price_reason', { hint: t('prices.reasonHint') }],
    ...(stores.length ? [['store_id', { label: t('stores.outOf'), filter: isStore }]] : []),
    ...(batch ? [['quantity_heads', { required: true, label: t('money.headsSold'), hint: t('money.headsLeft', { n: formatNumber(headcount(d, batch)) }) }]] : []),
    ['customer_id'],
    ['paid_now', { hint: t('money.paidNowHint') }],
    ['account_id', { value: cashFirst(d, farmId), filter: (a) => cashAccount(a) }],
    ['sms_reference', { hint: t('money.smsHint') }],
    ['note'],
  ];
  const held = {};
  const receipt = receiptSlot(held);
  let touched = false;
  let newCustomer = null;
  newRecord(d, {
    table: 'sales',
    farmId,
    title: target ? t('money.saleOf', { name: batch ? batch.code : animal.tag }) : trip ? t('trip.sale') : t('money.tile.sale'),
    fields,
    fixed: batch ? { batch_id } : animal ? { animal_id, quantity_heads: null } : trip ? { trip_id: trip.id, item_id: trip.item_id } : {},
    extra: `<label class="field"><span>${esc(t('money.newCustomer'))} <em class="optional">${esc(t('common.optional'))}</em></span><input class="input" name="new_customer" maxlength="80"></label>
      <p class="total" data-total></p><p class="hint" data-ref></p>${receipt.html}`,
    saved: t('money.saleSaved'),
    mount: (sh) => {
      const q = $('[name=quantity]', sh);
      const p = $('[name=unit_price]', sh);
      const paid = $('[name=paid_now]', sh);
      const heads = $('[name=quantity_heads]', sh);
      const unit = $('[name=unit_id]', sh);
      // The "new customer" box goes right under the list of customers.
      $('[name=customer_id]', sh).closest('.field').after($('[name=new_customer]', sh).closest('.field'));
      const num = (v) => Number(String(v).replace(/\s/g, '').replace(',', '.')) || 0;
      const update = () => {
        const amount = Math.round(num(q.value) * (parseMoney(p.value) || 0));
        if (!touched) paid.value = amount ? formatMoney(amount).replace(/ F$/, '') : '';
        const credit = amount - (parseMoney(paid.value) ?? 0);
        $('[data-total]', sh).innerHTML = amount ? `${esc(t('money.total', { n: formatMoney(amount) }))}${credit > 0 ? ` · <b class="late">${esc(t('money.credit', { n: formatMoney(credit) }))}</b>` : ''}` : '';
      };
      // The reference under the price, and the reason asked only under it.
      const itemSel = $('[name=item_id]', sh);
      const refLine = $('[data-ref]', sh);
      const reason = $('[name=low_price_reason]', sh).closest('.field');
      $('.optional', reason)?.remove(); // asked only when needed, then required
      p.closest('.field').after(refLine);
      refLine.after(reason);
      let priceTyped = townPrice != null;
      const showRef = () => {
        const ref = refOf(itemSel.value, unit.value);
        const price = parseMoney(p.value);
        const low = tooLow(price, ref);
        refLine.textContent = ref ? `${t(`prices.ref.${ref.source}`, { n: formatMoney(ref.price), k: ref.n })}${low ? ` · ${t('prices.under', { pct: -gapPct(price, ref.price) })}` : ''}` : '';
        refLine.classList.toggle('late', low);
        reason.classList.toggle('hidden', !low);
      };
      const setPrice = () => {
        const ref = refOf(itemSel.value, unit.value);
        if (!priceTyped) p.value = ref ? formatMoney(ref.price).replace(/ F$/, '') : '';
        showRef();
        update();
      };
      paid.addEventListener('input', () => ((touched = true), update()));
      q.addEventListener('input', () => {
        if (heads && unit.value === headUnit) heads.value = q.value;
        update();
      });
      p.addEventListener('input', () => ((priceTyped = !!p.value), showRef(), update()));
      itemSel.addEventListener('change', (e) => {
        const it = d.byId.items.get(e.target.value);
        if (it?.usual_unit_id) unit.value = it.usual_unit_id;
        setPrice();
      });
      unit.addEventListener('change', setPrice);
      showRef();
      update();
      receipt.mount(sh);
    },
    prepare: (f, row) => {
      const name = (f.new_customer || '').trim();
      newCustomer = name && !row.customer_id ? { id: uuid(), name } : null;
      if (newCustomer) row.customer_id = newCustomer.id;
      const ref = refOf(row.item_id, row.unit_id);
      if (!tooLow(row.unit_price, ref)) delete row.low_price_reason;
      else if (!row.low_price_reason) throw bad('low_price_reason_required', { ref: formatMoney(ref.price) });
      if (batch && row.quantity_heads > headcount(d, batch)) throw bad('more_than_heads', { n: headcount(d, batch) });
      const until = target && withdrawalUntil(d, batch ? 'batches' : 'animals', target, row.date);
      if (until) throw bad('withdrawal_active', { date: formatDate(until) });
    },
    before: async () => newCustomer && mutate('customers', newCustomer.id, { farm_id: farmId, name: newCustomer.name, opening_credit: 0 }),
    after: (id) => receipt.after('sales', id, farmId),
  });
}

export function repaymentSheet(d, farmId, values = {}) {
  const day = today();
  const owing = receivables(d, farmId, day);
  const sh = newRecord(d, {
    table: 'repayments',
    farmId,
    title: t('money.tile.repayment'),
    fields: [['date', { value: day }], ['customer_id'], ['amount'], ['account_id', { value: cashFirst(d, farmId), filter: (a) => cashAccount(a) }], ['sms_reference', { hint: t('money.smsHint') }], ['note']],
    values,
    extra: '<p class="total" data-owes></p>',
    saved: t('money.repaymentSaved'),
    mount: (s) => {
      const sel = $('[name=customer_id]', s);
      const show = () => {
        const r = owing.find((x) => x.customer.id === sel.value);
        $('[data-owes]', s).textContent = r ? t('money.owesNow', { n: formatMoney(r.credit) }) : '';
      };
      sel.addEventListener('change', show);
      show();
    },
  });
  return sh;
}

// Money in or out of an account (an expense, casual labour, the owner's contribution, a
// transfer…), with the activity it is for and, if paying one, the fixed charge.
export function cashSheet(d, farmId, direction, values = {}, { fixed = {}, title = null } = {}) {
  const owner = isOwner(farmId);
  const held = {};
  const receipt = receiptSlot(held);
  newRecord(d, {
    table: 'cash_entries',
    farmId,
    title: title || t(direction === 'in' ? 'money.tile.in' : 'money.tile.out'),
    fields: [
      ['date', { value: today() }],
      ['category_id', { filter: (c) => c.direction === direction || c.direction === 'both' }],
      ['amount'],
      ['account_id', { value: cashFirst(d, farmId), filter: (a) => (owner ? realAccount(a) : cashAccount(a) || a.kind === 'supplier_debt') }],
      ['species_id', { label: t('money.activitySpecies') }],
      ['crop_id', { label: t('money.activityCrop'), hint: activityHint(d, farmId) }],
      // An expense for one batch or one animal counts in its cost (and its species').
      ...(direction === 'out'
        ? [
            ['batch_id', { label: t('money.forBatch'), filter: (b) => b.status === 'active' || b.id === values.batch_id }],
            ['animal_id', { label: t('money.forAnimal'), hint: t('money.forTargetHint'), filter: (a) => !a.status || a.status === 'present' || a.id === values.animal_id }],
          ]
        : []),
      ...(owner && direction === 'out' ? [['fixed_charge_id']] : []),
      ['reference', { hint: t('money.referenceHint') }],
      ['note'],
    ],
    fixed: { ...fixed, direction },
    values,
    prepare: (f, row) => {
      // The species follows the batch or the animal.
      const target = row.batch_id ? d.byId.batches.get(row.batch_id) : row.animal_id ? d.byId.animals.get(row.animal_id) : null;
      if (target) row.species_id = target.species_id;
    },
    extra: receipt.html,
    saved: t('money.entrySaved'),
    mount: receipt.mount,
    after: (id) => receipt.after('cash_entries', id, farmId),
  });
}

export function ownerExpenseSheet(d, farmId, values = {}, { fixed = {}, title = null } = {}) {
  const held = {};
  const receipt = receiptSlot(held);
  newRecord(d, {
    table: 'owner_expenses',
    farmId,
    title: title || t('money.tile.owner'),
    fixed,
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('money.ownerExplain'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['category_id', { filter: (c) => c.direction !== 'in' }],
      ['amount'],
      ['species_id', { label: t('money.activitySpecies') }],
      ['crop_id', { label: t('money.activityCrop'), hint: activityHint(d, farmId) }],
      ['fixed_charge_id'],
      ['reference'],
      ['note'],
    ],
    values,
    extra: receipt.html,
    saved: t('money.entrySaved'),
    mount: receipt.mount,
    after: (id) => receipt.after('owner_expenses', id, farmId),
  });
}

function chargeSheet(d, farmId) {
  newRecord(d, {
    table: 'fixed_charges',
    farmId,
    title: t('money.newCharge'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('money.chargeExplain'))}</p>`,
    fields: [
      ['name'],
      ['amount_per_month'],
      ['payment_day', { value: 1 }],
      ['start_date', { value: today() }],
      ['end_date'],
      ['worker_id'],
      ['usual_account_id', { hint: t('money.usualAccountHint') }],
      ['species_id', { label: t('money.activitySpecies') }],
      ['crop_id', { label: t('money.activityCrop'), hint: activityHint(d, farmId) }],
      ['note'],
    ],
    saved: t('money.chargeSaved'),
  });
}

function investmentSheet(d, farmId) {
  newRecord(d, {
    table: 'investments',
    farmId,
    title: t('money.newInvestment'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('money.investmentExplain'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['what'],
      ['type'],
      ['amount'],
      ['account_id', { hint: t('money.investmentAccountHint') }],
      ['useful_life_years', { hint: t('money.lifeHint', { list: ENUMS.investment_type.map((ty) => `${t(`enum.${ty}`)} ${USEFUL_LIFE[ty]}`).join(', ') }) }],
      ['species_id', { label: t('money.activitySpecies') }],
      ['crop_id', { label: t('money.activityCrop'), hint: activityHint(d, farmId) }],
      ['note'],
    ],
    saved: t('money.investmentSaved'),
  });
}

// ---------- a money record ----------

const TITLE = {
  sales: (d, r) => `${t('money.sale')}, ${formatDate(r.date)}`,
  repayments: (d, r) => `${t('money.repayment')}, ${formatDate(r.date)}`,
  cash_entries: (d, r) => `${t(r.direction === 'in' ? 'money.tile.in' : 'money.tile.out')}, ${formatDate(r.date)}`,
  owner_expenses: (d, r) => `${t('money.tile.owner')}, ${formatDate(r.date)}`,
  payments: (d, r) => `${t('money.wages')}, ${formatDate(r.date)}`,
  fuel_log: (d, r) => `${t('water.buyFuel')}, ${formatDate(r.date)}`,
  fixed_charges: (d, r) => r.name,
  investments: (d, r) => r.what,
};

export function moneyDetail(d, table, r) {
  if (!r) return;
  const role = roleOn(r.farm_id);
  const day = today();
  const cols = Object.keys(TABLES[table].cols).filter((c) => c !== 'farm_id' && r[c] !== null && r[c] !== undefined && r[c] !== '');
  const extra = [];
  if (table === 'sales' && ownersSale(r)) extra.push([t('money.paidInto'), t('money.ownersAccount')]);
  else if (table === 'sales') {
    extra.push([t('money.amount'), formatMoney(saleAmount(r))]);
    if (saleCredit(r)) extra.push([t('money.creditShort'), formatMoney(saleCredit(r))]);
    const low = lowPrice(d, r);
    if (low) extra.push([t('prices.refShort'), `${formatMoney(low.ref.price)} (${low.pct} %)`]);
  }
  let action = '';
  // A sale with its amounts: its receipt, for WhatsApp or to print (views/receipt.js).
  if (table === 'sales' && !ownersSale(r)) action = `<button class="btn primary block" style="margin-top:14px" data-make-receipt>${icon('file')}${esc(t('money.receiptMake'))}</button>`;
  if (table === 'fixed_charges') {
    const st = chargeState(d, r, day);
    extra.push([t('money.dueSinceStart'), formatMoney(st.dueTotal)], [t('money.paid'), formatMoney(st.paid)], [t('money.left'), formatMoney(st.left)]);
    if (st.next) extra.push([t('money.nextDueShort'), formatDate(st.next)]);
    if (!st.auto && st.left > 0) action = `<button class="btn primary block" style="margin-top:14px" data-pay>${esc(t('money.payCharge'))}</button>`;
  }
  if (table === 'investments') {
    const s = investmentShare(r, day);
    extra.push([t('money.lifeYears'), String(s.years)], [t('money.perMonthShort'), formatMoney(s.perMonth)], [t('money.counted'), formatMoney(s.already)], [t('money.left'), formatMoney(s.left)]);
  }
  // A sale paid into the owner's accounts comes without its photos (the receipt).
  const photos = TABLES.attachments.cols.parent_table.values.includes(table) && !(table === 'sales' && ownersSale(r));
  const reports = CORRECTABLE.includes(table);
  const sh = openSheet(
    `<h3>${esc(TITLE[table](d, r))}</h3>
     <div class="card rows">${detailRows(d, table, r, cols)}${extra.map(([l, v]) => `<div class="row"><span class="label">${esc(l)}</span><span class="value"><b>${esc(v)}</b></span></div>`).join('')}</div>
     ${action}
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, r.created_by), when: relTime(r.created_at) }))}</p>
     ${photos ? photosHtml(d, table, r.id, r.farm_id) : ''}
     ${reports ? reportsBlockHtml(d, table, r.id, r.farm_id) : ''}
     ${historyHtml(d, table, r.id)}
     ${can(table, role, 'delete') ? `<button class="btn danger block" style="margin-top:16px" data-del>${esc(t('money.delete'))}</button>` : ''}`
  );
  $$('[data-edit]', sh).forEach((b) => (b.onclick = () => editRecord(d, table, r, [[b.dataset.edit, {}]])));
  const del = $('[data-del]', sh);
  if (del) del.onclick = () => deleteSheet(table, r.id, TITLE[table](d, r), () => toast(t('money.deleted')));
  const rec = $('[data-make-receipt]', sh);
  if (rec) rec.onclick = () => (closeSheet(true), (location.hash = `#/receipt/${r.id}`));
  const pay = $('[data-pay]', sh);
  if (pay) {
    const st = chargeState(d, r, day);
    pay.onclick = () => {
      const account = r.usual_account_id ? d.byId.money_accounts.get(r.usual_account_id) : null;
      // A salary is paid as the worker's pay: it then counts for the worker and the charge.
      if (r.worker_id) return paymentSheet(d, r.farm_id, { worker_id: r.worker_id, amount: Math.min(st.left, r.amount_per_month), account_id: account && account.kind !== 'owner_paid' ? account.id : cashFirst(d, r.farm_id) });
      const values = { fixed_charge_id: r.id, amount: Math.min(st.left, r.amount_per_month), species_id: r.species_id, crop_id: r.crop_id, account_id: account && account.kind !== 'owner_paid' ? account.id : cashFirst(d, r.farm_id) };
      const salaries = d.rows.categories.find((c) => c.farm_id === r.farm_id && /salaire/i.test(c.name));
      if (r.worker_id && salaries) values.category_id = salaries.id;
      cashSheet(d, r.farm_id, 'out', values);
    };
  }
  if (photos) wirePhotos(d, sh, table, r);
  if (reports) wireReports(d, sh, table, r);
}
