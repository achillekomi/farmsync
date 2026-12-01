import { openDb, getAll } from './db.js';
import { loadSession, currentUser, isAdmin, signIn, setup, checkSetup, signOut, changePassword } from './auth.js';
import { apiGet, apiPost, apiPatch, isOnline } from './api.js';
import {
  startSync, stopSync, syncNow, syncState, onChange, mutate, uuid, pendingRowIds, resumeAfterReauth, setOfflineSimulation,
} from './sync.js';
import { prepareFile, storeBlob, localUrl, downloadFile, cacheStats, clearCache, formatBytes, evictCache } from './files.js';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ICONS = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  chev: '<path d="m9 18 6-6-6-6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/>',
  farm: '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  clip: '<path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  cloudOff: '<path d="m2 2 20 20"/><path d="M5.8 5.8A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 2.1-.5M22 15a4.5 4.5 0 0 0-5.4-5.4A7 7 0 0 0 9.4 5"/>',
  download: '<path d="M12 4v12M6 10l6 6 6-6M5 21h14"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  flag: '<path d="M4 22V4s1-1 4-1 5 2 8 2 4-1 4-1v11s-1 1-4 1-5-2-8-2-4 1-4 1"/>',
  people: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-5-6.7"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
const initials = (name) => (name || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
// Today's date on this phone's clock (not UTC), as YYYY-MM-DD.
const todayStr = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
// Oldest first by when it was written; ties (and anything unsent, seq 0) by arrival order.
const seqOf = (r) => r.seq || Number.MAX_SAFE_INTEGER;
const byCreated = (a, b) => a.created_at - b.created_at || seqOf(a) - seqOf(b);
const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
function rel(ts) {
  if (!ts) return 'Never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'Just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const STATUS = { open: 'To do', doing: 'In progress', done: 'Done' };
const PRIORITY = { low: 'Low', normal: 'Normal', high: 'High' };

let toastTimer;
function toast(msg, onTap) {
  let t = $('#toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  t.textContent = msg;
  t.onclick = onTap || null;
  t.style.cursor = onTap ? 'pointer' : '';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), onTap ? 10000 : 3200);
}

// ---------- bottom sheets ----------
let sheet = null;
function openSheet(html, onMount) {
  closeSheet(true);
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  const sh = document.createElement('div');
  sh.className = 'sheet';
  sh.setAttribute('role', 'dialog');
  sh.setAttribute('aria-modal', 'true');
  sh.innerHTML = `<div class="grab"></div>${html}`;
  document.body.append(bd, sh);
  requestAnimationFrame(() => {
    bd.classList.add('open');
    sh.classList.add('open');
  });
  bd.onclick = () => closeSheet();
  sheet = { bd, sh };
  onMount?.(sh);
  setTimeout(() => sh.querySelector('input:not([type=hidden]):not([type=checkbox]), textarea')?.focus(), 280);
  return sh;
}
function closeSheet(instant) {
  if (!sheet) return;
  const { bd, sh } = sheet;
  sheet = null;
  if (instant) return bd.remove(), sh.remove();
  bd.classList.remove('open');
  sh.classList.remove('open');
  setTimeout(() => (bd.remove(), sh.remove()), 260);
}
addEventListener('keydown', (e) => e.key === 'Escape' && closeSheet());

function formSheet(title, fields, submitLabel, onSubmit, extra = '') {
  return openSheet(
    `<h3>${esc(title)}</h3><form novalidate>${fields}<p class="form-error hidden"></p>
     <button class="btn primary block" type="submit">${esc(submitLabel)}</button>${extra}</form>`,
    (sh) => {
      const form = $('form', sh);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const btn = $('button[type=submit]', form);
        const err = $('.form-error', form);
        btn.disabled = true;
        err.classList.add('hidden');
        try {
          await onSubmit(Object.fromEntries(new FormData(form)), sh);
        } catch (ex) {
          err.textContent = ex.message;
          err.classList.remove('hidden');
        } finally {
          btn.disabled = false;
        }
      };
    }
  );
}

// ---------- data ----------
async function loadAll() {
  const [farms, users, tasks, comments, attachments, pending] = await Promise.all([
    getAll('farms'), getAll('users'), getAll('tasks'), getAll('comments'), getAll('attachments'), pendingRowIds(),
  ]);
  const byId = (list) => new Map(list.map((r) => [r.id, r]));
  return {
    farms: farms.filter((f) => !f.deleted).sort((a, b) => a.name.localeCompare(b.name)),
    farmMap: byId(farms),
    users,
    userMap: byId(users),
    tasks: tasks.filter((t) => !t.deleted),
    comments: comments.filter((c) => !c.deleted),
    attachments: attachments.filter((a) => !a.deleted),
    pending,
  };
}
const userName = (d, id) => (id === currentUser().id ? 'You' : d.userMap.get(id)?.name || 'Someone');
const assignable = (d, farmId) =>
  d.users.filter((u) => u.active && (u.role === 'admin' || u.farm_id === farmId)).sort((a, b) => a.name.localeCompare(b.name));

