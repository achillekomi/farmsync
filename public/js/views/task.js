// Task detail: status, editable fields, photos and files, comments.
import { $, $$, esc, icon, initials } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { today, formatDay, formatMoney, parseMoney, relTime, formatBytes } from '../format.js';
import { farmPeople, userName, byCreated } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { prepareFile, storeBlob, localUrl, downloadFile, evictCache } from '../files.js';
import { isOnline } from '../api.js';
import { can } from '../../shared/tables.js';
import { canSeeCost } from './tasks.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports, hasOpenReport } from './reports.js';

let composerTask = null;
export const currentComposerTask = () => composerTask;

export async function sendComment(body) {
  const task = composerTask;
  if (!task) return;
  await mutate('comments', uuid(), { task_id: task.id, farm_id: task.farm_id, body });
  requestAnimationFrame(() => ($('#content').scrollTop = $('#content').scrollHeight));
}

export function taskView(d, id, content) {
  const task = d.tasks.find((x) => x.id === id);
  if (!task) {
    composerTask = null;
    setChrome({ title: t('task.title'), back: true });
    content.innerHTML = `<div class="empty">${icon('list')}<strong>${esc(t('task.goneTitle'))}</strong>${esc(t('task.goneText'))}</div>`;
    return;
  }
  const role = roleOn(task.farm_id);
  const canEdit = can('tasks', role, 'update');
  const canComment = can('comments', role, 'create');
  const canAddFile = can('attachments', role, 'create');
  composerTask = canComment ? task : null;
  const farm = d.farmMap.get(task.farm_id);
  setChrome({ title: farm?.name || t('task.title'), back: true, composer: canComment });

  const atts = d.attachments.filter((a) => a.parent_table === 'tasks' && a.parent_id === id).sort(byCreated);
  const comments = d.comments.filter((c) => c.task_id === id).sort(byCreated);
  const late = task.due_date && task.due_date < today() && task.status !== 'done';
  const who = task.assigned_to ? d.userMap.get(task.assigned_to) : null;
  const row = (field, label, value, style = '') =>
    canEdit
      ? `<button class="row" data-edit="${field}"><span class="label">${esc(label)}</span><span class="value" style="${style}">${value}</span>${icon('chev')}</button>`
      : `<div class="row"><span class="label">${esc(label)}</span><span class="value" style="${style}">${value}</span></div>`;

  content.innerHTML = `
    ${hasOpenReport(d, id) ? `<p class="flag-note">${icon('flag')}${esc(t('reports.flag'))}</p>` : ''}
    <${canEdit ? 'button' : 'div'} class="detail-title" data-edit="title">${esc(task.title)}</${canEdit ? 'button' : 'div'}>
    <div class="segmented" role="group" aria-label="${esc(t('task.status'))}">
      ${['open', 'doing', 'done'].map((s) => `<button data-status="${s}" aria-pressed="${task.status === s}" ${canEdit ? '' : 'disabled'}>${esc(t(`status.${s}`))}</button>`).join('')}
    </div>
    <div class="card rows">
      ${row('priority', t('task.priority'), esc(t(`priority.${task.priority || 'normal'}`)), task.priority === 'high' ? 'color:var(--danger);font-weight:600' : '')}
      ${row('due_date', t('task.due'), esc(task.due_date ? (late ? t('tasks.late', { date: formatDay(task.due_date) }) : formatDay(task.due_date)) : t('task.noDate')), late ? 'color:var(--danger);font-weight:600' : '')}
      ${row('assigned_to', t('task.assignedTo'), esc(who ? who.name : t('task.nobody')))}
      ${canSeeCost(task.farm_id) ? row('cost', t('task.cost'), `<span class="money" data-money>${esc(task.cost != null ? formatMoney(task.cost) : t('task.noCost'))}</span>`) : ''}
      ${
        canEdit
          ? `<button class="row" data-edit="notes"><span class="label">${esc(t('task.notes'))}<small class="notes">${esc(task.notes || t('task.addNotes'))}</small></span>${icon('chev')}</button>`
          : `<div class="row"><span class="label">${esc(t('task.notes'))}<small class="notes">${esc(task.notes || '')}</small></span></div>`
      }
    </div>
    <div class="group-title">${esc(t('task.files'))}</div>
    <div class="files">
      ${atts
        .map(
          (a) => `<button class="tile" data-att="${esc(a.id)}" data-img="${a.mime.startsWith('image/') ? 1 : ''}">
            ${a.mime.startsWith('image/') ? icon('camera') : icon('file')}<span class="fname">${esc(a.name)}</span>
            ${!a.uploaded ? `<span class="badge">${esc(t('common.notSentBadge'))}</span>` : ''}</button>`
        )
        .join('')}
      ${
        canAddFile
          ? `<label class="tile add">${icon('camera')}${esc(t('task.takePhoto'))}<input type="file" accept="image/*" capture="environment" class="hidden" data-upload="camera"></label>
             <label class="tile add">${icon('clip')}${esc(t('task.addFile'))}<input type="file" multiple class="hidden" data-upload="file"></label>`
          : ''
      }
    </div>
    <div class="group-title">${esc(t('task.comments'))}</div>
    <div class="card" style="padding:0 16px">
      ${
        comments.length
          ? comments
              .map(
                (c) => `<div class="comment" data-comment="${esc(c.id)}"><span class="avatar">${esc(initials(userName(d, c.created_by)))}</span><div style="flex:1;min-width:0">
                <div class="who"><b>${esc(userName(d, c.created_by))}</b> ${esc(relTime(c.created_at))}${d.pending.has(c.id) ? `, ${esc(t('common.notSentYet'))}` : ''}</div>
                <p>${esc(c.body)}</p></div></div>`
              )
              .join('')
          : `<p class="hint" style="padding:14px 0;margin:0">${esc(canComment ? t('task.noComments') : t('task.noCommentsRead'))}</p>`
      }
    </div>
    ${reportsBlockHtml(d, 'tasks', id, task.farm_id)}
    ${historyHtml(d, 'tasks', id)}
    ${can('tasks', role, 'delete') ? `<button class="btn danger block" style="margin-top:24px" data-delete>${esc(t('task.delete'))}</button>` : ''}
    <p class="hint" style="text-align:center;margin-top:16px">${esc(t('task.createdBy', { who: userName(d, task.created_by), when: relTime(task.created_at) }))}${d.pending.has(task.id) ? ` ${esc(t('task.changesNotSent'))}` : ''}</p>`;

  content.onclick = null;
  $$('[data-status]', content).forEach((b) => (b.onclick = () => mutate('tasks', id, { status: b.dataset.status })));
  if (canEdit) $$('[data-edit]', content).forEach((b) => (b.onclick = () => editField(d, task, b.dataset.edit)));
  $$('[data-upload]', content).forEach((inp) => (inp.onchange = () => addFiles(task, inp)));
  $$('[data-att]', content).forEach((b) => (b.onclick = () => openAttachment(d.attachments.find((a) => a.id === b.dataset.att))));
  const del = $('[data-delete]', content);
  if (del)
    del.onclick = () =>
      deleteSheet('tasks', id, task.title, () => {
        toast(t('task.deleted'));
        location.hash = '#/tasks';
      });
  wireReports(d, content, 'tasks', task);
  hydrateTiles(d);
}

