// Boot, routing and the glue between sync events and screens.
import { openDb, getMeta, setMeta } from './db.js';
import { loadSession, currentUser } from './auth.js';
import { startSync, onChange, syncState } from './sync.js';
import { $ } from './ui/dom.js';
import { toast } from './ui/toast.js';
import { mountShell, renderSync } from './ui/shell.js';
import { t, applyLanguage, pickLang } from './i18n.js';
import { loadAll } from './data.js';
import { showAuth, openReauth } from './views/auth.js';
import { animalsView, ui } from './views/animals.js';
import { herdView } from './views/herd.js';
import { breedingView } from './views/breeding.js';
import { broodsView, broodView } from './views/broods.js';
import { sitesView } from './views/sites.js';
import { cropFarms } from './views/crops.js';
import { setFarmCountry } from './format.js';
import { vetView } from './views/vet.js';
import { healthView } from './views/health.js';
import { registerView } from './views/registers.js';
import { todayView } from './views/today.js';
import { stockView, itemView } from './views/stock.js';
import { controlView } from './views/control.js';
import { moneyView, customerView, chargesView } from './views/money.js';
import { cropsView, cycleView } from './views/crops.js';
import { waterView } from './views/water.js';
import { boardView } from './views/board.js';
import { labelsView, openCode } from './views/labels.js';
import { receiptView } from './views/receipt.js';
import { staffView, workerView } from './views/staff.js';
import { tasksView, taskView } from './views/tasks.js';
import { machinesView, machineView } from './views/machines.js';
import { farmsView } from './views/farms.js';
import { accountView, signOutFlow } from './views/account.js';
import { settingsView } from './views/settings.js';
import { reportsView } from './views/reports.js';
import { accountsView } from './views/accounts.js';
import { tripView } from './views/trips.js';
import { advancesView } from './views/advances.js';
import { openFindSheet } from './views/find.js';

let renderId = 0;
let lastTab = '#/today'; // where "Back" goes from a screen opened from a tab
let settingsFrom = '#/farms'; // where "Back" goes from a farm's settings (Account or Farms)
let shownHash = null;

