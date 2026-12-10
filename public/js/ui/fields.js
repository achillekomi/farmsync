// Form fields built from the table registry: one place turns a column's rule into an
// input, reads it back into the right type, and shows a stored value in a list.
// Labels: col.<table>.<col>, else col.<col>. Choices: enum.<value>.
import { esc } from './dom.js';
import { t, DICTS } from '../i18n.js';
import { formatMoney, parseMoney, formatNumber, formatDate } from '../format.js';
import { TABLES } from '../../shared/tables.js';
import { check, splitList } from '../../shared/validate.js';

export const colLabel = (table, col) => (DICTS.fr[`col.${table}.${col}`] ? t(`col.${table}.${col}`) : t(`col.${col}`));
export const colHint = (table, col) => (DICTS.fr[`hint.${table}.${col}`] ? t(`hint.${table}.${col}`) : '');
export const enumLabel = (v) => t(`enum.${v}`);

// The name a row of a catalog is known by in lists and choices.
export function rowName(d, table, row) {
  if (!row) return '?';
  if (row.name) return row.name;
  const sp = (id) => d.byId.species?.get(id)?.name || '?';
  const item = (id) => d.byId.items?.get(id)?.name || '?';
  if (table === 'rations') return `${sp(row.species_id)}, ${row.stage}`;
  if (table === 'health_plan') return `${sp(row.species_id)}, ${row.intervention}`;
  if (table === 'feed_formulas' || table === 'item_prices' || table === 'market_prices') return item(row.feed_id || row.item_id);
  if (table === 'batches' || table === 'crop_cycles') return row.code;
  if (table === 'animals') return row.tag;
  if (table === 'work_tasks') return row.title;
  if (table === 'investments') return row.what;
  return row.id;
}

// Choices for a reference column: rows of the same farm, by name (the current value
// stays listed even if it was deleted since).
function refOptions(d, table, farmId, value, filter) {
  const list = d.rows[table].filter((r) => r.farm_id === farmId && (!filter || filter(r)));
  const cur = value && !list.some((r) => r.id === value) ? d.byId[table].get(value) : null;
  return [...list, ...(cur ? [cur] : [])]
    .map((r) => [r.id, rowName(d, table, r)])
    .sort((a, b) => a[1].localeCompare(b[1]));
}

const toInput = (rule, v) => {
  if (v === null || v === undefined) return '';
  if (rule.type === 'money') return formatMoney(v).replace(/ F$/, '');
  if (rule.type === 'num') return formatNumber(rule.percent ? Math.round(v * 10000) / 100 : v, rule.decimals).replace(/\s/g, '');
  return String(v);
};