function editField(d, task, field) {
  const save = async (fields) => {
    await mutate('tasks', task.id, fields);
    closeSheet();
  };
  const fail = (code) => Object.assign(new Error(code), { code });
  if (field === 'title')
    formSheet(t('task.rename'), `<label class="field"><span>${esc(t('task.titleLabel'))}</span><input class="input" name="title" maxlength="200" value="${esc(task.title)}"></label>`, t('common.save'), (f) => {
      if (!f.title.trim()) throw fail('title_required');
      return save({ title: f.title.trim() });
    });
  if (field === 'notes')
    formSheet(t('task.notes'), `<label class="field"><span>${esc(t('task.notes'))}</span><textarea class="input" name="notes" rows="6" maxlength="5000">${esc(task.notes || '')}</textarea></label>`, t('common.save'), (f) =>
      save({ notes: f.notes.trim() || null })
    );
  if (field === 'cost')
    formSheet(t('task.cost'), `<label class="field"><span>${esc(t('task.costLabel'))}</span><input class="input" name="cost" inputmode="numeric" value="${task.cost ?? ''}"></label>`, t('common.save'), (f) => {
      if (!f.cost.trim()) return save({ cost: null });
      const cost = parseMoney(f.cost);
      if (cost === null) throw fail('bad_money');
      return save({ cost });
    });
  if (field === 'due_date') {
    formSheet(
      t('task.due'),
      `<label class="field"><span>${esc(t('common.date'))}</span><input class="input" type="date" name="due_date" value="${esc(task.due_date || '')}"></label>`,
      t('common.save'),
      (f) => save({ due_date: f.due_date || null }),
      `<button class="btn quiet block" type="button" style="margin-top:8px" id="clear-date">${esc(t('task.removeDate'))}</button>`
    );
    $('#clear-date').onclick = () => save({ due_date: null });
  }
  if (field === 'priority')
    pickSheet(t('task.priority'), ['high', 'normal', 'low'].map((p) => [p, t(`priority.${p}`)]), task.priority || 'normal', (v) => save({ priority: v }));
  if (field === 'assigned_to')
    pickSheet(t('task.assignTo'), [['', t('task.nobody')], ...farmPeople(d, task.farm_id).map((u) => [u.id, u.name])], task.assigned_to, (v) => save({ assigned_to: v || null }));
}

