const VERSION = 'lecture-v13';
const SHELL = `${VERSION}-shell`;
const MODELS = 'lecture-v1-models'; // Keep already downloaded, pinned model files during app updates.
const FILES = ['./', './index.html', './app.mjs', './workspace-library.mjs', './core.mjs', './db.mjs', './style.css', './downloads.mjs', './cloud-client.mjs', './audio-preprocess.mjs',
  './capture-worklet.js', './inference-worker.mjs', './inference-client.mjs', './whisper-options.mjs', './models.json', './runtime.json',
  './manifest.webmanifest', './icon.svg', './icon-180.png', './icon-192.png', './icon-512.png', './privacy.html'];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await cache.addAll(FILES);
    // Preserve completed runtime downloads when upgrading; model cache stays v1.
    const manifest = await (await cache.match(new URL('./runtime.json', self.location.href).href)).json();
    const oldShells = (await caches.keys()).filter(name => /^lecture-v(?:[1-9]|10|11|12)-shell$/.test(name));
    for (const entry of manifest.files) {
      const url = new URL(entry.path, self.location.href).href;
      if (await cache.match(url)) continue;
      for (const name of oldShells) {
        const response = await (await caches.open(name)).match(url);
        if (response?.ok && Number(response.headers.get('X-Offline-Size')) === entry.size) {
          await cache.put(url, response); break;
        }
      }
    }
    await self.skipWaiting();
  })());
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
      // Only the user's explicit installation request may use the site mirror.
      if (event.request.headers.get('X-Offline-Install') === 'yes') return fetch(event.request);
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
