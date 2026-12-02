import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [preact()],
  build: {
    outDir: path.resolve(__dirname, 'src'),
    emptyOutDir: false,
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: path.resolve(__dirname, 'src/app/main.jsx'),
      name: 'NearCAFramework',
      formats: ['iife'],
      fileName: () => 'app-bundle.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        exports: 'named',
        // Node 旧单测直接 require 产物：导出旧表面（NearCAUI/NearCAState/... 合并后的扁平 API + 命名空间）。
        // 浏览器里没有 module，footer 不生效。
        footer: "if (typeof module !== 'undefined' && module.exports) { module.exports = (typeof globalThis !== 'undefined' && globalThis.__NEARCA_NODE_SURFACE__) || {}; }"
      }
    }
  }
});
