// Day labourers' tasks: a piece of work (weed a plot, plant cuttings, repair a pen…)
// paid once the owner has checked it. The manager creates the task with a photo
// "before", records who worked on it (with a photo of the group) and ends it with a
// photo "after"; each photo keeps the phone's time and position. The owner sees what
// looks wrong (no position, far from the farm, an old photo, a cost above the usual),
// approves or refuses it, and only then is the pay owed. Reached from Today, Staff and
// the Saturday control.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, closeSheet, pickSheet, formSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, TABLES } from '../../shared/tables.js';
import { addDays } from '../../shared/livestock.js';
import { taskState, taskStatus, taskPayOf, photoDistance } from '../../shared/worktasks.js';
import { newRecord } from '../ui/record.js';
import { fieldHtml, rowName } from '../ui/fields.js';
import { addPhotos, hydrateTiles, openAttachment, proofHtml, wireProof } from '../ui/photos.js';
import { startGps, proofFields, mapUrl } from '../ui/gps.js';
import { recordDetail } from './detail.js';
import { paymentSheet } from './staff.js';
import { ui } from './animals.js';

// Finished tasks stay in the list this long.
const DONE_DAYS = 30;
// How long a GPS watch may run when a sheet is left open.
const GPS_MAX_MS = 10 * 60 * 1000;

const isOwner = (farmId) => can('work_tasks', roleOn(farmId), 'update');
const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
const dayText = (n) => (n === 0.5 ? t('staff.half') : t('staff.full'));
const statusClass = { to_review: 'pending', approved: 'done', refused: 'refused', in_progress: '' };
const statusHtml = (s) => `<span class="status ${statusClass[s]}">${esc(t(`tasks.status.${s}`))}</span>`;
const byDate = (a, b) => b.date.localeCompare(a.date) || (b.created_at || 0) - (a.created_at || 0);

export function startTask(d) {
  const list = d.farms.filter((f) => can('work_tasks', roleOn(f.id), 'create'));
  const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
  if (chosen) return newTaskSheet(d, chosen.id);
  if (!list.length) return;
  pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, (id) => newTaskSheet(d, id));
}

// ---------- list ----------

