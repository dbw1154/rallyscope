import { build } from 'esbuild'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

// Whitelist build products only. No footage, test fixtures, user settings or
// offline reviews are read by this command or deployed with the site.
const names = readdirSync('dist/assets')
function entry(pattern) {
  const hits = names.filter((name) => pattern.test(name))
  if (hits.length !== 1) throw Error('Expected one build asset for ' + pattern)
  return 'dist/assets/' + hits[0]
}
const pack = (source) => gzipSync(source, { level: 9 }).toString('base64')
async function code(pattern, workers) {
  // Resolve Vite's lazy imports inside each execution context so a file://
  // launch never has to fetch modules from adjacent files or an HTTP server.
  const result = await build({
    entryPoints: [entry(pattern)],
    bundle: true,
    write: false,
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    minify: true,
    legalComments: 'none',
    // Static CSS is already embedded below. A Vite preload hint on the
    // optional HEVC decoder would point outside the single-file document.
    plugins: [
      {
        name: 'embedded-preloads',
        setup(builder) {
          builder.onLoad({ filter: /\.js$/ }, ({ path }) => ({
            contents: readFileSync(path, 'utf8').replace(/__vite__mapDeps\(\[[\d,\s]*\]\)/g, '[]'),
            loader: 'js',
          }))
        },
      },
    ],
  })
  let found = []
  const script = result.outputFiles[0].text.replace(
    /new URL\(["'][^"']*assets\/(scan|pose)\.worker-[\w-]+\.js["'],import\.meta\.url\)/g,
    (_, id) => {
      found.push(id)
      return 'globalThis.__rallyFiles.' + id
    },
  )
  if (found.sort().join(',') !== workers) throw Error('Offline worker layout changed for ' + pattern)
  return pack(script)
}

const scripts = {
  index: await code(/^index-.*\.js$/, 'pose,scan'),
  scan: await code(/^scan\.worker-.*\.js$/, 'pose'),
  pose: await code(/^pose\.worker-.*\.js$/, ''),
}
const assets = {}
for (const name of ['icon.svg', 'practice.svg', 'assets/portable-v3.txt']) {
  assets[name] = pack(readFileSync('dist/' + name))
}
const models = {}
for (const file of readdirSync('dist/models/blocks').sort()) {
  if (!/^[a-f0-9]{64}\.bin$/.test(file)) throw Error('Unexpected model asset')
  models[file.slice(0, -4)] = readFileSync('dist/models/blocks/' + file).toString('base64')
}
if (!Object.keys(models).length) throw Error('Missing model files')

async function start() {
  function read(id) {
    const node = document.getElementById(id)
    const value = JSON.parse(node.textContent)
    node.remove()
    return value
  }
  function bytes(b64) {
    const raw = atob(b64)
    const data = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i)
    return data
  }
  const url = (parts, type = 'text/javascript') => URL.createObjectURL(new Blob(parts, { type }))
  const unpack = async (packed) =>
    new Response(new Blob([bytes(packed)]).stream().pipeThrough(new DecompressionStream('gzip'))).blob()
  try {
    if (!crypto.subtle || typeof DecompressionStream !== 'function') throw Error('Browser unsupported')
    const files = (globalThis.__rallyFiles = {})
    const { index, scan, pose } = read('rallyscope-app')
    for (const [digest, data] of Object.entries(read('rallyscope-models'))) {
      files['models/blocks/' + digest + '.bin'] = url([bytes(data)], 'application/octet-stream')
    }
    for (const [name, data] of Object.entries(read('rallyscope-static'))) {
      files[name] = url([await unpack(data)], name.endsWith('.svg') ? 'image/svg+xml' : 'text/plain')
    }
    const poseCode = await unpack(pose)
    files.pose = url([poseCode])
    // Give the child worker its own local URL in opaque file:// contexts.
    const prefix =
      'globalThis.__rallyFiles={pose:URL.createObjectURL(new Blob([' +
      JSON.stringify(await poseCode.text()) +
      '],{type:"text/javascript"}))};\n'
    files.scan = url([prefix, await unpack(scan)])
    await import(url([await unpack(index)]))
  } catch (error) {
    document.getElementById('root').textContent =
      '无法启动离线版。请在电脑上使用新版 Edge 或 Chrome 打开完整的 HTML 文件。'
    console.error(error)
  }
}

const css = readFileSync(entry(/^index-.*\.css$/), 'utf8').replace(/<\/style/gi, '<\\/style')
const notices = readFileSync('dist/third-party-notices.txt', 'utf8').replaceAll('-->', '—>')
const html =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; connect-src blob: data:; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; worker-src blob:; media-src blob:; img-src blob: data:; style-src 'unsafe-inline'\">" +
  '<title>Rallyscope · 离线版</title><!--' +
  notices +
  '--><style>' +
  css +
  '</style></head>' +
  '<body><div id="root">正在打开离线版…</div>' +
  '<script id="rallyscope-models" type="application/json">' +
  JSON.stringify(models) +
  '</script>' +
  '<script id="rallyscope-static" type="application/json">' +
  JSON.stringify(assets) +
  '</script>' +
  '<script id="rallyscope-app" type="application/json">' +
  JSON.stringify(scripts) +
  '</script>' +
  '<script type="module">(' +
  start.toString() +
  ')()</script></body></html>'
mkdirSync('dist-ssr', { recursive: true })
const file = 'dist-ssr/Rallyscope-3.2.html'
writeFileSync(file, html)
console.log(
  file,
  (Buffer.byteLength(html) / 1e6).toFixed(2) + ' MB',
  Object.keys(models).length + ' model blocks',
)
