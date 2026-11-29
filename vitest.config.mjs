import { defineConfig } from 'vitest/config';

// 新的真实行为测试放在 test/unit/*.spec.mjs，与旧的 node --test（test/*.test.js）并存。
export default defineConfig({
  test: {
    include: ['test/unit/**/*.spec.mjs'],
    environment: 'node',
    testTimeout: 20000
  }
});
