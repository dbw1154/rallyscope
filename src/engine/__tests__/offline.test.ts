import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('installs the app even if every model URL is unreachable and does not download multiple engines', async () => {
  const handlers: Record<string, (event: { waitUntil(p: Promise<void>): void }) => void> = {}
  const paths: string[] = []
  const cache = {
    async addAll(requests: Request[]) {
      paths.push(...requests.map((r) => r.url))
    },
    async match() {
      return undefined
    },
  }
  let updated = false
  const base = 'https://example.test/rallyscope/'
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self: {
      location: new URL('sw.js', base),
      offlineAssets: ['assets/entry.js'],
      addEventListener(name: string, callback: (typeof handlers)[string]) {
        handlers[name] = callback
      },
      skipWaiting() {
        updated = true
      },
    },
    URL,
    importScripts() {},
    Request: class extends Request {
      constructor(path: string, opts: RequestInit) {
        super(new URL(path, base), opts)
      }
    },
    caches: {
      async open() {
        return cache
      },
    },
    fetch(url: string) {
      paths.push(url)
      return new Promise(() => {})
    },
  })
  let install: Promise<void> | undefined
  handlers.install({
    waitUntil(promise) {
      install = promise
    },
  })
  await Promise.race([install, new Promise((resolve) => setTimeout(resolve, 100))])
  expect(paths.some((path) => path.includes('/models/'))).toBe(false)
  expect(paths).toContain(base + 'assets/entry.js')
  expect(updated).toBe(true)
})

it('opens the matching cached page when a nominal connection stalls', async () => {
  const base = 'https://example.test/rallyscope/'
  const cached = new Response('working shell')
  const handlers: Record<
    string,
    (e: {
      request: { url: string; mode: string; method: string; headers: Headers }
      respondWith: (value: Promise<Response>) => void
    }) => void
  > = {}
  let aborted = false
  const fetch = (_req: unknown, { signal }: { signal: AbortSignal }) => {
    signal.addEventListener('abort', () => {
      aborted = true
    })
    return new Promise(() => {})
  }
  vi.useFakeTimers()
  try {
    runInNewContext(readFileSync('public/sw.js', 'utf8'), {
      self: {
        location: new URL('sw.js', base),
        offlineAssets: [],
        addEventListener(name: string, cb: (typeof handlers)[string]) {
          handlers[name] = cb
        },
      },
      fetch,
      importScripts() {},
      URL,
      AbortController,
      setTimeout,
      clearTimeout,
      caches: {
        async open() {
          return {
            async match() {
              return cached
            },
          }
        },
      },
    })
    let response: Promise<Response> | undefined
    handlers.fetch({
      request: { url: base, headers: new Headers(), method: 'GET', mode: 'navigate' },
      respondWith(result) {
        response = result
      },
    })
    await vi.advanceTimersByTimeAsync(1450)
    expect(await response).toBe(cached)
    expect(aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
