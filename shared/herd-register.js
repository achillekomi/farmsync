// The register of the herd's movements (registre des mouvements du cheptel) for a period:
// one line per head (or group of heads) that came in or went out, as the vet services
// ask for it: date, species, batch or animal, kind of movement, heads in, heads out, the
// heads of the batch (or of the species, for animals followed one by one) after it, the
// reason or destination, and who recorded it. One page on the phone, printed or saved as
// PDF, and one CSV file for Excel (views/registers.js). No money in it.
//
// Nothing is stored for it: the lines are read from the batches and animals (arrivals),
// their events (births, purchases, deaths, culling, consumed or given, head counts), the
// sales of heads and the moves to another housing, so they always match the headcounts.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).
import { addDays, headcountOn, eventsOf } from './livestock.js';
import { fmtDate } from './report.js';

const rowsOf = (d, table, farmId) => (d.rows[table] || []).filter((r) => r.farm_id === farmId);
const dayOf = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);
const OUT_EVENTS = { death: 'death', culling: 'culling', consumed_or_given: 'consumed_or_given' };
// The order of the lines of one day: what comes in first, then what goes out.
const ORDER = ['arrival', 'purchase', 'hatch', 'transfer_in', 'birth', 'born', 'bought', 'gift', 'transfer', 'transfer_out', 'sale', 'death', 'culling', 'consumed_or_given', 'headcount', 'status'];

// The day an animal came to the farm: its birth for one born here, its purchase date
// for one bought, else the day it was recorded.
const arrivedOn = (a) => (a.origin === 'born_here' ? a.birth_date : a.origin === 'bought' ? a.purchase_date : null) || dayOf(a.created_at);

// When and how an animal left the herd, or null: the first death, culling or "consumed
// or given", or its sale; a status set by hand counts from the day it was saved.
function animalExit(d, a) {
  const exits = [
    ...eventsOf(d, 'animals', a.id)
      .filter((e) => OUT_EVENTS[e.type])
      .map((e) => ({ date: e.date, type: OUT_EVENTS[e.type], row: e, table: 'livestock_events' })),
    ...(d.rows.sales || []).filter((s) => s.animal_id === a.id).map((s) => ({ date: s.date, type: 'sale', row: s, table: 'sales' })),
  ].sort((x, y) => x.date.localeCompare(y.date));
  if (exits.length) return exits[0];
  if (a.status && a.status !== 'present') return { date: dayOf(a.updated_at) || arrivedOn(a), type: 'status', status: a.status, row: a, table: 'animals' };
  return null;
}

