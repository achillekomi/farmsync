// Money calculations, shared by the phone (screens) and the Worker (the Sunday report).
// Pure functions over plain rows: balances, customer credits and what is left to pay are
// never stored, they are computed here, so two phones adding rows offline never lose
// anything and both places always show the same numbers.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { USEFUL_LIFE, OWNER_ACCOUNT_KINDS } from './tables.js';
import { addDays, daysBetween } from './livestock.js';
import { otherPayments } from './vet.js';

// Accounts that are not the manager's money: what the owner pays himself, and debts to
// suppliers (the feed mill). They count in costs and margins, not in the manager's cash.
export const OUTSIDE_CASH = ['owner_paid', 'supplier_debt'];
// A customer's credit with no purchase for this long is an alert.
export const CREDIT_ALERT_DAYS = 30;

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);

// ---------- sales and customers ----------

export const saleAmount = (s) => Math.round((s.quantity || 0) * (s.unit_price || 0));
// A sale paid into the owner's bank or tontine reaches a manager's phone without its
// amount (the server empties it): it still counts in the herd, never in his money.
export const ownersSale = (s) => s.unit_price === null || s.unit_price === undefined;
export const saleCredit = (s) => Math.max(0, saleAmount(s) - (s.paid_now || 0));
// Heads a sale takes out of the herd.
export const headsSold = (s) => (s.animal_id ? 1 : s.quantity_heads || 0);

// What each customer owes: opening credit + sales on credit − repayments, with the date
// of their last purchase; an alert when they owe and bought nothing for 30 days.
export function receivables(d, farmId, day) {
  const out = [];
  for (const c of rowsOf(d, 'customers', farmId)) {
    const sales = rowsOf(d, 'sales', farmId).filter((s) => s.customer_id === c.id);
    const paidBack = rowsOf(d, 'repayments', farmId).filter((r) => r.customer_id === c.id).reduce((n, r) => n + r.amount, 0);
    const credit = (c.opening_credit || 0) + sales.reduce((n, s) => n + saleCredit(s), 0) - paidBack;
    const last = sales.map((s) => s.date).sort().pop() || null;
    out.push({ customer: c, credit, lastPurchase: last, alert: credit > 0 && (!last || daysBetween(last, day) > CREDIT_ALERT_DAYS) });
  }
  return out.sort((a, b) => b.credit - a.credit || a.customer.name.localeCompare(b.customer.name));
}
export const customerCredit = (d, farmId, customerId, day) => receivables(d, farmId, day).find((r) => r.customer.id === customerId)?.credit ?? 0;

// ---------- animals bought ----------

// Batches and animals bought, as money rows { table, row, date, amount, account_id,
// species_id }: the price leaves the account that paid and counts in the species' margin.
export function animalPurchases(d, farmId) {
  const out = [];
  for (const b of rowsOf(d, 'batches', farmId)) if (b.purchase_cost) out.push({ table: 'batches', row: b, date: b.arrival_date, amount: b.purchase_cost, account_id: b.account_id || null, species_id: b.species_id });
  for (const a of rowsOf(d, 'animals', farmId)) if (a.purchase_cost && a.origin === 'bought') out.push({ table: 'animals', row: a, date: a.purchase_date, amount: a.purchase_cost, account_id: a.account_id || null, species_id: a.species_id });
  return out;
}

// ---------- accounts ----------

// Every account's balance on `day` (or today): opening + money in − money out. Sales
// paid now and repayments come in; cash entries go in or out; an investment, fuel bought,
// wages, animals bought, cares, the vet and stock bought from an account go out.
// Every movement of money on a farm's accounts: { account_id, date, amount } (amount
// below zero when money leaves the account).
export function accountMoves(d, farmId) {
  const out = [];
  const add = (r, account_id, amount) => account_id && amount && out.push({ account_id, date: r.date, amount });
  for (const s of rowsOf(d, 'sales', farmId)) add(s, s.account_id, s.paid_now || 0);
  for (const r of rowsOf(d, 'repayments', farmId)) add(r, r.account_id, r.amount);
  for (const c of rowsOf(d, 'cash_entries', farmId)) add(c, c.account_id, c.direction === 'in' ? c.amount : -c.amount);
  for (const i of rowsOf(d, 'investments', farmId)) add(i, i.account_id, -i.amount);
  for (const f of rowsOf(d, 'fuel_log', farmId)) if (f.operation === 'fuel_purchase') add(f, f.account_id, -(f.purchase_cost || 0));
  for (const p of rowsOf(d, 'payments', farmId)) add(p, p.account_id, -p.amount);
  for (const p of animalPurchases(d, farmId)) add(p, p.account_id, -p.amount);
  // Cares, heads bought later, the vet's visits and products bought into the stock.
  for (const p of otherPayments(d, farmId)) add(p, p.account_id, -p.amount);
  return out;
}

