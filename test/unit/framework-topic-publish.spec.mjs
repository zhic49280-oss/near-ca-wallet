// useWalletStore 主题桥（UI 层唯一实现）真实行为测试（Node）。
//
// 旧分片走独立全局键 __NEARCA_FRAMEWORK_TOPICS__，因此该键必须在模块求值时就发布；
// 同时暴露只读计数，供 E2E/诊断证明「主题确实被分发」，而不是再次静默掉落。
import { describe, expect, it } from 'vitest';
import { getFrameworkNotifyStats, notifyFrameworkState } from '../../src/app/store/useWalletStore.js';

describe('useWalletStore · 主题桥发布', () => {
  it('模块求值即发布 __NEARCA_FRAMEWORK_TOPICS__，且 notify 与命名导出同源', () => {
    const bridge = globalThis.__NEARCA_FRAMEWORK_TOPICS__;
    expect(bridge).toBeTruthy();
    expect(typeof bridge.notify).toBe('function');
    expect(typeof bridge.getStats).toBe('function');
    expect(bridge.notify).toBe(notifyFrameworkState);
  });

  it('每次 notify 都计数（含主题明细），空主题归一为 *', () => {
    const bridge = globalThis.__NEARCA_FRAMEWORK_TOPICS__;
    const before = bridge.getStats();

    bridge.notify('lang');
    bridge.notify('lang');
    bridge.notify('');

    const after = bridge.getStats();
    expect(after.dispatched - before.dispatched).toBe(3);
    expect(after.lastTopic).toBe('*');
    expect(after.topics.lang - (before.topics.lang || 0)).toBe(2);
    expect(after.topics['*'] - (before.topics['*'] || 0)).toBe(1);
  });

  it('getStats 返回快照副本，外部改写不影响内部计数', () => {
    const bridge = globalThis.__NEARCA_FRAMEWORK_TOPICS__;
    const stats = bridge.getStats();
    stats.dispatched = -1;
    stats.topics.lang = -1;

    expect(bridge.getStats().dispatched).toBeGreaterThanOrEqual(0);
    expect(getFrameworkNotifyStats().topics.lang).toBeGreaterThanOrEqual(0);
  });
});