// Back always stays inside the app: one level up from where the person is.
function goBack() {
  const hash = location.hash;
  const st = hash.match(/^#\/settings\/([^/]+)\/\w+$/);
  if (st) location.hash = `#/settings/${st[1]}`;
  else if (hash.startsWith('#/settings/')) location.hash = settingsFrom;
  else if (hash === '#/farms') location.hash = '#/me';
  else if (hash.startsWith('#/customer/')) location.hash = '#/money';
  else if (hash.startsWith('#/receipt/')) history.back();
  else if (hash.startsWith('#/cycle/')) location.hash = '#/crops';
  else if (hash.startsWith('#/worker/')) location.hash = '#/staff';
  else if (hash.startsWith('#/task/')) location.hash = '#/tasks';
  else if (hash.startsWith('#/machine/')) location.hash = '#/machines';
  else if (hash.startsWith('#/brood/')) location.hash = '#/broods';
  else if (/^#\/(batch|animal)\//.test(hash) && ui.fromList) history.back();
  else if (hash.startsWith('#/item/')) location.hash = lastTab === '#/today' ? '#/stock' : lastTab;
  else location.hash = (/^#\/(batch|animal)\//.test(hash) && lastTab !== '#/today') || hash === '#/breeding' || hash === '#/broods' || hash === '#/sites' || hash === '#/vet' ? '#/animals' : lastTab;
}
const signedOut = () => showAuth(startApp);

const mount = () =>
  mountShell({ onBack: goBack, onFind: async () => openFindSheet(await loadAll()) });

function startApp() {
  applyLanguage(currentUser()?.lang || null);
  mount();
  render(true);
  startSync();
  iosInstallHint();
}

// Re-rendering never touches inputs: forms live in sheets, outside #content. Scroll position is kept, and a render counter stops a slow render
// from overwriting a newer one.
async function render(navigated) {
  const id = ++renderId;
  const isCurrent = () => id === renderId;
  const hash = location.hash || '#/today';
  const d = await loadAll();
  if (!isCurrent()) return;
  // The language can come from the farm when the person hasn't chosen one, and must be
  // one their farms offer.
  if (applyLanguage(pickLang(currentUser()?.lang, d.farms))) mount();
  // Business dates and money in the farms' country (shared/countries.js).
  setFarmCountry(d.farms);
  const content = $('#content');
  if (!content) return;
  const scroll = content.scrollTop;
  const rerender = (relabel = false) => (relabel && mount(), render(relabel));
  const m = hash.match(/^#\/(batch|animal)\/(.+)$/);
  const st = hash.match(/^#\/settings\/([^/]+)(?:\/(\w+))?$/);
  const item = hash.match(/^#\/item\/(.+)$/);
  const cust = hash.match(/^#\/customer\/(.+)$/);
  const cycle = hash.match(/^#\/cycle\/(.+)$/);
  const worker = hash.match(/^#\/worker\/(.+)$/);
  const task = hash.match(/^#\/task\/(.+)$/);
  const machine = hash.match(/^#\/machine\/(.+)$/);
  const scanned = hash.match(/^#\/q\/(.+)$/);
  const brood = hash.match(/^#\/brood\/(.+)$/);
  const receipt = hash.match(/^#\/receipt\/(.+)$/);
  const accounts = hash.match(/^#\/accounts(?:\/(.+))?$/);
  const health = hash.match(/^#\/health(?:\/(.+))?$/);
  const register = hash.match(/^#\/register\/(herd|pharmacy)(?:\/(.+))?$/);
  const trip = hash.match(/^#\/trip\/(.+)$/);
  const advances = hash.match(/^#\/advances(?:\/(.+))?$/);
  const charges = hash.match(/^#\/charges\/(.+)$/);
  const sub = ['#/water', '#/staff', '#/tasks', '#/machines', '#/board', '#/labels'].includes(hash);
  if (['#/today', '#/animals', '#/crops', '#/stock', '#/money', '#/me'].includes(hash)) lastTab = hash;
  if (navigated && hash.startsWith('#/settings/') && !shownHash?.startsWith('#/settings/')) settingsFrom = shownHash === '#/me' ? '#/me' : '#/farms';
  shownHash = hash;
  // The Crops tab, only for farms with the crops module.
  document.querySelector('[data-tab=crops]')?.classList.toggle('hidden', !cropFarms(d).length);
  // The Livestock tab, hidden when every farm of the person grows crops only.
  document.querySelector('[data-tab=animals]')?.classList.toggle('hidden', d.farms.length > 0 && d.farms.every((f) => f.module_livestock === 0));
  if (m) herdView(d, m[1] === 'batch' ? 'batches' : 'animals', m[2], content);
  else if (hash === '#/breeding') breedingView(d, content);
  else if (hash === '#/broods') broodsView(d, content);
  else if (hash === '#/sites') sitesView(d, content);
  else if (hash === '#/vet') vetView(d, content);
  else if (brood) broodView(d, brood[1], content);
  else if (item) itemView(d, item[1], content);
  else if (hash === '#/control') controlView(d, content);
  else if (cust) customerView(d, cust[1], content);
  else if (cycle) cycleView(d, cycle[1], content);
  else if (worker) workerView(d, worker[1], content);
  else if (task) taskView(d, task[1], content);
  else if (hash === '#/tasks') tasksView(d, content);
  else if (machine) machineView(d, machine[1], content);
  else if (hash === '#/machines') machinesView(d, content);
  else if (hash === '#/crops') cropsView(d, content);
  else if (hash === '#/water') waterView(d, content);
  else if (hash === '#/board') boardView(d, content);
  else if (hash === '#/labels') labelsView(d, content, () => render(false));
  else if (scanned) return openCode(d, scanned[1], content);
  else if (receipt) receiptView(d, receipt[1], content);
  else if (trip) tripView(d, trip[1], content);
  else if (accounts) accountsView(d, accounts[1], content, () => render(false));
  else if (health) healthView(d, health[1], content, () => render(false));
  else if (register) registerView(d, register[1], register[2], content, () => render(false));
  else if (advances) advancesView(d, advances[1], content, () => render(false));
  else if (charges) chargesView(d, charges[1], content);
  else if (hash === '#/staff') staffView(d, content);
  else if (hash === '#/money') moneyView(d, content);
  else if (hash === '#/stock') stockView(d, content, () => render(false));
  else if (hash === '#/animals') animalsView(d, content, () => render(false));
  else if (st) settingsView(d, st[1], st[2], content);
  else if (hash === '#/reports') reportsView(d, content);
  else if (hash === '#/farms') farmsView(d, content);
  else if (hash === '#/me') await accountView(d, content, isCurrent, rerender, signedOut);
  else todayView(d, content);
  if (!isCurrent()) return;
  if (navigated) {
    content.scrollTop = 0;
    content.classList.remove('slide-in');
    if (m || st || item || cust || cycle || worker || task || machine || receipt || accounts || health || register || advances || charges || trip || sub || hash === '#/farms' || hash === '#/reports' || brood || hash === '#/broods' || hash === '#/sites' || hash === '#/vet' || hash === '#/breeding' || hash === '#/control') void content.offsetWidth, content.classList.add('slide-in');
  } else content.scrollTop = scroll;
}

let dataTimer;
onChange((kind) => {
  if (!currentUser() || !$('#content')) return;
  if (kind === 'data') {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => render(false), 120);
  } else if (kind === 'status') {
    renderSync();
    const pend = $('#me-sync');
    if (pend && location.hash === '#/me') render(false);
    if (syncState().authRequired) openReauth(() => signOutFlow(signedOut));
  } else if (kind?.rejected) {
    const r = kind.rejected[0];
    toast(t('sync.refused', { reason: t(`err.${r.code}`, r.details || {}, r.reason) }));
  }
});
addEventListener('hashchange', () => currentUser() && $('#content') && render(true));

// ---------- service worker ----------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  // A phone kept on an old version stops understanding what the server sends, so the
  // update must not be missed: the message stays until it is tapped, and it comes back
  // each time the app is reopened while the new version waits.
  const offer = (sw) => sw && navigator.serviceWorker.controller && toast(t('app.updateReady'), () => sw.postMessage('skipWaiting'), { sticky: true });
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed') offer(nw);
      });
    });
    // An app left open for days in the background: look for a new version when it comes back.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (reg.waiting) offer(reg.waiting);
      else reg.update().catch(() => {});
    });
  });
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller; // first install: no reload
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) (reloading = true), location.reload();
  });
}

// Safari can clear website data after weeks without use unless the app is on the
// home screen, and has no background sync: say so once.
async function iosInstallHint() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!ios || standalone || (await getMeta('iosHintShown'))) return;
  await setMeta('iosHintShown', true);
  setTimeout(() => toast(t('app.iosHint')), 1500);
}

(async function boot() {
  registerSW();
  navigator.storage?.persist?.().catch(() => {});
  await openDb();
  if (await loadSession()) startApp();
  else signedOut();
})();
