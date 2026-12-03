// store/state-core.mjs emitStateTopic 主题广播的真实行为测试（Node，无浏览器）。
//
// 广播实现在 src/app/store/state-core.mjs，降级顺序固定：
//   1) `registerTopicNotifier(fn)`（显式单测注入，最高优先级）；
//   2) `legacyHostPort('testHooks.notifyFrameworkState')`（框架通知器端口）；
//   3) `legacyHostPort('testHooks.topics').notify`（主题桥端口）；
//   4) `registerDefaultTopicNotifier(fn)`（useWalletStore 默认通道）；
//   5) 全缺失：带主题名 console.warn 一次（绝不静默丢弃），且不抛错。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLegacyHostPorts, registerLegacyHostPorts } from '../../src/app/store/host-ports.mjs';

const CORE_PATH = '../../src/app/store/state-core.mjs';

async function loadFreshCore() {
  vi.resetModules();
  const [core, hostPorts] = await Promise.all([
    import(CORE_PATH),
    import('../../src/app/store/host-ports.mjs')
  ]);
  hostPorts.clearLegacyHostPorts();
  core.registerTopicNotifier(null);
  core.registerDefaultTopicNotifier(null);
  return { core, hostPorts };
}

beforeEach(() => {
  clearLegacyHostPorts();
});

afterEach(() => {
  clearLegacyHostPorts();
});

describe('state · emitStateTopic 主题桥', () => {
  it('registerTopicNotifier 与 testHooks.notifyFrameworkState 优先于 testHooks.topics 和默认通道', async () => {
    const seen = [];
    const { core, hostPorts } = await loadFreshCore();
    core.registerTopicNotifier((topic) => seen.push(`explicit:${topic}`));
    hostPorts.registerLegacyHostPorts({
      'testHooks.notifyFrameworkState': (topic) => seen.push(`fw:${topic}`),
      'testHooks.topics': { notify: (topic) => seen.push(`topics:${topic}`) }
    });
    core.registerDefaultTopicNotifier((topic) => seen.push(`default:${topic}`));

    core.emitStateTopic('lang');
    core.registerTopicNotifier(null);
    core.emitStateTopic('balances');

    expect(seen).toEqual(['explicit:lang', 'fw:balances']);
  });

  it('notifyFrameworkState 缺失时回落到 testHooks.topics.notify，再回落到 defaultTopicNotifier', async () => {
    const seen = [];
    const { core, hostPorts } = await loadFreshCore();
    hostPorts.registerLegacyHostPorts({
      'testHooks.topics': { notify: (topic) => seen.push(topic) }
    });
    core.emitStateTopic('swap');
    expect(seen).toEqual(['swap']);

    hostPorts.clearLegacyHostPorts();
    core.registerDefaultTopicNotifier((topic) => seen.push(`default:${topic}`));
    core.emitStateTopic('earn');
    expect(seen).toEqual(['swap', 'default:earn']);
  });

  it('testHooks.notifyFrameworkState 非函数时降到 testHooks.topics.notify，不再静默 no-op', async () => {
    const seen = [];
    const { core, hostPorts } = await loadFreshCore();
    hostPorts.registerLegacyHostPorts({
      'testHooks.notifyFrameworkState': { usePanelProps: () => null },
      'testHooks.topics': { notify: (topic) => seen.push(topic) }
    });
    core.emitStateTopic('perp');
    expect(seen).toEqual(['perp']);
  });

  it('桥全部缺失：只 warn 一次（带主题名）、不抛错、后续调用保持静默', async () => {
    // warn-once 标记在核心模块级状态里，必须用一份全新的核心实例验证。
    const { core } = await loadFreshCore();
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
    const { core, hostPorts } = await loadFreshCore();
    hostPorts.registerLegacyHostPorts({
      'testHooks.topics': {
        notify: () => {
          throw new Error('boom');
        }
      }
    });
    expect(() => core.emitStateTopic('wallet')).not.toThrow();
    core.registerTopicNotifier(() => {
      throw new Error('boom');
    });
    expect(() => core.emitStateTopic('wallet')).not.toThrow();
  });
});