export function herdRegister(d, farm, from, to, t, who = () => '') {
  const inPeriod = (date) => date && date >= from && date <= to;
  const name = (table, id) => (id ? d.byId[table]?.get(id)?.name || '' : '');
  const lines = [];
  const add = (o) => lines.push({ in: 0, out: 0, reason: '', note: '', ...o });

  // ---------- batches ----------
  const fromMove = new Map(rowsOf(d, 'batch_moves', farm.id).filter((m) => m.new_batch_id).map((m) => [m.new_batch_id, m]));
  const fromBrood = new Map(rowsOf(d, 'broods', farm.id).filter((b) => b.chicks_batch_id).map((b) => [b.chicks_batch_id, b]));
  for (const b of rowsOf(d, 'batches', farm.id)) {
    const base = { key: `b:${b.id}`, lot: b.code, species: name('species', b.species_id), batch: b };
    if (inPeriod(b.arrival_date)) {
      const move = fromMove.get(b.id);
      const brood = fromBrood.get(b.id);
      const parent = move && d.byId.batches?.get(move.batch_id);
      const type = move ? 'transfer_in' : brood ? 'hatch' : b.purchase_cost ? 'purchase' : 'arrival';
      add({ ...base, date: b.arrival_date, type, in: b.initial_headcount || 0, reason: move ? t('herdReg.fromBatch', { code: parent?.code || '?' }) : name('plots', b.plot_id), note: b.note || '', by: who(b.created_by), table: 'batches', row: b });
    }
    for (const e of eventsOf(d, 'batches', b.id)) {
      if (!inPeriod(e.date)) continue;
      const by = who(e.created_by);
      if (e.type === 'birth' || e.type === 'purchase') add({ ...base, date: e.date, type: e.type, in: e.count || 0, note: e.note || '', by, table: 'livestock_events', row: e });
      else if (OUT_EVENTS[e.type]) add({ ...base, date: e.date, type: e.type, out: e.count || 0, reason: name('diseases', e.disease_id), note: e.note || '', by, table: 'livestock_events', row: e });
      else if (e.type === 'headcount') add({ ...base, date: e.date, type: 'headcount', counted: e.count || 0, note: e.note || '', by, table: 'livestock_events', row: e });
    }
    for (const s of d.rows.sales || []) {
      if (s.batch_id !== b.id || !inPeriod(s.date)) continue;
      add({ ...base, date: s.date, type: 'sale', out: s.quantity_heads || 0, reason: name('customers', s.customer_id), note: s.note || '', by: who(s.created_by), table: 'sales', row: s });
    }
    for (const m of rowsOf(d, 'batch_moves', farm.id)) {
      if (m.batch_id !== b.id || !inPeriod(m.date)) continue;
      const part = m.heads ? d.byId.batches?.get(m.new_batch_id) : null;
      add({
        ...base,
        date: m.date,
        type: m.heads ? 'transfer_out' : 'transfer',
        out: m.heads || 0,
        reason: m.heads ? t('herdReg.toBatch', { plot: name('plots', m.to_plot_id), code: part?.code || '?' }) : t('herdReg.toPlot', { plot: name('plots', m.to_plot_id) }),
        note: m.note || '',
        by: who(m.created_by),
        table: 'batch_moves',
        row: m,
      });
    }
  }

  // ---------- animals followed one by one (counted by species) ----------
  const animals = rowsOf(d, 'animals', farm.id);
  const exitOf = new Map(animals.map((a) => [a.id, animalExit(d, a)]));
  for (const a of animals) {
    const base = { key: `s:${a.species_id}`, lot: a.tag, species: name('species', a.species_id), animal: a };
    const came = arrivedOn(a);
    if (inPeriod(came)) {
      const mother = a.mother_id ? d.byId.animals?.get(a.mother_id) : null;
      const type = a.origin === 'bought' ? 'bought' : a.origin === 'gift' ? 'gift' : 'born';
      add({ ...base, date: came, type, in: 1, reason: mother ? t('herdReg.mother', { tag: mother.tag }) : '', note: a.note || '', by: who(a.created_by), table: 'animals', row: a });
    }
    const x = exitOf.get(a.id);
    if (x && inPeriod(x.date)) {
      const reason = x.table === 'sales' ? name('customers', x.row.customer_id) : x.table === 'livestock_events' ? name('diseases', x.row.disease_id) : t(`enum.${x.status}`);
      add({ ...base, date: x.date, type: x.type, out: 1, reason, note: x.table === 'animals' ? '' : x.row.note || '', by: who(x.row.created_by), table: x.table, row: x.row });
    }
    for (const m of d.rows.animal_moves || []) {
      if (m.animal_id !== a.id || !inPeriod(m.date)) continue;
      add({ ...base, date: m.date, type: 'transfer', reason: t('herdReg.toPlot', { plot: name('plots', m.to_plot_id) }), note: m.note || '', by: who(m.created_by), table: 'animal_moves', row: m });
    }
  }

  // ---------- heads after each line ----------
  const before = addDays(from, -1);
  const startOf = new Map();
  const start = (l) => {
    if (startOf.has(l.key)) return startOf.get(l.key);
    let n = 0;
    if (l.batch) n = headcountOn(d, l.batch, before);
    else {
      const sp = l.animal.species_id;
      n = animals.filter((a) => a.species_id === sp && arrivedOn(a) && arrivedOn(a) <= before && !((exitOf.get(a.id)?.date || '9999-12-31') <= before)).length;
    }
    startOf.set(l.key, n);
    return n;
  };
  const rank = (l) => ORDER.indexOf(l.type);
  lines.sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || (a.row?.created_at || 0) - (b.row?.created_at || 0) || a.lot.localeCompare(b.lot));
  const now = new Map();
  for (const l of lines) {
    const n = (now.has(l.key) ? now.get(l.key) : start(l)) + l.in - l.out;
    now.set(l.key, n);
    l.after = Math.max(0, n);
    if (l.type === 'headcount') l.reason = t('herdReg.counted', { n: l.counted, gap: l.counted - l.after > 0 ? `+${l.counted - l.after}` : String(l.counted - l.after) });
    l.group = l.batch ? l.lot : l.species;
  }

  // By species: heads at the start, in, out and at the end of the period.
  const bySpecies = new Map();
  for (const l of lines) {
    if (!bySpecies.has(l.species)) bySpecies.set(l.species, { species: l.species, in: 0, out: 0, keys: new Set() });
    const s = bySpecies.get(l.species);
    s.in += l.in;
    s.out += l.out;
    s.keys.add(l.key);
  }
  const species = [...bySpecies.values()]
    .map((s) => {
      const keys = [...s.keys];
      const begin = keys.reduce((n, k) => n + (startOf.get(k) ?? 0), 0);
      return { species: s.species, start: begin, in: s.in, out: s.out, end: keys.reduce((n, k) => n + Math.max(0, now.get(k) ?? 0), 0) };
    })
    .sort((a, b) => a.species.localeCompare(b.species));

  return {
    farm: farm.name,
    from,
    to,
    lines: lines.map(({ batch, animal, key, counted, ...l }) => l),
    species,
  };
}

