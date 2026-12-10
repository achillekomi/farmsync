// The stock card of the vet pharmacy (fiche de stock de la pharmacie vétérinaire) for a
// period: each health product, then each lot received (number, date received, expiry
// date) with the stock at the start, what came in, what went out and the stock at the
// end, and the store it is kept in. One page on the phone, printed or saved as PDF, and
// one CSV file for Excel (views/registers.js). No money in it.
//
// The lots follow the stock's rule (shared/vet.js lotsInStock): a product leaves by the
// earliest expiry first, so what is left of each lot on a day is known from the level of
// the product that day. What went out of a lot is its start plus what came in minus its
// end (given to the animals, lost, or a count gap).
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).
import { isVet, lotsInStock, inUsual, EXPIRY_WARN_DAYS } from './vet.js';
import { stockLevel } from './stock.js';
import { addDays } from './livestock.js';
import { fmtDate } from './report.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const r2 = (n) => Math.round(n * 100) / 100;
const num = (n) => (n === null || n === undefined ? '' : String(r2(n)).replace('.', ','));
const IN = ['entry', 'opening_inventory'];

export function pharmacyRegister(d, farm, from, to, t) {
  const before = addDays(from, -1);
  const name = (table, id) => (id ? d.byId[table]?.get(id)?.name || '' : '');
  const usual = (item, level) => {
    const su = level.unit;
    return r2(su.kg && su.perUsual ? level.level / su.perUsual : level.level);
  };
  const products = [];
  for (const item of rowsOf(d, 'items', farm.id).filter(isVet)) {
    const moves = rowsOf(d, 'stock_movements', item.farm_id).filter((m) => m.item_id === item.id && m.date <= to);
    if (!moves.length) continue;
    const startLevel = stockLevel(d, item, before);
    const endLevel = stockLevel(d, item, to);
    const start = new Map(lotsInStock(d, item, before).map((l) => [l.movement.id, l.left]));
    const end = new Map(lotsInStock(d, item, to).map((l) => [l.movement.id, l.left]));
    const came = new Map(moves.filter((m) => IN.includes(m.type) && m.date >= from).map((m) => [m.id, inUsual(d, item, m) || 0]));
    const ids = new Set([...start.keys(), ...end.keys(), ...came.keys()]);
    const lots = [...ids]
      .map((id) => {
        const m = d.byId.stock_movements.get(id);
        const initial = start.get(id) || 0;
        const entries = came.get(id) || 0;
        const final = end.get(id) || 0;
        const expiry = m?.expiry_date || '';
        return {
          id,
          lot: m?.lot_number || '',
          received: m?.date || '',
          expiry,
          store: name('plots', m?.store_id),
          initial: r2(initial),
          entries: r2(entries),
          exits: r2(Math.max(0, initial + entries - final)),
          final: r2(final),
          state: !expiry || !final ? '' : expiry < to ? 'expired' : expiry <= addDays(to, EXPIRY_WARN_DAYS) ? 'soon' : '',
        };
      })
      .sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999') || a.received.localeCompare(b.received));
    const initial = usual(item, startLevel);
    const final = usual(item, endLevel);
    const entries = r2([...came.values()].reduce((n, q) => n + q, 0));
    if (!initial && !final && !entries && !moves.some((m) => m.date >= from)) continue;
    const unit = name('units', item.usual_unit_id);
    const stores = [...endLevel.stores.entries()].filter(([, q]) => q > 0).map(([id]) => (id ? name('plots', id) : '')).filter(Boolean);
    products.push({
      id: item.id,
      name: item.name,
      unit,
      presentation: [unit, item.doses_per_vial ? t('pharma.vial', { n: item.doses_per_vial }) : ''].filter(Boolean).join(' · '),
      initial,
      entries,
      exits: r2(Math.max(0, initial + entries - final)),
      final,
      store: stores.join(', '),
      low: item.stock_alert_threshold != null && final <= item.stock_alert_threshold,
      lots,
    });
  }
  products.sort((a, b) => a.name.localeCompare(b.name));
  return { farm: farm.name, from, to, products };
}

