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
// The page streams and verifies just one runtime. Keep verified model files
// across UI upgrades and never make installation depend on a large download.
const modelCache = 'rallyscope-pose-v1'

async function retire(name) {
  if (name.startsWith(prefix + 'v3-')) {
    // Versions up to 3.1 kept binaries in the app-shell cache. Reuse these
    // on upgrade. The page checks the build digest again before execution.
    try {
      const old = await caches.open(name)
      const assets = await caches.open(modelCache)
      for (const request of await old.keys()) {
        const url = new URL(request.url)
        if (url.origin !== self.location.origin || !url.pathname.startsWith(basePath + 'models/')) continue
        if (await assets.match(request, { ignoreVary: true })) continue
        const hit = await old.match(request, { ignoreVary: true })
        if (hit) await assets.put(request, hit)
      }
    } catch {
      // A full cache must not prevent an app update.
    }
  }
  await caches.delete(name)
}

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
      await cache.addAll(
        shell.map(
          (path) => new Request(path, { cache: /-[\w-]{8}\.(js|css)$/.test(path) ? 'default' : 'reload' }),
        ),
      )
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim()
      const keys = await caches.keys()
      await Promise.all(
        keys.filter((key) => key.startsWith(prefix) && key !== cacheName && key !== modelCache).map(retire),
      )
    })(),
  )
})

// An installed copy should launch promptly even if there is a nominal
// connection but the CDN is not sending data. Keep each shell's index and
// assets together. Installation replaces the set atomically on update.
async function navigate(cache, request) {
  const cached = await cache.match(indexPath, { ignoreVary: true }).catch(() => undefined)
  if (!cached) return fetch(request)
  const controller = new AbortController()
  let timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve(cached)
      controller.abort()
    }, 1400)
  })
  try {
    const response = await Promise.race([fetch(request, { signal: controller.signal }), deadline])
    return response.status >= 500 ? cached : response
  } catch {
    return cached
  } finally {
    clearTimeout(timer)
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return
  if (!url.pathname.startsWith(basePath)) return
  const relPath = url.pathname.slice(basePath.length)
  // Let the caller abort a stalled transfer and consume real download progress.
  if (relPath.startsWith('models/')) return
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