// One labelled input for `col` of `table`, holding `value`. Options: label, hint,
// required (for columns a form needs although the table doesn't), filter (which rows a
// reference may point to), values (the choices of an enum), name (another form name),
// suggest (names already used, offered under a text input), type (of a text input, e.g. time).
export function fieldHtml(d, table, col, value, farmId, o = {}) {
  const rule = TABLES[table].cols[col];
  const name = esc(o.name || col);
  const label = esc((o.label || colLabel(table, col)) + (rule.percent ? ' (%)' : ''));
  const hint = o.hint ?? colHint(table, col);
  const hintHtml = hint ? `<small class="hint">${esc(hint)}</small>` : '';
  const req = o.required ?? (TABLES[table].required || []).includes(col);
  let input;
  if (rule.type === 'list') {
    // One box per choice (named col__choice); empty = every choice ticked.
    const on = value ? splitList(value) : rule.values;
    input = `<div class="card rows">${rule.values
      .map((v) => `<label class="row check-row"><input type="checkbox" name="${name}__${esc(v)}" ${on.includes(v) ? 'checked' : ''}><span class="label">${esc(enumLabel(v))}</span></label>`)
      .join('')}</div>`;
    return `<div class="field"><span>${label}</span>${input}${hintHtml}</div>`;
  }
  if (rule.type === 'enum' || rule.type === 'bool' || rule.ref) {
    const opts = rule.ref
      ? refOptions(d, rule.ref, farmId, value, o.filter)
      : rule.type === 'bool'
        ? [['1', t('common.yes')], ['0', t('common.no')]]
        : (o.values || rule.values).map((v) => [v, enumLabel(v)]);
    const blank = req && value != null ? '' : `<option value="">${esc(t('common.none'))}</option>`;
    input = `<select class="input" name="${name}">${blank}${opts
      .map(([v, l]) => `<option value="${esc(v)}" ${String(value ?? '') === v ? 'selected' : ''}>${esc(l)}</option>`)
      .join('')}</select>`;
  } else if ((rule.type === 'text' && rule.max > 200) || rule.type === 'emails') {
    input = `<textarea class="input" name="${name}" rows="3" maxlength="${rule.type === 'emails' ? 2000 : rule.max}"${rule.type === 'emails' ? ' inputmode="email"' : ''}>${esc(value ?? '')}</textarea>`;
  } else {
    const mode = { int: 'numeric', money: 'numeric', num: 'decimal' }[rule.type];
    const extra = rule.type === 'text' ? ` maxlength="${rule.max}"${o.type ? ` type="${esc(o.type)}"` : ''}` : rule.type === 'date' ? ` type="date"${o.max ? ` max="${esc(o.max)}"` : ''}` : '';
    const list = o.suggest?.length ? `dl-${name}` : '';
    input = `<input class="input" name="${name}"${mode ? ` inputmode="${mode}"` : ''}${extra}${list ? ` list="${list}" autocomplete="off"` : ''} value="${esc(toInput(rule, value))}"${rule.type === 'money' ? ' placeholder="0 F"' : ''}>${
      list ? `<datalist id="${list}">${o.suggest.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>` : ''
    }`;
  }
  // Phones' date pickers can't always empty a date (iPhone "Reset" brings it back): a button does.
  if (rule.type === 'date' && !req && value) input = `<span class="date-clear">${input}<button type="button" class="btn small" data-clear-date>${esc(t('common.clearDate'))}</button></span>`;
  return `<label class="field"><span>${label}${req ? '' : ` <em class="optional">${esc(t('common.optional'))}</em>`}</span>${input}${hintHtml}</label>`;
}

const bad = (code, vars = {}) => Object.assign(new Error(code), { code, ...vars });

// Form values (strings) back to stored values, checked with the shared rules.
// Returns only the columns that changed when `existing` is given. `required` adds
// columns a form needs although the table doesn't.
export function readFields(table, cols, form, existing, required = []) {
  const def = TABLES[table];
  const out = {};
  for (const col of cols) {
    const rule = def.cols[col];
    if (rule.type === 'list') {
      // Every box ticked = no restriction (stored empty), so a new choice is offered too.
      const on = rule.values.filter((v) => form[`${col}__${v}`]);
      if (!on.length) throw bad('field_required', { field: colLabel(table, col) });
      const v = on.length === rule.values.length ? null : on.join(',');
      if (!existing || existing[col] !== v) out[col] = v;
      continue;
    }
    const raw = String(form[col] ?? '').trim();
    let v = null;
    if (raw !== '') {
      if (rule.type === 'money') v = parseMoney(raw);
      else if (rule.type === 'int') v = /^-?\d+$/.test(raw.replace(/\s/g, '')) ? Number(raw.replace(/\s/g, '')) : NaN;
      else if (rule.type === 'num') {
        const n = Number(raw.replace(/\s/g, '').replace(',', '.'));
        v = Number.isFinite(n) ? (rule.percent ? Math.round(n * 100) / 10000 : n) : NaN;
      } else if (rule.type === 'bool') v = raw === '1' ? 1 : 0;
      else if (rule.type === 'emails') v = raw.split(/[\s,;]+/).filter(Boolean).join(', ');
      else v = raw;
      if (v === null || Number.isNaN(v)) throw bad(rule.type === 'money' ? 'bad_money' : 'bad_number', { field: colLabel(table, col) });
    }
    if (v === null && [...(def.required || []), ...required].includes(col)) throw bad('field_required', { field: colLabel(table, col) });
    if (v !== null && check(rule, v)) throw bad('field_invalid', { field: colLabel(table, col) });
    if (!existing || existing[col] !== v) out[col] = v;
  }
  return out;
}

// A rule across rows (e.g. two batches with the same code), checked on the phone too.
export function siblingProblem(d, table, row, id) {
  const sib = TABLES[table].siblings;
  if (!sib) return null;
  const others = d.rows[table].filter((r) => r.id !== id && r[sib.col] === row[sib.col]);
  return sib.check(row, others);
}

// A stored value as text, for lists and the history.
export function displayValue(d, table, col, v) {
  const rule = TABLES[table]?.cols[col];
  if (rule?.type === 'list' && !v) return rule.values.map(enumLabel).join(', '); // empty = all
  if (v === null || v === undefined || v === '') return '—';
  if (!rule) return String(v);
  if (rule.ref) return rowName(d, rule.ref, d.byId[rule.ref]?.get(v));
  if (rule.type === 'id') return d.userMap?.get(v)?.name || '?';
  if (rule.type === 'money') return formatMoney(v);
  if (rule.type === 'bool') return v ? t('common.yes') : t('common.no');
  if (rule.type === 'enum') return enumLabel(v);
  if (rule.type === 'list') return splitList(v).map(enumLabel).join(', ');
  if (rule.type === 'date') return formatDate(v);
  if (rule.type === 'int') return formatNumber(v);
  if (rule.type === 'num') return rule.percent ? `${formatNumber(Math.round(v * 10000) / 100)} %` : formatNumber(v, rule.decimals);
  return String(v);
}
