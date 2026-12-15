// Vite emits this list alongside sw.js. Changes also trigger worker updates.
importScripts('./offline-assets.js');

const basePath = new URL('./', self.location.href).pathname;
const prefix = 'rallyscope-';
const cacheName = prefix + 'v2-' + self.offlineAssets.join('|');
const indexPath = basePath + 'index.html';
const shell = [
  indexPath,
  basePath + 'manifest.json',
  basePath + 'icon.svg',
  ...self.offlineAssets.map(asset => basePath + asset),
];
const models = [
  basePath + 'models/pose_landmarker_lite.task',
  ...['vision_wasm_internal', 'vision_wasm_nosimd_internal'].flatMap(name =>
    ['js', 'wasm'].map(ext => basePath + 'models/wasm/' + name + '.' + ext)),
];

function isHtml(response) {
  return response.headers.get('content-type')?.includes('text/html');
}

async function staticAsset(cache, request) {
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // SPA hosts can rewrite a missing binary to a successful HTML response.
  if (isHtml(response)) return new Response(null, { status: 404 });
  if (response.ok && response.status !== 206) {
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(path => new Request(path, { cache: 'reload' })));
    // Missing optional binaries must not prevent the demo or motion fallback.
    await Promise.allSettled(models.map(path => staticAsset(cache, path)));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function navigate(cache, request) {
  try {
    const response = await fetch(request);
    if (response.ok && isHtml(response)) {
      await cache.put(indexPath, response.clone()).catch(() => {});
    }
    if (response.status < 500) return response;
    return (await cache.match(indexPath)) || response;
  } catch {
    return (await cache.match(indexPath)) || Response.error();
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return;
  if (!url.pathname.startsWith(basePath)) return;
  const relPath = url.pathname.slice(basePath.length);
  const navigation = request.mode === 'navigate' && !/^(assets|models)\//.test(relPath);
  if (!navigation && !/^(assets|models)\//.test(relPath) &&
      !['manifest.json', 'icon.svg'].includes(relPath)) return;

  event.respondWith(caches.open(cacheName).then(
    cache => navigation ? navigate(cache, request) : staticAsset(cache, request),
    () => fetch(request),
  ));
});
