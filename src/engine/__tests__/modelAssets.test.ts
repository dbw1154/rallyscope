import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { loadPoseAssets } from '../modelAssets'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('downloads only the requested runtime and reports decoded bytes even with compressed HTTP sizes', async () => {
  const paths: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    paths.push(url)
    const data = readFileSync('public/models/' + url.split('/models/')[1])
    return new Response(data, { headers: { 'content-length': '123', 'content-encoding': 'gzip' } })
  })
  const seen: number[] = []
  const assets = await loadPoseAssets(true, new AbortController().signal, (n) => seen.push(n))
  expect(paths).toHaveLength(3)
  expect(paths.filter((p) => p.endsWith('.wasm'))).toHaveLength(1)
  expect(assets.model.size).toBe(5777746)
  expect(assets.wasm.size).toBe(11153641)
  expect(assets.loader.type).toBe('text/javascript')
  expect(seen[seen.length - 1]).toBe(17253469)
  expect(seen).toEqual([...seen].sort((a, b) => a - b))
})

it('rejects an HTML response masquerading as a successful asset', async () => {
  vi.stubGlobal(
    'fetch',
    async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
  )
  await expect(loadPoseAssets(false, new AbortController().signal, () => {})).rejects.toThrow()
})

it('releases startup on a silent model request, without retrying the same stalled files', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetch)
  const task = loadPoseAssets(true, new AbortController().signal, () => {}).catch((e: Error) => e.name)
  await vi.advanceTimersByTimeAsync(9000)
  expect(await task).toBe('TimeoutError')
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})

it('shares a single preparation between the importer and analysis even when one consumer cancels', async () => {
  const { requestPoseAssets } = await import('../modelAssets')
  const fetch = vi.fn(
    async (url: string) => new Response(readFileSync('public/models/' + url.split('/models/')[1])),
  )
  vi.stubGlobal('fetch', fetch)
  const preview = new AbortController()
  const a = requestPoseAssets(true, preview.signal, () => {})
  const b = requestPoseAssets(true, new AbortController().signal, () => {})
  preview.abort()
  await expect(a).rejects.toMatchObject({ name: 'AbortError' })
  expect((await b).wasm.size).toBe(11153641)
  expect(fetch).toHaveBeenCalledTimes(3)
})
