// The offline application fills this table with local blob URLs before
// loading React. The ordinary website always resolves the same-origin path.
const local = (globalThis as typeof globalThis & { __rallyFiles?: Record<string, string> }).__rallyFiles
export const standalone = !!local
export function assetPath(path: string) {
  if (!local) return import.meta.env.BASE_URL + path
  const url = local[path]
  if (!url) throw new Error('离线文件不完整，请重新打开完整版。')
  return url
}

export type PackedModel = Record<string, unknown>
// Only decode the inert data block. Never insert the document into the DOM,
// import scripts, or take URLs or expected hashes from a user-supplied file.
export async function readPackage(file: Blob): Promise<PackedModel> {
  if (file.size > 28 * 1024 * 1024) throw Error('请使用离线程序文件。')
  const text = await file.text()
  const tag = '<script id="rallyscope-models" type="application/json">'
  const start = text.indexOf(tag)
  const end = text.indexOf('</script>', start + tag.length)
  if (start < 0 || end < 0) throw Error('找不到模型文件。')
  const blocks = JSON.parse(text.slice(start + tag.length, end))
  if (!blocks || Array.isArray(blocks) || typeof blocks !== 'object') throw Error('模型数据无效。')
  return blocks
}

export function readPackedBytes(pack: PackedModel, digest: string, length: number) {
  const encoded = pack[digest]
  if (typeof encoded !== 'string' || encoded.length !== Math.ceil(length / 3) * 4)
    throw Error('模型版本不符。')
  const raw = atob(encoded)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes.buffer
}
