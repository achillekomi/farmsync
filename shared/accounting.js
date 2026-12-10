// The accountant's report of a farm for one month: every money operation of the month
// (the journal), money in and out by category, the accounts at the start and the end of
// the month, what customers owe and what is owed to suppliers, and the month's margin.
// The same calculation on the owner's phone (screen, Excel file, print) and in the Worker
// (sent to the farm's accountant on the 1st of the next month).
import { saleAmount, saleCredit, animalPurchases, receivables, balances, supplierDebt, ownerAdvances, chargeState, OUTSIDE_CASH } from './money.js';
import { margins, fmtMoney, fmtDate, NOT_A_COST, staffCost, siteMoney, saleActivity, activityName } from './report.js';
import { addDays } from './livestock.js';
import { otherPayments, targetOf } from './vet.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);

// "2026-11" → first and last day of that month.
export function monthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}
// The month before the one containing `day` ("2026-12-01" → "2026-11").
export const previousMonth = (day) => addDays(`${day.slice(0, 7)}-01`, -1).slice(0, 7);
// The `n` months up to the one containing `day`, newest first.
export function lastMonths(day, n = 12) {
  const out = [day.slice(0, 7)];
  while (out.length < n) out.push(previousMonth(`${out[out.length - 1]}-01`));
  return out;
}

// The month's report. `t` translates the fixed labels; `who(userId)` names the person
// who recorded an operation (optional). `light`: only the operations, totals and accounts
// (the charts' earlier months), without the margin and the credits.
export function monthlyAccounts(d, farm, month, t, who = () => '', { light = false } = {}) {
  const { from, to } = monthBounds(month);
  const ops = operations(d, farm, from, to, t, who);
  const sums = totalsOf(ops);
  const before = addDays(from, -1);
  const journal = runningBalance(d, farm, ops, before);
  const start = new Map(balances(d, farm.id, before).map((b) => [b.account.id, b.balance]));
  const accounts = balances(d, farm.id, to)
    .filter((b) => b.account.kind !== 'owner_paid')
    .map((b) => ({ name: b.account.name, kind: b.account.kind, start: start.get(b.account.id) || 0, end: b.balance }));
  const owed = light ? [] : receivables(d, farm.id, to).filter((r) => r.credit > 0);
  const marginOf = (day) => margins(d, farm, day).reduce((n, a) => n + a.margin, 0);
  return {
    farm: farm.name,
    month,
    from,
    to,
    operations: ops,
    journal,
    ...sums,
    staff: staffCost(d, farm.id, from, to),
    sites: light ? [] : siteMoney(d, farm.id, from, to).filter((x) => x.cost || x.sold),
    accounts,
    receivables: { total: owed.reduce((n, r) => n + r.credit, 0), list: owed.map((r) => ({ name: r.customer.name, amount: r.credit })) },
    supplierDebt: light ? null : supplierDebt(d, farm.id, to),
    margin: light ? null : marginOf(to) - marginOf(before),
  };
}

