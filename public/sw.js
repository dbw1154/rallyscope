// Vite emits this list alongside sw.js. Changes also trigger worker updates.
importScripts('./offline-assets.js')

const basePath = new URL('./', self.location.href).pathname
const prefix = 'rallyscope-'
const cacheName = prefix + 'v3-' + self.offlineAssets.join('|')
const indexPath = basePath + 'index.html'
const shell = [
  indexPath,
  basePath + 'manifest.json',
  basePath + 'icon.svg',
  basePath + 'icon-192.png',
  basePath + 'icon-512.png',
  basePath + 'apple-touch-icon.png',
  basePath + 'practice.svg',
  ...self.offlineAssets.map((asset) => basePath + asset),
]
// Probe SIMD once so an incompatible 10 MB runtime never competes
// with the model download on a phone's first visit.
const simd =
  typeof WebAssembly !== 'undefined' &&
  WebAssembly.validate(
    new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253,
      98, 11,
    ]),
  )
const runtimes = simd
  ? ['vision_wasm_module_internal', 'vision_wasm_internal']
  : ['vision_wasm_nosimd_internal']
const models = [
  basePath + 'models/pose_landmarker_lite.task',
  ...runtimes.flatMap((name) => ['js', 'wasm'].map((ext) => basePath + 'models/wasm/' + name + '.' + ext)),
]

function isHtml(response) {
  return response.headers.get('content-type')?.includes('text/html')
}

async function staticAsset(cache, request) {
  // The same static module is fetched as a normal GET during install and
  // as a CORS module at runtime. Some static hosts vary on Origin.
  const hit = await cache.match(request, { ignoreVary: true })
  if (hit) return hit
  const response = await fetch(request)
  // SPA hosts can rewrite a missing binary to a successful HTML response.
  if (isHtml(response)) return new Response(null, { status: 404 })
  if (response.ok && response.status !== 206) {
    await cache.put(request, response.clone()).catch(() => {})
  }
  return response
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName)
      await cache.addAll(shell.map((path) => new Request(path, { cache: 'reload' })))
      // Missing optional binaries must not prevent the demo or motion fallback.
      await Promise.allSettled(models.map((path) => staticAsset(cache, path)))
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((key) => key.startsWith(prefix) && key !== cacheName).map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

async function navigate(cache, request) {
  try {
    const response = await fetch(request)
    if (response.ok && isHtml(response)) {
      await cache.put(indexPath, response.clone()).catch(() => {})
    }
    if (response.status < 500) return response
    return (await cache.match(indexPath, { ignoreVary: true })) || response
  } catch {
    return (await cache.match(indexPath, { ignoreVary: true })) || Response.error()
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return
  if (!url.pathname.startsWith(basePath)) return
  const relPath = url.pathname.slice(basePath.length)
  const navigation = request.mode === 'navigate' && !/^(assets|models)\//.test(relPath)
  if (
    !navigation &&
    !/^(assets|models)\//.test(relPath) &&
    ![
      'manifest.json',
      'icon.svg',
      'practice.svg',
      'icon-192.png',
      'icon-512.png',
      'apple-touch-icon.png',
    ].includes(relPath)
  )
    return

  event.respondWith(
    caches.open(cacheName).then(
      (cache) => (navigation ? navigate(cache, request) : staticAsset(cache, request)),
      () => fetch(request),
    ),
  )
})
