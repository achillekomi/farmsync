// Staff: who worked today (a day or a half day, on which activity), what each worker is
// owed, and the pay. Workers are not app users: the owner lists them in the settings,
// the manager records their days and pays them. Reached from "Today".
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, closeSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, TABLES } from '../../shared/tables.js';
import { workerState, attendanceOn } from '../../shared/fieldwork.js';
import { rollCallDay, facePhoto, hasFace } from '../../shared/worktasks.js';
import { addPhotos, hydrateTiles, openAttachment, proofHtml } from '../ui/photos.js';
import { mapUrl } from '../ui/gps.js';
import { proofSlot, placeText } from './tasks.js';
import { OUTSIDE_CASH } from '../../shared/money.js';
import { newRecord, livestockOn, activityHint } from '../ui/record.js';
import { fieldHtml, rowName } from '../ui/fields.js';
import { recordDetail } from './detail.js';
import { ui } from './animals.js';

const isOwner = (farmId) => can('owner_expenses', roleOn(farmId), 'read');
const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
const workersOf = (d, farmId) => d.rows.workers.filter((w) => w.farm_id === farmId).sort((a, b) => a.name.localeCompare(b.name));
// The manager's phone has no fixed charges: a monthly worker's "left to pay" is the owner's.
const showLeft = (w, farmId) => isOwner(farmId) || w.pay_type === 'daily';
const dayText = (n) => (n === 0.5 ? t('staff.half') : t('staff.full'));

export function startAttendance(d) {
  const list = d.farms.filter((f) => can('attendance', roleOn(f.id), 'create') && workersOf(d, f.id).length);
  const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
  if (chosen) return attendanceSheet(d, chosen.id);
  if (!list.length) return toast(t('staff.noWorkers'));
  pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, (id) => attendanceSheet(d, id));
}

