// "Report an error": the manager's only way to fix a saved record. The owner corrects
// the record (kept in its history) or refuses, with a short answer the manager sees.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet, openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { relTime, formatBytes, formatDate } from '../format.js';
import { userName, byCreated } from '../data.js';
import { currentUser, roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { prepareFile, storeBlob, evictCache } from '../files.js';
import { can, CORRECTABLE } from '../../shared/tables.js';

const STATUS_CLASS = { open: 'pending', corrected: 'done', refused: 'refused' };
// Where each kind of record opens (grows with the business tables): events, matings and
// egg collections open on their batch or animal.
const RECORD_HREF = {
  batches: (r) => `#/batch/${r.id}`,
  animals: (r) => `#/animal/${r.id}`,
  livestock_events: (r) => (r.batch_id ? `#/batch/${r.batch_id}` : `#/animal/${r.animal_id}`),
  matings: (r) => `#/animal/${r.female_id}`,
  egg_collections: (r) => `#/batch/${r.batch_id}`,
  broods: (r) => `#/brood/${r.id}`,
  batch_moves: (r) => `#/batch/${r.batch_id}`,
  animal_moves: (r) => `#/animal/${r.animal_id}`,
  stock_movements: (r) => `#/item/${r.item_id}`,
  feed_batches_made: (r) => `#/item/${r.feed_id}`,
};
const recordName = (d, table, id) => {
  const r = d.byId[table]?.get(id);
  if (!r) return t('reports.recordGone');
  const tag = (aid) => d.byId.animals.get(aid)?.tag || '?';
  const of = (x) => (x.batch_id ? d.byId.batches.get(x.batch_id)?.code : tag(x.animal_id)) || '?';
  if (table === 'batches') return t('herd.batchTitle', { code: r.code });
  if (table === 'animals') return t('herd.animalTitle', { tag: r.tag });
  if (table === 'livestock_events') return `${t(`enum.${r.type}`)}, ${formatDate(r.date)}, ${of(r)}`;
  if (table === 'matings') return `${t('breeding.mating')} ${tag(r.female_id)} × ${tag(r.male_id)}, ${formatDate(r.date)}`;
  if (table === 'egg_collections') return `${t('eggs.title')}, ${formatDate(r.date)}, ${of(r)}`;
  if (table === 'batch_moves') return `${t('move.title')}, ${formatDate(r.date)}, ${of(r)}`;
  if (table === 'animal_moves') return `${t('amove.title')}, ${formatDate(r.date)}, ${of(r)}`;
  if (table === 'broods') return t('brood.titleOn', { date: formatDate(r.set_date) });
  const item = (id) => d.byId.items.get(id)?.name || '?';
  if (table === 'stock_movements') return `${t(`enum.${r.type}`)}, ${formatDate(r.date)}, ${item(r.item_id)}`;
  if (table === 'feed_batches_made') return `${t('made.title')}, ${formatDate(r.date)}, ${item(r.feed_id)}`;
  return r.name || t(`table.${table}`);
};

export const canAnswer = (farmId) => can('correction_requests', roleOn(farmId), 'update');
export const openReports = (d, farmId) => d.rows.correction_requests.filter((r) => r.status === 'open' && (!farmId || r.farm_id === farmId));
// The reports a person deals with: everything for owners, their own for the others.
const mine = (d) => d.rows.correction_requests.filter((r) => canAnswer(r.farm_id) || r.created_by === currentUser().id);

// On a record: its reports with their answers, the flag, and the "Report an error" button.
export function reportsBlockHtml(d, table, id, farmId) {
  if (!CORRECTABLE.includes(table)) return '';
  const list = d.rows.correction_requests.filter((r) => r.record_table === table && r.record_id === id).sort(byCreated);
  const canReport = can('correction_requests', roleOn(farmId), 'create');
  if (!list.length && !canReport) return '';
  return `${list.length ? `<div class="group-title">${esc(t('reports.onRecord'))}</div><div class="card rows">${list.map((r) => reportRow(d, r, false)).join('')}</div>` : ''}
    ${canReport ? `<button class="btn quiet block" style="margin-top:12px" data-report>${icon('flag')}${esc(t('reports.report'))}</button>` : ''}`;
}

export const hasOpenReport = (d, id) => d.rows.correction_requests.some((r) => r.record_id === id && r.status === 'open');

function reportRow(d, r, withRecord) {
  return `<button class="row" data-report-id="${esc(r.id)}"><span class="label">${withRecord ? `<b>${esc(recordName(d, r.record_table, r.record_id))}</b><br>` : ''}${esc(r.message)}
    <small>${esc(userName(d, r.created_by))}, ${esc(relTime(r.created_at))}${r.answer ? ` · ${esc(t('reports.answerShort', { answer: r.answer }))}` : ''}</small></span>
    <span class="status ${STATUS_CLASS[r.status]}">${esc(t(`enum.${r.status}`))}</span>${d.pending.has(r.id) ? '<span class="unsent"></span>' : ''}</button>`;
}

export function wireReports(d, el, table, record) {
  const btn = $('[data-report]', el);
  if (btn) btn.onclick = () => reportSheet(table, record);
  $$('[data-report-id]', el).forEach((b) => (b.onclick = () => reportDetail(d, d.byId.correction_requests.get(b.dataset.reportId))));
}

// The manager writes what is wrong and, if they know it, the right value; a photo may help.
export function reportSheet(table, record) {
  const sh = formSheet(
    t('reports.report'),
    `<p class="hint" style="margin-top:-8px">${esc(t('reports.explain'))}</p>
     <label class="field"><span>${esc(t('reports.message'))}</span><textarea class="input" name="message" rows="3" maxlength="1000" placeholder="${esc(t('reports.messageHint'))}"></textarea></label>
     <label class="field"><span>${esc(t('reports.proposed'))} <em class="optional">${esc(t('common.optional'))}</em></span><input class="input" name="proposed_value" maxlength="300"></label>
     <label class="field"><span>${esc(t('reports.photo'))} <em class="optional">${esc(t('common.optional'))}</em></span><input type="file" accept="image/*" capture="environment" name="photo" class="input" style="padding-top:12px"></label>`,
    t('reports.send'),
    async (f) => {
      const message = (f.message || '').trim();
      if (!message) throw Object.assign(new Error('message'), { code: 'message_required' });
      const id = uuid();
      await mutate('correction_requests', id, {
        farm_id: record.farm_id, record_table: table, record_id: record.id, message, proposed_value: (f.proposed_value || '').trim() || null,
      });
      const file = $('[name=photo]', sh).files[0];
      if (file) {
        try {
          const p = await prepareFile(file);
          const att = uuid();
          await storeBlob(att, p.blob, true);
          await mutate('attachments', att, {
            farm_id: record.farm_id, parent_table: 'correction_requests', parent_id: id, name: p.name, mime: p.mime, size: p.blob.size, width: p.width, height: p.height,
          });
          toast(t('photos.saved', { size: formatBytes(p.blob.size) }));
          evictCache();
        } catch (e) {
          toast(errorText(e));
        }
      }
      closeSheet();
      toast(t('reports.sent'));
    }
  );
}

// Details of one report; the owner answers here.
function reportDetail(d, r) {
  if (!r) return;
  const photos = d.attachments.filter((a) => a.parent_table === 'correction_requests' && a.parent_id === r.id);
  const rec = d.byId[r.record_table]?.get(r.record_id);
  const href = rec && RECORD_HREF[r.record_table]?.(rec);
  const info = `<div class="card rows">
      <div class="row"><span class="label">${esc(t('reports.record'))}</span><span class="value">${esc(recordName(d, r.record_table, r.record_id))}</span></div>
      <div class="row"><span class="label">${esc(t('reports.by'))}</span><span class="value">${esc(userName(d, r.created_by))}, ${esc(relTime(r.created_at))}</span></div>
      <div class="row"><span class="label">${esc(t('reports.message'))}<small class="notes">${esc(r.message)}</small></span></div>
      ${r.proposed_value ? `<div class="row"><span class="label">${esc(t('reports.proposed'))}</span><span class="value">${esc(r.proposed_value)}</span></div>` : ''}
      ${photos.length ? `<div class="row"><span class="label">${esc(t('reports.photos', { n: photos.length }))}</span></div>` : ''}
      <div class="row"><span class="label">${esc(t('reports.status'))}</span><span class="status ${STATUS_CLASS[r.status]}">${esc(t(`enum.${r.status}`))}</span></div>
      ${r.answer ? `<div class="row"><span class="label">${esc(t('reports.answer'))}<small class="notes">${esc(r.answer)}</small></span></div>` : ''}
    </div>
    ${href && location.hash !== href ? `<a class="btn quiet block" style="margin-top:12px" href="${esc(href)}" data-open-record>${esc(t('reports.openRecord'))}</a>` : ''}`;
  if (!canAnswer(r.farm_id)) {
    openSheet(`<h3>${esc(t('reports.title'))}</h3>${info}`, (sh) => {
      const a = $('[data-open-record]', sh);
      if (a) a.onclick = () => closeSheet(true);
    });
    return;
  }
  const sh = formSheet(
    t('reports.title'),
    `${info}<div style="height:14px"></div>
     <p class="hint">${esc(t('reports.answerExplain'))}</p>
     <label class="field"><span>${esc(t('reports.decision'))}</span><select class="input" name="status">
       ${['corrected', 'refused', 'open'].map((s) => `<option value="${s}" ${r.status === s ? 'selected' : ''}>${esc(t(`reports.set.${s}`))}</option>`).join('')}</select></label>
     <label class="field"><span>${esc(t('reports.answer'))}</span><textarea class="input" name="answer" rows="2" maxlength="1000">${esc(r.answer || '')}</textarea></label>`,
    t('reports.saveAnswer'),
    async (f) => {
      const fields = {};
      if (f.status !== r.status) fields.status = f.status;
      const answer = (f.answer || '').trim() || null;
      if (answer !== (r.answer ?? null)) fields.answer = answer;
      if (Object.keys(fields).length) await mutate('correction_requests', r.id, fields);
      closeSheet();
      toast(t('reports.answered'));
    }
  );
  const a = $('[data-open-record]', sh);
  if (a) a.onclick = () => closeSheet(true);
}

// The list: open first. Owners see every report of their farms, others their own.
export function reportsView(d, content) {
  setChrome({ title: t('reports.title'), back: true });
  const list = mine(d).sort((a, b) => (b.status === 'open') - (a.status === 'open') || b.created_at - a.created_at);
  content.innerHTML = list.length
    ? `<p class="hint" style="margin:4px 4px 12px">${esc(list.some((r) => canAnswer(r.farm_id)) ? t('reports.listOwner') : t('reports.listManager'))}</p>
       <div class="card rows">${list.map((r) => reportRow(d, r, true)).join('')}</div>`
    : `<div class="empty">${icon('flag')}<strong>${esc(t('reports.noneTitle'))}</strong>${esc(t('reports.noneText'))}</div>`;
  $$('[data-report-id]', content).forEach((b) => (b.onclick = () => reportDetail(d, d.byId.correction_requests.get(b.dataset.reportId))));
}
