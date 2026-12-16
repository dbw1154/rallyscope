import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'fflate'
import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// GitHub Pages compresses the response, so Content-Length is not the
// number of bytes a browser's ReadableStream will actually yield.
const modelFiles = [
  'pose_landmarker_lite.task',
  ...['internal', 'module_internal', 'nosimd_internal'].flatMap((name) =>
    ['js', 'wasm'].map((ext) => 'wasm/vision_wasm_' + name + '.' + ext),
  ),
]
const modelInfo = Object.fromEntries(
  modelFiles.map((path) => {
    const bytes = readFileSync('public/models/' + path)
    return [path, { size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex') }]
  }),
)

// Split the compressed stream at fixed offsets. Each successful request can be
// verified and resumed on a different connection without relying on Range.
const blocks = new Map<string, Uint8Array>()
function packagedFiles() {
  const step = 320 * 1024
  return Object.fromEntries(
    modelFiles.map((path) => {
      const packed = gzipSync(readFileSync('public/models/' + path), { level: 8, mtime: 0 })
      const parts = []
      for (let offset = 0; offset < packed.length; offset += step) {
        const data = packed.subarray(offset, offset + step)
        const digest = createHash('sha256').update(data).digest('hex')
        blocks.set(digest, data)
        parts.push([digest, data.length])
      }
      return [path, parts]
    }),
  )
}

export default defineConfig(({ mode, command }) => ({
  base: process.env.VITE_BASE_PATH || '/',
  define: {
    __POSE_FILES__: JSON.stringify(modelInfo),
    __POSE_BLOCKS__: JSON.stringify(command === 'build' ? packagedFiles() : {}),
  },
  worker: { format: 'es' },
  // Offline reviews are complete HTML documents with embedded private video.
  // Restrict dependency discovery to the actual app entry.
  optimizeDeps: { entries: ['index.html'] },
  plugins: [
    react(),
    {
      // MediaPipe imports its ESM runtime dynamically. The development server
      // otherwise rejects this public asset when Vite adds its ?import flag.
      name: 'mediapipe-module',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          const request = req as { url?: string }
          if (request.url?.endsWith('/models/wasm/vision_wasm_module_internal.js?import')) {
            request.url = request.url.split('?')[0]
          }
          next()
        })
      },
    },
    tailwindcss(),
    {
      name: 'rallyscope-offline-assets',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        for (const [digest, source] of blocks)
          this.emitFile({ type: 'asset', fileName: 'models/blocks/' + digest + '.bin', source })
        // Produce a self-contained reader. Data is inserted on the device,
        // never in a build, and the reader has no network access.
        const entry = Object.values(bundle).find(
          (c) => c.type === 'chunk' && c.isEntry && c.facadeModuleId?.endsWith('index.html'),
        )
        if (!entry || entry.type !== 'chunk' || entry.imports.length)
          throw Error('Offline player must be a standalone module')
        const css = Object.values(bundle)
          .map((c) => (c.type === 'asset' && c.fileName.endsWith('.css') ? c.source : ''))
          .join('')
        const source = entry.code.replace(/<\/script/gi, '<\\/script')
        const licenses = readFileSync('public/third-party-notices.txt', 'utf8')
          .replace(/\r\n/g, '\n')
          .replace(/-->/g, '—>')
        const page =
          '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
          "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; media-src blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:\">" +
          '<title>Rallyscope · 离线复盘</title><!--' +
          licenses +
          '--><style id="review-css">' +
          css +
          '</style></head><body><div id="root">正在打开本机复盘…</div>' +
          '<!--local-review-data--><script type="module">' +
          source +
          '</script></body></html>'
        this.emitFile({ type: 'asset', fileName: 'assets/portable-v3.txt', source: page })
        // Include lazy chunks even if the user has never opened the camera.
        const assets = Object.keys(bundle)
          .filter((path) => path.startsWith('assets/'))
          .sort()
        if (!assets.includes('assets/portable-v3.txt')) assets.push('assets/portable-v3.txt')
        this.emitFile({
          type: 'asset',
          fileName: 'offline-assets.js',
          source: `self.offlineAssets = ${JSON.stringify(assets)};`,
        })
      },
    },
    ...(mode === 'https' || process.env.VITE_HTTPS === 'true' ? [basicSsl()] : []),
  ],
  server: {
    host: true,
    port: 5173,
    watch: { ignored: ['**/视频素材', '**/视频素材/**', '**/.codex-attachments/**'] },
    fs: {
      // Preserve Vite's default deny list and exclude local practice material.
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/视频素材/**', '**/.codex-attachments/**'],
    },
  },
}))
