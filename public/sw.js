// Service worker: makes the app open with zero network.
// Bump VERSION whenever you deploy changed files so phones pick up the update.
const VERSION = 'farmsync-v3';
const SHELL = [
  '/', // not /index.html: Cloudflare redirects it to /, and a redirected response can't answer a navigation
  '/manifest.webmanifest',
  '/css/app.css',
  '/js/app.js',
  '/js/db.js',
  '/js/api.js',
  '/js/auth.js',
  '/js/sync.js',
  '/js/files.js',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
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
