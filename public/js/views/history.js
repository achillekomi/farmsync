// The history of a record (owners and admins) and deleting with a reason.
import { esc } from '../ui/dom.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { relTime } from '../format.js';
import { userName } from '../data.js';
import { mutate } from '../sync.js';
import { colLabel, displayValue } from '../ui/fields.js';

// Corrections and deletions of this record, newest first. The server sends the
// history only to owners and admins, so it is simply empty for everyone else.
export function historyHtml(d, table, id) {
  const parsed = (c) => {
    try {
      return JSON.parse(c.changes || '{}');
    } catch {
      return {};
    }
  };
  // A photo removed from this record (its old details name the record it belonged to).
  const photoOf = (c) => {
    if (c.table_name !== 'attachments' || c.op !== 'delete') return false;
    const ch = parsed(c);
    return ch.parent_table?.[0] === table && ch.parent_id?.[0] === id;
  };
  const entries = d.rows.change_log.filter((c) => (c.table_name === table && c.row_id === id) || photoOf(c)).sort((a, b) => b.created_at - a.created_at);
  if (!entries.length) return '';
  const line = (c) => {
    const changes = parsed(c);
    const what =
      c.op === 'delete'
        ? `<p>${esc(t(c.table_name === 'attachments' ? 'history.photoDeleted' : 'history.deleted'))}${c.reason ? ` ${esc(t('history.reason', { reason: c.reason }))}` : ''}</p>`
        : Object.entries(changes)
            .map(([col, [from, to]]) => `<p>${esc(t('history.changed', { field: colLabel(table, col), from: displayValue(d, table, col, from), to: displayValue(d, table, col, to) }))}</p>`)
            .join('');
    return `<div class="hist"><div style="flex:1;min-width:0"><div class="who"><b>${esc(userName(d, c.created_by))}</b> ${esc(relTime(c.created_at))}</div>${what}</div></div>`;
  };
  return `<div class="group-title">${esc(t('history.title'))}</div><div class="card" style="padding:0 16px">${entries.map(line).join('')}</div>`;
}

// Deleting asks why; the reason and the old values are kept in the history.
export function deleteSheet(table, id, label, onDone, title = t('delete.title', { name: label })) {
  formSheet(
    title,
    `<p class="hint" style="margin-top:-8px">${esc(t('delete.explain'))}</p>
     <label class="field"><span>${esc(t('delete.reason'))}</span><textarea class="input" name="reason" rows="2" maxlength="500" placeholder="${esc(t('delete.reasonHint'))}"></textarea></label>`,
    t('delete.confirm'),
    async (f) => {
      const reason = (f.reason || '').trim();
      if (reason.length < 3) throw Object.assign(new Error('reason'), { code: 'reason_required' });
      await mutate(table, id, { deleted: 1 }, { reason });
      closeSheet();
      onDone?.();
    }
  );
}
