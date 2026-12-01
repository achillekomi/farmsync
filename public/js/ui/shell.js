// The app chrome: header with title, back button and sync badge; bottom tab bar;
// floating "New …" button; and the persistent comment composer (outside the
// re-rendered content, so typing survives background syncs).
import { $, $$, esc, icon } from './dom.js';
import { openSheet } from './sheet.js';
import { t } from '../i18n.js';
import { relTime } from '../format.js';
import { syncState, syncNow, onChange, setOfflineSimulation } from '../sync.js';
import { isOnline } from '../api.js';

export function mountShell({ onBack, onComposerSubmit }) {
  $('#app').innerHTML = `
    <header class="header">
      <button class="icon-btn hidden" id="back" aria-label="${esc(t('nav.back'))}">${icon('back')}</button>
      <h1 id="title"></h1>
      <button class="sync" id="sync" aria-label="${esc(t('sync.title'))}"></button>
    </header>
    <main class="content" id="content"></main>
    <button class="fab hidden" id="fab"></button>
    <form class="composer hidden" id="composer">
      <textarea rows="1" name="body" placeholder="${esc(t('task.commentPlaceholder'))}" aria-label="${esc(t('task.comment'))}" maxlength="2000"></textarea>
      <button class="send" type="submit" aria-label="${esc(t('task.sendComment'))}" disabled>${icon('send')}</button>
    </form>
    <nav class="tabbar" id="tabbar">
      <a class="tab" href="#/tasks" data-tab="tasks"><span class="pill-bg">${icon('list')}</span>${esc(t('nav.tasks'))}</a>
      <a class="tab" href="#/farms" data-tab="farms"><span class="pill-bg">${icon('farm')}</span>${esc(t('nav.farms'))}</a>
      <a class="tab" href="#/me" data-tab="me"><span class="pill-bg">${icon('user')}</span>${esc(t('nav.account'))}</a>
    </nav>`;
  $('#sync').onclick = openSyncSheet;
  $('#back').onclick = onBack;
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
    if (!body) return;
    ta.value = '';
    ta.oninput();
    await onComposerSubmit(body);
  };
  renderSync();
}

export function setChrome({ title, back = false, tab = null, fab = null, composer = false }) {
  $('#title').textContent = title;
  $('#back').classList.toggle('hidden', !back);
  $('#tabbar').classList.toggle('hidden', !tab);
  $$('.tab').forEach((el) => (el.dataset.tab === tab ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current')));
  const f = $('#fab');
  f.classList.toggle('hidden', !fab);
  if (fab) {
    f.innerHTML = `${icon('plus')}${esc(fab.label)}`;
    f.onclick = fab.onClick;
  }
  $('#composer').classList.toggle('hidden', !composer);
  $('#content').classList.toggle('detail', composer);
}

const isSimOffline = () => navigator.onLine && !isOnline();
const offlineError = (s) => s.error?.code === 'offline';

// The header badge: the app's most visible status.
export function renderSync() {
  const el = $('#sync');
  if (!el) return;
  const s = syncState();
  const waiting = s.pending + s.uploads;
  let cls = '';
  let text = t('sync.synced');
  if (s.authRequired) (cls = 'error'), (text = t('sync.signIn'));
  else if (s.syncing) (cls = waiting ? 'pending busy' : 'busy'), (text = t('sync.syncing'));
  else if (!s.online || offlineError(s)) (cls = 'offline'), (text = waiting ? t('sync.offlineWaiting', { n: waiting }) : t('sync.offline'));
  else if (s.error) (cls = 'error'), (text = t('sync.failed'));
  else if (waiting) (cls = 'pending'), (text = t('sync.toSend', { n: waiting }));
  el.className = `sync ${cls}`;
  el.dataset.waiting = waiting;
  el.innerHTML = `<span class="dot"></span>${esc(text)}`;
}

export function syncSectionHtml() {
  const s = syncState();
  const status = s.authRequired
    ? t('sync.signIn')
    : s.syncing
      ? t('sync.syncingNow')
      : !s.online
        ? isSimOffline()
          ? t('sync.offlineSimulated')
          : t('sync.offline')
        : s.error
          ? t(`err.${s.error.code}`, s.error, s.error.message)
          : t('sync.upToDate');
  return `<div class="card rows">
    <div class="row"><span class="label">${esc(t('sync.status'))}</span><span class="value">${esc(status)}</span></div>
    <div class="row"><span class="label">${esc(t('sync.last'))}</span><span class="value">${esc(relTime(s.lastSync))}</span></div>
    <div class="row"><span class="label">${esc(t('sync.changesWaiting'))}</span><span class="value" data-pending>${s.pending}</span></div>
    <div class="row"><span class="label">${esc(t('sync.filesWaiting'))}</span><span class="value" data-uploads>${s.uploads}</span></div>
    <button class="row" data-sim><span class="label">${esc(t('sync.simulate'))}<small>${esc(t('sync.simulateHint'))}</small></span>
      <span class="switch" role="switch" aria-checked="${isSimOffline()}"></span></button>
  </div>
  <button class="btn primary block" style="margin-top:12px" data-syncnow ${s.syncing || !s.online ? 'disabled' : ''}>${esc(t('sync.now'))}</button>`;
}

export function wireSync(el) {
  $('[data-sim]', el).onclick = () => setOfflineSimulation(!isSimOffline());
  $('[data-syncnow]', el).onclick = () => syncNow();
}

export function openSyncSheet() {
  const sh = openSheet(`<h3>${esc(t('sync.title'))}</h3><div id="sync-body">${syncSectionHtml()}</div>
    <p class="hint" style="margin-top:12px">${esc(t('sync.explain'))}</p>`);
  wireSync(sh);
  const off = onChange((k) => {
    if (!sh.isConnected) return off();
    if (k === 'status') {
      $('#sync-body', sh).innerHTML = syncSectionHtml();
      wireSync(sh);
    }
  });
}