// ---------- sign-in screens ----------
async function showAuth(message) {
  stopSync();
  let needsSetup = false;
  let needsCode = false;
  if (isOnline()) {
    try {
      ({ needsSetup, needsCode } = await checkSetup());
    } catch {}
  }
  const app = $('#app');
  app.innerHTML = `<div class="auth">
    <div class="mark">${icon('farm')}</div>
    <h2>${needsSetup ? 'Set up FarmSync' : 'Sign in'}</h2>
    <p class="lead">${
      needsSetup
        ? 'Create the first admin account. You can add farms and people after.'
        : 'Works offline once you have signed in on this phone.'
    }</p>
    <form novalidate>
      ${needsSetup ? `<label class="field"><span>Your name</span><input class="input" name="name" autocomplete="name" required></label>` : ''}
      <label class="field"><span>Email</span><input class="input" name="email" type="email" autocomplete="username" inputmode="email" required></label>
      <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="${needsSetup ? 'new-password' : 'current-password'}" required minlength="8"></label>
      ${needsSetup && needsCode ? `<label class="field"><span>Setup code</span><input class="input" name="setup_code" autocomplete="off" required><small class="hint">The SETUP_CODE value configured on the server.</small></label>` : ''}
      <p class="form-error ${message ? '' : 'hidden'}">${esc(message || '')}</p>
      <button class="btn primary block" type="submit">${needsSetup ? 'Create account' : 'Sign in'}</button>
    </form></div>`;
  const form = $('form', app);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const btn = $('button', form);
    const err = $('.form-error', form);
    btn.disabled = true;
    err.classList.add('hidden');
    try {
      if (needsSetup) await setup(f.name.trim(), f.email.trim(), f.password, f.setup_code);
      else {
        const r = await signIn(f.email, f.password);
        if (r.offline) toast('Signed in offline. Changes will sync when you reconnect.');
      }
      startApp();
    } catch (ex) {
      err.textContent = ex.message;
      err.classList.remove('hidden');
      btn.disabled = false;
    }
  };
}

// ---------- app shell ----------
const ui = { filter: 'active', mine: false, farm: null, fromList: false };
let renderId = 0;

function startApp() {
  const admin = isAdmin();
  $('#app').innerHTML = `
    <header class="header">
      <button class="icon-btn hidden" id="back" aria-label="Back">${icon('back')}</button>
      <h1 id="title"></h1>
      <button class="sync" id="sync" aria-label="Sync status"></button>
    </header>
    <main class="content" id="content"></main>
    <button class="fab hidden" id="fab"></button>
    <form class="composer hidden" id="composer">
      <textarea rows="1" name="body" placeholder="Add a comment" aria-label="Comment" maxlength="2000"></textarea>
      <button class="send" type="submit" aria-label="Send comment" disabled>${icon('send')}</button>
    </form>
    <nav class="tabbar" id="tabbar">
      <a class="tab" href="#/tasks" data-tab="tasks"><span class="pill-bg">${icon('list')}</span>Tasks</a>
      <a class="tab" href="#/farms" data-tab="farms"><span class="pill-bg">${icon('farm')}</span>${admin ? 'Farms' : 'My farm'}</a>
      <a class="tab" href="#/me" data-tab="me"><span class="pill-bg">${icon('user')}</span>Account</a>
    </nav>`;
  $('#sync').onclick = openSyncSheet;
  $('#back').onclick = () => (ui.fromList ? history.back() : (location.hash = '#/tasks'));
  $('#content').addEventListener('click', onContentClick);
  setupComposer();
  render(true);
  renderSync();
  startSync();
}

let dataTimer;
onChange((kind) => {
  if (!currentUser() || !$('#content')) return;
  if (kind === 'data') {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => render(false), 120);
  } else if (kind === 'status') {
    renderSync();
    if (location.hash === '#/me') render(false);
    if (syncState().authRequired) openReauth();
  } else if (kind?.rejected) {
    toast(`The server refused a change: ${kind.rejected[0]}`);
  }
});
addEventListener('hashchange', () => currentUser() && $('#content') && render(true));

function renderSync() {
  const el = $('#sync');
  if (!el) return;
  const s = syncState();
  const waiting = s.pending + s.uploads;
  let cls = '', text = 'Synced';
  if (s.authRequired) (cls = 'error'), (text = 'Sign in to sync');
  else if (s.syncing) (cls = waiting ? 'pending busy' : 'busy'), (text = 'Syncing');
  else if (!s.online || (s.error && s.error.startsWith('No connection')))
    (cls = 'offline'), (text = waiting ? `Offline, ${waiting} waiting` : 'Offline');
  else if (s.error) (cls = 'error'), (text = 'Sync failed');
  else if (waiting) (cls = 'pending'), (text = `${waiting} to send`);
  el.className = `sync ${cls}`;
  el.innerHTML = `<span class="dot"></span>${esc(text)}`;
}