// Every money operation of a farm between two days (both included), oldest first:
// sales, repayments, the cash book, what the owner paid, wages, animals bought,
// investments, care, the vet, stock bought and fuel.
export function operations(d, farm, from, to, t, who = () => '') {
  const inMonth = (r) => r.date && r.date >= from && r.date <= to;
  const name = (table, id) => (id ? d.byId[table]?.get(id)?.name || '?' : '');
  const account = (id) => name('money_accounts', id);
  const category = (id) => name('categories', id) || t('acc.noCategory');
  const ops = [];
  const op = (row, o) => ops.push({ date: row.date, in: 0, out: 0, credit: 0, account: '', category: '', label: '', note: row.note || '', by: who(row.created_by), ...o });

  for (const s of rowsOf(d, 'sales', farm.id).filter(inMonth)) {
    const what = [name('items', s.item_id), name('customers', s.customer_id)].filter(Boolean).join(', ');
    op(s, { kind: 'sale', row: s, label: what, category: t('acc.sales'), account: account(s.account_id), account_id: s.account_id || null, in: saleAmount(s), credit: saleCredit(s), paid: s.paid_now || 0 });
  }
  for (const r of rowsOf(d, 'repayments', farm.id).filter(inMonth))
    op(r, { kind: 'repayment', label: name('customers', r.customer_id), category: t('acc.repayments'), account: account(r.account_id), account_id: r.account_id || null, in: r.amount });
  for (const c of rowsOf(d, 'cash_entries', farm.id).filter(inMonth)) {
    const cat = category(c.category_id);
    const internal = NOT_A_COST.test(cat);
    op(c, { kind: internal ? 'internal' : c.direction === 'in' ? 'cash_in' : 'expense', label: c.reference || '', category: cat, account: account(c.account_id), account_id: c.account_id || null, [c.direction === 'in' ? 'in' : 'out']: c.amount });
  }
  for (const e of rowsOf(d, 'owner_expenses', farm.id).filter(inMonth))
    op(e, { kind: 'expense', label: e.reference || '', category: category(e.category_id), account: t('acc.ownerPaid'), out: e.amount });
  for (const p of rowsOf(d, 'payments', farm.id).filter(inMonth))
    op(p, { kind: 'expense', label: name('workers', p.worker_id), category: t(p.advance ? 'acc.advances' : 'acc.wages'), account: account(p.account_id), account_id: p.account_id || null, out: p.amount });
  for (const p of animalPurchases(d, farm.id).filter(inMonth))
    op({ ...p.row, date: p.date }, { kind: 'expense', label: p.row.code || p.row.tag || '', category: t('acc.animals'), account: account(p.account_id), account_id: p.account_id || null, out: p.amount, note: p.row.note || '' });
  for (const i of rowsOf(d, 'investments', farm.id).filter(inMonth))
    op(i, { kind: 'investment', label: i.what, category: t('acc.investments'), account: account(i.account_id), account_id: i.account_id || null, out: i.amount });
  // Cares and heads bought later (cost on an event), the vet's visits, stock bought.
  for (const p of otherPayments(d, farm.id).filter(inMonth)) {
    const target = targetOf(d, p.row);
    const code = target?.code || target?.tag || '';
    const label =
      p.kind === 'stock'
        ? name('items', p.row.item_id)
        : p.kind === 'machine'
          ? [t(`enum.${p.row.type}`), name('machines', p.row.machine_id)].join(', ')
          : p.kind === 'vet' ? [p.row.vet_name, code || name('species', p.row.species_id)].filter(Boolean).join(', ') : [t(`enum.${p.row.type}`), code].filter(Boolean).join(', ');
    op(p.row, { kind: 'expense', label, category: t(`acc.${p.kind}`), account: account(p.account_id), account_id: p.account_id || null, out: p.amount });
  }
  for (const f of rowsOf(d, 'fuel_log', farm.id).filter((x) => inMonth(x) && x.operation === 'fuel_purchase' && x.purchase_cost))
    op(f, { kind: 'expense', label: '', category: t('acc.fuel'), account: account(f.account_id), account_id: f.account_id || null, out: f.purchase_cost });
  ops.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  return ops;
}

// The money of the farm after each operation (solde cumulé), as in a paper cash book:
// what the cash, mobile money, bank and tontine accounts held the day before `ops`
// start, then each operation's money that really came into or left one of them (a sale
// on credit brings only what was paid; what the owner paid himself and the debts to
// suppliers don't move it). Sets `moved` and `balance` on each operation and returns
// { start, end }.
export function runningBalance(d, farm, ops, before) {
  const cash = new Map(balances(d, farm.id, before).filter((b) => !OUTSIDE_CASH.includes(b.account.kind)).map((b) => [b.account.id, b.balance]));
  const start = [...cash.values()].reduce((n, x) => n + x, 0);
  let now = start;
  for (const o of ops) {
    o.moved = o.account_id && cash.has(o.account_id) ? (o.kind === 'sale' ? o.paid : o.in - o.out) : 0;
    now += o.moved;
    o.balance = now;
  }
  return { start, end: now };
}

// Income and spending of a list of operations, by category and in total.
export function totalsOf(ops) {
  // Totals by category: income (sales, repayments, other money in) and spending
  // (expenses and investments); transfers and the owner's contributions apart.
  const group = (list, field) => {
    const m = new Map();
    for (const o of list) m.set(o.category, (m.get(o.category) || 0) + o[field]);
    return [...m].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
  };
  const sales = ops.filter((o) => o.kind === 'sale');
  const income = group(ops.filter((o) => ['sale', 'cash_in'].includes(o.kind)), 'in');
  const spending = group(ops.filter((o) => ['expense', 'investment'].includes(o.kind)), 'out');
  const sum = (list, f) => list.reduce((n, x) => n + (x[f] || 0), 0);
  return {
    income,
    spending,
    totals: {
      sales: sum(sales, 'in'),
      salesOnCredit: sum(sales, 'credit'),
      repayments: sum(ops.filter((o) => o.kind === 'repayment'), 'in'),
      income: sum(income, 'amount'),
      spending: sum(spending, 'amount'),
      internalIn: sum(ops.filter((o) => o.kind === 'internal'), 'in'),
      internalOut: sum(ops.filter((o) => o.kind === 'internal'), 'out'),
    },
  };
}

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
export const monthName = (month, t) => `${t(`acc.m${MONTHS.indexOf(month.slice(5, 7)) + 1}`)} ${month.slice(0, 4)}`;

