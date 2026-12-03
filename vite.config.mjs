import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function cleanStaleChunksPlugin() {
  return {
    name: 'nexus-clean-stale-chunks',
    buildStart() {
      const chunksDir = path.resolve(__dirname, 'src', 'chunks');
      fs.rmSync(chunksDir, { recursive: true, force: true });
      fs.mkdirSync(chunksDir, { recursive: true });
    }
  };
}

// 浏览器 / Capacitor 生产构建：ESM 入口 + 按需动态分包（src/app-main.js + src/chunks/*.js）。
export default defineConfig({
  plugins: [preact(), cleanStaleChunksPlugin()],
  build: {
    outDir: path.resolve(__dirname, 'src'),
    emptyOutDir: false,
    minify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'src/app/main.jsx'),
      output: {
        format: 'es',
        entryFileNames: 'app-main.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        exports: 'named'
      }
    }
  }
});
