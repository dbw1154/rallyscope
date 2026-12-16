import { checkAbort, withIdleLimit } from './abort'

declare const __POSE_FILES__: Record<string, { size: number; digest: string }>

export type PoseAssets = { model: Blob; loader: Blob; wasm: Blob }
export type ModelProgress = (loaded: number, total: number) => void

export function simdSupported() {
  try {
    return WebAssembly.validate(
      new Uint8Array([
        0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253,
        98, 11,
      ]),
    )
  } catch {
    return false
  }
}

async function modelCache() {
  try {
    return await caches.open('rallyscope-pose-v1')
  } catch {
    // Private mode or disabled site storage must not block recognition.
    return undefined
  }
}

async function verified(data: Uint8Array<ArrayBuffer>, path: string) {
  const file = __POSE_FILES__[path]
  if (file.size !== data.length || !globalThis.crypto?.subtle) return false
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('') === file.digest
}

async function readAsset(
  path: string,
  store: Promise<Cache | undefined>,
  parent: AbortSignal,
  update: (size: number) => void,
) {
  return withIdleLimit(parent, 8000, async (signal, pulse) => {
    const url = import.meta.env.BASE_URL + 'models/' + path
    const type = path.endsWith('.js')
      ? 'text/javascript'
      : path.endsWith('.wasm')
        ? 'application/wasm'
        : 'application/octet-stream'
    const cache = await store
    checkAbort(signal)
    const hit = await cache?.match(url, { ignoreVary: true }).catch(() => undefined)
    if (hit) {
      const data = await hit.arrayBuffer().catch(() => null)
      if (data && (await verified(new Uint8Array(data), path))) {
        checkAbort(signal)
        update(data.byteLength)
        return new Blob([data], { type })
      }
    }
    checkAbort(signal)
    const response = await fetch(url, { signal, cache: hit ? 'reload' : 'default' })
    if (
      !response.ok ||
      response.status === 206 ||
      response.headers.get('content-type')?.includes('text/html')
    )
      throw Error('模型文件不可用')
    const expected = __POSE_FILES__[path].size
    const data = new Uint8Array(expected)
    const reader = response.body?.getReader()
    let size = 0
    if (reader) {
      try {
        while (true) {
          const { done, value } = await reader.read()
          checkAbort(signal)
          if (done) break
          if (!value.byteLength) continue
          data.set(value, size)
          size += value.byteLength
          pulse()
          update(size)
        }
      } finally {
        reader.releaseLock()
      }
    } else {
      const bytes = await response.arrayBuffer()
      data.set(new Uint8Array(bytes))
      size = bytes.byteLength
    }
    if (size !== expected || !(await verified(data, path))) throw Error('模型文件校验失败')
    checkAbort(signal)
    update(size)
    const blob = new Blob([data], { type })
    void cache?.put(url, new Response(blob)).catch(() => {})
    return blob
  })
}

// Resolve once in the page. The video worker, nested pose worker and CPU
// retry receive the same immutable blobs without re-fetching the model.
export async function loadPoseAssets(worker: boolean, signal: AbortSignal, report: ModelProgress) {
  checkAbort(signal)
  const runtime = worker ? 'module_internal' : simdSupported() ? 'internal' : 'nosimd_internal'
  const base = 'wasm/vision_wasm_' + runtime
  const paths = ['pose_landmarker_lite.task', base + '.js', base + '.wasm']
  const total = paths.reduce((sum, path) => sum + __POSE_FILES__[path].size, 0)
  const sizes = [0, 0, 0]
  const group = new AbortController()
  const cancel = () => group.abort(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  const store = modelCache()
  try {
    report(0, total)
    const [model, loader, wasm] = await Promise.all(
      paths.map((path, i) =>
        readAsset(path, store, group.signal, (n) => {
          sizes[i] = n
          report(sizes[0] + sizes[1] + sizes[2], total)
        }),
      ),
    )
    return { model, loader, wasm }
  } finally {
    signal.removeEventListener('abort', cancel)
    group.abort()
  }
}
