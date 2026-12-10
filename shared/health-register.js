// The health register of a farm (registre sanitaire) for a period: every care given to
// a batch or an animal (vaccine, deworming, care, illness, and health products taken out
// of the stock for it without a care noted), then every visit of the vet. One page on
// the phone, printed or saved as PDF, and one CSV file for Excel (views/health.js).
//
// - the product's lot number and expiry date come from the stock: the stock leaves by
//   the earliest expiry (shared/vet.js lotsInStock), so the lot given is the first in
//   line just before the exit;
// - with `money`, the care's cost paid from an account, the value of the product taken
//   from the stock (average price), the visit's fee and the account that paid; without
//   it (manager, viewer) no money at all.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).
import { CARE_TYPES, isVet, targetOf, dosePerHead, headsTreated, inUsual, lotsInStock, vetUseCost } from './vet.js';
import { housingOf } from './livestock.js';
import { fmtMoney, fmtDate } from './report.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const r2 = (n) => Math.round(n * 100) / 100;
const num = (n) => (n === null || n === undefined ? '' : String(r2(n)).replace('.', ','));

// The batch or animal of a row: its code, its species and the site it was on that day.
function about(d, row, t) {
  const target = targetOf(d, row);
  if (!target) {
    const species = row.species_id ? d.byId.species?.get(row.species_id) : null;
    return { target: null, code: species ? species.name : t('vet.wholeFarm'), species: species?.name || '', site: '' };
  }
  const table = row.batch_id ? 'batches' : 'animals';
  const plot = d.byId.plots?.get(housingOf(d, table, target, row.date));
  const site = plot?.site_id ? d.byId.sites?.get(plot.site_id) : null;
  return { target, code: target.code || target.tag, species: d.byId.species?.get(target.species_id)?.name || '', site: site?.name || '', housing: plot?.name || '' };
}

// The lots a set of stock exits came from: "A123 (31/12/2026)", each once.
function lotsOf(d, item, exits) {
  const seen = new Map();
  for (const m of exits) {
    const first = lotsInStock(d, item, m.date, inUsual(d, item, m) || 0)[0];
    if (!first || (!first.lot && !first.expiry)) continue;
    seen.set(`${first.lot}|${first.expiry}`, { lot: first.lot || '', expiry: first.expiry || '' });
  }
  return [...seen.values()];
}

export function healthRegister(d, farm, from, to, t, who = () => '', { money = true } = {}) {
  const inPeriod = (r) => r.date >= from && r.date <= to;
  const name = (table, id) => (id ? d.byId[table]?.get(id)?.name || '' : '');
  const unitOf = (item) => (item?.usual_unit_id ? name('units', item.usual_unit_id) : '');
  const cache = new Map();

  // Stock exits by the care they were taken for.
  const exits = new Map();
  for (const m of rowsOf(d, 'stock_movements', farm.id)) if (m.type === 'exit' && m.event_id) exits.set(m.event_id, [...(exits.get(m.event_id) || []), m]);

  const cares = [];
  const line = (row, type, item, outs, extra) => {
    const a = about(d, row, t);
    const qty = outs.reduce((n, m) => n + (inUsual(d, item, m) || 0), 0);
    const stockValue = outs.reduce((n, m) => n + (vetUseCost(d, m, cache) || 0), 0);
    const lots = item ? lotsOf(d, item, outs) : [];
    return {
      id: row.id,
      date: row.date,
      type,
      code: a.code,
      animal: !!row.animal_id,
      species: a.species,
      site: a.site,
      housing: a.housing || '',
      product: item?.name || '',
      lot: lots.map((l) => l.lot).filter(Boolean).join(', '),
      expiry: lots.map((l) => l.expiry).filter(Boolean).sort()[0] || '',
      expired: lots.some((l) => l.expiry && l.expiry < row.date),
      dose: null,
      heads: null,
      quantity: outs.length ? r2(qty) : null,
      unit: unitOf(item),
      cost: money ? row.cost || 0 : null,
      stockValue: money ? Math.round(stockValue) : null,
      account: money ? name('money_accounts', row.account_id) : '',
      by: who(row.created_by),
      ...extra,
    };
  };
  for (const e of rowsOf(d, 'livestock_events', farm.id)) {
    if (!CARE_TYPES.includes(e.type) || !inPeriod(e)) continue;
    const item = e.product_id ? d.byId.items?.get(e.product_id) : null;
    const plan = e.health_plan_id ? d.byId.health_plan?.get(e.health_plan_id) : null;
    cares.push(
      line(e, t(`enum.${e.type}`), item, exits.get(e.id) || [], {
        table: 'livestock_events',
        dose: item ? dosePerHead(d, item, plan) : null,
        heads: headsTreated(e),
        plan: plan?.intervention || '',
        disease: name('diseases', e.disease_id),
        symptoms: e.symptoms || '',
        withdrawal: e.withdrawal_until || '',
        eggWithdrawal: e.egg_withdrawal_until || '',
        note: e.note || '',
      })
    );
  }
  // A health product given straight from the stock, with no care noted.
  for (const m of rowsOf(d, 'stock_movements', farm.id)) {
    if (m.type !== 'exit' || m.event_id || !(m.batch_id || m.animal_id) || !inPeriod(m)) continue;
    const item = d.byId.items?.get(m.item_id);
    if (!isVet(item)) continue;
    cares.push(line({ ...m, cost: 0, account_id: null }, t('health.fromStock'), item, [m], { table: 'stock_movements', heads: m.animal_id ? 1 : null, plan: '', disease: '', symptoms: '', withdrawal: '', eggWithdrawal: '', note: m.note || '' }));
  }

  const photos = new Map();
  for (const p of rowsOf(d, 'attachments', farm.id)) if (p.parent_table === 'vet_visits') photos.set(p.parent_id, (photos.get(p.parent_id) || 0) + 1);
  const visits = rowsOf(d, 'vet_visits', farm.id)
    .filter(inPeriod)
    .map((v) => {
      const a = about(d, v, t);
      return {
        id: v.id,
        date: v.date,
        vet: v.vet_name,
        phone: v.vet_phone || '',
        code: a.code,
        species: a.species || name('species', v.species_id),
        site: a.site,
        reason: v.reason || '',
        diagnosis: v.diagnosis || '',
        prescription: v.prescription || '',
        fee: money ? v.fee || 0 : null,
        account: money ? name('money_accounts', v.account_id) : '',
        photos: photos.get(v.id) || 0,
        next: v.next_visit || '',
        note: v.note || '',
        by: who(v.created_by),
      };
    });

  const order = (a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code);
  cares.sort(order);
  visits.sort(order);
  const sum = (list, k) => list.reduce((n, x) => n + (x[k] || 0), 0);
  return {
    farm: farm.name,
    from,
    to,
    money,
    cares,
    visits,
    totals: money ? { cost: sum(cares, 'cost'), stockValue: sum(cares, 'stockValue'), fees: sum(visits, 'fee') } : null,
  };
}

