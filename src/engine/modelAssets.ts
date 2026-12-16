import { assetPath, standalone, readPackage, readPackedBytes, type PackedModel } from './localAssets'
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
  if (standalone) return undefined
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

type Block = [digest: string, length: number]
declare const __POSE_BLOCKS__: Record<string, Block[]>

// The installed files are compatible with 3.1.1. Cache a block as soon as its
// digest matches, before fetching the next one. Losing the last few KB must
// never restart an entire network transfer.
async function verifiedBlock(bytes: ArrayBuffer, [digest, length]: Block) {
  if (bytes.byteLength !== length) return false
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('') === digest
}

async function fetchBlock(
  part: Block,
  store: Cache | undefined,
  parent: AbortSignal,
  progress: (size: number) => void,
) {
  const url = assetPath('models/blocks/' + part[0] + '.bin')
  const saved = await store?.match(url, { ignoreVary: true }).catch(() => undefined)
  if (saved) {
    const data = await saved.arrayBuffer().catch(() => undefined)
    if (data && (await verifiedBlock(data, part))) {
      progress(part[1])
      return data
    }
  }
  for (let attempt = 0; ; attempt++) {
    checkAbort(parent)
    try {
      const bytes = await withIdleLimit(parent, 9000, async (signal, pulse) => {
        const response = await fetch(url, { signal, cache: saved || attempt ? 'reload' : 'default' })
        if (
          !response.ok ||
          response.status === 206 ||
          response.headers.get('content-type')?.includes('text/html')
        )
          throw Error('模型分段不可用')
        const reader = response.body?.getReader()
        if (!reader) return response.arrayBuffer()
        const result = new Uint8Array(part[1])
        let offset = 0
        try {
          while (true) {
            const { done, value } = await reader.read()
            checkAbort(signal)
            if (done) break
            if (!value.length) continue
            result.set(value, offset)
            pulse()
            offset += value.length
            progress(offset)
          }
          if (offset !== part[1]) throw Error('下载不完整')
          return result.buffer
        } finally {
          reader.releaseLock()
        }
      })
      if (!(await verifiedBlock(bytes, part))) throw Error('分段校验失败')
      checkAbort(parent)
      if (store) await store.put(url, new Response(bytes)).catch(() => {})
      progress(part[1])
      return bytes
    } catch (e) {
      if (attempt || globalThis.navigator?.onLine === false) throw e
      progress(0)
    }
  }
}

