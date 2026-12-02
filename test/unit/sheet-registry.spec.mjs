// Infra · 底部面板堆叠 / 关闭顺序 / 滚动锁计数真实行为测试（不读源码）。
// 覆盖：同面板重复打开不重复持锁、栈顶顺序、closeAll 栈顶→栈底、互斥打开计划、锁计数归零。
import { describe, expect, it } from 'vitest';
import {
  createSheetRegistry,
  planSheetOpen,
  shouldLockSheetScroll
} from '../../src/infra/sheet-registry.mjs';

describe('Infra · createSheetRegistry', () => {
  it('打开/关闭：每层面板持一把滚动锁，全部关闭后归零', () => {
    const reg = createSheetRegistry();
    expect(reg.scrollLockCount()).toBe(0);
    expect(reg.isScrollLocked()).toBe(false);

    const a = reg.open('sheet-send');
    expect(a).toMatchObject({ opened: true, reopened: false, top: 'sheet-send', scrollLockCount: 1 });
    const b = reg.open('sheet-token-picker');
    expect(b).toMatchObject({ opened: true, top: 'sheet-token-picker', scrollLockCount: 2 });
    expect(reg.openIds()).toEqual(['sheet-send', 'sheet-token-picker']);

    const closedTop = reg.close('sheet-token-picker');
    expect(closedTop).toMatchObject({ closed: true, closedId: 'sheet-token-picker', top: 'sheet-send', scrollLockCount: 1 });
    const closedLast = reg.close('sheet-send');
    expect(closedLast).toMatchObject({ closed: true, closedId: 'sheet-send', top: null, scrollLockCount: 0 });
    expect(reg.isScrollLocked()).toBe(false);
  });

  it('同一面板重复打开只保留一份并置顶，不重复持锁', () => {
    const reg = createSheetRegistry();
    reg.open('sheet-a');
    reg.open('sheet-b');
    const again = reg.open('sheet-a');
    expect(again).toMatchObject({ opened: true, reopened: true });
    expect(again.openIds).toEqual(['sheet-b', 'sheet-a']);
    expect(reg.scrollLockCount()).toBe(2);
    expect(reg.top()).toBe('sheet-a');
  });

  it('closeAll 按栈顶→栈底返回关闭顺序并清零锁', () => {
    const reg = createSheetRegistry();
    reg.open('sheet-a');
    reg.open('sheet-b');
    reg.open('sheet-c');
    const all = reg.closeAll();
    expect(all.closedIds).toEqual(['sheet-c', 'sheet-b', 'sheet-a']);
    expect(all.openIds).toEqual([]);
    expect(all.scrollLockCount).toBe(0);
    expect(reg.closeAll().closedIds).toEqual([]);
  });

  it('closeTop 关最上一层；关闭不存在/空 id 幂等', () => {
    const reg = createSheetRegistry();
    reg.open('sheet-a');
    reg.open('sheet-b');
    expect(reg.closeTop()).toMatchObject({ closed: true, closedId: 'sheet-b', top: 'sheet-a' });
    expect(reg.close('sheet-missing')).toMatchObject({ closed: false, closedId: null });
    expect(reg.open('')).toMatchObject({ opened: false });
    expect(reg.scrollLockCount()).toBe(1);
  });
});

describe('Infra · planSheetOpen（互斥打开）', () => {
  it('打开新面板前先关闭其它面板（栈顶优先），新面板独占一层', () => {
    const plan = planSheetOpen(['sheet-send', 'sheet-token-picker'], 'sheet-hub');
    expect(plan.closeIds).toEqual(['sheet-token-picker', 'sheet-send']);
    expect(plan.openIds).toEqual(['sheet-hub']);
    expect(plan.top).toBe('sheet-hub');
    expect(plan.scrollLockCount).toBe(1);
  });

  it('重复打开同一面板无需关闭任何面板', () => {
    const plan = planSheetOpen(['sheet-a'], 'sheet-a');
    expect(plan.closeIds).toEqual([]);
    expect(plan.openIds).toEqual(['sheet-a']);
  });

  it('无目标面板时保持现状', () => {
    const plan = planSheetOpen(['sheet-a', 'sheet-b'], '');
    expect(plan.closeIds).toEqual([]);
    expect(plan.openIds).toEqual(['sheet-a', 'sheet-b']);
    expect(plan.scrollLockCount).toBe(2);
  });
});

describe('Infra · shouldLockSheetScroll', () => {
  it('有任一打开面板即锁滚动，全部关闭解除', () => {
    expect(shouldLockSheetScroll([])).toBe(false);
    expect(shouldLockSheetScroll(['sheet-a'])).toBe(true);
    expect(shouldLockSheetScroll([null, 'sheet-b'])).toBe(true);
    expect(shouldLockSheetScroll(0)).toBe(false);
    expect(shouldLockSheetScroll(1)).toBe(true);
  });
});