// ---------- Excel (CSV, ";" and a BOM so Excel in French opens it in columns) ----------

const COLS = ['date', 'kind', 'target', 'species', 'site', 'product', 'lot', 'expiry', 'dose', 'heads', 'quantity', 'unit', 'disease', 'detail', 'withdrawal', 'eggWithdrawal', 'cost', 'stockValue', 'account', 'invoice', 'next', 'note', 'by'];
const MONEY_COLS = ['cost', 'stockValue', 'account'];

export function registerCsv(r, t) {
  const cell = (v) => {
    const s = String(v ?? '');
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols = COLS.filter((c) => r.money || !MONEY_COLS.includes(c));
  const pick = (o) => cols.map((c) => o[c]);
  const rows = [
    ...r.cares.map((c) => ({
      date: fmtDate(c.date),
      kind: c.type,
      target: c.code,
      species: c.species,
      site: c.site,
      product: [c.product, c.plan].filter(Boolean).join(' · '),
      lot: c.lot,
      expiry: fmtDate(c.expiry),
      dose: num(c.dose),
      heads: c.heads ?? '',
      quantity: num(c.quantity),
      unit: c.quantity === null ? '' : c.unit,
      disease: c.disease,
      detail: c.symptoms,
      withdrawal: fmtDate(c.withdrawal),
      eggWithdrawal: fmtDate(c.eggWithdrawal),
      cost: c.cost || '',
      stockValue: c.stockValue || '',
      account: c.account,
      invoice: '',
      next: '',
      note: c.note,
      by: c.by,
    })),
    ...r.visits.map((v) => ({
      date: fmtDate(v.date),
      kind: t('vet.visit'),
      target: v.code,
      species: v.species,
      site: v.site,
      product: [v.vet, v.phone].filter(Boolean).join(' · '),
      disease: v.diagnosis || v.reason,
      detail: [v.diagnosis && v.reason ? `${t('health.reason')} : ${v.reason}` : '', v.prescription ? `${t('health.prescription')} : ${v.prescription}` : ''].filter(Boolean).join(' / '),
      cost: v.fee || '',
      account: v.account,
      invoice: v.photos ? t('health.photos', { n: v.photos }) : t('health.noPhoto'),
      next: fmtDate(v.next),
      note: v.note,
      by: v.by,
    })),
  ];
  const head = cols.map((c) => t(`health.col.${c}`));
  const lines = [head, ...rows.map(pick)];
  if (r.money) lines.push([], pick({ date: t('acc.total'), cost: r.totals.cost + r.totals.fees, stockValue: r.totals.stockValue }));
  return `﻿${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}

const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
export const registerFileName = (r) => `registre-sanitaire-${slug(r.farm)}-${r.from}-${r.to}.csv`;

// ---------- the page (screen, print, PDF) ----------

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => esc(fmtMoney(n)).replace(/ /g, '&nbsp;');
const day = (s) => fmtDate(s).replace(/\/(\d\d)(\d\d)$/, '/$2'); // 08/11/26
const small = (bits) => {
  const s = bits.filter(Boolean).join(' · ');
  return s ? `<small>${esc(s)}</small>` : '';
};

export function registerHtml(r, t) {
  const none = `<p class="hint">${esc(t('health.none'))}</p>`;
  const where = (x) => [x.species, x.site].filter(Boolean).join(' · ');
  const cares = r.cares.length
    ? `<table class="receipt-items acc-ops health-table"><thead><tr><th>${esc(t('health.col.date'))}</th><th>${esc(t('health.col.target'))}</th><th>${esc(t('health.careCol'))}</th>${r.money ? `<th>${esc(t('health.col.cost'))}</th>` : ''}</tr></thead><tbody>${r.cares
        .map((c) => {
          const lot = [c.lot ? t('health.lotN', { n: c.lot }) : '', c.expiry ? t('health.exp', { date: fmtDate(c.expiry) }) : ''].filter(Boolean).join(' ');
          const dose = [c.heads && !c.animal ? t('health.heads', { n: c.heads }) : '', c.dose ? t('health.dose', { n: num(c.dose), unit: c.unit }) : '', c.quantity !== null ? t('health.used', { n: num(c.quantity), unit: c.unit }) : ''].filter(Boolean).join(', ');
          return `<tr data-care="${esc(c.table)}:${esc(c.id)}"><td>${esc(day(c.date))}</td><td><b>${esc(c.code)}</b>${small([where(c)])}</td>
            <td><b>${esc(c.type)}</b>${c.product ? ` · ${esc(c.product)}` : ''}${c.plan ? small([c.plan]) : ''}${lot ? `<small class="${c.expired ? 'neg' : ''}">${esc(lot)}${c.expired ? ` · ${esc(t('health.expired'))}` : ''}</small>` : ''}${small([dose])}${small([c.disease, c.symptoms])}${c.withdrawal ? small([t('health.withdrawal', { date: fmtDate(c.withdrawal) })]) : ''}${c.eggWithdrawal ? small([t('health.eggWithdrawal', { date: fmtDate(c.eggWithdrawal) })]) : ''}${small([c.note])}${small([c.by])}</td>
            ${r.money ? `<td>${c.cost || c.stockValue ? money(c.cost + c.stockValue) : ''}${small([c.account, c.stockValue && c.cost ? t('health.stockPart', { n: fmtMoney(c.stockValue) }) : ''])}</td>` : ''}</tr>`;
        })
        .join('')}</tbody></table>`
    : none;
  const visits = r.visits.length
    ? `<table class="receipt-items acc-ops health-table"><thead><tr><th>${esc(t('health.col.date'))}</th><th>${esc(t('health.col.target'))}</th><th>${esc(t('health.visitCol'))}</th>${r.money ? `<th>${esc(t('health.fee'))}</th>` : ''}</tr></thead><tbody>${r.visits
        .map(
          (v) => `<tr data-visit="${esc(v.id)}"><td>${esc(day(v.date))}</td><td><b>${esc(v.code)}</b>${small([where(v)])}</td>
            <td><b>${esc(v.vet)}</b>${v.phone ? ` · ${esc(v.phone)}` : ''}${small([v.reason])}${small([v.diagnosis])}${v.prescription ? small([`${t('health.prescription')} : ${v.prescription}`]) : ''}${small([v.photos ? t('health.photos', { n: v.photos }) : t('health.noPhoto'), v.next ? t('vet.nextOn', { date: fmtDate(v.next) }) : ''])}${small([v.note])}${small([v.by])}</td>
            ${r.money ? `<td>${v.fee ? money(v.fee) : ''}${small([v.account])}</td>` : ''}</tr>`
        )
        .join('')}</tbody></table>`
    : none;
  const line = (label, value, cls = '') => `<div class="acc-line ${cls}"><span>${esc(label)}</span><span>${value}</span></div>`;
  return `<div class="acc-paper health-paper">
      <div class="receipt-head"><b>${esc(r.farm)}</b><small>${esc(t('health.title'))} · ${esc(t('health.period', { from: fmtDate(r.from), to: fmtDate(r.to) }))}</small></div>
      ${line(t('health.nCares'), esc(String(r.cares.length)))}
      ${line(t('health.nVisits'), esc(String(r.visits.length)))}
      ${r.money ? `${line(t('health.totalCares'), money(r.totals.cost))}${line(t('health.totalStock'), money(r.totals.stockValue))}${line(t('health.totalFees'), money(r.totals.fees))}${line(t('health.total'), money(r.totals.cost + r.totals.stockValue + r.totals.fees), 'strong')}` : ''}
      <h4>${esc(t('health.cares', { n: r.cares.length }))}</h4>
      ${cares}
      <h4>${esc(t('health.visits', { n: r.visits.length }))}</h4>
      ${visits}
    </div>`;
}
