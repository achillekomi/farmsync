// Boot, routing and the glue between sync events and screens.
import { openDb, getMeta, setMeta } from './db.js';
import { loadSession, currentUser } from './auth.js';
import { startSync, onChange, syncState } from './sync.js';
import { $ } from './ui/dom.js';
import { toast } from './ui/toast.js';
import { mountShell, renderSync } from './ui/shell.js';
import { t, applyLanguage } from './i18n.js';
import { loadAll } from './data.js';
import { showAuth, openReauth } from './views/auth.js';
import { tasksView, ui } from './views/tasks.js';
import { taskView, sendComment } from './views/task.js';
import { farmsView } from './views/farms.js';
import { accountView, signOutFlow } from './views/account.js';

let renderId = 0;
const signedOut = () => showAuth(startApp);

const mount = () =>
  mountShell({
    onBack: () => (ui.fromList ? history.back() : (location.hash = '#/tasks')),
    onComposerSubmit: sendComment,
  });

function startApp() {
  applyLanguage(currentUser()?.lang || null);
  mount();
  render(true);
  startSync();
  iosInstallHint();
}

// Re-rendering never touches inputs: forms live in sheets and the composer sits
// outside #content. Scroll position is kept, and a render counter stops a slow render
// from overwriting a newer one.
async function render(navigated) {
  const id = ++renderId;
  const isCurrent = () => id === renderId;
  const hash = location.hash || '#/tasks';
  const d = await loadAll();
  if (!isCurrent()) return;
  // The language can come from the farm when the person hasn't chosen one.
  if (applyLanguage(currentUser()?.lang || d.farms[0]?.default_language || null)) mount();
  const content = $('#content');
  if (!content) return;
  const scroll = content.scrollTop;
  const rerender = (relabel = false) => (relabel && mount(), render(relabel));
  const m = hash.match(/^#\/task\/(.+)$/);
  if (m) taskView(d, m[1], content);
  else if (hash === '#/farms') farmsView(d, content);
  else if (hash === '#/me') await accountView(d, content, isCurrent, rerender, signedOut);
  else tasksView(d, content, () => render(false));
  if (!isCurrent()) return;
  if (navigated) {
    content.scrollTop = 0;
    content.classList.remove('slide-in');
    if (m) void content.offsetWidth, content.classList.add('slide-in');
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
    toast(t('sync.refused', { reason: t(`err.${r.code}`, {}, r.reason) }));
  }
});
addEventListener('hashchange', () => currentUser() && $('#content') && render(true));

// ---------- service worker ----------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) toast(t('app.updateReady'), () => nw.postMessage('skipWaiting'));
      });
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
