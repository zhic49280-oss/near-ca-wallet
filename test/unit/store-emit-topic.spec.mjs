// state/000-store.emitStateTopic 主题桥真实行为测试（Node，无浏览器）。
//
// 背景（本卡修复的根因）：
// - vite 以 IIFE 打包 framework-ui 时，产物末尾会把 `NearCAFramework` 重新赋值为「命名导出集合」，
//   覆盖 main.jsx 里手写的那个字面量命名空间；因此只要 main.jsx 没有 `export` 某成员，
//   浏览器里 `window.NearCAFramework.<成员>` 恒为 undefined。
// - 旧层 emitStateTopic 只认 `NearCAFramework.notifyFrameworkState`，缺失时 `typeof` 守卫静默 no-op，
//   Preact 订阅者收不到任何主题。
//
// 这里加载真实拼接产物 src/state.js（先 npm run build），断言：
// 1) 独立全局键 `__NEARCA_FRAMEWORK_TOPICS__` 优先被使用（不再依赖会被覆盖的命名空间）；
// 2) 独立键缺失时回落到命名导出（main.jsx 现已 export notifyFrameworkState）；
// 3) 两者都缺失时只告警一次（带主题名）且不抛错——不允许再静默丢弃。
import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_PATH = path.resolve(HERE, '../../src/state.js');

/** 每次取一份全新的 state 分片实例，保证「只告警一次」的闭包标记可独立验证。 */
function loadFreshState() {
  const resolved = require.resolve(STATE_PATH);
  delete require.cache[resolved];
  return require(STATE_PATH);
}

function clearBridges() {
  delete globalThis.__NEARCA_FRAMEWORK_TOPICS__;
  delete globalThis.NearCAFramework;
}

afterEach(() => {
  clearBridges();
});

describe('state · emitStateTopic 主题桥', () => {
  it('独立全局键优先：notify 收到每条主题，不再走会被 IIFE 覆盖的命名空间', () => {
    const state = loadFreshState();
    const seen = [];
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = { notify: (topic) => seen.push(`bridge:${topic}`) };
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(`fw:${topic}`) };

    state.emitStateTopic('lang');
    state.emitStateTopic('balances');

    expect(seen).toEqual(['bridge:lang', 'bridge:balances']);
  });

  it('独立键缺失时回落到 NearCAFramework.notifyFrameworkState（main.jsx 命名导出）', () => {
    const state = loadFreshState();
    const seen = [];
    globalThis.NearCAFramework = { notifyFrameworkState: (topic) => seen.push(topic) };

    state.emitStateTopic('swap');

    expect(seen).toEqual(['swap']);
  });

  it('桥全部缺失：只 warn 一次（带主题名）、不抛错、后续调用保持静默', () => {
    const state = loadFreshState();
    const warns = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warns.push(args.map(String).join(' '));
    try {
      expect(() => {
        state.emitStateTopic('lang');
        state.emitStateTopic('lang');
        state.emitStateTopic('perp');
      }).not.toThrow();
    } finally {
      console.warn = originalWarn;
    }

    expect(warns.length).toBe(1);
    expect(warns[0]).toContain('lang');
    expect(warns[0]).toMatch(/bridge|notify/i);
  });

  it('桥抛错时被吞掉，不把异常抛给调用方（状态写入不得因此失败）', () => {
    const state = loadFreshState();
    globalThis.__NEARCA_FRAMEWORK_TOPICS__ = {
      notify: () => {
        throw new Error('boom');
      }
    };

    expect(() => state.emitStateTopic('wallet')).not.toThrow();
  });
});
