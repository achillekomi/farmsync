// A batch changes housing (a henhouse to another): the whole batch, or part of it,
// which then starts a new batch in the other housing. An animal followed one by one
// changes housing too. The manager records it.
import { $, esc, icon } from '../ui/dom.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate } from '../format.js';
import { mutate, uuid } from '../sync.js';
import { TABLES, isHousing } from '../../shared/tables.js';
import { headcountOn, ageOn, plotOf, movesOf, housingOf, animalMovesOf } from '../../shared/livestock.js';
import { fieldHtml, readFields, siblingProblem, rowName } from '../ui/fields.js';

const plotName = (d, id) => (id ? rowName(d, 'plots', d.byId.plots.get(id)) : t('move.noPlot'));
const bad = (code, vars = {}) => Object.assign(new Error(code), { code, ...vars });

// A free code for the part that leaves: "PO-1-2", "PO-1-3"…
function partCode(d, batch) {
  const taken = new Set(d.rows.batches.filter((b) => b.farm_id === batch.farm_id).map((b) => b.code.toUpperCase()));
  for (let i = 2; ; i++) if (!taken.has(`${batch.code}-${i}`.toUpperCase())) return `${batch.code}-${i}`.slice(0, 40);
}

// The moves of a batch, newest first, and the batch it came from (a part that moved).
export function movesHtml(d, batch) {
  const from = d.rows.batch_moves.find((m) => m.new_batch_id === batch.id);
  const moves = movesOf(d, batch.id).reverse();
  if (!moves.length && !from) return '';
  const line = (m) => {
    const part = m.heads ? d.byId.batches.get(m.new_batch_id) : null;
    const what = m.heads ? t('move.partLine', { n: formatNumber(m.heads), plot: plotName(d, m.to_plot_id), code: part?.code || '?' }) : t('move.wholeLine', { plot: plotName(d, m.to_plot_id) });
    const inner = `<span class="label">${esc(formatDate(m.date))}<small>${esc([what, m.note].filter(Boolean).join(' · '))}</small></span>${d.pending.has(m.id) ? '<span class="unsent"></span>' : ''}`;
    return part ? `<a class="row" href="#/batch/${esc(part.id)}">${inner}${icon('chev')}</a>` : `<div class="row">${inner}</div>`;
  };
  const origin = from && d.byId.batches.get(from.batch_id);
  return `<div class="group-title">${esc(t('move.title'))}</div><div class="card rows">
    ${origin ? `<a class="row" href="#/batch/${esc(origin.id)}"><span class="label">${esc(t('move.cameFrom', { code: origin.code }))}<small>${esc(formatDate(from.date))}</small></span>${icon('chev')}</a>` : ''}
    ${moves.map(line).join('')}</div>`;
}

// Move the whole batch, or part of it (a number of heads) into a new batch.
export function moveSheet(d, batch) {
  const day = today();
  const here = plotOf(d, batch);
  const plots = (p) => p.id !== here && isHousing(p);
  const sh = formSheet(
    t('move.titleFor', { code: batch.code }),
    `<p class="hint" style="margin-top:-8px">${esc(t('move.explain', { plot: plotName(d, here) }))}</p>
     ${fieldHtml(d, 'batch_moves', 'date', day, batch.farm_id, { max: day })}
     ${fieldHtml(d, 'batch_moves', 'to_plot_id', null, batch.farm_id, { filter: plots })}
     ${fieldHtml(d, 'batch_moves', 'heads', null, batch.farm_id, { hint: t('move.headsHint', { n: formatNumber(headcountOn(d, batch, day)) }) })}
     ${fieldHtml(d, 'batches', 'code', partCode(d, batch), batch.farm_id, { label: t('move.newCode'), hint: t('move.newCodeHint'), required: false })}
     ${fieldHtml(d, 'batch_moves', 'note', null, batch.farm_id)}`,
    t('move.save'),
    async (f) => {
      const move = readFields('batch_moves', ['date', 'to_plot_id', 'heads', 'note'], f, null);
      if (move.to_plot_id === here) throw bad('move_same_plot');
      const heads = headcountOn(d, batch, move.date);
      if (move.heads && move.heads > heads) throw bad('move_too_many', { n: heads });
      if (move.heads === heads) move.heads = null; // all of them: the batch moves
      const row = { farm_id: batch.farm_id, batch_id: batch.id, ...move };
      if (move.heads) {
        const { code } = readFields('batches', ['code'], f, null, ['code']);
        const part = {
          farm_id: batch.farm_id, code, species_id: batch.species_id, plot_id: move.to_plot_id, arrival_date: move.date, age_at_arrival_days: Math.max(0, ageOn('batches', batch, move.date) ?? 0),
          initial_headcount: move.heads, status: 'active', note: t('move.batchNote', { code: batch.code }),
        };
        const taken = siblingProblem(d, 'batches', part, null);
        if (taken) throw taken;
        row.new_batch_id = uuid();
        const problem = TABLES.batch_moves.check(row);
        if (problem) throw problem;
        await mutate('batches', row.new_batch_id, part); // the new batch first: the move refers to it
      } else {
        const problem = TABLES.batch_moves.check(row);
        if (problem) throw problem;
      }
      await mutate('batch_moves', uuid(), row);
      closeSheet();
      toast(move.heads ? t('move.partSaved', { n: move.heads, plot: plotName(d, move.to_plot_id) }) : t('move.wholeSaved', { plot: plotName(d, move.to_plot_id) }));
    }
  );
  // The code of the new batch only matters when part of the batch moves.
  const form = $('form', sh);
  const codeField = form?.code?.closest('.field');
  const sync = () => codeField && codeField.classList.toggle('hidden', !form.heads.value.trim());
  if (form?.heads) {
    form.heads.oninput = sync;
    sync();
  }
}

// The housing changes of an animal, newest first.
export function animalMovesHtml(d, animal) {
  const moves = animalMovesOf(d, animal.id).reverse();
  if (!moves.length) return '';
  return `<div class="group-title">${esc(t('amove.title'))}</div><div class="card rows">${moves
    .map((m) => `<div class="row"><span class="label">${esc(formatDate(m.date))}<small>${esc([t('amove.line', { plot: plotName(d, m.to_plot_id) }), m.note].filter(Boolean).join(' · '))}</small></span>${d.pending.has(m.id) ? '<span class="unsent"></span>' : ''}</div>`)
    .join('')}</div>`;
}

// Move an animal to another housing.
export function animalMoveSheet(d, animal) {
  const day = today();
  const here = housingOf(d, 'animals', animal);
  formSheet(
    t('amove.titleFor', { tag: animal.tag }),
    `<p class="hint" style="margin-top:-8px">${esc(t('amove.explain', { plot: plotName(d, here) }))}</p>
     ${fieldHtml(d, 'animal_moves', 'date', day, animal.farm_id, { max: day })}
     ${fieldHtml(d, 'animal_moves', 'to_plot_id', null, animal.farm_id, { filter: (p) => p.id !== here && isHousing(p) })}
     ${fieldHtml(d, 'animal_moves', 'note', null, animal.farm_id)}`,
    t('move.save'),
    async (f) => {
      const move = readFields('animal_moves', ['date', 'to_plot_id', 'note'], f, null);
      if (move.to_plot_id === here) throw bad('move_same_plot');
      const row = { farm_id: animal.farm_id, animal_id: animal.id, ...move };
      const problem = TABLES.animal_moves.check(row);
      if (problem) throw problem;
      await mutate('animal_moves', uuid(), row);
      closeSheet();
      toast(t('amove.saved', { plot: plotName(d, move.to_plot_id) }));
    }
  );
}
