import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

declare const process: { env: { VITE_HTTPS?: string; VITE_BASE_PATH?: string } };

export default defineConfig(({ mode }) => ({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'rallyscope-offline-assets',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        // Include lazy chunks even if the user has never opened the camera.
        const assets = Object.keys(bundle).filter(path => path.startsWith('assets/')).sort();
        this.emitFile({
          type: 'asset',
          fileName: 'offline-assets.js',
          source: `self.offlineAssets = ${JSON.stringify(assets)};`,
        });
      },
    },
    ...(mode === 'https' || process.env.VITE_HTTPS === 'true' ? [basicSsl()] : []),
  ],
  server: { host: true, port: 5173 },
}));