export function staffView(d, content) {
  const farms = shownFarms(d).filter((f) => can('attendance', roleOn(f.id), 'read'));
  setChrome({ title: t('staff.title'), back: true, fab: farms.some((f) => can('attendance', roleOn(f.id), 'create')) ? { label: t('staff.rollCall'), onClick: () => startAttendance(d) } : null });
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const workers = workersOf(d, farm.id);
      const todayRows = attendanceOn(d, farm.id, day);
      const canPay = can('payments', roleOn(farm.id), 'create');
      const rows = workers.map((w) => {
        const st = workerState(d, w, day);
        const here = todayRows.filter((a) => a.worker_id === w.id).reduce((n, a) => n + a.days, 0);
        return `<a class="card item" href="#/worker/${esc(w.id)}"><div class="item-body"><div class="item-title">${esc(w.name)} <small class="sub">${esc(t(`enum.${w.role}`))}</small></div>
          <div class="meta"><span>${esc(here ? t('staff.todayDays', { d: dayText(here) }) : t('staff.notToday'))}</span>${showLeft(w, farm.id) ? `<span class="${st.left > 0 ? 'late' : ''}">${esc(t('staff.left', { n: formatMoney(st.left) }))}</span>` : ''}</div></div>${icon('chev')}</a>`;
      });
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <div class="stat"><div class="card"><b data-present>${esc(formatNumber(todayRows.reduce((n, a) => n + a.days, 0)))}</b><small>${esc(t('staff.daysToday'))}</small></div></div>
        ${can('attendance', roleOn(farm.id), 'create') && workers.length ? `<button class="btn primary block big" data-roll="${esc(farm.id)}">${icon('check')}${esc(t('staff.rollCall'))}</button>` : ''}
        ${canPay && workers.length ? `<button class="btn quiet block" style="margin-top:8px" data-pay="${esc(farm.id)}">${esc(t('staff.pay'))}</button>` : ''}
        ${can('work_tasks', roleOn(farm.id), 'read') ? `<a class="btn quiet block" style="margin-top:8px" href="#/tasks">${icon('list')}${esc(t('tasks.title'))}</a>` : ''}
        <div class="group-title">${esc(t('staff.workers'))}</div>
        ${workers.length ? `<div class="list">${rows.join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('staff.noWorkersText'))}</p>`}`;
    })
    .join('');
  content.onclick = null;
  $$('[data-roll]', content).forEach((b) => (b.onclick = () => attendanceSheet(d, b.dataset.roll)));
  $$('[data-pay]', content).forEach((b) => (b.onclick = () => paymentSheet(d, b.dataset.pay)));
}

export function workerView(d, id, content) {
  const w = d.byId.workers.get(id);
  setChrome({ title: w?.name || t('staff.title'), back: true });
  if (!w) return (content.innerHTML = `<div class="empty">${icon('people')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`);
  const day = today();
  const st = workerState(d, w, day);
  const month = d.rows.attendance.filter((a) => a.worker_id === id && a.date.slice(0, 7) === day.slice(0, 7)).reduce((n, a) => n + a.days, 0);
  const days = d.rows.attendance.filter((a) => a.worker_id === id).sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at);
  const pays = d.rows.payments.filter((p) => p.worker_id === id).sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at);
  const activity = (a) => (a.species_id ? rowName(d, 'species', d.byId.species.get(a.species_id)) : a.crop_id ? rowName(d, 'crops', d.byId.crops.get(a.crop_id)) : '');
  const face = facePhoto(d, id);
  const canFace = can('attachments', roleOn(w.farm_id), 'create');
  content.innerHTML = `
    <div class="face-row">${face ? `<button class="tile face" data-att="${esc(face.id)}" data-img="1">${icon('camera')}<span class="fname">${esc(t('staff.face'))}</span>${!face.uploaded ? `<span class="badge">${esc(t('common.notSentBadge'))}</span>` : ''}</button>` : ''}
      ${canFace ? `<label class="btn quiet small">${icon('camera')}${esc(t(face ? 'staff.faceRetake' : 'staff.faceTake'))}<input type="file" accept="image/*" capture="user" class="hidden" data-face></label>` : ''}</div>
    ${!face ? `<p class="hint" style="margin:4px 4px 8px">${esc(t('staff.faceHint'))}</p>` : ''}
    <div class="detail-title">${esc(w.name)}<small class="sub">${esc([t(`enum.${w.role}`), t(`enum.${w.pay_type}`), w.daily_rate ? t('staff.rate', { n: formatMoney(w.daily_rate) }) : ''].filter(Boolean).join(' · '))}</small></div>
    <div class="stat"><div class="card"><b>${esc(formatNumber(month))}</b><small>${esc(t('staff.daysThisMonth'))}</small></div>
      ${showLeft(w, w.farm_id) ? `<div class="card"><b data-left class="${st.left > 0 ? 'neg' : ''}">${esc(formatMoney(st.left))}</b><small>${esc(t('staff.leftToPay'))}</small></div>` : ''}</div>
    ${showLeft(w, w.farm_id) ? `<p class="hint" style="margin:-6px 4px 0">${esc(t('staff.leftExplain', { due: formatMoney(st.due), paid: formatMoney(st.paid) }))}</p>` : ''}
    ${st.waiting ? `<p class="hint" style="margin:6px 4px 0">${esc(t('staff.waitingTasks', { n: formatNumber(st.waiting) }))}</p>` : ''}
    ${can('payments', roleOn(w.farm_id), 'create') ? `<button class="btn primary block big" style="margin-top:16px" data-pay>${esc(t('staff.pay'))}</button>` : ''}
    <div class="group-title">${esc(t('staff.payments'))}</div>
    ${pays.length ? `<div class="card rows">${pays.map((p) => `<button class="row" data-p="${esc(p.id)}"><span class="label">${esc(formatDate(p.date))}${p.advance ? `<small>${esc(t('staff.advance'))}</small>` : ''}</span><span class="value">${esc(formatMoney(p.amount))}</span>${d.pending.has(p.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('staff.noPayment'))}</p>`}
    <div class="group-title">${esc(t('staff.days'))}</div>
    ${days.length ? `<div class="card rows">${days.slice(0, 40).map((a) => `<button class="row" data-a="${esc(a.id)}"><span class="label">${esc(formatDate(a.date))}<small>${esc([a.task, activity(a)].filter(Boolean).join(' · '))}</small></span><span class="value">${esc(dayText(a.days))}</span>${d.pending.has(a.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('staff.noDays'))}</p>`}`;
  content.onclick = null;
  const faceBtn = $('[data-att]', content);
  if (faceBtn) faceBtn.onclick = () => openAttachment(face, 'workers', w);
  hydrateTiles(d, content);
  const faceInput = $('[data-face]', content);
  if (faceInput) faceInput.onchange = () => faceInput.files[0] && addPhotos('workers', w, [faceInput.files[0]], faceInput, { kind: 'face', captured_at: Date.now(), taken_at: faceInput.files[0].lastModified || null });
  const pay = $('[data-pay]', content);
  if (pay) pay.onclick = () => paymentSheet(d, w.farm_id, { worker_id: id, amount: showLeft(w, w.farm_id) && st.left > 0 ? st.left : null });
  $$('[data-p]', content).forEach((b) => (b.onclick = () => {
    const p = d.byId.payments.get(b.dataset.p);
    recordDetail(d, 'payments', p, { title: t('staff.paymentOf', { name: w.name, date: formatDate(p.date) }) });
  }));
  $$('[data-a]', content).forEach((b) => (b.onclick = () => {
    const a = d.byId.attendance.get(b.dataset.a);
    recordDetail(d, 'attendance', a, { title: t('staff.dayOf', { name: w.name, date: formatDate(a.date) }) });
  }));
}

// ---------- forms ----------

// The roll call: every worker of the farm with "Absent / ½ day / Day", one task and one
// activity for all (each can be changed later by the owner). Workers already recorded
// on that date are shown as done.
export function attendanceSheet(d, farmId) {
  const day = today();
  const workers = workersOf(d, farmId);
  const owner = can('attendance', roleOn(farmId), 'update');
  const already = (date) => new Map(attendanceOn(d, farmId, date).reduce((m, a) => m.set(a.worker_id, (m.get(a.worker_id) || 0) + a.days), new Map()));
  const line = (w, done) =>
    `<div class="row roll"><span class="label">${esc(w.name)}<small>${esc(t(`enum.${w.role}`))}</small></span>
      ${done ? `<span class="status done">${esc(dayText(done))}</span>` : `<div class="segmented small" data-w="${esc(w.id)}">${[[0, t('staff.absent')], [0.5, t('staff.halfShort')], [1, t('staff.fullShort')]].map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${v === 0}">${esc(l)}</button>`).join('')}</div>`}</div>`;
  const sh = openSheet(
    `<h3>${esc(t('staff.rollCall'))}</h3>
     <form novalidate>
       <label class="field"><span>${esc(t('col.date'))}</span><input class="input" type="date" name="date" max="${esc(day)}" value="${esc(day)}"></label>
       <div class="card rows" data-lines>${workers.map((w) => line(w, already(day).get(w.id))).join('')}</div>
       <div style="height:14px"></div>
       ${fieldHtml(d, 'attendance', 'task', null, farmId, { hint: t('staff.taskHint') })}
       ${livestockOn(d, farmId) ? fieldHtml(d, 'attendance', 'species_id', null, farmId, { label: t('money.activitySpecies') }) : ''}
       ${fieldHtml(d, 'attendance', 'crop_id', null, farmId, { label: t('money.activityCrop'), hint: activityHint(d, farmId) })}
       ${proofHtml(t('staff.groupPhoto'), t(owner ? 'staff.groupHintOwner' : 'staff.groupHint'))}
       <p class="form-error hidden" role="alert"></p>
       <button class="btn primary block" type="submit">${esc(owner ? t('common.save') : t('record.next'))}</button>
     </form>`
  );
  const form = $('form', sh);
  const err = $('.form-error', form);
  const value = new Map();
  const slot = proofSlot(sh, 'group');
  const wire = () => {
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
  wire();
  form.elements.date.onchange = () => {
    const done = already(form.elements.date.value);
    $('[data-lines]', sh).innerHTML = workers.map((w) => line(w, done.get(w.id))).join('');
    value.clear();
    wire();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    err.classList.add('hidden');
    const f = Object.fromEntries(new FormData(form));
    const base = { farm_id: farmId, date: f.date, task: f.task.trim() || null, species_id: f.species_id || null, crop_id: f.crop_id || null };
    const rows = [...value].filter(([, v]) => v > 0).map(([worker_id, days]) => ({ ...base, worker_id, days }));
    // The manager proves the roll call with a photo of the group; the owner may add one.
    const problem = !f.date
      ? { code: 'field_required', field: t('col.date') }
      : !rows.length
        ? { code: 'nobody' }
        : !owner && !slot.held.file
          ? { code: 'group_photo_required' }
          : TABLES.attendance.check(rows[0]);
    if (problem) {
      err.textContent = errorText(problem);
      return err.classList.remove('hidden');
    }
    const save = async () => {
      const fields = slot.held.file ? slot.fields() : null;
      for (const r of rows) await mutate('attendance', uuid(), r);
      if (fields) {
        const call = { id: uuid(), farm_id: farmId };
        await mutate('roll_calls', call.id, { farm_id: farmId, date: f.date });
        await addPhotos('roll_calls', call, [slot.held.file], null, fields);
      } else slot.at.stop();
      closeSheet();
      toast(t('staff.saved', { n: rows.length }));
    };
    if (owner) return save();
    openSheet(
      `<h3>${esc(t('record.confirmTitle'))}</h3><p class="hint" style="margin-top:-8px">${esc(t('record.confirmText'))}</p>
       <div class="card rows">${rows.map((r) => `<div class="row"><span class="label">${esc(d.byId.workers.get(r.worker_id).name)}</span><span class="value">${esc(dayText(r.days))}</span></div>`).join('')}
         <div class="row"><span class="label">${esc(t('col.date'))}</span><span class="value">${esc(formatDate(f.date))}</span></div>
         <div class="row"><span class="label">${esc(t('staff.groupPhoto'))}</span><span class="value">${esc(t('tasks.photoTaken'))}</span></div></div>
       <button class="btn primary block" style="margin-top:14px" data-ok>${esc(t('record.confirm'))}</button>
       <button class="btn quiet block" style="margin-top:8px" data-back>${esc(t('record.fix'))}</button>`,
      (c) => {
        $('[data-ok]', c).onclick = save;
        $('[data-back]', c).onclick = () => attendanceSheet(d, farmId);
      }
    );
  };
}

// `fixed`: columns set by the screen (the task a payment is for).
export function paymentSheet(d, farmId, values = {}, fixed = {}) {
  const cash = d.rows.money_accounts.filter((a) => a.farm_id === farmId && a.kind === 'cash')[0]?.id || null;
  const owner = isOwner(farmId);
  newRecord(d, {
    table: 'payments',
    farmId,
    title: t('staff.pay'),
    fields: [
      ['date', { value: today() }],
      ['worker_id'],
      ['amount'],
      ['account_id', { value: cash, filter: (a) => (owner ? a.kind !== 'supplier_debt' : !OUTSIDE_CASH.includes(a.kind)) }],
      ['advance', { value: 0 }],
      ['note'],
    ],
    values,
    fixed,
    saved: t('staff.paySaved'),
  });
}

// ---------- the owner's control of the presence ----------

// One day of the roll call, for the owner: the group photos (where and when they were
// taken, how many people the server counted) next to the workers marked present.
export function rollDaySheet(d, farmId, date) {
  const farm = d.farmMap?.get(farmId) || d.farms.find((f) => f.id === farmId);
  const r = rollCallDay(d, farmId, date);
  const names = r.marked.map((id) => d.byId.workers.get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  const photoOf = (id) => r.photos.find((a) => a.id === id);
  const sh = openSheet(
    `<h3>${esc(t('staff.rollOf', { date: formatDate(date) }))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(r.counted === null ? t('staff.markedOnly', { n: r.marked.length }) : t('staff.countedVsMarked', { n: r.counted, marked: r.marked.length }))}</p>
     ${r.flags.length ? `<div class="callout bad">${r.flags.map((f) => esc(staffFlagText(f))).join('<br>')}</div>` : ''}
     ${r.photos.length ? `<div class="files" style="margin-top:10px">${r.photos.map((a) => `<button class="tile" data-att="${esc(a.id)}" data-img="1">${icon('camera')}<span class="fname">${esc(t('staff.groupPhoto'))}</span>${!a.uploaded ? `<span class="badge">${esc(t('common.notSentBadge'))}</span>` : ''}</button>`).join('')}</div>
       <div class="card rows" style="margin-top:8px">${r.photos.map((a) => `<div class="row"><span class="label"><small>${esc([placeText(d, a, farm), a.read_people != null ? t('staff.peopleSeen', { n: a.read_people }) : ''].filter(Boolean).join(' · '))}</small></span>${a.gps_lat != null ? `<a class="btn quiet small" href="${esc(mapUrl(a.gps_lat, a.gps_lng))}" target="_blank" rel="noopener">${icon('pin')}${esc(t('tasks.map'))}</a>` : ''}</div>`).join('')}</div>` : ''}
     <div class="group-title">${esc(t('staff.markedPresent', { n: names.length }))}</div>
     <div class="card rows">${names.map((w) => `<a class="row" href="#/worker/${esc(w.id)}"><span class="label">${esc(w.name)}${hasFace(d, w.id) ? '' : `<small class="late">${esc(t('staff.noFace'))}</small>`}</span>${icon('chev')}</a>`).join('')}</div>`
  );
  $$('[data-att]', sh).forEach((b) => {
    const att = photoOf(b.dataset.att);
    b.onclick = () => openAttachment(att, 'roll_calls', { id: att.parent_id, farm_id: farmId });
  });
  $$('a.row', sh).forEach((a) => a.addEventListener('click', () => closeSheet()));
  hydrateTiles(d, sh);
}

// One alert about the presence, in plain words (shared/worktasks.js staffChecks).
export function staffFlagText(f) {
  switch (f.code) {
    case 'worker_no_face':
      return t('staff.flag.worker_no_face', { name: f.worker?.name || '?' });
    case 'call_not_there':
      return t('staff.flag.call_not_there', { name: f.worker?.name || '?', date: formatDate(f.check.day) });
    case 'roll_photo_other_day':
      return t('staff.flag.roll_photo_other_day', { date: formatDate(f.day) });
    default:
      return t(`staff.flag.${f.code}`, { n: f.n, marked: f.marked, m: formatNumber(f.m ?? 0, 0), minutes: f.minutes });
  }
}

// Only digits and a leading plus, for a tel: link.
const telOf = (phone) => phone.split('').filter((c, i) => (c >= '0' && c <= '9') || (c === '+' && i === 0)).join('');

// The owner's surprise call: did this worker work on that day?
export function callSheet(d, farmId, pick) {
  const w = pick.worker;
  const phone = String(w.phone || '').trim();
  openSheet(
    `<h3>${esc(t('calls.title', { name: w.name }))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t('calls.ask', { date: formatDate(pick.day) }))}</p>
     <a class="btn primary block big" href="tel:${esc(telOf(phone))}">${esc(t('calls.call', { phone }))}</a>
     <div class="group-title">${esc(t('calls.answer'))}</div>
     <div class="actions">
       <button class="btn quiet block" data-r="confirmed">${icon('check')}${esc(t('enum.confirmed'))}</button>
       <button class="btn danger block" data-r="not_there">${esc(t('enum.not_there'))}</button>
       <button class="btn quiet block" data-r="no_answer">${esc(t('enum.no_answer'))}</button>
     </div>`,
    (sh) =>
      $$('[data-r]', sh).forEach(
        (b) =>
          (b.onclick = async () => {
            await mutate('worker_checks', uuid(), { farm_id: farmId, date: today(), worker_id: w.id, day: pick.day, result: b.dataset.r });
            closeSheet();
            toast(t('calls.saved'));
          })
      )
  );
}