// The report as plain text (the e-mail to the accountant).
export function accountsText(a, t) {
  const lines = [t('acc.mailTitle', { farm: a.farm, month: monthName(a.month, t) }), ''];
  const block = (title, rows) => rows.length && lines.push(`*${title}*`, ...rows.map((r) => `- ${r}`), '');
  block(t('acc.summary'), [
    t('acc.lSales', { n: fmtMoney(a.totals.sales), credit: fmtMoney(a.totals.salesOnCredit) }),
    t('acc.lRepayments', { n: fmtMoney(a.totals.repayments) }),
    t('acc.lIncome', { n: fmtMoney(a.totals.income) }),
    t('acc.lSpending', { n: fmtMoney(a.totals.spending) }),
    t('acc.lResult', { n: fmtMoney(a.totals.income - a.totals.spending) }),
    t('acc.lMargin', { n: fmtMoney(a.margin) }),
    t('acc.lStaff', { n: fmtMoney(a.staff.cost), days: String(a.staff.days).replace('.', ','), paid: fmtMoney(a.staff.paid), owed: fmtMoney(a.staff.owed) }),
  ]);
  block(t('acc.bySite'), (a.sites || []).map((x) => t('acc.lSite', { name: x.site ? x.site.name : t('sites.loose'), cost: fmtMoney(x.cost), sold: fmtMoney(x.sold), result: fmtMoney(x.result) })));
  block(t('acc.incomeBy'), a.income.map((x) => `${x.label} : ${fmtMoney(x.amount)}`));
  block(t('acc.spendingBy'), a.spending.map((x) => `${x.label} : ${fmtMoney(x.amount)}`));
  block(t('acc.accounts'), a.accounts.map((x) => t('acc.lAccount', { name: x.name, start: fmtMoney(x.start), end: fmtMoney(x.end) })));
  block(t('acc.owed'), [
    t('acc.lReceivables', { n: fmtMoney(a.receivables.total) }),
    ...a.receivables.list.slice(0, 10).map((r) => `  ${r.name} : ${fmtMoney(r.amount)}`),
    t('acc.lDebt', { n: fmtMoney(a.supplierDebt) }),
  ]);
  if (a.totals.internalIn || a.totals.internalOut) lines.push(t('acc.lInternal', { in: fmtMoney(a.totals.internalIn), out: fmtMoney(a.totals.internalOut) }), '');
  lines.push(t('acc.lOps', { n: a.operations.length }), t('acc.mailFoot'));
  return lines.join('\n');
}

