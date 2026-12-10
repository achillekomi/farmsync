// Weight tracking of a batch or an animal: every weighing, the weight expected at that
// age (the feeding stages of the species, shared/livestock.js expectedWeight), the gain
// per day between two weighings, the manager's explanation of a weighing far under the
// expected weight, the month's summary for the owner and its export for Excel.
//
// The manager's weighings (livestock_events of type 'weighing') make the curve; the
// owner's control weighings (control_weighings, owner's eyes only) are shown beside it
// when the phone holds them, never mixed into the gains.
//
// `d` is { rows: { table: [live rows] }, byId: { table: Map } } (see shared/livestock.js).

import { ageOn, expectedWeight, eventsOf, rationsOf, daysBetween, GROWTH_GAP, byManager, scaleCheck, housingOf } from './livestock.js';

// French-style numbers and dates (as shared/report.js; not imported from it, which
// needs shared/stock.js, which needs this file).
const fmtNumber = (n) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '';
  const v = Math.round(Number(n) * 100) / 100;
  const [i, dec] = String(Math.abs(v)).split('.');
  return `${v < 0 ? '-' : ''}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${dec ? `,${dec}` : ''}`;
};
const fmtDate = (s) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('/') : '');

const KEY = { batches: 'batch_id', animals: 'animal_id' };
const pct = (kg, expected) => (kg && expected ? Math.round(((kg - expected) / expected) * 100) : null);
// Grams a day between two weights `days` apart.
const perDay = (from, to, days) => (days > 0 && from != null && to != null ? Math.round(((to - from) * 1000) / days) : null);
const nameOf = (target, row) => (target === 'batches' ? row.code : row.tag);
// Two weighings the same day: the server's order (phone clocks can be wrong), the ones
// not sent yet last.
const order = (e) => (e.seq > 0 ? e.seq : Number.MAX_SAFE_INTEGER);

// The weight expected for a row at `date` (null when the species has no target weights).
export function expectedOn(d, target, row, date) {
  const age = ageOn(target, row, date);
  return age === null ? null : expectedWeight(d, row.species_id, age);
}

// A weighing too far under the expected weight (more than GROWTH_GAP %), and so needs the
// manager's explanation: { expected, gap, low }.
export function weightGap(d, target, row, date, kg) {
  const expected = expectedOn(d, target, row, date);
  const gap = pct(kg, expected);
  return { expected, gap, low: gap !== null && gap < -GROWTH_GAP };
}

// Every weighing of a batch or an animal, oldest first:
// [{ date, age, kg, by: 'manager' | 'owner', event | control, count, expected, gap,
//    gain (g a day since the manager's previous weighing), expectedGain, days }].
// Weighings recorded by the owner as events count as the farm's weighings too.
export function weighingsOf(d, target, row) {
  const events = eventsOf(d, target, row.id)
    .filter((e) => e.type === 'weighing' && e.average_weight_kg > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b) || (a.created_at || 0) - (b.created_at || 0));
  const out = [];
  let prev = null;
  for (const e of events) {
    const age = ageOn(target, row, e.date);
    const expected = age === null ? null : expectedWeight(d, row.species_id, age);
    const days = prev ? daysBetween(prev.date, e.date) : null;
    out.push({
      date: e.date,
      age,
      kg: e.average_weight_kg,
      by: 'manager',
      event: e,
      count: e.count || null,
      expected,
      gap: pct(e.average_weight_kg, expected),
      days,
      gain: prev ? perDay(prev.kg, e.average_weight_kg, days) : null,
      expectedGain: prev ? perDay(prev.expected, expected, days) : null,
    });
    prev = { date: e.date, kg: e.average_weight_kg, expected };
  }
  for (const c of (d.rows.control_weighings || []).filter((x) => x[KEY[target]] === row.id)) {
    const age = ageOn(target, row, c.date);
    const expected = age === null ? null : expectedWeight(d, row.species_id, age);
    out.push({ date: c.date, age, kg: c.average_weight_kg, by: 'owner', control: c, count: c.sample_count || null, expected, gap: pct(c.average_weight_kg, expected), days: null, gain: null, expectedGain: null });
  }
  // Stable: the manager's weighings keep their order; the owner's control after them the same day.
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.by === b.by ? 0 : a.by === 'owner' ? 1 : -1));
}

