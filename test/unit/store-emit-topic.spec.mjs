// state/000-store.emitStateTopic 主题广播的真实行为测试（Node，无浏览器）。
//
// 背景（本卡修复的 P2）：
// - vite 以 IIFE 打包 framework-ui 时，产物末尾会把 `NearCAFramework` 重新赋值为「命名导出集合」，
//   覆盖 main.jsx 里手写的字面量命名空间；旧层 emitStateTopic 只认命名空间上的
//   `notifyFrameworkState`，缺失时 `typeof` 守卫静默 no-op，Preact 订阅者收不到任何主题。
// - 修复后广播实现在 src/app/store/state-core.mjs，降级顺序固定：
//   1) `NearCAFramework.notifyFrameworkState`（main.jsx 命名导出，浏览器里的主路径）；
//   2) 独立主题桥 `NearCAStateTopics.notify`（兼容旧键 `__NEARCA_FRAMEWORK_TOPICS__`，
//      由 useWalletStore 在模块求值时发布，不受命名空间被覆盖影响）；
//   3) 两路都没有：带主题名 console.warn 一次（绝不静默丢弃），且不抛错。
//
// 这里加载真实拼接产物 src/state.js（先 npm run build）验证旧分片 delegate 的对外行为。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.resolve(HERE, '../../src/app-bundle.js');
const CORE_PATH = '../../src/app/store/state-core.mjs';

/** 每次取一份全新的 state 分片实例。 */
function loadFreshState() {
  const resolved = require.resolve(STATE_PATH);
  delete require.cache[resolved];
  const st = require(STATE_PATH).state;
  // 产物求值会重新发布 NearCAFramework（带 notifyFrameworkState）；本测试要自己控制主题桥，先摘掉。
  delete globalThis.NearCAFramework;
  return st;
}

function clearBridges() {
  delete globalThis.__NEARCA_FRAMEWORK_TOPICS__;
  delete globalThis.NearCAStateTopics;
  delete globalThis.NearCAFramework;
}

beforeEach(() => {
  // 让 state 分片按「宿主桥缺失 → Node require 同一 ESM 模块」这一路解析核心（走真实产物路径）。
  delete globalThis.NearCAStateCore;
});

afterEach(() => {
  clearBridges();
});

describe('state · emitStateTopic 主题桥', () => {
  it('NearCAFramework.notifyFrameworkState 优先：即使独立主题桥也在，也只走命名导出', () => {
    const seen = [];
    const state = loadFreshState();
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(`fw:${topic}`) };
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(`topics:${topic}`) };
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`legacy:${topic}`) };

    state.emitStateTopic('lang');
    state.emitStateTopic('balances');

    expect(seen).toEqual(['fw:lang', 'fw:balances']);
  });

  it('命名导出缺失时回落到独立主题桥（新键 NearCAStateTopics 与旧键别名都可用）', () => {
    const seen = [];
    const state = loadFreshState();
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(topic) };
    state.emitStateTopic('swap');
    expect(seen).toEqual(['swap']);

    delete globalThis.NearCAStateTopics;
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`legacy:${topic}`) };
    state.emitStateTopic('earn');
    expect(seen).toEqual(['swap', 'legacy:earn']);
  });

  it('命名空间存在但没有 notifyFrameworkState 时也要降到主题桥，不再静默 no-op', () => {
    const seen = [];
    const state = loadFreshState();
    globalThis.NearCAFramework = { default: {}, usePanelProps: () => null };
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(topic) };
    state.emitStateTopic('perp');
    expect(seen).toEqual(['perp']);
  });

  it('桥全部缺失：只 warn 一次（带主题名）、不抛错、后续调用保持静默', async () => {
    // warn-once 标记在核心模块级状态里，必须用一份全新的核心实例验证。
    vi.resetModules();
    const core = await import(CORE_PATH);
    const warns = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warns.push(args.map(String).join(' '));
    try {
      expect(() => {
        core.emitStateTopic('lang');
        core.emitStateTopic('lang');
        core.emitStateTopic('perp');
      }).not.toThrow();
    } finally {
      console.warn = originalWarn;
    }

    expect(warns.length).toBe(1);
    expect(warns[0]).toContain('lang');
    expect(warns[0]).toMatch(/bridge|notify/i);
  });

  it('主题桥抛错时被吞掉，不把异常抛给调用方（状态写入不得因此失败）', () => {
    const state = loadFreshState();
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = {
      notify: () => {
        throw new Error('boom');
      }
    };
    expect(() => state.emitStateTopic('wallet')).not.toThrow();
  });
});
