// UI · PanelSlot 注册契约（真实调用 store 模块，替代原先「读 useWalletStore.js 源码找 export function」）。
//
// 单根 Preact 树的 mount* 调用方只依赖这一条契约：先 registerPanelSlot(slotId) 登记，
// isPanelSlotRegistered(slotId) 才为 true；卸载函数必须让登记失效。
// 组件内部订阅（usePanelProps 的 useState/useEffect）依赖 Preact 渲染，由
// test/*-preact-e2e.test.js 在真实 Chrome 中覆盖。
import { describe, expect, it } from 'vitest';
import {
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps
} from '../../src/app/store/useWalletStore.js';

describe('PanelSlot 注册生命周期', () => {
  it('register 后登记生效，调用卸载函数后失效', () => {
    const slot = 'spec-slot-a';
    expect(isPanelSlotRegistered(slot)).toBe(false);
    const unregister = registerPanelSlot(slot);
    expect(isPanelSlotRegistered(slot)).toBe(true);
    unregister();
    expect(isPanelSlotRegistered(slot)).toBe(false);
  });

  it('不同 slot 互不影响，空 slotId 静默 no-op', () => {
    const a = registerPanelSlot('spec-slot-b');
    const b = registerPanelSlot('spec-slot-c');
    expect(isPanelSlotRegistered('spec-slot-b')).toBe(true);
    expect(isPanelSlotRegistered('spec-slot-c')).toBe(true);
    a();
    expect(isPanelSlotRegistered('spec-slot-b')).toBe(false);
    expect(isPanelSlotRegistered('spec-slot-c')).toBe(true);
    b();

    expect(isPanelSlotRegistered('')).toBe(false);
    expect(isPanelSlotRegistered(undefined)).toBe(false);
    const noop = registerPanelSlot('');
    expect(typeof noop).toBe('function');
    expect(() => noop()).not.toThrow();
    expect(isPanelSlotRegistered('')).toBe(false);
  });
});

describe('setPanelProps / clearPanelProps 对未订阅 slot 的容错', () => {
  it('未挂载的 slot 推 props 不抛错，clear 同样安全', () => {
    expect(() => setPanelProps('spec-slot-never-mounted', { a: 1 })).not.toThrow();
    expect(() => clearPanelProps('spec-slot-never-mounted')).not.toThrow();
    expect(() => setPanelProps('', { a: 1 })).not.toThrow();
    expect(() => setPanelProps(undefined)).not.toThrow();
    expect(() => clearPanelProps(undefined)).not.toThrow();
  });
});