// ---------- Excel (CSV, ";" and a BOM so Excel in French opens it in columns) ----------

const COLS = ['product', 'presentation', 'lot', 'received', 'expiry', 'initial', 'entries', 'exits', 'final', 'store', 'state'];
const cell = (v) => {
  const s = String(v ?? '');
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function pharmacyCsv(r, t) {
  const rows = [];
  for (const p of r.products) {
    for (const l of p.lots) rows.push([p.name, p.presentation, l.lot, fmtDate(l.received), fmtDate(l.expiry), num(l.initial), num(l.entries), num(l.exits), num(l.final), l.store, l.state ? t(`pharma.${l.state}`) : '']);
    rows.push([p.name, t('pharma.total'), '', '', '', num(p.initial), num(p.entries), num(p.exits), num(p.final), p.store, p.final < 0 ? t('pharma.negative') : p.low ? t('pharma.low') : '']);
  }
  const lines = [COLS.map((c) => t(`pharma.col.${c}`)), ...rows];
  return `﻿${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}

const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
export const pharmacyFileName = (r) => `pharmacie-${slug(r.farm)}-${r.from}-${r.to}.csv`;

// ---------- the page (screen, print, PDF) ----------

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const small = (bits, cls = '') => {
  const s = bits.filter(Boolean).join(' · ');
  return s ? `<small${cls ? ` class="${cls}"` : ''}>${esc(s)}</small>` : '';
};

export function pharmacyHtml(r, t) {
  const head = `<thead><tr><th>${esc(t('pharma.col.lot'))}</th><th>${esc(t('pharma.col.initial'))}</th><th>${esc(t('pharma.col.entries'))}</th><th>${esc(t('pharma.col.exits'))}</th><th>${esc(t('pharma.col.final'))}</th></tr></thead>`;
  const n = (x) => esc(num(x));
  const products = r.products
    .map(
      (p) => `<h4>${esc(p.name)}</h4>${small([p.presentation, p.store ? t('pharma.in', { store: p.store }) : ''])}
      <table class="receipt-items acc-ops pharma-table" data-item="${esc(p.id)}">${head}<tbody>${p.lots
        .map(
          (l) => `<tr><td><b>${esc(l.lot ? t('health.lotN', { n: l.lot }) : t('pharma.noLot'))}</b>${small([l.received ? t('pharma.receivedOn', { date: fmtDate(l.received) }) : '', l.store])}${small([l.expiry ? t('health.exp', { date: fmtDate(l.expiry) }) : t('pharma.noExpiry'), l.state ? t(`pharma.${l.state}`) : ''], l.state === 'expired' ? 'neg' : '')}</td>
            <td>${n(l.initial)}</td><td>${l.entries ? n(l.entries) : ''}</td><td>${l.exits ? n(l.exits) : ''}</td><td><b>${n(l.final)}</b></td></tr>`
        )
        .join('')}<tr><td><b>${esc(t('pharma.total'))}</b>${p.unit ? small([p.unit]) : ''}${p.final < 0 ? small([t('pharma.negative')], 'neg') : p.low ? small([t('pharma.low')], 'neg') : ''}</td><td>${n(p.initial)}</td><td>${n(p.entries)}</td><td>${n(p.exits)}</td><td><b>${n(p.final)}</b></td></tr></tbody></table>`
    )
    .join('');
  return `<div class="acc-paper pharma-paper">
      <div class="receipt-head"><b>${esc(r.farm)}</b><small>${esc(t('pharma.title'))} · ${esc(t('health.period', { from: fmtDate(r.from), to: fmtDate(r.to) }))}</small></div>
      ${products || `<p class="hint">${esc(t('pharma.none'))}</p>`}
      <p class="hint">${esc(t('pharma.foot'))}</p>
    </div>`;
}
