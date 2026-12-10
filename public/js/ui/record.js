// Adding and correcting business records (batches, animals, events…) in sheets built
// from the registry. The manager can't change a record once saved, so his form ends
// with a summary to confirm; the owner corrects any field later (kept in the history).
import { $, esc } from './dom.js';
import { formSheet, openSheet, closeSheet } from './sheet.js';
import { toast } from './toast.js';
import { t } from '../i18n.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { TABLES, can, fillsLater } from '../../shared/tables.js';
import { fieldHtml, readFields, displayValue, colLabel, siblingProblem } from './fields.js';
import { today } from '../format.js';

// Columns that point at animals: left out of a form on a farm whose Livestock module is
// off, so a crops-only farm is not asked about animals it doesn't have.
const ANIMAL_COLS = ['species_id', 'batch_id', 'animal_id'];
export const livestockOn = (d, farmId) => d.farmMap.get(farmId)?.module_livestock !== 0;
// The hint under "For which crop": it mentions the animals only where there are some.
export const activityHint = (d, farmId) => t(livestockOn(d, farmId) ? 'money.activityHint' : 'money.activityHintCrop');

// A new record. `fields` are [column, options] pairs (options as for fieldHtml);
// `fixed` holds the columns set by the screen (farm, batch, animal…). `prepare(form,
// row, sheet)` may complete the row or refuse it (throw) before the summary; what it
// returns is passed to `before(row, prepared)` (rows the record needs, written first)
// and `after(id, row, prepared)`. `mount(sheet)` runs each time the form is shown (also
// after "Correct"). `summary(row, prepared)` adds [label, value] rows to the manager's
// summary.
export function newRecord(d, opts) {
  const { table, farmId, title, intro = '', fields: allFields, fixed = {}, values = {}, submit, saved, after, before, extra = '', prepare, mount, summary } = opts;
  const animals = livestockOn(d, farmId);
  const fields = allFields.filter(([c, o]) => animals || !ANIMAL_COLS.includes(c) || o?.required);
  const cols = fields.map(([c]) => c);
  const required = fields.filter(([, o]) => o?.required).map(([c]) => c);
  const confirm = !can(table, roleOn(farmId), 'update') || !!fillsLater(table, roleOn(farmId));
  const sh = formSheet(
    title,
    `${intro}${fields.map(([c, o = {}]) => fieldHtml(d, table, c, values[c] ?? o.value, farmId, { max: TABLES[table].cols[c].type === 'date' ? today() : undefined, ...o })).join('')}${extra}`,
    confirm ? t('record.next') : submit || t('common.save'),
    async (f) => {
      const read = readFields(table, cols, f, null, required);
      const row = { ...TABLES[table].defaults, ...Object.fromEntries(Object.entries(read).filter(([, v]) => v !== null)), ...fixed, farm_id: farmId };
      const prepared = prepare ? await prepare(f, row, sh) : undefined;
      const problem = TABLES[table].check?.(row) || TABLES[table].createCheck?.(row) || siblingProblem(d, table, row, null);
      if (problem) throw problem;
      const save = async () => {
        const id = uuid();
        await before?.(row, prepared);
        const { farm_id, ...rest } = row;
        await mutate(table, id, { farm_id, ...rest });
        closeSheet();
        toast(saved || t('record.saved'));
        await after?.(id, row, prepared);
      };
      if (!confirm) return save();
      // The manager sees what he typed once more: after this, only the owner can change it.
      openSheet(
        `<h3>${esc(t('record.confirmTitle'))}</h3><p class="hint" style="margin-top:-8px">${esc(t('record.confirmText'))}</p>
         <div class="card rows">${cols
           .filter((c) => row[c] !== undefined && row[c] !== null)
           .map((c) => `<div class="row"><span class="label">${esc(fields.find(([x]) => x === c)[1]?.label || colLabel(table, c))}</span><span class="value">${esc(displayValue(d, table, c, row[c]))}</span></div>`)
           .join('')}${(summary?.(row, prepared) || []).map(([l, v]) => `<div class="row"><span class="label">${esc(l)}</span><span class="value">${esc(v)}</span></div>`).join('')}</div>
         <button class="btn primary block" style="margin-top:14px" data-ok>${esc(t('record.confirm'))}</button>
         <button class="btn quiet block" style="margin-top:8px" data-back>${esc(t('record.fix'))}</button>`,
        (c) => {
          $('[data-ok]', c).onclick = save;
          $('[data-back]', c).onclick = () => newRecord(d, { ...opts, values: { ...values, ...read } });
        }
      );
    }
  );
  mount?.(sh);
  return sh;
}

// The owner corrects one or a few fields of a saved record (kept in its history).
// `prepare(changed, merged)` may add the changes that go with the edited field.
export function editRecord(d, table, row, fields, title, { prepare } = {}) {
  const cols = fields.map(([c]) => c);
  return formSheet(
    title || colLabel(table, cols[0]),
    fields.map(([c, o = {}]) => fieldHtml(d, table, c, row[c], row.farm_id, o)).join(''),
    t('common.save'),
    async (f) => {
      const changed = readFields(table, cols, f, row, fields.filter(([, o]) => o?.required).map(([c]) => c));
      const merged = { ...row, ...changed };
      prepare?.(changed, merged);
      Object.assign(merged, changed);
      const problem = TABLES[table].check?.(merged) || siblingProblem(d, table, merged, row.id);
      if (problem) throw problem;
      if (Object.keys(changed).length) await mutate(table, row.id, changed);
      closeSheet();
      toast(t('record.corrected'));
    }
  );
}

// Rows "label: value" of a record; the owner taps one to correct it.
export function detailRows(d, table, row, cols, { labels = {} } = {}) {
  const canEdit = can(table, roleOn(row.farm_id), 'update') && !fillsLater(table, roleOn(row.farm_id));
  return cols
    .map((c) => {
      const label = esc(labels[c] || colLabel(table, c));
      const value = esc(displayValue(d, table, c, row[c]));
      return canEdit
        ? `<button class="row" data-edit="${esc(c)}"><span class="label">${label}</span><span class="value">${value}</span><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>`
        : `<div class="row"><span class="label">${label}</span><span class="value">${value}</span></div>`;
    })
    .join('');
}