// Every operation of the month, for Excel: ";" between columns and a BOM, so French
// Excel opens it with accents and columns right; amounts as plain integers.
export function accountsCsv(a, t) {
  const cell = (v) => {
    const s = String(v ?? '');
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['date', 'kind', 'label', 'category', 'account', 'in', 'out', 'credit', 'balance', 'note', 'by'].map((c) => t(`acc.col.${c}`));
  const j = a.journal;
  const rows = a.operations.map((o) => [fmtDate(o.date), t(`acc.kind.${o.kind}`), o.label, o.category, o.account, o.in || '', o.out || '', o.credit || '', j ? o.balance : '', o.note, o.by]);
  if (j) rows.unshift([fmtDate(a.from), t('acc.journalStart'), '', '', '', '', '', '', j.start, '', '']);
  rows.push([], [t('acc.total'), '', '', '', '', a.operations.reduce((n, o) => n + o.in, 0), a.operations.reduce((n, o) => n + o.out, 0), a.totals.salesOnCredit || '', j ? j.end : '', '', '']);
  return `﻿${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
// What the charts show: income and spending of the last `n` months (oldest first), and
// the money in the farm's accounts at the end of each (cash, mobile money, bank, tontine;
// not the debts).
export function monthlySeries(d, farm, month, t, n = 6) {
  const months = lastMonths(`${month}-01`, n).reverse();
  return months.map((m) => {
    const a = monthlyAccounts(d, farm, m, t, undefined, { light: true });
    const cash = a.accounts.filter((x) => x.kind !== 'supplier_debt').reduce((s, x) => s + x.end, 0);
    return { month: m, income: a.totals.income, spending: a.totals.spending, cash, staff: a.staff.cost };
  });
}

export const accountsFileName = (a) => `comptes-${a.farm.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}-${a.month}.csv`;

// ---------- the Sunday e-mail ----------

// The money part of the Sunday e-mail (owners only), for the 7 days ending on `day`:
// - `result`: income and spending by category for the week, the month so far and since
//   the start (the same operations and categories as the accounting report; sales split
//   by activity), with the result of each period, then the investments paid and what is
//   left after them (the accounting report counts them in its spending);
// - `weeks`: income and spending (investments apart) of the last `n` weeks, oldest first;
// - `margins`: the margin of each activity since the start (dashboard calculation);
// - `money`: the accounts that hold money, customers' credits, supplier debts, what the
//   farm owes the owner and the fixed charges still to pay this month.
export const RESULT_LINES = 8;
export function weeklyAccounts(d, farm, day, t, n = 8) {
  const weekFrom = addDays(day, -6);
  const monthFrom = `${day.slice(0, 8)}01`;
  const all = operations(d, farm, '0000-01-01', day, t).map((o) => (o.kind === 'sale' ? { ...o, category: `${t('acc.sales')} : ${activityName(d, saleActivity(d, o.row), t)}` } : o));
  // Investments apart: they are not a cost of the week, and one would hide everything else.
  const between = (from, to) => all.filter((o) => o.date >= from && o.date <= to && o.kind !== 'investment');
  const invested = (from) => all.filter((o) => o.date >= from && o.kind === 'investment').reduce((n, o) => n + o.out, 0);
  const periods = { week: totalsOf(between(weekFrom, day)), month: totalsOf(between(monthFrom, day)), total: totalsOf(between('0000-01-01', day)) };
  // One line per category, the biggest since the start first; the smallest together.
  const side = (field) => {
    const labels = periods.total[field].map((x) => x.label);
    const amount = (p, label) => periods[p][field].find((x) => x.label === label)?.amount || 0;
    const lines = labels.map((label) => ({ label, week: amount('week', label), month: amount('month', label), total: amount('total', label) }));
    if (lines.length <= RESULT_LINES) return lines;
    const rest = lines.slice(RESULT_LINES - 1);
    const add = (k) => rest.reduce((s, x) => s + x[k], 0);
    return [...lines.slice(0, RESULT_LINES - 1), { label: t('rm.others', { n: rest.length }), week: add('week'), month: add('month'), total: add('total'), others: true }];
  };
  const starts = { week: weekFrom, month: monthFrom, total: '0000-01-01' };
  const totals = Object.fromEntries(
    Object.entries(periods).map(([k, p]) => {
      const result = p.totals.income - p.totals.spending;
      const investments = invested(starts[k]);
      return [k, { income: p.totals.income, spending: p.totals.spending, result, investments, afterInvestments: result - investments }];
    })
  );
  const weeks = [];
  for (let i = n - 1; i >= 0; i--) {
    const to = addDays(day, -7 * i);
    const from = addDays(to, -6);
    const p = totalsOf(between(from, to));
    weeks.push({ from, to, income: p.totals.income, spending: p.totals.spending });
  }
  const accounts = balances(d, farm.id, day)
    .filter((b) => !OUTSIDE_CASH.includes(b.account.kind) && (b.balance || b.account.kind === 'cash'))
    .map((b) => ({ name: b.account.name, kind: b.account.kind, amount: b.balance }));
  const credits = receivables(d, farm.id, day).filter((r) => r.credit > 0).sort((a, b) => b.credit - a.credit);
  return {
    from: weekFrom,
    to: day,
    month: day.slice(0, 7),
    result: { income: side('income'), spending: side('spending'), totals },
    weeks,
    margins: margins(d, farm, day)
      .filter((a) => a.income || a.costs)
      .map((a) => ({ name: activityName(d, a.key, t), income: a.income, costs: a.costs, margin: a.margin })),
    money: {
      accounts,
      available: accounts.reduce((s, x) => s + x.amount, 0),
      credits: { total: credits.reduce((s, r) => s + r.credit, 0), list: credits.map((r) => ({ name: r.customer.name, amount: r.credit })) },
      supplierDebt: supplierDebt(d, farm.id, day),
      ownerOwed: ownerAdvances(d, farm.id, day).owed,
      staff: staffCost(d, farm.id, weekFrom, day),
      chargesLeft: (d.rows.fixed_charges || []).filter((c) => c.farm_id === farm.id).reduce((s, c) => s + Math.max(0, chargeState(d, c, day).left), 0),
    },
  };
}