async function loadPacked(
  paths: string[],
  signal: AbortSignal,
  report: ModelProgress,
  pack?: PackedModel,
): Promise<PoseAssets> {
  if (!globalThis.crypto?.subtle) throw Error('请使用 HTTPS 网站打开')
  const group = new AbortController()
  const cancel = () => group.abort(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  const child = group.signal
  const parts = paths.map((path) => __POSE_BLOCKS__[path])
  const total = parts.flat().reduce((n, [, size]) => n + size, 0)
  let loaded = 0
  const data = parts.map(() => [] as ArrayBuffer[])
  const files: Blob[] = []
  const tasks: (() => Promise<void>)[] = []
  const urls = paths.map((p) => import.meta.env.BASE_URL + 'models/' + p)
  const notify = (n: number) => {
    if (child.aborted) return
    loaded += n
    report(loaded, total)
  }
  try {
    notify(0)
    const store = await withIdleLimit(child, 2400, () => modelCache()).catch(() => undefined)
    checkAbort(child)
    const types = ['application/octet-stream', 'text/javascript', 'application/wasm']
    await Promise.all(
      paths.map(async (path, i) => {
        const saved = await store?.match(urls[i], { ignoreVary: true }).catch(() => undefined)
        const raw = await saved?.arrayBuffer().catch(() => undefined)
        checkAbort(child)
        if (raw && (await verified(new Uint8Array(raw), path))) {
          files[i] = new Blob([raw], { type: types[i] })
          for (const [, n] of parts[i]) notify(n)
          return
        }
        parts[i].forEach((part, j) => {
          tasks.push(async () => {
            if (pack) {
              const bytes = readPackedBytes(pack, part[0], part[1])
              if (!(await verifiedBlock(bytes, part))) throw Error('文件校验失败。')
              data[i][j] = bytes
              notify(part[1])
              return
            }
            let received = 0
            data[i][j] = await fetchBlock(part, store, child, (n) => {
              notify(n - received)
              received = n
            })
          })
        })
      }),
    )
    const lane = async () => {
      while (tasks.length) {
        checkAbort(child)
        await tasks.shift()!()
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, lane))
    await Promise.all(
      paths.map(async (path, i) => {
        if (files[i]) return
        checkAbort(child)
        // All compressed bytes have been verified against the build manifest.
        const stream = new Blob(data[i]).stream().pipeThrough(new DecompressionStream('gzip'))
        const decoded = await new Response(stream).arrayBuffer()
        if (!(await verified(new Uint8Array(decoded), path))) throw Error('模型校验失败')
        checkAbort(child)
        const file = new Blob([decoded], { type: types[i] })
        files[i] = file
        if (store) {
          // Keep partial blocks if a low-storage device rejects the full file.
          void store
            .put(urls[i], new Response(file))
            .then(() =>
              Promise.all(
                parts[i].map(([digest]) =>
                  store.delete(import.meta.env.BASE_URL + 'models/blocks/' + digest + '.bin'),
                ),
              ),
            )
            .catch(() => {})
        }
      }),
    )
    return { model: files[0], loader: files[1], wasm: files[2] }
  } finally {
    signal.removeEventListener('abort', cancel)
    group.abort()
  }
}

// Resolve once in the page. The video worker, nested pose worker and CPU
// retry receive the same immutable blobs without re-fetching the model.
function runtimeFiles(worker: boolean) {
  const runtime = worker ? 'module_internal' : simdSupported() ? 'internal' : 'nosimd_internal'
  const base = 'wasm/vision_wasm_' + runtime
  return ['pose_landmarker_lite.task', base + '.js', base + '.wasm']
}

export async function hasModel(worker: boolean) {
  if (standalone || preparations.get(worker)?.done) return true
  const store = await modelCache()
  if (!store) return false
  const keys = new Set((await store.keys()).map((r) => r.url))
  return runtimeFiles(worker).every((p) => keys.has(new URL(assetPath('models/' + p), location.href).href))
}

export function modelSize(worker: boolean) {
  const paths = runtimeFiles(worker)
  return paths.reduce(
    (sum, path) =>
      sum +
      (typeof DecompressionStream === 'function' && __POSE_BLOCKS__[path]
        ? __POSE_BLOCKS__[path].reduce((n, b) => n + b[1], 0)
        : __POSE_FILES__[path].size),
    0,
  )
}

export async function loadPoseAssets(
  worker: boolean,
  signal: AbortSignal,
  report: ModelProgress,
  file?: Blob,
) {
  checkAbort(signal)
  const paths = runtimeFiles(worker)
  if (typeof DecompressionStream === 'function' && paths.every((p) => __POSE_BLOCKS__[p])) {
    const pack = file ? await readPackage(file) : undefined
    checkAbort(signal)
    return withIdleLimit(signal, 21000, (child, pulse) =>
      loadPacked(
        paths,
        child,
        (n, total) => {
          pulse()
          report(n, total)
        },
        pack,
      ),
    )
  }
  if (file || standalone) throw Error('请在支持 gzip 解压的系统浏览器中打开')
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

// Preparation begins during file selection and calibration. The analysis and
// camera can join the same operation and detach independently. No private
// video or pose result is retained here.
type Preparation = {
  controller: AbortController
  listeners: Set<ModelProgress>
  result: Promise<PoseAssets>
  loaded: number
  total: number
  done: boolean
}
const preparations = new Map<boolean, Preparation>()
export function useWorkerModel() {
  return (
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    typeof VideoDecoder !== 'undefined' &&
    simdSupported()
  )
}
export function requestPoseAssets(worker: boolean, signal: AbortSignal, report: ModelProgress, file?: Blob) {
  return new Promise<PoseAssets>((resolve, reject) => {
    checkAbort(signal)
    let job = preparations.get(worker)
    if (job?.controller.signal.aborted) job = undefined
    if (!job) {
      const controller = new AbortController()
      const listeners = new Set<ModelProgress>()
      const result = Promise.resolve().then(() =>
        loadPoseAssets(
          worker,
          controller.signal,
          (loaded, total) => {
            job!.loaded = loaded
            job!.total = total
            listeners.forEach((fn) => fn(loaded, total))
          },
          file,
        ),
      )
      job = { controller, listeners, result, loaded: 0, total: 0, done: false }
      preparations.set(worker, job)
      result.then(
        () => {
          job!.done = true
        },
        () => {
          if (preparations.get(worker) === job) preparations.delete(worker)
        },
      )
    }
    const entry = job
    const listener: ModelProgress = (n, total) => report(n, total)
    const detach = () => {
      signal.removeEventListener('abort', abort)
      entry.listeners.delete(listener)
      if (!entry.listeners.size && !entry.done && preparations.get(worker) === entry) {
        preparations.delete(worker)
        entry.controller.abort()
      }
    }
    const abort = () => {
      detach()
      reject(signal.reason ?? new DOMException('用户已取消', 'AbortError'))
    }
    entry.listeners.add(listener)
    signal.addEventListener('abort', abort, { once: true })
    if (entry.total) listener(entry.loaded, entry.total)
    entry.result.then(
      (files) => {
        detach()
        resolve(files)
      },
      (e) => {
        detach()
        reject(e)
      },
    )
  })
}
