import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'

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