// ---------- Excel (CSV, ";" and a BOM so Excel in French opens it in columns) ----------

const COLS = ['date', 'species', 'lot', 'type', 'in', 'out', 'after', 'reason', 'note', 'by'];
const cell = (v) => {
  const s = String(v ?? '');
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function herdCsv(r, t) {
  const rows = r.lines.map((l) => [fmtDate(l.date), l.species, l.lot, t(`herdReg.type.${l.type}`), l.in || '', l.out || '', l.after, l.reason, l.note, l.by]);
  const lines = [COLS.map((c) => t(`herdReg.col.${c}`)), ...rows];
  if (r.species.length) lines.push([], [t('herdReg.col.species'), t('herdReg.start'), t('herdReg.col.in'), t('herdReg.col.out'), t('herdReg.end')], ...r.species.map((s) => [s.species, s.start, s.in, s.out, s.end]));
  return `\uFEFF${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}

const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
export const herdFileName = (r) => `mouvements-cheptel-${slug(r.farm)}-${r.from}-${r.to}.csv`;

// ---------- the page (screen, print, PDF) ----------

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const day = (s) => fmtDate(s).replace(/\/(\d\d)(\d\d)$/, '/$2'); // 08/11/26
const small = (bits) => {
  const s = bits.filter(Boolean).join(' · ');
  return s ? `<small>${esc(s)}</small>` : '';
};

export function herdHtml(r, t) {
  const line = (label, value, cls = '') => `<div class="acc-line ${cls}"><span>${esc(label)}</span><span>${value}</span></div>`;
  const species = r.species.map((s) => line(s.species, esc(t('herdReg.speciesLine', { start: s.start, in: s.in, out: s.out, end: s.end })))).join('');
  const table = r.lines.length
    ? `<table class="receipt-items acc-ops herd-table"><thead><tr><th>${esc(t('herdReg.col.date'))}</th><th>${esc(t('herdReg.col.lot'))}</th><th>${esc(t('herdReg.col.type'))}</th><th>${esc(t('herdReg.col.inOut'))}</th><th>${esc(t('herdReg.heads'))}</th></tr></thead><tbody>${r.lines
        .map(
          (l) => `<tr data-line="${esc(l.table)}:${esc(l.row?.id || '')}"><td>${esc(day(l.date))}</td><td><b>${esc(l.lot)}</b>${small([l.species])}</td>
            <td>${esc(t(`herdReg.type.${l.type}`))}${small([l.reason])}${small([l.note])}${small([l.by])}</td><td>${[l.in ? `+${l.in}` : '', l.out ? `−${l.out}` : ''].filter(Boolean).map(esc).join(' ')}</td><td><b>${esc(String(l.after))}</b></td></tr>`
        )
        .join('')}</tbody></table>`
    : `<p class="hint">${esc(t('herdReg.none'))}</p>`;
  return `<div class="acc-paper herd-paper">
      <div class="receipt-head"><b>${esc(r.farm)}</b><small>${esc(t('herdReg.title'))} · ${esc(t('health.period', { from: fmtDate(r.from), to: fmtDate(r.to) }))}</small></div>
      ${species}
      <h4>${esc(t('herdReg.lines', { n: r.lines.length }))}</h4>
      ${table}
      <p class="hint">${esc(t('herdReg.afterHint'))}</p>
    </div>`;
}
