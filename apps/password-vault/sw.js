// PW Vault — Service Worker 100% offline
// Incrementare CACHE_NAME a ogni modifica pubblicata per attivare il banner di aggiornamento su iPhone.
const CACHE_NAME = 'pw-vault-v1.10.0';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './crypto.js',
  './brand-icons.js',
  './storage.js',
  './webauthn.js',
  './manifest.json',
  './icon.svg',
  './icon-180.png',
  './icon-512.png',
  './icon-monochrome-180.png',
  './icon-titanium-gold-180.png',
  './icon-obsidian-emerald-180.png',
  './icon-graphite-indigo-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        ASSETS.map((asset) =>
          // `cache: 'reload'` forza il bypass della cache HTTP (10 min su GitHub Pages)
          fetch(new Request(asset, { cache: 'reload' })).then((response) => {
            if (!response.ok) {
              throw new Error(`Impossibile scaricare ${asset} (HTTP ${response.status})`);
            }
            return cache.put(asset, response);
          })
        )
      )
    )
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('pw-vault-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request)
          .then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              cache.put(event.request, response.clone());
            }
            return response;
          })
          .catch(() => {
            if (event.request.mode === 'navigate') {
              return cache.match('./index.html');
            }
            return undefined;
          });
      })
    )
  );
});
