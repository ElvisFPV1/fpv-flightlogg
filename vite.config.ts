/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';

const cesiumSource = 'node_modules/cesium/Build/Cesium';
const cesiumBaseUrl = 'cesium';

/** Writes sw.js with the names of all built files, so the app starts without network */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = Object.keys(bundle)
          .filter((f) => !/\.(map|html)$/.test(f) && !f.startsWith(cesiumBaseUrl))
          .concat('icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest')
          .sort();
        const html = bundle['index.html'];
        const version = createHash('sha256')
          .update(files.join() + (html?.type === 'asset' ? html.source : ''))
          .digest('hex')
          .slice(0, 12);
        const cesium = JSON.parse(readFileSync('node_modules/cesium/package.json', 'utf8')).version as string;
        const source = readFileSync('src/sw.js', 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', version).replace('__CESIUM__', cesium);
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  };
}

// base './' keeps the build portable (static hosting or a Tauri wrapper later)
export default defineConfig({
  base: './',
  define: {
    CESIUM_BASE_URL: JSON.stringify(cesiumBaseUrl),
  },
  plugins: [
    react(),
    serviceWorker(),
    viteStaticCopy({
      targets: [
        { src: `${cesiumSource}/ThirdParty`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: `${cesiumSource}/Workers`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: `${cesiumSource}/Assets`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: `${cesiumSource}/Widgets`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
      ],
    }),
  ],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 6000, target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'] },
});