// The expected weights between two ages: the corners of the feeding stages, so a line
// through them is the curve to follow. [{ age, kg }].
export function expectedCurve(d, speciesId, fromAge, toAge) {
  if (fromAge === null || toAge === null) return [];
  const pts = [];
  for (const s of rationsOf(d, speciesId)) {
    if (s.weight_start_kg == null || s.weight_end_kg == null || s.day_to < fromAge || s.day_from > toAge) continue;
    for (const age of [Math.max(s.day_from, fromAge), Math.min(s.day_to, toAge)]) {
      const kg = expectedWeight(d, speciesId, age);
      if (kg !== null && !pts.some((p) => p.age === age)) pts.push({ age, kg });
    }
  }
  return pts.sort((a, b) => a.age - b.age);
}

// The manager's weighings far under the expected weight between `from` and `to`, for the
// owner's control: [{ code: 'growth_low', date, event, target, row, kg, expected, gap,
// cause, note }]. One without the manager's explanation says so (cause null).
export function lowWeighings(d, farmId, from, to) {
  const out = [];
  for (const e of d.rows.livestock_events) {
    if (e.farm_id !== farmId || e.type !== 'weighing' || !(e.average_weight_kg > 0) || e.date < from || e.date > to || !byManager(d, e)) continue;
    const target = e.batch_id ? 'batches' : 'animals';
    const row = d.byId[target]?.get(e.batch_id || e.animal_id);
    if (!row) continue;
    const g = weightGap(d, target, row, e.date, e.average_weight_kg);
    if (!g.low) continue;
    out.push({ code: 'growth_low', date: e.date, event: e, target, row, kg: e.average_weight_kg, expected: g.expected, gap: g.gap, cause: e.growth_cause || null, note: e.growth_note || '' });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

// The manager's latest low weighing of a row still without his explanation (he can give
// it later, once), or null.
export function unexplained(d, target, row) {
  const list = weighingsOf(d, target, row).filter((w) => w.by === 'manager');
  const last = list[list.length - 1];
  if (!last || last.gap === null || last.gap >= -GROWTH_GAP || last.event.growth_cause) return null;
  return last;
}

// ---------- the month's weighings, for the owner ----------

// One line per batch or animal weighed between `from` and `to`: its last weighing of the
// period against the expected weight, and the gain per day since the weighing before
// the period (or its first one in it). Worst gap first.
export function periodWeighings(d, farmId, from, to) {
  const out = [];
  for (const target of ['batches', 'animals']) {
    for (const row of d.rows[target]) {
      if (row.farm_id !== farmId) continue;
      const all = weighingsOf(d, target, row).filter((w) => w.by === 'manager');
      const inside = all.filter((w) => w.date >= from && w.date <= to);
      if (!inside.length) continue;
      const last = inside[inside.length - 1];
      const before = all.filter((w) => w.date < from).pop() || (inside.length > 1 ? inside[0] : null);
      const days = before ? daysBetween(before.date, last.date) : null;
      const controls = (d.rows.control_weighings || []).filter((c) => c[KEY[target]] === row.id && c.date >= from && c.date <= to);
      out.push({
        target,
        row,
        name: nameOf(target, row),
        species: d.byId.species?.get(row.species_id)?.name || '',
        n: inside.length,
        last,
        gain: before ? perDay(before.kg, last.kg, days) : null,
        expectedGain: before ? perDay(before.expected, last.expected, days) : null,
        since: before?.date || null,
        controls: controls.length,
        cause: inside.filter((w) => w.event.growth_cause).pop()?.event || null,
      });
    }
  }
  return out.sort((a, b) => (a.last.gap ?? 0) - (b.last.gap ?? 0) || a.name.localeCompare(b.name));
}

// Every weighing of a farm between `from` and `to`, one line each, for Excel.
export function weighingLines(d, farmId, from, to, t) {
  const lines = [];
  for (const target of ['batches', 'animals']) {
    for (const row of d.rows[target]) {
      if (row.farm_id !== farmId) continue;
      const plot = housingOf(d, target, row);
      const housing = plot ? d.byId.plots?.get(plot) : null;
      const site = housing?.site_id ? d.byId.sites?.get(housing.site_id)?.name || '' : '';
      for (const w of weighingsOf(d, target, row)) {
        if (w.date < from || w.date > to) continue;
        const scale = w.event && d.rows.attachments ? scaleCheck(d, w.event) : null;
        lines.push({
          date: w.date,
          name: nameOf(target, row),
          species: d.byId.species?.get(row.species_id)?.name || '',
          site,
          housing: housing?.name || '',
          age: w.age,
          kg: w.kg,
          count: w.count,
          expected: w.expected,
          gap: w.gap,
          gain: w.gain,
          expectedGain: w.expectedGain,
          read: scale?.readKg ?? null,
          by: t(w.by === 'owner' ? 'weights.byOwner' : 'weights.byManager'),
          cause: w.event?.growth_cause ? t(`enum.${w.event.growth_cause}`) : '',
          note: [w.event?.growth_note, w.event?.note || w.control?.note].filter(Boolean).join(' · '),
        });
      }
    }
  }
  return lines.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

// The lines above as CSV for Excel: ";" between columns and a BOM, like the accounts.
export function weighingsCsv(lines, t) {
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const cols = ['date', 'name', 'species', 'site', 'housing', 'age', 'kg', 'count', 'expected', 'gap', 'gain', 'expectedGain', 'read', 'by', 'cause', 'note'];
  const head = cols.map((c) => t(`weights.col.${c}`));
  const rows = lines.map((l) => cols.map((c) => (c === 'date' ? fmtDate(l.date) : l[c])));
  return `﻿${[head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}

// "pesees-ferme-pama-2026-11.csv"
export const weighingsFileName = (farmName, month) =>
  `pesees-${String(farmName).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}-${month}.csv`;

// The month's weighings as a section of the owner's monthly report (same page styles).
export function weighingsHtml(list, t) {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const signed = (n) => (n > 0 ? `+${n}` : String(n));
  if (!list.length) return `<h4>${esc(t('weights.monthTitle'))}</h4><p class="hint">${esc(t('weights.none'))}</p>`;
  const low = list.filter((x) => x.last.gap !== null && x.last.gap < -GROWTH_GAP).length;
  return `<h4>${esc(t('weights.monthTitle'))}</h4>
    ${low ? `<p class="hint">${esc(t('weights.lowCount', { n: low }))}</p>` : ''}
    <table class="receipt-items acc-ops" data-weights><thead><tr><th>${esc(t('weights.col.name'))}</th><th>${esc(t('weights.col.kg'))}</th><th>${esc(t('weights.col.gap'))}</th><th>${esc(t('weights.col.gain'))}</th></tr></thead><tbody>${list
      .map((x) => {
        const bad = x.last.gap !== null && x.last.gap < -GROWTH_GAP;
        const small = [x.species, t('weights.lastOn', { date: fmtDate(x.last.date).slice(0, 5), n: x.n })];
        if (x.cause) small.push(t('weights.causeLine', { cause: t(`enum.${x.cause.growth_cause}`), note: x.cause.growth_note || '' }).replace(/ · $/, ''));
        else if (bad) small.push(t('weights.noCause'));
        return `<tr${bad ? ' class="neg"' : ''}><td>${esc(x.name)}<small>${esc(small.join(' · '))}</small></td><td>${esc(t('weights.kg', { n: fmtNumber(x.last.kg) }))}${x.last.expected ? `<small>${esc(t('weights.expectedShort', { v: t('weights.kg', { n: fmtNumber(x.last.expected) }) }))}</small>` : ''}</td><td>${x.last.gap === null ? '' : esc(`${signed(x.last.gap)}\u00a0%`)}</td><td>${x.gain === null ? '' : esc(t('weights.gPerDay', { n: fmtNumber(x.gain) }))}${x.expectedGain !== null && x.gain !== null ? `<small>${esc(t('weights.expectedShort', { v: t('weights.gPerDay', { n: fmtNumber(x.expectedGain) }) }))}</small>` : ''}</td></tr>`;
      })
      .join('')}</tbody></table>`;
}
