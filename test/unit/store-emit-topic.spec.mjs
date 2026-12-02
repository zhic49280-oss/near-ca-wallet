// store/state-core.mjs emitStateTopic 主题广播的真实行为测试（Node，无浏览器）。
//
// 广播实现在 src/app/store/state-core.mjs，降级顺序固定：
//   1) `NearCAFramework.notifyFrameworkState`（main.jsx 命名导出，浏览器里的主路径）；
//   2) 独立主题桥 `NearCAStateTopics.notify`（兼容旧键 `__NEARCA_FRAMEWORK_TOPICS__`，
//      由 useWalletStore 在模块求值时发布）；
//   3) 两路都没有：带主题名 console.warn 一次（绝不静默丢弃），且不抛错。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const CORE_PATH = '../../src/app/store/state-core.mjs';

async function loadFreshCore() {
  vi.resetModules();
  delete globalThis.NearCAFramework;
  return import(CORE_PATH);
}

function clearBridges() {
  delete globalThis.__NEARCA_FRAMEWORK_TOPICS__;
  delete globalThis.NearCAStateTopics;
  delete globalThis.NearCAFramework;
}

beforeEach(() => {
  clearBridges();
});

afterEach(() => {
  clearBridges();
});

describe('state · emitStateTopic 主题桥', () => {
  it('NearCAFramework.notifyFrameworkState 优先：即使独立主题桥也在，也只走命名导出', async () => {
    const seen = [];
    const core = await loadFreshCore();
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(`fw:${topic}`) };
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(`topics:${topic}`) };
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`legacy:${topic}`) };

    core.emitStateTopic('lang');
    core.emitStateTopic('balances');

    expect(seen).toEqual(['fw:lang', 'fw:balances']);
  });

  it('命名导出缺失时回落到独立主题桥（新键 NearCAStateTopics 与旧键别名都可用）', async () => {
    const seen = [];
    const core = await loadFreshCore();
    globalThis.NearCAStateTopics = { notify: (topic) => seen.push(topic) };
    core.emitStateTopic('swap');
    expect(seen).toEqual(['swap']);

    delete globalThis.NearCAStateTopics;
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`legacy:${topic}`) };
    core.emitStateTopic('earn');
    expect(seen).toEqual(['swap', 'legacy:earn']);
  });

  it('命名空间存在但没有 notifyFrameworkState 时也要降到主题桥，不再静默 no-op', async () => {
    const seen = [];
    const core = await loadFreshCore();
    globalThis.NearCAFramework = { default: {}, usePanelProps: () => null };
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(topic) };
    core.emitStateTopic('perp');
    expect(seen).toEqual(['perp']);
  });

  it('桥全部缺失：只 warn 一次（带主题名）、不抛错、后续调用保持静默', async () => {
    // warn-once 标记在核心模块级状态里，必须用一份全新的核心实例验证。
    const core = await loadFreshCore();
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

  it('主题桥抛错时被吞掉，不把异常抛给调用方（状态写入不得因此失败）', async () => {
    const core = await loadFreshCore();
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = {
      notify: () => {
        throw new Error('boom');
      }
    };
    expect(() => core.emitStateTopic('wallet')).not.toThrow();
  });
});