export function tasksView(d, content) {
  const farms = shownFarms(d).filter((f) => can('work_tasks', roleOn(f.id), 'read'));
  const creatable = farms.some((f) => can('work_tasks', roleOn(f.id), 'create'));
  setChrome({ title: t('tasks.title'), back: true, fab: creatable ? { label: t('tasks.new'), onClick: () => startTask(d) } : null });
  const since = addDays(today(), -DONE_DAYS);
  content.innerHTML = farms
    .map((farm) => {
      const owner = isOwner(farm.id);
      const groups = { to_review: [], in_progress: [], done: [] };
      for (const x of d.rows.work_tasks.filter((r) => r.farm_id === farm.id).sort(byDate)) {
        const s = taskStatus(d, x);
        if (s === 'to_review' || s === 'in_progress') groups[s].push(x);
        else if (x.date >= since || d.pending.has(x.id)) groups.done.push(x);
      }
      const row = (x) => {
        const st = taskState(d, x);
        const flags = owner && !x.review ? st.flags.length : 0;
        return `<a class="card item" href="#/task/${esc(x.id)}"><div class="item-body"><div class="item-title">${esc(x.title)}</div>
          <div class="meta"><span>${esc(formatDate(x.date))}</span><span>${esc(t('tasks.workersDays', { n: st.workers.length, d: formatNumber(st.totalDays) }))}</span>${flags ? `<span class="late">${esc(t('tasks.flagsN', { n: flags }))}</span>` : ''}</div></div>
          ${statusHtml(st.status)}${d.pending.has(x.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
      };
      const section = (key, list) => (list.length ? `<div class="group-title">${esc(t(key))}</div><div class="list">${list.map(row).join('')}</div>` : '');
      const any = groups.to_review.length + groups.in_progress.length + groups.done.length;
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <p class="hint" style="margin:4px 4px 0">${esc(t(owner ? 'tasks.introOwner' : 'tasks.intro'))}</p>
        ${can('work_tasks', roleOn(farm.id), 'create') ? `<button class="btn primary block big" style="margin-top:12px" data-new="${esc(farm.id)}">${icon('plus')}${esc(t('tasks.new'))}</button>` : ''}
        ${section('tasks.toReview', groups.to_review)}${section('tasks.inProgress', groups.in_progress)}${section('tasks.done', groups.done)}
        ${any ? '' : `<p class="hint" style="margin:14px 4px 0">${esc(t('tasks.none'))}</p>`}`;
    })
    .join('');
  content.onclick = null;
  $$('[data-new]', content).forEach((b) => (b.onclick = () => newTaskSheet(d, b.dataset.new)));
}

// ---------- one task ----------

// Where and when a photo was taken, in plain words.
export function placeText(d, p, farm) {
  const parts = [];
  if (p.captured_at) {
    const at = new Date(p.captured_at);
    parts.push(`${formatDate(at.toISOString().slice(0, 10))} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`);
  }
  const m = photoDistance(p, farm);
  const acc = p.gps_accuracy ? ` (± ${Math.round(p.gps_accuracy)} m)` : '';
  if (m !== null) parts.push(t('tasks.place.fromFarm', { m: formatNumber(m, 0) }) + acc);
  else if (p.gps_lat != null) parts.push(t('tasks.place.noFarm') + acc);
  else parts.push(t('tasks.place.none'));
  if (p.captured_at && p.taken_at && p.captured_at - p.taken_at > 30 * 60 * 1000) parts.push(t('tasks.place.old'));
  return parts.join(' · ');
}

function flagText(d, f) {
  const kind = f.kind ? t(`tasks.photo.${f.kind}`) : '';
  if (f.code === 'group_fewer') return t('tasks.flag.group_fewer', { n: f.n, marked: f.marked });
  if (f.code === 'harvest_per_day_low') return t('tasks.flag.harvest_per_day_low', { n: formatNumber(f.perDay), usual: formatNumber(f.usual) });
  return t(`tasks.flag.${f.code}`, { kind, m: formatNumber(f.m ?? 0, 0), minutes: f.minutes, pct: f.pct, usual: f.code === 'cost_over_usual' ? formatMoney(Math.round(f.usual)) : formatNumber(f.usual ?? 0, 3) });
}

export function taskView(d, id, content) {
  const task = d.byId.work_tasks.get(id);
  setChrome({ title: task?.title || t('tasks.title'), back: true });
  if (!task) return (content.innerHTML = `<div class="empty">${icon('list')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`);
  const role = roleOn(task.farm_id);
  const owner = isOwner(task.farm_id);
  const farm = d.farmMap.get(task.farm_id);
  const st = taskState(d, task);
  const open = !task.review;
  const canPhoto = open && can('attachments', role, 'create');
  const canDays = open && can('attendance', role, 'create');
  const cycle = task.cycle_id ? d.byId.crop_cycles.get(task.cycle_id) : null;
  const activity = task.crop_id ? rowName(d, 'crops', d.byId.crops.get(task.crop_id)) : task.species_id ? rowName(d, 'species', d.byId.species.get(task.species_id)) : '';
  const info = [
    [t('col.date'), formatDate(task.date)],
    activity && [t('tasks.activity'), activity],
    cycle && [t('tasks.cycle'), cycle.code],
    task.plot_id && [t('col.plot_id'), rowName(d, 'plots', d.byId.plots.get(task.plot_id))],
    task.quantity != null && [t('tasks.quantity'), `${formatNumber(task.quantity)} ${task.unit || ''}`.trim()],
    task.price != null && [t('tasks.price'), formatMoney(task.price)],
    owner && st.totalDays && [t('tasks.cost'), formatMoney(st.cost)],
    owner && st.totalDays && task.quantity && [t('tasks.perUnit', { unit: task.unit || '' }), formatMoney(Math.round(st.perUnit.cost))],
    owner && st.usual && [t('tasks.usual', { n: st.usual.n }), formatMoney(Math.round(st.usual.cost))],
    st.harvest && [t('stores.harvested'), t('stores.harvestedLine', { kg: formatNumber(st.harvest.kg), n: st.harvest.perDay === null ? '—' : formatNumber(st.harvest.perDay) })],
    st.harvest?.usual && [t('stores.usualPerDay'), t('stores.kgPerDay', { n: formatNumber(st.harvest.usual) })],
    task.note && [t('col.note'), task.note],
  ].filter(Boolean);
  const photoBlock = (kind) => {
    const list = st.photos[kind];
    const add = canPhoto && (kind !== 'group' || st.workers.length) && (kind !== 'before' || !list.length);
    if (!list.length && !add) return '';
    return `<div class="group-title">${esc(t(`tasks.photo.${kind}`))}</div>
      ${list.length ? `<div class="files">${list.map((a) => `<button class="tile" data-att="${esc(a.id)}" data-img="1">${icon('camera')}<span class="fname">${esc(t(`tasks.photo.${kind}`))}</span>${!a.uploaded ? `<span class="badge">${esc(t('common.notSentBadge'))}</span>` : ''}</button>`).join('')}</div>
        <div class="card rows" style="margin-top:8px">${list.map((a) => `<div class="row"><span class="label"><small>${esc(placeText(d, a, farm))}</small></span>${a.gps_lat != null ? `<a class="btn quiet small" href="${esc(mapUrl(a.gps_lat, a.gps_lng))}" target="_blank" rel="noopener">${icon('pin')}${esc(t('tasks.map'))}</a>` : ''}</div>`).join('')}</div>` : ''}
      ${add ? `<button class="btn ${kind === 'after' ? 'primary' : 'quiet'} block" style="margin-top:8px" data-photo="${kind}">${icon('camera')}${esc(t(`tasks.add.${kind}`))}</button>` : ''}`;
  };
  const workerRows = st.workers
    .map(({ workerId, days }) => {
      const w = d.byId.workers.get(workerId);
      const pay = task.review === 'approved' && can('payments', role, 'create') ? taskPayOf(d, task, workerId) : null;
      return `<div class="row"><span class="label">${esc(w?.name || '?')}<small>${esc(t('tasks.daysOf', { d: formatNumber(days) }))}</small></span>
        ${pay ? `<span class="value${pay.left > 0 ? ' late' : ''}">${esc(pay.left > 0 ? t('staff.left', { n: formatMoney(pay.left) }) : t('tasks.paid'))}</span>${pay.left > 0 ? `<button class="btn quiet small" data-pay="${esc(workerId)}">${esc(t('tasks.pay'))}</button>` : ''}` : ''}</div>`;
    })
    .join('');
  content.innerHTML = `
    <div class="detail-title">${esc(task.title)}<small class="sub">${statusHtml(st.status)}</small></div>
    ${task.review ? `<div class="callout">${esc(t(task.review === 'approved' ? 'tasks.approvedText' : 'tasks.refusedText'))}${task.review_note ? `<br><b>${esc(task.review_note)}</b>` : ''}</div>` : st.status === 'to_review' && !owner ? `<div class="callout">${esc(t('tasks.waitingOwner'))}</div>` : ''}
    ${owner && open && st.flags.length ? `<div class="group-title">${esc(t('tasks.toCheck'))}</div><div class="card rows" data-flags>${st.flags.map((f) => `<div class="row"><span class="label">${icon('alert')} ${esc(flagText(d, f))}</span></div>`).join('')}</div>` : ''}
    ${owner && open && st.status === 'to_review' && !st.flags.length ? `<div class="callout">${esc(t('tasks.allGood'))}</div>` : ''}
    ${owner && open && !st.farmHasGps ? `<p class="hint" style="margin:8px 4px 0">${esc(t('tasks.noFarmGps'))}</p>` : ''}
    ${owner && open && st.status !== 'in_progress' ? `<div class="actions" style="margin-top:12px"><button class="btn primary block big" data-approve>${icon('check')}${esc(t('tasks.approve'))}</button><button class="btn danger block" data-refuse>${esc(t('tasks.refuse'))}</button></div>` : ''}
    <div class="card rows" style="margin-top:14px">${info.map(([l, v]) => `<div class="row"><span class="label">${esc(l)}</span><span class="value">${esc(v)}</span></div>`).join('')}</div>
    ${photoBlock('before')}
    <div class="group-title">${esc(t('tasks.workers', { d: formatNumber(st.totalDays) }))}</div>
    ${workerRows ? `<div class="card rows">${workerRows}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('tasks.noWorkers'))}</p>`}
    ${canDays ? `<button class="btn ${st.workers.length ? 'quiet' : 'primary'} block" style="margin-top:8px" data-days>${icon('people')}${esc(t('tasks.addDays'))}</button>` : ''}
    ${photoBlock('group')}
    ${photoBlock('after')}
    <button class="btn quiet block" style="margin-top:18px" data-more>${esc(t('tasks.more'))}</button>`;
  content.onclick = null;
  $$('[data-att]', content).forEach((b) => (b.onclick = () => openAttachment(st.photos.all.find((a) => a.id === b.dataset.att), 'work_tasks', task)));
  hydrateTiles(d, content);
  $$('[data-photo]', content).forEach((b) => (b.onclick = () => photoSheet(d, task, b.dataset.photo)));
  const days = $('[data-days]', content);
  if (days) days.onclick = () => taskDaysSheet(d, task);
  $$('[data-pay]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const pay = taskPayOf(d, task, b.dataset.pay);
        paymentSheet(d, task.farm_id, { worker_id: b.dataset.pay, amount: pay.left > 0 ? pay.left : null, note: task.title.slice(0, 500) }, { task_id: task.id });
      })
  );
  const approve = $('[data-approve]', content);
  if (approve) approve.onclick = () => approveSheet(d, task, st);
  const refuse = $('[data-refuse]', content);
  if (refuse) refuse.onclick = () => refuseSheet(d, task);
  $('[data-more]', content).onclick = () => recordDetail(d, 'work_tasks', task, { title: task.title, hide: ['review', 'review_note'] });
}

