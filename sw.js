/* Service worker do clube: rede primeiro, cópia local só quando estiver sem internet.
 * Objetivo: a carteirinha abrir sem internet depois de aberta uma vez.
 * Nunca guarda chamadas ao banco (supabase.co) nem nada que não seja GET. */
'use strict';
// v2-6: bibliotecas com integrity + crossorigin; a troca de nome apaga cópias antigas guardadas sem CORS
const CACHE = 'clube-v2-6';
const SHELL = [
  'app.html', 'app.js', 'styles.css', 'config.js', 'qr-code.js', 'emblem.js', 'assets/icon.svg', 'assets/icon-180.png',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js'
];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => null)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('clube-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !CDN.test(req.url)) return; // banco, storage e outros: direto na rede
  e.respondWith(
    fetch(req).then(res => {
      if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === 'navigate' ? caches.match('app.html') : undefined)).then(r => r || Response.error()))
  );
});
