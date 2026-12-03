import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 专供 Node 回归与 Vitest 契约测试读取的单一 CJS/IIFE 产物（不随 dist/android/ios 发版）。
export default defineConfig({
  plugins: [preact()],
  build: {
    outDir: path.resolve(__dirname, 'src'),
    emptyOutDir: false,
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: path.resolve(__dirname, 'src/app/main.node.jsx'),
      name: 'NexusAppBundle',
      formats: ['iife'],
      fileName: () => 'app-bundle.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        exports: 'named',
        footer:
          "if (typeof module !== 'undefined' && module.exports) { module.exports = (typeof globalThis !== 'undefined' && globalThis.__NEARCA_NODE_SURFACE__) || {}; }"
      }
    }
  }
});
