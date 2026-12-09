// The app chrome: header with title, back button and sync badge; bottom tab bar;
// floating "New …" button.
import { $, $$, esc, icon, farmLogo } from './dom.js';
import { openSheet } from './sheet.js';
import { t } from '../i18n.js';
import { relTime, formatDate, FARM_TZ } from '../format.js';
import { syncState, syncNow, onChange, setOfflineSimulation } from '../sync.js';
import { isSimulatedOffline, getClockSkew } from '../api.js';
import { currentUser, isAdmin } from '../auth.js';

// The manager's Finances tab is his cash (the farm's money is the owner's).
export const moneyTab = () => (isAdmin() || currentUser()?.farms?.some((f) => f.role === 'owner') ? 'nav.money' : 'nav.cash');

export function mountShell({ onBack, onFind }) {
  $('#app').innerHTML = `
    <header class="header">
      <button class="icon-btn hidden" id="back" aria-label="${esc(t('nav.back'))}">${icon('back')}</button>
      ${farmLogo() ? `<img class="farm-logo hidden" id="logo" src="${esc(farmLogo())}" alt="">` : ''}
      <h1 id="title"></h1>
      <button class="icon-btn" id="find" aria-label="${esc(t('find.button'))}" title="${esc(t('find.button'))}">${icon('search')}</button>
      <button class="sync" id="sync" aria-label="${esc(t('sync.title'))}"></button>
    </header>
    <div class="clock-warn hidden" id="clock-warn" role="alert"></div>
    <main class="content" id="content"></main>
    <button class="fab hidden" id="fab"></button>
    <nav class="tabbar" id="tabbar">
      <a class="tab" href="#/today" data-tab="today"><span class="pill-bg">${icon('cal')}</span>${esc(t('nav.today'))}</a>
      <a class="tab" href="#/animals" data-tab="animals"><span class="pill-bg">${icon('paw')}</span>${esc(t('nav.animals'))}</a>
      <a class="tab hidden" href="#/crops" data-tab="crops"><span class="pill-bg">${icon('farm')}</span>${esc(t('nav.crops'))}</a>
      <a class="tab" href="#/stock" data-tab="stock"><span class="pill-bg">${icon('box')}</span>${esc(t('nav.stock'))}</a>
      <a class="tab" href="#/money" data-tab="money"><span class="pill-bg">${icon('coins')}</span>${esc(t(moneyTab()))}</a>
      <a class="tab" href="#/me" data-tab="me"><span class="pill-bg">${icon('user')}</span>${esc(t('nav.account'))}</a>
    </nav>`;
  $('#sync').onclick = openSyncSheet;
  $('#back').onclick = onBack;
  $('#find').onclick = onFind;
  renderSync();
}

export function setChrome({ title, back = false, tab = null, fab = null }) {
  $('#title').textContent = title;
  $('#back').classList.toggle('hidden', !back);
  $('#logo')?.classList.toggle('hidden', back); // the logo where there is no Back button
  $('#tabbar').classList.toggle('hidden', !tab);
  $$('.tab').forEach((el) => (el.dataset.tab === tab ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current')));
  const f = $('#fab');
  f.classList.toggle('hidden', !fab);
  if (fab) {
    f.innerHTML = `${icon('plus')}${esc(fab.label)}`;
    f.onclick = fab.onClick;
  }
}

const isSimOffline = isSimulatedOffline;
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
  renderClockWarning();
}

// Every record takes the phone's date. When the phone's clock is more than two hours
// away from the server's, say so on every screen until it is fixed.
const CLOCK_TOLERANCE_MS = 2 * 3600 * 1000;
const dayIn = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: FARM_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
function renderClockWarning() {
  const el = $('#clock-warn');
  if (!el) return;
  const skew = getClockSkew();
  const wrong = Math.abs(skew) > CLOCK_TOLERANCE_MS;
  el.classList.toggle('hidden', !wrong);
  if (wrong) el.textContent = t('clock.wrong', { phone: formatDate(dayIn(Date.now())), real: formatDate(dayIn(Date.now() - skew)) });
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
  <button class="btn primary block" style="margin-top:12px" data-syncnow ${s.syncing || isSimOffline() ? 'disabled' : ''}>${esc(t('sync.now'))}</button>`;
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