// ---------- forms ----------

// A proof photo in a sheet: the GPS is watched while the sheet is open, and the time
// and position are taken when the photo is chosen (a late fix is added at saving).
export function proofSlot(sh, kind, held = { file: null, fields: null }) {
  const at = startGps();
  setTimeout(at.stop, GPS_MAX_MS);
  // Before wireProof's own handler, which empties the input.
  sh.addEventListener(
    'change',
    (e) => {
      const f = e.target.matches?.('[data-proof]') && e.target.files?.[0];
      if (f) held.fields = proofFields(f, at, kind);
    },
    true
  );
  wireProof(sh, held, t(`tasks.photo.${kind}`));
  const fields = () => {
    const out = { ...(held.fields || proofFields(held.file, at, kind)) };
    if (out.gps_lat == null && at.coords && Date.now() - out.captured_at < 5 * 60 * 1000) Object.assign(out, proofFields(held.file, at, kind), { captured_at: out.captured_at, taken_at: out.taken_at });
    at.stop();
    return out;
  };
  return { held, at, fields };
}

// `values`: preset columns (the field and season, from a crop cycle's page).
export function newTaskSheet(d, farmId, values = {}) {
  const farm = d.farmMap.get(farmId);
  const mine = d.rows.work_tasks.filter((x) => x.farm_id === farmId).sort(byDate);
  const titles = [...new Set(mine.map((x) => x.title))].slice(0, 40);
  const units = [...new Set([...mine.map((x) => x.unit).filter(Boolean), t('tasks.unit.m2'), t('tasks.unit.plants'), t('tasks.unit.lines'), t('tasks.unit.loads')])];
  const held = { file: null, fields: null };
  let slot = null;
  newRecord(d, {
    table: 'work_tasks',
    farmId,
    title: t('tasks.new'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('tasks.newIntro'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['title', { suggest: titles, hint: t('tasks.titleHint') }],
      ...(farm?.module_crops !== 0
        ? [
            ['cycle_id', { label: t('tasks.cycle'), hint: t('tasks.cycleHint'), filter: (c) => c.status === 'in_progress' || c.id === values.cycle_id }],
            ['crop_id', { label: t('money.activityCrop') }],
          ]
        : []),
      ['species_id', { label: t('money.activitySpecies'), hint: t('money.activityHint') }],
      ['plot_id'],
      ['quantity', { hint: t('tasks.quantityHint') }],
      ['unit', { suggest: units }],
      ['price', { hint: t('tasks.priceHint') }],
      ['note'],
    ],
    extra: proofHtml(t('tasks.photo.before'), t('tasks.beforeHint')),
    // Also after "Correct": the photo already taken is kept.
    mount: (sh) => {
      slot?.at.stop();
      slot = proofSlot(sh, 'before', held);
    },
    values,
    // A task on a field is for its crop, and by default its plot.
    prepare: (f, row) => {
      const cycle = row.cycle_id && d.byId.crop_cycles.get(row.cycle_id);
      if (cycle) Object.assign(row, { crop_id: cycle.crop_id, species_id: null, plot_id: row.plot_id || cycle.plot_id || null });
      if (!slot.held.file) throw Object.assign(new Error('photo'), { code: 'before_photo_required' });
    },
    summary: () => [[t('tasks.photo.before'), t('tasks.photoTaken')]],
    saved: t('tasks.saved'),
    after: async (id) => {
      await addPhotos('work_tasks', { id, farm_id: farmId }, [slot.held.file], null, slot.fields());
      location.hash = `#/task/${id}`;
    },
  });
}

// A photo of the task (before, after, the group), in a sheet so a sync never wipes it.
function photoSheet(d, task, kind) {
  openSheet(
    `<h3>${esc(t(`tasks.add.${kind}`))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t(`tasks.hint.${kind}`))}</p>
     ${proofHtml(t(`tasks.photo.${kind}`), t('tasks.gpsHint'))}
     <p class="form-error hidden" role="alert"></p>
     <button class="btn primary block" data-save>${esc(t('common.save'))}</button>`,
    (sh) => {
      const slot = proofSlot(sh, kind);
      $('[data-save]', sh).onclick = async () => {
        if (!slot.held.file) {
          const err = $('.form-error', sh);
          err.textContent = t('err.task_photo_required');
          return err.classList.remove('hidden');
        }
        const n = await addPhotos('work_tasks', task, [slot.held.file], null, slot.fields());
        if (n) closeSheet();
      };
    }
  );
}

// Who worked on the task on a day (a day or half a day each), with a photo of the
// group. A new day labourer can be added by name on the spot.
export function taskDaysSheet(d, task) {
  const farmId = task.farm_id;
  const day = today();
  const owner = can('attendance', roleOn(farmId), 'update');
  const canAddWorker = can('workers', roleOn(farmId), 'create');
  const added = [];
  const workers = () => [...d.rows.workers.filter((w) => w.farm_id === farmId), ...added].sort((a, b) => a.name.localeCompare(b.name));
  const already = (date) => d.rows.attendance.filter((a) => a.farm_id === farmId && a.date === date).reduce((m, a) => m.set(a.worker_id, (m.get(a.worker_id) || 0) + a.days), new Map());
  const value = new Map();
  const line = (w, done) =>
    `<div class="row roll"><span class="label">${esc(w.name)}</span>
      ${done >= 1 ? `<span class="status done">${esc(dayText(done))}</span>` : `<div class="segmented small" data-w="${esc(w.id)}">${[[0, t('staff.absent')], [0.5, t('staff.halfShort')], ...(done ? [] : [[1, t('staff.fullShort')]])].map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${(value.get(w.id) || 0) === v}">${esc(l)}</button>`).join('')}</div>`}</div>`;
  const sh = openSheet(
    `<h3>${esc(t('tasks.addDays'))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(task.title)}</p>
     <form novalidate>
       <label class="field"><span>${esc(t('col.date'))}</span><input class="input" type="date" name="date" min="${esc(task.date)}" max="${esc(day)}" value="${esc(day < task.date ? task.date : day)}"></label>
       <div class="card rows" data-lines></div>
       ${canAddWorker ? `<div class="field" style="margin-top:10px"><span>${esc(t('tasks.newWorker'))}</span><div class="actions" style="display:flex;gap:8px"><input class="input" data-newname maxlength="80" placeholder="${esc(t('tasks.newWorkerName'))}"><button type="button" class="btn quiet" data-addw>${icon('plus')}${esc(t('tasks.addWorker'))}</button></div></div>` : ''}
       <div style="height:10px"></div>
       ${proofHtml(t('tasks.photo.group'), t('tasks.groupHint'))}
       <p class="form-error hidden" role="alert"></p>
       <button class="btn primary block" type="submit">${esc(owner ? t('common.save') : t('record.next'))}</button>
     </form>`
  );
  const slot = proofSlot(sh, 'group');
  const form = $('form', sh);
  const err = $('.form-error', form);
  const showErr = (e) => ((err.textContent = errorText(e)), err.classList.remove('hidden'));
  const draw = () => {
    const done = already(form.elements.date.value);
    $('[data-lines]', sh).innerHTML = workers().map((w) => line(w, done.get(w.id) || 0)).join('') || `<div class="row"><span class="label hint">${esc(t('tasks.noWorkerYet'))}</span></div>`;
    $$('[data-w]', sh).forEach((seg) =>
      $$('button', seg).forEach(
        (b) =>
          (b.onclick = () => {
            $$('button', seg).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
            value.set(seg.dataset.w, Number(b.dataset.v));
          })
      )
    );
  };
  draw();
  form.elements.date.onchange = () => (value.clear(), draw());
  const addBtn = $('[data-addw]', sh);
  if (addBtn)
    addBtn.onclick = async () => {
      const input = $('[data-newname]', sh);
      const name = input.value.trim();
      if (!name) return input.focus();
      if (workers().some((w) => w.name.trim().toLowerCase() === name.toLowerCase())) return showErr({ code: 'worker_exists' });
      const fields = { farm_id: farmId, name, role: 'worker', pay_type: 'daily' };
      const w = { id: uuid(), ...fields };
      await mutate('workers', w.id, fields);
      added.push(w);
      value.set(w.id, 1);
      input.value = '';
      draw();
    };
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    const date = form.elements.date.value;
    const base = { farm_id: farmId, date, task_id: task.id, task: task.title.slice(0, 80), species_id: task.species_id || null, crop_id: task.crop_id || null };
    const rows = [...value].filter(([, v]) => v > 0).map(([worker_id, days]) => ({ ...base, worker_id, days }));
    const problem = !date
      ? { code: 'field_required', field: t('col.date') }
      : date < task.date
        ? { code: 'before_task' }
        : !rows.length
          ? { code: 'nobody' }
          : !slot.held.file
            ? { code: 'group_photo_required' }
            : TABLES.attendance.check(rows[0]);
    if (problem) return showErr(problem);
    const save = async () => {
      const fields = slot.fields();
      for (const r of rows) await mutate('attendance', uuid(), r);
      await addPhotos('work_tasks', task, [slot.held.file], null, fields);
      closeSheet();
      toast(t('staff.saved', { n: rows.length }));
    };
    if (owner) return save();
    const name = (id) => workers().find((w) => w.id === id)?.name || '?';
    openSheet(
      `<h3>${esc(t('record.confirmTitle'))}</h3><p class="hint" style="margin-top:-8px">${esc(t('record.confirmText'))}</p>
       <div class="card rows">${rows.map((r) => `<div class="row"><span class="label">${esc(name(r.worker_id))}</span><span class="value">${esc(dayText(r.days))}</span></div>`).join('')}
         <div class="row"><span class="label">${esc(t('col.date'))}</span><span class="value">${esc(formatDate(date))}</span></div>
         <div class="row"><span class="label">${esc(t('tasks.photo.group'))}</span><span class="value">${esc(t('tasks.photoTaken'))}</span></div></div>
       <button class="btn primary block" style="margin-top:14px" data-ok>${esc(t('record.confirm'))}</button>`,
      (c) => ($('[data-ok]', c).onclick = save)
    );
  };
}

function approveSheet(d, task, st) {
  openSheet(
    `<h3>${esc(t('tasks.approveTitle'))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t('tasks.approveText', { cost: formatMoney(st.cost), n: st.workers.length }))}</p>
     ${st.flags.length ? `<div class="callout">${esc(t('tasks.approveAnyway', { n: st.flags.length }))}</div>` : ''}
     <button class="btn primary block" style="margin-top:14px" data-ok>${icon('check')}${esc(t('tasks.approve'))}</button>
     <button class="btn quiet block" style="margin-top:8px" data-cancel>${esc(t('common.cancel'))}</button>`,
    (sh) => {
      $('[data-cancel]', sh).onclick = () => closeSheet();
      $('[data-ok]', sh).onclick = async () => {
        await mutate('work_tasks', task.id, { review: 'approved' });
        closeSheet();
        toast(t('tasks.approved'));
      };
    }
  );
}

function refuseSheet(d, task) {
  formSheet(
    t('tasks.refuseTitle'),
    `<p class="hint" style="margin-top:-8px">${esc(t('tasks.refuseText'))}</p>${fieldHtml(d, 'work_tasks', 'review_note', null, task.farm_id, { label: t('tasks.refuseReason'), required: true })}`,
    t('tasks.refuse'),
    async (f) => {
      const note = String(f.review_note || '').trim();
      if (note.length < 3) throw Object.assign(new Error('reason'), { code: 'refusal_reason' });
      await mutate('work_tasks', task.id, { review: 'refused', review_note: note });
      closeSheet();
      toast(t('tasks.refused'));
    }
  );
}
