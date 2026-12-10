// Service worker: makes the app open with zero network.
// Bump VERSION whenever you deploy changed files so phones pick up the update.
const VERSION = 'farmsync-v73';
const SHELL = [
  '/', // not /index.html: Cloudflare redirects it to /, and a redirected response can't answer a navigation
  '/manifest.webmanifest',
  '/css/app.css',
  '/js/app.js',
  '/js/api.js',
  '/js/auth.js',
  '/js/data.js',
  '/js/db.js',
  '/js/files.js',
  '/js/format.js',
  '/js/i18n.js',
  '/js/i18n-farm.js',
  '/js/i18n-livestock.js',
  '/js/i18n-stock.js',
  '/js/i18n-money.js',
  '/js/i18n-field.js',
  '/js/i18n-report.js',
  '/js/i18n-find.js',
  '/js/i18n-machines.js',
  '/js/find-index.js',
  '/js/find-match.js',
  '/js/i18n-ee.js',
  '/js/i18n-kbp.js',
  '/js/sync.js',
  '/js/ui/dom.js',
  '/js/ui/fields.js',
  '/js/ui/photos.js',
  '/js/ui/gps.js',
  '/js/ui/animal-pick.js',
  '/js/ui/record.js',
  '/js/ui/sheet.js',
  '/js/ui/shell.js',
  '/js/ui/toast.js',
  '/js/views/account.js',
  '/js/views/animals.js',
  '/js/views/auth.js',
  '/js/views/breeding.js',
  '/js/views/broods.js',
  '/js/views/sites.js',
  '/js/views/vet.js',
  '/js/views/moves.js',
  '/js/views/control.js',
  '/js/views/farms.js',
  '/js/views/herd.js',
  '/js/views/history.js',
  '/js/views/people.js',
  '/js/views/reports.js',
  '/js/views/settings.js',
  '/js/views/money.js',
  '/js/views/crops.js',
  '/js/views/water.js',
  '/js/views/board.js',
  '/js/views/labels.js',
  '/js/views/receipt.js',
  '/js/views/accounts.js',
  '/js/views/health.js',
  '/js/views/registers.js',
  '/js/views/advances.js',
  '/js/views/trips.js',
  '/js/views/find.js',
  '/js/qr.js',
  '/js/views/staff.js',
  '/js/views/tasks.js',
  '/js/views/machines.js',
  '/js/views/prices.js',
  '/js/views/detail.js',
  '/js/views/stock.js',
  '/js/views/today.js',
  '/shared/livestock.js',
  '/shared/money.js',
  '/shared/vet.js',
  '/shared/fieldwork.js',
  '/shared/report.js',
  '/shared/accounting.js',
  '/shared/accounting-html.js',
  '/shared/health-register.js',
  '/shared/herd-register.js',
  '/shared/pharmacy-register.js',
  '/shared/roi.js',
  '/shared/stock.js',
  '/shared/tables.js',
  '/shared/validate.js',
  '/shared/weather.js',
  '/shared/crop-advice.js',
  '/shared/sites.js',
  '/shared/worktasks.js',
  '/shared/machines.js',
  '/shared/stores.js',
  '/shared/prices.js',
  '/shared/weights.js',
  '/shared/countries.js',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/moundi/logo.png', // the logo of moundi.efermes.com (src/brand.js), 7 KB
  '/icons/moundi/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // data goes through IndexedDB + sync, never the HTTP cache
  // App shell: cache first, so the app opens instantly even on 2G or with no signal.
  if (e.request.mode === 'navigate') {
    e.respondWith(caches.match('/').then((r) => r || fetch(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});

// Background Sync (Chrome/Android): when a connection returns, tell any open app window
// to sync. The sync itself runs in the page, so a fully closed app syncs when next opened.
self.addEventListener('sync', (e) => {
  if (e.tag !== 'farmsync') return;
  e.waitUntil(self.clients.matchAll().then((list) => list.forEach((c) => c.postMessage('sync'))));
});