// ---------- photos and files ----------
async function addFiles(task, input) {
  const files = [...input.files];
  input.value = '';
  for (const file of files) {
    try {
      const p = await prepareFile(file);
      const id = uuid();
      await storeBlob(id, p.blob, true); // pinned until uploaded
      await mutate('attachments', id, {
        farm_id: task.farm_id, parent_table: 'tasks', parent_id: task.id, name: p.name, mime: p.mime, size: p.blob.size, width: p.width, height: p.height,
      });
      toast(t('task.fileSaved', { size: formatBytes(p.blob.size) }));
    } catch (e) {
      toast(errorText(e));
    }
  }
  evictCache();
}

// Opening a record is the signal to fetch its photos; other photos stay on the server.
async function hydrateTiles(d) {
  for (const tile of $$('.tile[data-att]')) {
    const att = d.attachments.find((a) => a.id === tile.dataset.att);
    if (!att || !tile.dataset.img || tile.querySelector('img')) continue;
    let url = await localUrl(att.id);
    if (!url && att.uploaded && isOnline()) url = await downloadFile(att).catch(() => null);
    if (!tile.isConnected) return;
    if (url) {
      const img = new Image();
      img.alt = att.name;
      img.src = url;
      tile.prepend(img);
    } else if (!att.uploaded) {
      tile.querySelector('.fname').textContent = t('task.fileOtherPhone');
    } else {
      tile.innerHTML = `${icon('cloudOff')}<span class="fname">${esc(t('task.fileWhenOnline'))}</span>`;
    }
  }
}

async function openAttachment(att) {
  if (!att) return;
  let url = await localUrl(att.id);
  if (!url) {
    if (!att.uploaded) return toast(t('task.fileNotSentYet'));
    if (!isOnline()) return toast(t('task.fileConnect'));
    toast(t('task.downloading'));
    url = await downloadFile(att).catch((e) => (toast(errorText(e)), null));
    if (!url) return;
  }
  if (att.mime.startsWith('image/')) {
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<img alt="${esc(att.name)}" src="${url}"><button class="icon-btn" aria-label="${esc(t('common.close'))}">${icon('x')}</button>`;
    v.onclick = () => v.remove();
    document.body.append(v);
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = att.name;
    a.click();
  }
}

