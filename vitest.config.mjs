import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// 新的真实行为测试放在 test/unit/*.spec.mjs，与旧的 node --test（test/*.test.js）并存。
// plugins 与 vite.config.mjs 一致：Node 环境也能直接 import src/app/components/*.jsx 里的纯函数做行为测试。
export default defineConfig({
  plugins: [preact()],
  test: {
    include: ['test/unit/**/*.spec.mjs'],
    environment: 'node',
    testTimeout: 20000
  }
});
