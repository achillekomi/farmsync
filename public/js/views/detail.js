// A saved record in a sheet: its fields (the owner taps one to correct it), extra lines,
// who saved it, photos, error reports, history and delete. Used by the field screens
// (crops, rain, pumping, staff); the herd, stock and money keep their own richer sheets.
import { $, $$, esc } from '../ui/dom.js';
import { openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { can, TABLES, CORRECTABLE, WITH_PHOTOS } from '../../shared/tables.js';
import { editRecord, detailRows } from '../ui/record.js';
import { photosHtml, wirePhotos } from '../ui/photos.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';

// `extra`: [label, value] lines after the fields; `hide`: columns not shown; `action`:
// { label, onClick } for a main button under the fields.
export function recordDetail(d, table, r, { title, extra = [], hide = [], action = null, labels = {} } = {}) {
  if (!r) return;
  const role = roleOn(r.farm_id);
  const cols = Object.keys(TABLES[table].cols).filter((c) => c !== 'farm_id' && !hide.includes(c) && r[c] !== null && r[c] !== undefined && r[c] !== '');
  const photos = WITH_PHOTOS.includes(table);
  const reports = CORRECTABLE.includes(table);
  const sh = openSheet(
    `<h3>${esc(title)}</h3>
     <div class="card rows">${detailRows(d, table, r, cols, { labels })}${extra.map(([l, v]) => `<div class="row"><span class="label">${esc(l)}</span><span class="value"><b>${esc(v)}</b></span></div>`).join('')}</div>
     ${action ? `<button class="btn primary block" style="margin-top:14px" data-action>${esc(action.label)}</button>` : ''}
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, r.created_by), when: relTime(r.created_at) }))}</p>
     ${photos ? photosHtml(d, table, r.id, r.farm_id) : ''}
     ${reports ? reportsBlockHtml(d, table, r.id, r.farm_id) : ''}
     ${historyHtml(d, table, r.id)}
     ${can(table, role, 'delete') ? `<button class="btn danger block" style="margin-top:16px" data-del>${esc(t('money.delete'))}</button>` : ''}`
  );
  $$('[data-edit]', sh).forEach((b) => (b.onclick = () => editRecord(d, table, r, [[b.dataset.edit, {}]])));
  const del = $('[data-del]', sh);
  if (del) del.onclick = () => deleteSheet(table, r.id, title, () => toast(t('money.deleted')));
  if (action) $('[data-action]', sh).onclick = action.onClick;
  if (photos) wirePhotos(d, sh, table, r);
  if (reports) wireReports(d, sh, table, r);
  return sh;
}