function setChrome({ title, back = false, tab = null, fab = null, composer = false }) {
  $('#title').textContent = title;
  $('#back').classList.toggle('hidden', !back);
  $('#tabbar').classList.toggle('hidden', !tab);
  document.querySelectorAll('.tab').forEach((t) => (t.dataset.tab === tab ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current')));
  const f = $('#fab');
  f.classList.toggle('hidden', !fab);
  if (fab) {
    f.innerHTML = `${icon('plus')}${esc(fab.label)}`;
    f.onclick = fab.onClick;
  }
  $('#composer').classList.toggle('hidden', !composer);
  $('#content').classList.toggle('detail', composer);
}

async function render(navigated) {
  const id = ++renderId;
  const hash = location.hash || '#/tasks';
  const d = await loadAll();
  if (id !== renderId) return;
  const content = $('#content');
  const m = hash.match(/^#\/task\/(.+)$/);
  if (m) taskView(d, m[1], content);
  else if (hash === '#/farms') farmsView(d, content);
  else if (hash === '#/me') await meView(d, content, id);
  else tasksView(d, content);
  if (navigated) {
    content.scrollTop = 0;
    content.classList.remove('slide-in');
    if (m) void content.offsetWidth, content.classList.add('slide-in');
  }
  if (m) hydrateTiles(d);
}

// ---------- tasks list ----------
function tasksView(d, content) {
  const me = currentUser();
  const admin = isAdmin();
  const myFarm = d.farmMap.get(me.farm_id);
  setChrome({
    title: admin ? 'Tasks' : myFarm?.name || 'Tasks',
    tab: 'tasks',
    fab: d.farms.length ? { label: 'New task', onClick: () => taskSheet(d) } : null,
  });
  const cCount = new Map(), aCount = new Map();
  d.comments.forEach((c) => cCount.set(c.task_id, (cCount.get(c.task_id) || 0) + 1));
  d.attachments.forEach((a) => aCount.set(a.task_id, (aCount.get(a.task_id) || 0) + 1));

  let list = d.tasks;
  if (ui.farm) list = list.filter((t) => t.farm_id === ui.farm);
  if (ui.filter === 'active') list = list.filter((t) => t.status !== 'done');
  if (ui.filter === 'done') list = list.filter((t) => t.status === 'done');
  if (ui.mine) list = list.filter((t) => t.assigned_to === me.id);
  const rank = { doing: 0, open: 1, done: 2 };
  const prank = { high: 0, normal: 1, low: 2 };
  list.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      prank[a.priority || 'normal'] - prank[b.priority || 'normal'] ||
      (a.due_date || '9999').localeCompare(b.due_date || '9999') ||
      b.created_at - a.created_at
  );

  const chip = (key, label, pressed) => `<button class="chip" data-chip="${key}" aria-pressed="${pressed}">${label}</button>`;
  const chips = `<div class="chips" role="toolbar" aria-label="Filter tasks">
    ${chip('active', 'Active', ui.filter === 'active')}${chip('done', 'Done', ui.filter === 'done')}${chip('all', 'All', ui.filter === 'all')}
    ${chip('mine', 'Assigned to me', ui.mine)}
    ${ui.farm && admin ? `<button class="chip" data-chip="farm" aria-pressed="true">${esc(d.farmMap.get(ui.farm)?.name)} ✕</button>` : ''}</div>`;

  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${admin ? 'Add your first farm' : 'Waiting for your farm'}</strong>${
      admin ? 'Tasks belong to a farm, so start by adding one.' : 'Your farm’s data arrives at the first sync. Connect to the internet once.'
    }${admin ? `<div><button class="btn primary" style="margin-top:20px" data-first-farm>${icon('plus')}Add a farm</button></div>` : ''}</div>`;
    const first = $('[data-first-farm]', content);
    if (first) first.onclick = () => farmSheet();
    return;
  }
  const today = todayStr();
  content.innerHTML =
    chips +
    (list.length
      ? `<div class="list">${list
          .map((t) => {
            const late = t.due_date && t.due_date < today && t.status !== 'done';
            const who = t.assigned_to ? d.userMap.get(t.assigned_to) : null;
            return `<div class="card task ${t.status === 'done' ? 'is-done' : ''}" data-open="${esc(t.id)}" role="link" tabindex="0">
            <button class="check ${t.status}" data-check="${esc(t.id)}" aria-label="Mark ${t.status === 'done' ? 'to do' : 'done'}"><span>${t.status === 'done' ? icon('check') : ''}</span></button>
            <div class="task-body">
              <div class="task-title">${esc(t.title)}</div>
              <div class="meta">
                ${admin && !ui.farm ? `<span>${icon('farm')}${esc(d.farmMap.get(t.farm_id)?.name || '')}</span>` : ''}
                ${t.status === 'doing' ? `<span style="color:var(--sky);font-weight:600">In progress</span>` : ''}
                ${t.priority === 'high' && t.status !== 'done' ? `<span class="high">${icon('flag')}High</span>` : ''}
                ${t.due_date ? `<span class="${late ? 'late' : ''}">${icon('cal')}${late ? 'Late, ' : ''}${fmtDate(t.due_date)}</span>` : ''}
                ${aCount.get(t.id) ? `<span>${icon('clip')}${aCount.get(t.id)}</span>` : ''}
                ${cCount.get(t.id) ? `<span>${icon('chat')}${cCount.get(t.id)}</span>` : ''}
              </div>
            </div>
            ${who ? `<span class="avatar" title="${esc(who.name)}">${esc(initials(who.name))}</span>` : ''}
            ${d.pending.has(t.id) ? '<span class="unsent" title="Not sent yet"></span>' : ''}
          </div>`;
          })
          .join('')}</div>`
      : `<div class="empty">${icon('list')}<strong>${ui.filter === 'done' ? 'Nothing done yet' : 'Nothing to do here'}</strong>${
          ui.filter === 'done' ? 'Finished tasks show up here.' : 'Tap New task to add one.'
        }</div>`);
}

async function onContentClick(e) {
  const chipEl = e.target.closest('[data-chip]');
  if (chipEl) {
    const k = chipEl.dataset.chip;
    if (k === 'mine') ui.mine = !ui.mine;
    else if (k === 'farm') ui.farm = null;
    else ui.filter = k;
    return render(false);
  }
  const check = e.target.closest('[data-check]');
  if (check) {
    const cur = check.classList.contains('done') ? 'done' : 'x';
    return mutate('tasks', check.dataset.check, { status: cur === 'done' ? 'open' : 'done' });
  }
  const open = e.target.closest('[data-open]');
  if (open) {
    ui.fromList = true;
    location.hash = `#/task/${open.dataset.open}`;
    return;
  }
  const farmEl = e.target.closest('[data-farm]');
  if (farmEl) {
    ui.farm = farmEl.dataset.farm;
    ui.filter = 'active';
    location.hash = '#/tasks';
  }
}

// ---------- task sheet (new) ----------
function taskSheet(d) {
  const me = currentUser();
  const admin = isAdmin();
  const farmId = admin ? ui.farm || d.farms[0]?.id : me.farm_id;
  const assignOpts = (fid) =>
    `<option value="">Nobody</option>` + assignable(d, fid).map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
  formSheet(
    'New task',
    `<label class="field"><span>What needs doing?</span><input class="input" name="title" maxlength="200" required></label>
     ${admin ? `<label class="field"><span>Farm</span><select class="input" name="farm_id">${d.farms.map((f) => `<option value="${esc(f.id)}" ${f.id === farmId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>` : ''}
     <label class="field"><span>Notes</span><textarea class="input" name="notes" maxlength="5000"></textarea></label>
     <div style="display:flex;gap:10px">
       <label class="field" style="flex:1"><span>Priority</span><select class="input" name="priority">
         <option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></label>
       <label class="field" style="flex:1"><span>Due</span><input class="input" type="date" name="due_date"></label>
     </div>
     <label class="field"><span>Assign to</span><select class="input" name="assigned_to">${assignOpts(farmId)}</select></label>`,
    'Add task',
    async (f) => {
      if (!f.title.trim()) throw new Error('Give the task a title');
      await mutate('tasks', uuid(), {
        farm_id: admin ? f.farm_id : me.farm_id,
        title: f.title.trim(),
        notes: f.notes.trim() || null,
        status: 'open',
        priority: f.priority,
        due_date: f.due_date || null,
        assigned_to: f.assigned_to || null,
      });
      closeSheet();
      toast('Task added');
    }
  );
  const sel = $('.sheet select[name=farm_id]');
  if (sel) sel.onchange = () => ($('.sheet select[name=assigned_to]').innerHTML = assignOpts(sel.value));
}

// ---------- task detail ----------
let composerTask = null;
function taskView(d, id, content) {
  const t = d.tasks.find((x) => x.id === id);
  if (!t) {
    setChrome({ title: 'Task', back: true });
    content.innerHTML = `<div class="empty">${icon('list')}<strong>This task is gone</strong>It was deleted, or it hasn’t reached this phone yet.</div>`;
    return;
  }
  composerTask = t;
  const farm = d.farmMap.get(t.farm_id);
  setChrome({ title: farm?.name || 'Task', back: true, composer: true });
  const atts = d.attachments.filter((a) => a.task_id === id).sort(byCreated);
  const comments = d.comments.filter((c) => c.task_id === id).sort(byCreated);
  const today = todayStr();
  const late = t.due_date && t.due_date < today && t.status !== 'done';
  const who = t.assigned_to ? d.userMap.get(t.assigned_to) : null;

  content.innerHTML = `
    <button class="detail-title" data-edit="title">${esc(t.title)}</button>
    <div class="segmented" role="group" aria-label="Status">
      ${['open', 'doing', 'done'].map((s) => `<button data-status="${s}" data-v="${s}" aria-pressed="${t.status === s}">${STATUS[s]}</button>`).join('')}
    </div>
    <div class="card rows">
      <button class="row" data-edit="priority"><span class="label">Priority</span><span class="value" style="${t.priority === 'high' ? 'color:var(--danger);font-weight:600' : ''}">${PRIORITY[t.priority || 'normal']}</span>${icon('chev')}</button>
      <button class="row" data-edit="due_date"><span class="label">Due</span><span class="value" style="${late ? 'color:var(--danger);font-weight:600' : ''}">${t.due_date ? (late ? 'Late, ' : '') + fmtDate(t.due_date) : 'No date'}</span>${icon('chev')}</button>
      <button class="row" data-edit="assigned_to"><span class="label">Assigned to</span><span class="value">${who ? esc(who.name) : 'Nobody'}</span>${icon('chev')}</button>
      <button class="row" data-edit="notes"><span class="label">Notes<small class="notes">${t.notes ? esc(t.notes) : 'Add notes'}</small></span>${icon('chev')}</button>
    </div>
    <div class="group-title">Photos and files</div>
    <div class="files">
      ${atts
        .map(
          (a) => `<button class="tile" data-att="${esc(a.id)}" data-img="${a.mime.startsWith('image/') ? 1 : ''}">
            ${a.mime.startsWith('image/') ? icon('camera') : icon('file')}<span class="fname">${esc(a.name)}</span>
            ${!a.uploaded ? '<span class="badge">Not sent</span>' : ''}</button>`
        )
        .join('')}
      <label class="tile add">${icon('camera')}Take photo<input type="file" accept="image/*" capture="environment" class="hidden" data-upload></label>
      <label class="tile add">${icon('clip')}Add file<input type="file" multiple class="hidden" data-upload></label>
    </div>
    <div class="group-title">Comments</div>
    <div class="card" style="padding:0 16px">
      ${
        comments.length
          ? comments
              .map(
                (c) => `<div class="comment"><span class="avatar">${esc(initials(userName(d, c.created_by)))}</span><div style="flex:1;min-width:0">
                <div class="who"><b>${esc(userName(d, c.created_by))}</b> ${rel(c.created_at)}${d.pending.has(c.id) ? ', not sent yet' : ''}</div>
                <p>${esc(c.body)}</p></div></div>`
              )
              .join('')
          : `<p class="hint" style="padding:14px 0;margin:0">No comments yet. Write the first one below.</p>`
      }
    </div>
    ${isAdmin() ? `<button class="btn danger block" style="margin-top:24px" data-delete>Delete task</button>` : ''}
    <p class="hint" style="text-align:center;margin-top:16px">Created by ${esc(userName(d, t.created_by))}, ${rel(t.created_at)}${d.pending.has(t.id) ? '. Changes not sent yet.' : ''}</p>`;

  content.onclick = null;
  content.querySelectorAll('[data-status]').forEach((b) => (b.onclick = () => mutate('tasks', id, { status: b.dataset.status })));
  content.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => editField(d, t, b.dataset.edit)));
  content.querySelectorAll('[data-upload]').forEach((inp) => (inp.onchange = () => addFiles(t, inp)));
  content.querySelectorAll('[data-att]').forEach((b) => (b.onclick = () => openAttachment(d.attachments.find((a) => a.id === b.dataset.att))));
  const delBtn = $('[data-delete]', content);
  if (delBtn)
    delBtn.onclick = () =>
      openSheet(
        `<h3>Delete this task?</h3><p class="hint" style="margin-top:-8px">It disappears from every phone at their next sync.</p>
         <button class="btn danger block" id="confirm-del">Delete task</button>
         <button class="btn quiet block" style="margin-top:8px" id="cancel-del">Keep it</button>`,
        (sh) => {
          $('#cancel-del', sh).onclick = () => closeSheet();
          $('#confirm-del', sh).onclick = async () => {
            await mutate('tasks', id, { deleted: 1 });
            closeSheet();
            toast('Task deleted');
            location.hash = '#/tasks';
          };
        }
      );
}

function editField(d, t, field) {
  const save = async (fields) => {
    await mutate('tasks', t.id, fields);
    closeSheet();
  };
  if (field === 'title')
    formSheet('Rename task', `<label class="field"><span>Title</span><input class="input" name="title" maxlength="200" value="${esc(t.title)}"></label>`, 'Save', (f) => {
      if (!f.title.trim()) throw new Error('Title can’t be empty');
      return save({ title: f.title.trim() });
    });
  if (field === 'notes')
    formSheet('Notes', `<label class="field"><span>Notes</span><textarea class="input" name="notes" rows="6" maxlength="5000">${esc(t.notes || '')}</textarea></label>`, 'Save', (f) =>
      save({ notes: f.notes.trim() || null })
    );
  if (field === 'due_date')
    formSheet(
      'Due date',
      `<label class="field"><span>Date</span><input class="input" type="date" name="due_date" value="${esc(t.due_date || '')}"></label>`,
      'Save',
      (f) => save({ due_date: f.due_date || null }),
      `<button class="btn quiet block" type="button" style="margin-top:8px" id="clear-date">Remove date</button>`
    );
  if (field === 'due_date') $('#clear-date').onclick = () => save({ due_date: null });
  const pick = (title, options, current, key) =>
    openSheet(
      `<h3>${title}</h3><div class="card rows">${options
        .map(([v, label]) => `<button class="row" data-v="${esc(v)}"><span class="label">${esc(label)}</span>${v === (current || '') ? icon('check') : ''}</button>`)
        .join('')}</div>`,
      (sh) => sh.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => save({ [key]: b.dataset.v || null })))
    );
  if (field === 'priority') pick('Priority', Object.entries(PRIORITY).reverse(), t.priority || 'normal', 'priority');
  if (field === 'assigned_to') pick('Assign to', [['', 'Nobody'], ...assignable(d, t.farm_id).map((u) => [u.id, u.name])], t.assigned_to, 'assigned_to');
}

// ---------- attachments ----------
async function addFiles(t, input) {
  const files = [...input.files];
  input.value = '';
  for (const file of files) {
    try {
      const p = await prepareFile(file);
      const id = uuid();
      await storeBlob(id, p.blob, true); // pinned until uploaded
      await mutate('attachments', id, {
        task_id: t.id, farm_id: t.farm_id, name: p.name, mime: p.mime, size: p.blob.size, width: p.width, height: p.height,
      });
      toast(`Saved on this phone (${formatBytes(p.blob.size)}). It uploads at the next sync.`);
    } catch (e) {
      toast(e.message);
    }
  }
  evictCache();
}

async function hydrateTiles(d) {
  for (const tile of document.querySelectorAll('.tile[data-att]')) {
    const att = d.attachments.find((a) => a.id === tile.dataset.att);
    if (!att || !tile.dataset.img) continue;
    let url = await localUrl(att.id);
    // Opening a task is the signal to fetch its photos; other photos stay on the server.
    if (!url && att.uploaded && isOnline()) url = await downloadFile(att).catch(() => null);
    if (!tile.isConnected) return;
    if (url) {
      const img = new Image();
      img.alt = att.name;
      img.src = url;
      tile.prepend(img);
    } else if (!att.uploaded) {
      tile.querySelector('.fname').textContent = 'On another phone, not sent yet';
    } else {
      tile.innerHTML = `${icon('cloudOff')}<span class="fname">Available when online</span>`;
    }
  }
}

async function openAttachment(att) {
  if (!att) return;
  let url = await localUrl(att.id);
  if (!url) {
    if (!att.uploaded) return toast('This file hasn’t been sent from its phone yet');
    if (!isOnline()) return toast('Connect to the internet to open this file');
    toast('Downloading…');
    url = await downloadFile(att).catch((e) => (toast(e.message), null));
    if (!url) return;
  }
  if (att.mime.startsWith('image/')) {
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<img alt="${esc(att.name)}" src="${url}"><button class="icon-btn" aria-label="Close">${icon('x')}</button>`;
    v.onclick = () => v.remove();
    document.body.append(v);
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = att.name;
    a.click();
  }
}

// ---------- comments composer ----------
function setupComposer() {
  const form = $('#composer');
  const ta = $('textarea', form);
  const btn = $('button', form);
  ta.oninput = () => {
    btn.disabled = !ta.value.trim();
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 120) + 'px';
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = ta.value.trim();
    if (!body || !composerTask) return;
    ta.value = '';
    ta.oninput();
    await mutate('comments', uuid(), { task_id: composerTask.id, farm_id: composerTask.farm_id, body });
    requestAnimationFrame(() => ($('#content').scrollTop = $('#content').scrollHeight));
  };
}

// ---------- farms ----------
function farmsView(d, content) {
  const admin = isAdmin();
  const me = currentUser();
  setChrome({ title: admin ? 'Farms' : 'My farm', tab: 'farms', fab: admin ? { label: 'New farm', onClick: () => farmSheet() } : null });
  const farms = admin ? d.farms : d.farms.filter((f) => f.id === me.farm_id);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${admin ? 'No farms yet' : 'Waiting for your farm'}</strong>${
      admin ? 'Add the farms and ranches your teams work on.' : 'It arrives at the first sync.'
    }</div>`;
    return;
  }
  content.innerHTML = `<div class="list">${farms
    .map((f) => {
      const ts = d.tasks.filter((t) => t.farm_id === f.id);
      const open = ts.filter((t) => t.status !== 'done').length;
      const people = d.users.filter((u) => u.farm_id === f.id && u.active).length;
      return `<div class="card" style="display:flex;align-items:center">
        <button class="row" data-farm="${esc(f.id)}" style="flex:1">
          <span class="label"><b style="font-weight:650">${esc(f.name)}</b>
          <small>${f.location ? esc(f.location) + '. ' : ''}${open} open task${open === 1 ? '' : 's'}, ${people} ${people === 1 ? 'person' : 'people'}</small></span>
          ${d.pending.has(f.id) ? '<span class="unsent" style="margin:0"></span>' : ''}${icon('chev')}
        </button>
        ${admin ? `<button class="icon-btn" data-edit-farm="${esc(f.id)}" aria-label="Edit ${esc(f.name)}" style="margin-right:6px">${icon('edit')}</button>` : ''}
      </div>`;
    })
    .join('')}</div>`;
  content.querySelectorAll('[data-edit-farm]').forEach((b) => (b.onclick = () => farmSheet(d.farmMap.get(b.dataset.editFarm), d)));
}

function farmSheet(farm, d) {
  formSheet(
    farm ? 'Edit farm' : 'New farm',
    `<label class="field"><span>Name</span><input class="input" name="name" maxlength="120" value="${esc(farm?.name || '')}"></label>
     <label class="field"><span>Location</span><input class="input" name="location" maxlength="120" value="${esc(farm?.location || '')}" placeholder="Village, region"></label>`,
    farm ? 'Save' : 'Add farm',
    async (f) => {
      if (!f.name.trim()) throw new Error('Give the farm a name');
      await mutate('farms', farm?.id || uuid(), { name: f.name.trim(), location: f.location.trim() || null });
      closeSheet();
      toast(farm ? 'Farm saved' : 'Farm added');
    },
    farm ? `<button class="btn danger block" type="button" style="margin-top:8px" id="del-farm">Delete farm</button>` : ''
  );
  const del = $('#del-farm');
  if (del)
    del.onclick = async () => {
      // The server enforces both rules too; checking here just avoids a refused change.
      if (d.tasks.some((t) => t.farm_id === farm.id)) return toast('Delete this farm’s tasks first');
      if (d.users.some((u) => u.farm_id === farm.id && u.role === 'worker' && u.active)) return toast('Move or turn off this farm’s workers first');
      await mutate('farms', farm.id, { deleted: 1 });
      closeSheet();
      toast('Farm deleted');
    };
}

// ---------- account ----------
function syncSectionHtml() {
  const s = syncState();
  const status = s.authRequired
    ? 'Sign in again to sync'
    : s.syncing
      ? 'Syncing now'
      : !s.online
        ? isSimOffline()
          ? 'Offline (simulated)'
          : 'Offline'
        : s.error || 'Up to date';
  return `<div class="card rows">
    <div class="row"><span class="label">Status</span><span class="value">${esc(status)}</span></div>
    <div class="row"><span class="label">Last sync</span><span class="value">${rel(s.lastSync)}</span></div>
    <div class="row"><span class="label">Changes waiting</span><span class="value">${s.pending}</span></div>
    <div class="row"><span class="label">Files waiting</span><span class="value">${s.uploads}</span></div>
    <button class="row" data-sim><span class="label">Simulate offline<small>Test the app without turning off your data</small></span>
      <span class="switch" role="switch" aria-checked="${isSimOffline()}"></span></button>
  </div>
  <button class="btn primary block" style="margin-top:12px" data-syncnow ${s.syncing || !s.online ? 'disabled' : ''}>Sync now</button>`;
}
const isSimOffline = () => navigator.onLine && !isOnline();
function wireSync(el) {
  $('[data-sim]', el).onclick = () => setOfflineSimulation(!isSimOffline());
  $('[data-syncnow]', el).onclick = () => syncNow();
}

function openSyncSheet() {
  const sh = openSheet(`<h3>Sync</h3><div id="sync-body">${syncSectionHtml()}</div>
    <p class="hint" style="margin-top:12px">Everything you do is saved on this phone first, then sent when there is a connection.</p>`);
  wireSync(sh);
  const off = onChange((k) => {
    if (!sh.isConnected) return off();
    if (k === 'status') {
      $('#sync-body', sh).innerHTML = syncSectionHtml();
      wireSync(sh);
    }
  });
}

async function meView(d, content, id) {
  const me = currentUser();
  const admin = isAdmin();
  setChrome({ title: 'Account', tab: 'me' });
  const [est, cache] = await Promise.all([navigator.storage?.estimate?.().catch(() => null), cacheStats()]);
  if (id !== renderId) return;
  content.innerHTML = `
    <div style="display:flex;gap:14px;align-items:center;margin:8px 0 20px">
      <span class="avatar lg">${esc(initials(me.name))}</span>
      <div><div style="font-size:20px;font-weight:700">${esc(me.name)}</div>
      <div class="hint">${admin ? 'Admin, all farms' : `Field worker, ${esc(d.farmMap.get(me.farm_id)?.name || 'farm not synced yet')}`}</div>
      <div class="hint">${esc(me.email)}</div></div>
    </div>
    <div class="group-title">Sync</div>
    <div id="me-sync">${syncSectionHtml()}</div>
    <div class="group-title">Storage on this phone</div>
    <div class="card rows">
      <div class="row"><span class="label">App data used</span><span class="value">${est ? formatBytes(est.usage || 0) : 'Unknown'}</span></div>
      <div class="row"><span class="label">Unsent files<small>Kept until uploaded</small></span><span class="value">${formatBytes(cache.pendingBytes)}</span></div>
      <div class="row"><span class="label">Downloaded files<small>Cleared automatically above 60 MB</small></span><span class="value">${formatBytes(cache.cachedBytes)}</span></div>
      <button class="row" data-clear><span class="label" style="color:var(--primary);font-weight:600">Clear downloaded files</span></button>
    </div>
    <div class="group-title">Security</div>
    <div class="card rows">
      <button class="row" data-password><span class="label">Change password<small>Needs a connection</small></span>${icon('chev')}</button>
    </div>
    ${
      admin
        ? `<div class="group-title">Team</div><div class="card rows">
           <button class="row" data-team>${icon('people')}<span class="label">People and access<small>Needs a connection</small></span>${icon('chev')}</button></div>`
        : ''
    }
    <button class="btn quiet block" style="margin-top:28px" data-signout>Sign out</button>`;
  wireSync(content);
  $('[data-clear]', content).onclick = async () => {
    await clearCache();
    toast('Downloaded files cleared');
    render(false);
  };
  $('[data-signout]', content).onclick = signOutFlow;
  $('[data-password]', content).onclick = passwordSheet;
  const team = $('[data-team]', content);
  if (team) team.onclick = () => teamSheet(d);
}

// Signing out is refused while this phone holds unsent work. The sheet explains
// what is waiting and offers the one deliberate way out: discard it.
async function signOutFlow() {
  const leave = async (discard) => {
    await signOut({ discard });
    closeSheet(true);
    location.hash = '';
    showAuth();
  };
  try {
    await leave(false);
  } catch (e) {
    if (!e.unsent) return toast(e.message);
    const { changes, files } = e.unsent;
    const what = [changes && `${changes} change${changes > 1 ? 's' : ''}`, files && `${files} file${files > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
    const blocked = syncState().authRequired;
    openSheet(
      `<h3>Unsent work on this phone</h3>
       <p class="hint" style="margin-top:-8px">${esc(what)} ${changes + files > 1 ? 'have' : 'has'} not reached the server yet. Signing out now would lose ${changes + files > 1 ? 'them' : 'it'}.
       ${blocked ? 'This account can’t sync right now. If an admin turned its access off, ask them to turn it back on to send this work.' : 'Connect and sync first to keep it.'}</p>
       ${blocked ? '' : '<button class="btn primary block" id="so-sync">Sync now</button>'}
       <button class="btn danger block" style="margin-top:8px" id="so-discard">Discard unsent work and sign out</button>
       <button class="btn quiet block" style="margin-top:8px" id="so-cancel">Cancel</button>`,
      (sh) => {
        $('#so-cancel', sh).onclick = () => (closeSheet(), syncState().authRequired && setTimeout(openReauth, 300));
        const sync = $('#so-sync', sh);
        if (sync)
          sync.onclick = async () => {
            if (!isOnline()) return toast('No connection. Try again when you have signal.');
            sync.disabled = true;
            await syncNow();
            sync.disabled = false;
            signOutFlow(); // signs out if everything went, otherwise shows what is still waiting
          };
        const discard = $('#so-discard', sh);
        let armed = false;
        discard.onclick = async () => {
          if (!armed) {
            armed = true;
            discard.textContent = `Tap again to delete ${what} for good`;
            return;
          }
          discard.disabled = true;
          await leave(true).catch((ex) => toast(ex.message));
        };
      }
    );
  }
}

function passwordSheet() {
  if (!isOnline()) return toast('Connect to the internet to change your password');
  formSheet(
    'Change password',
    `<input type="text" name="username" autocomplete="username" value="${esc(currentUser().email)}" hidden>
     <label class="field"><span>Current password</span><input class="input" type="password" name="current" autocomplete="current-password"></label>
     <label class="field"><span>New password</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="8"><small class="hint">At least 8 characters. Your other phones will ask you to sign in again.</small></label>`,
    'Change password',
    async (f) => {
      if (f.password.length < 8) throw new Error('Password must be at least 8 characters');
      await changePassword(f.current, f.password);
      closeSheet();
      toast('Password changed');
    }
  );
}

async function teamSheet(d) {
  if (!isOnline()) return toast('Connect to the internet to manage people');
  let users;
  try {
    users = (await apiGet('/api/admin/users')).users;
  } catch (e) {
    return toast(e.message);
  }
  const me = currentUser();
  openSheet(
    `<h3>People and access</h3>
     <div class="card rows">${users
       .map(
         (u) => `<div class="row"><span class="avatar">${esc(initials(u.name))}</span>
         <span class="label">${esc(u.name)}<small>${u.role === 'admin' ? 'Admin' : esc(d.farmMap.get(u.farm_id)?.name || 'Worker')}, ${esc(u.email)}</small></span>
         ${u.id === me.id ? '' : `<button class="icon-btn" data-edit-user="${esc(u.id)}" aria-label="Edit ${esc(u.name)}">${icon('edit')}</button>
         <button class="switch" role="switch" aria-label="Access for ${esc(u.name)}" aria-checked="${!!u.active}" data-user="${esc(u.id)}"></button>`}</div>`
       )
       .join('')}</div>
     <p class="hint">Turning off access signs that person out on every phone at their next connection.</p>
     <button class="btn primary block" id="add-person">Add a person</button>`,
    (sh) => {
      sh.querySelectorAll('[data-user]').forEach(
        (b) =>
          (b.onclick = async () => {
            const on = b.getAttribute('aria-checked') !== 'true';
            try {
              await apiPatch(`/api/admin/users/${b.dataset.user}`, { active: on });
              b.setAttribute('aria-checked', on);
              toast(on ? 'Access turned on' : 'Access turned off');
            } catch (e) {
              toast(e.message);
            }
          })
      );
      sh.querySelectorAll('[data-edit-user]').forEach((b) => (b.onclick = () => editPersonSheet(d, users.find((u) => u.id === b.dataset.editUser))));
      $('#add-person', sh).onclick = () => personSheet(d);
    }
  );
}

function personSheet(d) {
  const synced = d.farms.filter((f) => !d.pending.has(f.id));
  formSheet(
    'Add a person',
    `<label class="field"><span>Name</span><input class="input" name="name" maxlength="80"></label>
     <label class="field"><span>Email</span><input class="input" name="email" type="email" inputmode="email" autocomplete="off"></label>
     <label class="field"><span>Temporary password</span><input class="input" name="password" type="text" autocomplete="off" minlength="8"><small class="hint">At least 8 characters. Share it with them in person.</small></label>
     <label class="field"><span>Role</span><select class="input" name="role"><option value="worker">Field worker</option><option value="admin">Admin</option></select></label>
     <label class="field" id="farm-field"><span>Farm</span><select class="input" name="farm_id">${synced
       .map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`)
       .join('')}</select></label>`,
    'Add person',
    async (f) => {
      await apiPost('/api/admin/users', f);
      closeSheet();
      toast(`${f.name} can now sign in`);
      syncNow();
    }
  );
  const role = $('.sheet select[name=role]');
  role.onchange = () => $('#farm-field').classList.toggle('hidden', role.value === 'admin');
}

function editPersonSheet(d, u) {
  const worker = u.role === 'worker';
  const synced = d.farms.filter((f) => !d.pending.has(f.id));
  formSheet(
    u.name,
    `<label class="field"><span>New password</span><input class="input" name="password" type="text" autocomplete="off" minlength="8"><small class="hint">Leave empty to keep the current one. Setting one signs them out everywhere; share it in person.</small></label>
     ${
       worker
         ? `<label class="field"><span>Farm</span><select class="input" name="farm_id">${synced
             .map((f) => `<option value="${esc(f.id)}" ${f.id === u.farm_id ? 'selected' : ''}>${esc(f.name)}</option>`)
             .join('')}</select><small class="hint">Ask them to sync before you move them: work they haven’t sent for the old farm will be refused.</small></label>`
         : ''
     }`,
    'Save',
    async (f) => {
      const body = {};
      if (f.password) {
        if (f.password.length < 8) throw new Error('Password must be at least 8 characters');
        body.password = f.password;
      }
      if (worker && f.farm_id && f.farm_id !== u.farm_id) body.farm_id = f.farm_id;
      if (!Object.keys(body).length) return closeSheet();
      await apiPatch(`/api/admin/users/${u.id}`, body);
      closeSheet();
      toast(`${u.name} updated`);
      syncNow();
    }
  );
}

// ---------- session expiry ----------
let reauthOpen = false;
function openReauth() {
  if (reauthOpen || $('#so-discard')) return; // don't replace the sign-out sheet
  reauthOpen = true;
  const me = currentUser();
  const sh = formSheet(
    'Sign in to keep syncing',
    `<p class="hint" style="margin-top:-8px">Your session ended. Your changes are safe on this phone and will be sent once you sign in.</p>
     <input type="text" name="username" autocomplete="username" value="${esc(me.email)}" hidden>
     <label class="field"><span>Password for ${esc(me.email)}</span><input class="input" type="password" name="password" autocomplete="current-password"></label>`,
    'Sign in',
    async (f) => {
      const r = await signIn(me.email, f.password);
      if (r.offline) throw new Error('No connection. Try again when you have signal.');
      reauthOpen = false;
      closeSheet();
      resumeAfterReauth();
      toast('Signed in. Syncing.');
    },
    // The way out when signing in is impossible (e.g. access was turned off).
    `<button class="btn quiet block" type="button" style="margin-top:8px" id="reauth-out">Sign out instead</button>`
  );
  $('#reauth-out', sh).onclick = signOutFlow;
  const mo = new MutationObserver(() => {
    if (!sh.isConnected) (reauthOpen = false), mo.disconnect();
  });
  mo.observe(document.body, { childList: true });
}

// ---------- service worker ----------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller)
          toast('A new version is ready. Tap to update.', () => nw.postMessage('skipWaiting'));
      });
    });
  });
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller; // first install: no reload
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) (reloading = true), location.reload();
  });
}

// ---------- boot ----------
(async function boot() {
  registerSW();
  navigator.storage?.persist?.().catch(() => {});
  await openDb();
  if (await loadSession()) startApp();
  else showAuth();
})();
