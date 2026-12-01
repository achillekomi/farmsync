// Task list with filters, and the "New task" sheet.
import { $, esc, icon, initials } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatDay, formatMoney, parseMoney } from '../format.js';
import { farmPeople } from '../data.js';
import { currentUser, isAdmin, roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, hiddenFor } from '../../shared/tables.js';

export const ui = { filter: 'active', mine: false, farm: null, fromList: false };

export const canSeeCost = (farmId) => !hiddenFor('tasks', roleOn(farmId)).includes('cost') && can('tasks', roleOn(farmId), 'read');
const writableFarms = (d) => d.farms.filter((f) => can('tasks', roleOn(f.id), 'create'));

export function tasksView(d, content, rerender) {
  const me = currentUser();
  const many = d.farms.length > 1;
  const farms = writableFarms(d);
  setChrome({
    title: !many && d.farms[0] ? d.farms[0].name : t('nav.tasks'),
    tab: 'tasks',
    fab: farms.length ? { label: t('tasks.new'), onClick: () => taskSheet(d) } : null,
  });

  const cCount = new Map();
  const aCount = new Map();
  d.comments.forEach((c) => cCount.set(c.task_id, (cCount.get(c.task_id) || 0) + 1));
  d.attachments.forEach((a) => a.parent_table === 'tasks' && aCount.set(a.parent_id, (aCount.get(a.parent_id) || 0) + 1));

  let list = d.tasks;
  if (ui.farm) list = list.filter((x) => x.farm_id === ui.farm);
  if (ui.filter === 'active') list = list.filter((x) => x.status !== 'done');
  if (ui.filter === 'done') list = list.filter((x) => x.status === 'done');
  if (ui.mine) list = list.filter((x) => x.assigned_to === me.id);
  const rank = { doing: 0, open: 1, done: 2 };
  const prank = { high: 0, normal: 1, low: 2 };
  list.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      prank[a.priority || 'normal'] - prank[b.priority || 'normal'] ||
      (a.due_date || '9999').localeCompare(b.due_date || '9999') ||
      b.created_at - a.created_at
  );

  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(isAdmin() ? t('tasks.emptyAdminTitle') : t('tasks.waitingFarmTitle'))}</strong>${esc(
      isAdmin() ? t('tasks.emptyAdminText') : t('tasks.waitingFarmText')
    )}</div>`;
    return;
  }

  const chip = (key, label, pressed) => `<button class="chip" data-chip="${key}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const chips = `<div class="chips" role="toolbar" aria-label="${esc(t('tasks.filter'))}">
    ${chip('active', t('tasks.active'), ui.filter === 'active')}${chip('done', t('tasks.done'), ui.filter === 'done')}${chip('all', t('tasks.all'), ui.filter === 'all')}
    ${chip('mine', t('tasks.mine'), ui.mine)}
    ${ui.farm && many ? `<button class="chip" data-chip="farm" aria-pressed="true">${esc(d.farmMap.get(ui.farm)?.name)} ✕</button>` : ''}</div>`;

  const day = today();
  content.innerHTML =
    chips +
    (list.length
      ? `<div class="list">${list
          .map((x) => {
            const late = x.due_date && x.due_date < day && x.status !== 'done';
            const who = x.assigned_to ? d.userMap.get(x.assigned_to) : null;
            return `<div class="card task ${x.status === 'done' ? 'is-done' : ''}" data-open="${esc(x.id)}" role="link" tabindex="0">
            <button class="check ${x.status}" data-check="${esc(x.id)}" aria-label="${esc(x.status === 'done' ? t('tasks.markOpen') : t('tasks.markDone'))}"><span>${x.status === 'done' ? icon('check') : ''}</span></button>
            <div class="task-body">
              <div class="task-title">${esc(x.title)}</div>
              <div class="meta">
                ${many && !ui.farm ? `<span>${icon('farm')}${esc(d.farmMap.get(x.farm_id)?.name || '')}</span>` : ''}
                ${x.status === 'doing' ? `<span style="color:var(--sky);font-weight:600">${esc(t('status.doing'))}</span>` : ''}
                ${x.priority === 'high' && x.status !== 'done' ? `<span class="high">${icon('flag')}${esc(t('priority.high'))}</span>` : ''}
                ${x.due_date ? `<span class="${late ? 'late' : ''}">${icon('cal')}${esc(late ? t('tasks.late', { date: formatDay(x.due_date) }) : formatDay(x.due_date))}</span>` : ''}
                ${x.cost != null && canSeeCost(x.farm_id) ? `<span class="money">${esc(formatMoney(x.cost))}</span>` : ''}
                ${aCount.get(x.id) ? `<span>${icon('clip')}${aCount.get(x.id)}</span>` : ''}
                ${cCount.get(x.id) ? `<span>${icon('chat')}${cCount.get(x.id)}</span>` : ''}
              </div>
            </div>
            ${who ? `<span class="avatar" title="${esc(who.name)}">${esc(initials(who.name))}</span>` : ''}
            ${d.pending.has(x.id) ? `<span class="unsent" title="${esc(t('common.notSent'))}"></span>` : ''}
          </div>`;
          })
          .join('')}</div>`
      : `<div class="empty">${icon('list')}<strong>${esc(ui.filter === 'done' ? t('tasks.noneDoneTitle') : t('tasks.noneTitle'))}</strong>${esc(
          ui.filter === 'done' ? t('tasks.noneDoneText') : farms.length ? t('tasks.noneText') : ''
        )}</div>`);

  content.onclick = (e) => {
    const chipEl = e.target.closest('[data-chip]');
    if (chipEl) {
      const k = chipEl.dataset.chip;
      if (k === 'mine') ui.mine = !ui.mine;
      else if (k === 'farm') ui.farm = null;
      else ui.filter = k;
      return rerender();
    }
    const check = e.target.closest('[data-check]');
    if (check) {
      const task = d.tasks.find((x) => x.id === check.dataset.check);
      if (!can('tasks', roleOn(task.farm_id), 'update')) return toast(t('err.forbidden'));
      return mutate('tasks', task.id, { status: task.status === 'done' ? 'open' : 'done' });
    }
    const open = e.target.closest('[data-open]');
    if (open) {
      ui.fromList = true;
      location.hash = `#/task/${open.dataset.open}`;
    }
  };
}

