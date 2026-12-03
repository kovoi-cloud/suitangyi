const VERSION = 'lecture-v2';
const SHELL = `${VERSION}-shell`;
const MODELS = 'lecture-v1-models'; // Keep already downloaded, pinned model files during app updates.
const FILES = ['./', './index.html', './app.mjs', './core.mjs', './db.mjs', './style.css',
  './capture-worklet.js', './inference-worker.mjs', './inference-client.mjs', './whisper-options.mjs', './models.json', './runtime.json',
  './manifest.webmanifest', './icon.svg', './icon-180.png', './icon-192.png', './icon-512.png', './privacy.html'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  // Do not delete model caches or user recordings during an update.
  event.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url); const base = new URL('./', self.location.href);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const relative = url.pathname.slice(base.pathname.length);
  event.respondWith((async () => {
    if (relative.startsWith('models/')) {
      return (await (await caches.open(MODELS)).match(url.href)) || new Response('离线模型缺失，请先下载', {status: 404});
    }
    const cache = await caches.open(SHELL);
    const cached = await cache.match(event.request, {ignoreSearch: true});
    if (cached) return cached;
    if (relative.startsWith('vendor/') || relative === 'benchmark.wav') {
      // Runtime is downloaded only by the explicit preparation action.
      if (event.request.headers.get('X-Offline-Install') !== 'yes') {
        return new Response('离线运行文件缺失，请先下载', {status: 503});
      }
    }
    if (event.request.mode === 'navigate') return cache.match(new URL('./index.html', base).href);
    return fetch(event.request);
  })());
});
