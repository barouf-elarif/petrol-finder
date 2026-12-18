'use strict';

// Service worker de Petrol Finder : rend le site installable comme une appli.
// Stratégie « réseau d'abord » : on charge toujours la version en ligne (pas de vieille version bloquée
// sur le téléphone) et on ne se sert de la copie enregistrée que hors connexion.
// Les prix et adresses (autres sites) ne passent pas par ici : ils sont toujours demandés en direct.
const CACHE = 'petrol-finder-v8';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'i18n.js', 'theme.js', 'logo.svg', 'data/stations-outre-mer.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then((hit) => hit || (e.request.mode === 'navigate' ? caches.match('./') : undefined))
        .then((hit) => hit || Response.error())),
  );
});