const assignOptions = (d, farmId) =>
  `<option value="">${esc(t('task.nobody'))}</option>` + farmPeople(d, farmId).map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');

function taskSheet(d) {
  const farms = writableFarms(d);
  const farmId = farms.find((f) => f.id === ui.farm)?.id || farms[0].id;
  const costField = (fid) =>
    canSeeCost(fid)
      ? `<label class="field"><span>${esc(t('task.cost'))}</span><input class="input" name="cost" inputmode="numeric" placeholder="0 F"></label>`
      : '';
  formSheet(
    t('tasks.new'),
    `<label class="field"><span>${esc(t('task.titleLabel'))}</span><input class="input" name="title" maxlength="200" required></label>
     ${farms.length > 1 ? `<label class="field"><span>${esc(t('common.farm'))}</span><select class="input" name="farm_id">${farms.map((f) => `<option value="${esc(f.id)}" ${f.id === farmId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
     <label class="field"><span>${esc(t('task.notes'))}</span><textarea class="input" name="notes" maxlength="5000"></textarea></label>
     <div style="display:flex;gap:10px">
       <label class="field" style="flex:1"><span>${esc(t('task.priority'))}</span><select class="input" name="priority">
         <option value="normal">${esc(t('priority.normal'))}</option><option value="high">${esc(t('priority.high'))}</option><option value="low">${esc(t('priority.low'))}</option></select></label>
       <label class="field" style="flex:1"><span>${esc(t('task.due'))}</span><input class="input" type="date" name="due_date"></label>
     </div>
     <div id="cost-slot">${costField(farmId)}</div>
     <label class="field"><span>${esc(t('task.assignTo'))}</span><select class="input" name="assigned_to">${assignOptions(d, farmId)}</select></label>`,
    t('tasks.add'),
    async (f) => {
      if (!f.title.trim()) throw Object.assign(new Error('Title is required'), { code: 'title_required' });
      const fid = f.farm_id || farmId;
      const fields = {
        farm_id: fid,
        title: f.title.trim(),
        notes: f.notes.trim() || null,
        status: 'open',
        priority: f.priority,
        due_date: f.due_date || null,
        assigned_to: f.assigned_to || null,
      };
      if (f.cost?.trim()) {
        const cost = parseMoney(f.cost);
        if (cost === null) throw Object.assign(new Error('Amount'), { code: 'bad_money' });
        fields.cost = cost;
      }
      await mutate('tasks', uuid(), fields);
      closeSheet();
      toast(t('tasks.added'));
    }
  );
  const sel = $('.sheet select[name=farm_id]');
  if (sel)
    sel.onchange = () => {
      $('.sheet select[name=assigned_to]').innerHTML = assignOptions(d, sel.value);
      $('#cost-slot').innerHTML = costField(sel.value);
    };
}