export function balances(d, farmId, day = null) {
  // A debt account's opening balance is the amount owed on the first day (typed as a
  // positive amount), so it starts below zero.
  const bal = new Map(rowsOf(d, 'money_accounts', farmId).map((a) => [a.id, (a.kind === 'supplier_debt' ? -1 : 1) * (a.opening_balance || 0)]));
  for (const m of accountMoves(d, farmId)) if ((!day || m.date <= day) && bal.has(m.account_id)) bal.set(m.account_id, bal.get(m.account_id) + m.amount);
  return rowsOf(d, 'money_accounts', farmId).map((account) => ({ account, balance: bal.get(account.id) }));
}

// The manager's cash position, the same on his phone and the owner's: cash and mobile
// money; not what the owner pays, the debts, nor the owner's bank and tontine.
export const managerCash = (d, farmId, day = null) =>
  balances(d, farmId, day).filter((b) => !OUTSIDE_CASH.includes(b.account.kind) && !OWNER_ACCOUNT_KINDS.includes(b.account.kind)).reduce((n, b) => n + b.balance, 0);
// The manager's cash on one day: what he had in the morning, what came in and went
// out that day, and what he has at the end of it.
export function cashDay(d, farmId, day) {
  const mine = new Set(rowsOf(d, 'money_accounts', farmId).filter((a) => !OUTSIDE_CASH.includes(a.kind) && !OWNER_ACCOUNT_KINDS.includes(a.kind)).map((a) => a.id));
  let cameIn = 0;
  let wentOut = 0;
  for (const m of accountMoves(d, farmId)) if (m.date === day && mine.has(m.account_id)) m.amount > 0 ? (cameIn += m.amount) : (wentOut -= m.amount);
  const now = managerCash(d, farmId, day);
  return { start: now - cameIn + wentOut, in: cameIn, out: wentOut, now };
}
// What is owed to suppliers (a debt account goes below zero when buying on credit).
export const supplierDebt = (d, farmId, day = null) =>
  balances(d, farmId, day).filter((b) => b.account.kind === 'supplier_debt').reduce((n, b) => n - b.balance, 0);

// ---------- what the farm owes the owner ----------

// Categories of the cash book: money the owner brings into an account ("Apport du
// propriétaire") and money he takes out of it ("Retrait du propriétaire").
export const OWNER_IN = /apport|contribution/i;
export const OWNER_OUT = /retrait|withdrawal/i;

// What the owner put into the farm and what it gave back. Everything he paid himself
// ("Payé par moi", or any record paid with a "Paid by owner" account) and the money he
// brought into an account is an advance, unless he ticked it as not to be paid back
// (owner_waivers). Each "Retrait du propriétaire" pays it back; what he takes beyond it
// is profit paid out. { lines: [{ table, row, date, amount, account_id, waived }],
// advanced, waived, refunds: [cash entries], refunded, owed, beyond }
export function ownerAdvances(d, farmId, day = null) {
  const upTo = (r) => !day || (r.date && r.date <= day);
  const ownerPaid = new Set(rowsOf(d, 'money_accounts', farmId).filter((a) => a.kind === 'owner_paid').map((a) => a.id));
  const category = (id) => d.byId.categories?.get(id)?.name || '';
  const waivedIds = new Set(rowsOf(d, 'owner_waivers', farmId).map((w) => w.source_id));
  const lines = [];
  const add = (table, row, date, amount, account_id = null) => amount > 0 && upTo({ date }) && lines.push({ table, row, date, amount, account_id, waived: waivedIds.has(row.id) });
  for (const o of rowsOf(d, 'owner_expenses', farmId)) add('owner_expenses', o, o.date, o.amount);
  const refunds = [];
  for (const c of rowsOf(d, 'cash_entries', farmId)) {
    if (ownerPaid.has(c.account_id)) {
      if (c.direction !== 'in') add('cash_entries', c, c.date, c.amount, c.account_id);
    } else if (c.direction === 'in' && OWNER_IN.test(category(c.category_id))) add('cash_entries', c, c.date, c.amount, c.account_id);
    else if (c.direction !== 'in' && OWNER_OUT.test(category(c.category_id)) && upTo(c)) refunds.push(c);
  }
  const paidBy = (r, amount, table, date = r.date) => ownerPaid.has(r.account_id) && add(table, r, date, amount, r.account_id);
  for (const i of rowsOf(d, 'investments', farmId)) paidBy(i, i.amount, 'investments');
  for (const f of rowsOf(d, 'fuel_log', farmId)) if (f.operation === 'fuel_purchase') paidBy(f, f.purchase_cost || 0, 'fuel_log');
  for (const p of rowsOf(d, 'payments', farmId)) paidBy(p, p.amount, 'payments');
  for (const p of animalPurchases(d, farmId)) paidBy(p.row, p.amount, p.table, p.date);
  for (const p of otherPayments(d, farmId)) paidBy(p.row, p.amount, p.table, p.date);
  lines.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.row.created_at || 0) - (a.row.created_at || 0));
  const sum = (list) => list.reduce((n, x) => n + x.amount, 0);
  const advanced = sum(lines.filter((l) => !l.waived));
  const refunded = sum(refunds);
  return { lines, advanced, waived: sum(lines.filter((l) => l.waived)), refunds, refunded, owed: Math.max(0, advanced - refunded), beyond: Math.max(0, refunded - advanced) };
}

// ---------- fixed charges ----------

// Due dates of a monthly charge from its start until `day` (and its end, if any).
export function dueDates(charge, day) {
  const out = [];
  const pay = Math.min(28, Math.max(1, charge.payment_day || 1));
  let [y, m] = charge.start_date.split('-').map(Number);
  for (let i = 0; i < 1200; i++) {
    const date = `${y}-${String(m).padStart(2, '0')}-${String(pay).padStart(2, '0')}`;
    if (date > day || (charge.end_date && date > charge.end_date)) break;
    if (date >= charge.start_date) out.push(date);
    m === 12 ? ((m = 1), y++) : m++;
  }
  return out;
}
function nextDue(charge, day) {
  const after = addDays(day, 1);
  const list = dueDates(charge, addDays(day, 62)).filter((x) => x >= after);
  return list[0] || null;
}

// Where a charge stands: due since its start, paid (cash entries and owner expenses that
// point to it, and the wages paid to its worker), left to pay, the next due date. "Paid by owner" charges pay themselves.
export function chargeState(d, charge, day) {
  const due = dueDates(charge, day);
  const dueTotal = due.length * charge.amount_per_month;
  const account = charge.usual_account_id ? d.byId.money_accounts?.get(charge.usual_account_id) : null;
  const auto = account?.kind === 'owner_paid';
  const paid = auto
    ? dueTotal
    : [...(d.rows.cash_entries || []), ...(d.rows.owner_expenses || [])]
        .filter((r) => r.fixed_charge_id === charge.id && (!r.direction || r.direction === 'out'))
        .concat(charge.worker_id ? (d.rows.payments || []).filter((p) => p.worker_id === charge.worker_id && p.date >= charge.start_date) : [])
        .reduce((n, r) => n + r.amount, 0);
  const left = dueTotal - paid;
  return { due, dueTotal, paid, left, auto, next: nextDue(charge, day), late: left > 0 };
}

// ---------- investments ----------

const monthsBetween = (from, to) => {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
};

// An investment spread over its useful life: cost per month, months already counted
// (the month of purchase counts), amount already counted in the margins, and what is left.
export function investmentShare(inv, day) {
  const years = inv.useful_life_years || USEFUL_LIFE[inv.type] || USEFUL_LIFE.other;
  const months = years * 12;
  const perMonth = inv.amount / months;
  const counted = inv.date > day ? 0 : Math.min(months, monthsBetween(inv.date, day) + 1);
  const already = Math.round(perMonth * counted);
  return { years, months, perMonth: Math.round(perMonth), counted, already, left: inv.amount - already };
}
