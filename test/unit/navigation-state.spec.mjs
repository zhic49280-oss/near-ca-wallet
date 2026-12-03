// 导航/面板状态机真实行为测试：
// 1) 直接调用 src/domain/ui/navigation.mjs 的纯函数（known-answer）；
// 2) 通过端口注入装配 src/app/store/navigation.mjs，把 Domain 模块以 spy 形式注入
//    getExecution().uiNav，断言 UI 导航宿主确实执行 Domain 计划而不是另一套逻辑。
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as nav from '../../src/domain/ui/navigation.mjs';
import * as navStore from '../../src/app/store/navigation.mjs';
import * as stateCore from '../../src/app/store/state-core.mjs';
import { resetFormFields } from '../../src/app/store/dom.mjs';
import { globalHandlers, legacySurface } from '../../src/app/composition/nearca-ui.mjs';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('Domain · planNavTransition', () => {
  it('按 Tab 生成可见面板与导航高亮（Earn 复用 wallet 高亮）', () => {
    expect(nav.planNavTransition({ tab: 'swap', hasWallet: true, activeTab: 'wallet' })).toEqual({
      ok: true,
      activeTab: 'swap',
      navTarget: 'swap',
      rejected: false,
      scrollToTop: true,
      stopPerp: true,
      visibility: { wallet: false, swap: true, perp: false, earn: false, hub: false }
    });
    const earn = nav.planNavTransition({ tab: 'earn', hasWallet: true });
    expect(earn.activeTab).toBe('earn');
    expect(earn.navTarget).toBe('wallet');
    expect(earn.visibility.earn).toBe(true);
    expect(earn.visibility.wallet).toBe(false);
    const perp = nav.planNavTransition({ tab: 'perp', hasWallet: true });
    expect(perp.stopPerp).toBe(false);
  });

  it('非法 Tab 回退 wallet 并标记 rejected；无钱包不切页', () => {
    const bad = nav.planNavTransition({ tab: 'nope', hasWallet: true, activeTab: 'swap' });
    expect(bad.ok).toBe(true);
    expect(bad.activeTab).toBe('wallet');
    expect(bad.rejected).toBe(true);
    expect(bad.visibility.wallet).toBe(true);

    const noWallet = nav.planNavTransition({ tab: 'swap', hasWallet: false, activeTab: 'swap' });
    expect(noWallet.ok).toBe(false);
    expect(noWallet.reason).toBe('no_wallet');
    expect(noWallet.scrollToTop).toBe(false);
    expect(noWallet.visibility).toBeNull();
  });
});

describe('Domain · 返回栈（A→B→C 退两次回 A）', () => {
  it('相邻去重、上限截断与两次回退', () => {
    let stack = nav.recordNavVisit({ stack: [], tab: 'wallet' });
    stack = nav.recordNavVisit({ stack, tab: 'swap' });
    stack = nav.recordNavVisit({ stack, tab: 'swap' });
    stack = nav.recordNavVisit({ stack, tab: 'perp' });
    expect(stack).toEqual(['wallet', 'swap', 'perp']);

    const first = nav.planBackStack({ stack, currentTab: 'perp' });
    expect(first.ok).toBe(true);
    expect(first.target).toBe('swap');
    expect(first.stack).toEqual(['wallet', 'swap']);

    const second = nav.planBackStack({ stack: first.stack, currentTab: 'swap' });
    expect(second.ok).toBe(true);
    expect(second.target).toBe('wallet');
    expect(second.stack).toEqual(['wallet']);

    const third = nav.planBackStack({ stack: second.stack, currentTab: 'wallet' });
    expect(third.ok).toBe(false);
    expect(third.target).toBeNull();
    expect(third.stack).toEqual([]);
  });

  it('超过上限只保留最近 50 个 Tab，且不改入参数组', () => {
    const base = ['wallet'];
    let stack = base;
    for (let i = 0; i < 60; i += 1) {
      stack = nav.recordNavVisit({ stack, tab: i % 2 === 0 ? 'swap' : 'hub' });
    }
    expect(stack.length).toBe(nav.NAV_HISTORY_LIMIT);
    expect(stack[stack.length - 1]).toBe('hub');
    expect(base).toEqual(['wallet']);
    const other = ['wallet', 'swap'];
    nav.planBackStack({ stack: other, currentTab: 'swap' });
    expect(other).toEqual(['wallet', 'swap']);
  });
});

describe('Domain · 面板滚动锁定与恢复阈值', () => {
  it('锁定取 window.scrollY→html→body 第一个正值', () => {
    expect(nav.planSheetScrollLock({ hasOpenSheet: true, scrollY: 420, htmlScrollTop: 0, bodyScrollTop: 0 }).lockedScrollY).toBe(420);
    expect(nav.planSheetScrollLock({ hasOpenSheet: true, scrollY: 0, htmlScrollTop: 88, bodyScrollTop: 12 }).lockedScrollY).toBe(88);
    expect(nav.planSheetScrollLock({ hasOpenSheet: true, scrollY: -3, htmlScrollTop: 0, bodyScrollTop: 12 }).lockedScrollY).toBe(12);
    expect(nav.planSheetScrollLock({ hasOpenSheet: true }).lockedScrollY).toBe(0);
  });

  it('恢复阈值 1px：420 恢复、0.5 视为无有效滚动', () => {
    expect(nav.planSheetScrollLock({ hasOpenSheet: false, lockedScrollY: 420 })).toEqual({ lock: false, restoreY: 420, lockedScrollY: 0 });
    expect(nav.planSheetScrollLock({ hasOpenSheet: false, lockedScrollY: 0.5 }).restoreY).toBe(0);
    expect(nav.SHEET_SCROLL_RESTORE_MIN_PX).toBe(1);
  });

  it('面板重开计划：恢复 / 复位 / 不动', () => {
    expect(nav.planSheetScrollRestore({ restoreScroll: true, hasSaved: true, savedTop: 250 })).toEqual({ action: 'restore', top: 250, clearSaved: true });
    expect(nav.planSheetScrollRestore({ restoreScroll: true, hasSaved: true, savedTop: 0.5 })).toEqual({ action: 'reset', top: 0, clearSaved: true });
    expect(nav.planSheetScrollRestore({ restoreScroll: false, hasSaved: true, savedTop: 250, isResetTarget: true })).toEqual({ action: 'reset', top: 0, clearSaved: true });
    expect(nav.planSheetScrollRestore({ restoreScroll: false, isResetTarget: false })).toEqual({ action: 'none', top: 0, clearSaved: false });
    expect(nav.pickSheetScrollTop([0, 150, 300])).toBe(150);
    expect(nav.pickSheetScrollTop([])).toBe(0);
  });
});

describe('Domain · 下拉手势数学', () => {
  it('7px 死区与横向/向上取消', () => {
    expect(nav.planSheetDragStep({ dx: 0, dy: 6.99, dragging: false }).action).toBe('ignore');
    expect(nav.planSheetDragStep({ dx: 0, dy: 7, dragging: false })).toEqual({ action: 'start', offsetPx: 7 });
    expect(nav.planSheetDragStep({ dx: 12, dy: 9, dragging: false }).action).toBe('cancel');
    expect(nav.planSheetDragStep({ dx: 0, dy: -10, dragging: false }).action).toBe('cancel');
    expect(nav.planSheetDragStep({ dx: 0, dy: -10, dragging: true })).toEqual({ action: 'move', offsetPx: 0 });
  });

  it('阻尼 160px 起点、0.35 系数与关闭阈值 72–120px', () => {
    expect(nav.dampSheetDragOffset(100)).toBe(100);
    expect(nav.dampSheetDragOffset(160)).toBe(160);
    expect(nav.dampSheetDragOffset(200)).toBeCloseTo(174, 6);
    expect(nav.resolveSheetDismissThreshold(360)).toBe(90);
    expect(nav.resolveSheetDismissThreshold(200)).toBe(72);
    expect(nav.resolveSheetDismissThreshold(1000)).toBe(120);
    expect(nav.resolveSheetDismissThreshold(0)).toBe(90);
    expect(nav.shouldDismissSheet({ lastDy: 90, threshold: 90 })).toBe(true);
    expect(nav.shouldDismissSheet({ lastDy: 89.9, threshold: 90 })).toBe(false);
  });
});

describe('Domain · 关闭面板双清清单', () => {
  it('字段清单与 State 复位是副本，不改冻结源', () => {
    const fields = nav.resolveSheetResetFields();
    expect(fields.length).toBe(18);
    expect(fields[0]).toBe('earn-amount-in');
    expect(fields[fields.length - 1]).toBe('dapp-url-input');
    fields.push('x');
    expect(nav.resolveSheetResetFields().length).toBe(18);

    const clear = nav.resolveSheetStateClear();
    expect(clear.limitPickerSide).toBeNull();
    expect(clear.stakingAmountIn).toBe('');
    expect(clear.send).toEqual({ recipient: '', amount: '', detectedNetwork: null, quote: null });
    expect(clear.perp.fundingQuoting).toBe(false);
    expect(clear.perp.marketSearch).toBe('');
    const second = nav.resolveSheetStateClear();
    expect(second.send).not.toBe(clear.send);
  });
});

describe('接线 · store/navigation 执行 Domain 计划', () => {
  let domMap;
  let navCalls;
  let restoreEnv = null;
  let state;
  let navButtons;
  let sheets;
  let scrolled;
  let viewOf;
  let spiedUiNav;

  function makeElement(id) {
    const el = {
      id,
      value: '',
      textContent: '',
      innerHTML: '',
      offsetHeight: 0,
      dataset: {},
      style: { transform: '', transition: '', setProperty() {} },
      _classes: new Set(),
      _listeners: {},
      addEventListener(type, fn) { (el._listeners[type] = el._listeners[type] || []).push(fn); },
      removeEventListener() {},
      setAttribute(name, value) { el.dataset[name] = value; },
      removeAttribute() {},
      getAttribute(name) { return el.dataset[name] === undefined ? null : el.dataset[name]; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      classList: {
        add(...names) { names.forEach((n) => el._classes.add(n)); },
        remove(...names) { names.forEach((n) => el._classes.delete(n)); },
        toggle(name, force) {
          const on = force === undefined ? !el._classes.has(name) : Boolean(force);
          if (on) el._classes.add(name); else el._classes.delete(name);
          return on;
        },
        contains(name) { return el._classes.has(name); }
      }
    };
    return el;
  }

  function makeTestState() {
    const st = {
      wallets: [],
      activeWalletId: null,
      activeTab: 'wallet',
      expandedSymbol: null,
      lang: 'zh',
      currentLang: 'zh',
      swap: { panelMode: 'market', quoteData: null, amountIn: '', recipientAddress: '', activeOrder: null },
      limit: { amountIn: '', targetRate: '', errorMsg: '', pickerSide: null },
      staking: { amountIn: '' },
      perp: { marketSearch: '', fundingQuoting: false, inspectedCandleIdx: null },
      send: { recipient: '', amount: '', detectedNetwork: null, quote: null },
      mining: { minerAddress: '' },
      wc: { pendingProposal: null, pendingRequest: null },
      txModal: { currentItem: null },
      getActiveWallet() { return this.wallets.find((w) => w.id === this.activeWalletId) || null; },
      setLanguage(l) { this.lang = l; this.currentLang = l; }
    };
    return st;
  }

  function bindNav() {
    navStore.bindNavigationHost({
      $: (id) => domMap.get(id) || null,
      getState: () => state,
      showToast: () => {},
      renderAll: () => {},
      resetFormFields,
      getFramework: () => ({ clearPanelProps() {} }),
      getExecution: () => ({ uiNav: spiedUiNav }),
      clearContactsPickerTarget() {},
      resetBackupState() {},
      clearCrossQuoteTimer() {},
      isLangRenderBound: () => false,
      setSheetScrollPositions() {}
    });
  }

  beforeAll(() => {
    domMap = new Map();
    sheets = new Map();
    navButtons = nav.NAV_TABS.filter((t) => t !== 'earn').map((tab) => {
      const btn = makeElement(`nav-${tab}`);
      btn.dataset['data-tab'] = tab;
      btn.classList.add('nav-item');
      return btn;
    });
    viewOf = {};
    for (const view of nav.NAV_TABS) {
      const el = makeElement(`view-${view}`);
      el.classList.add('view-section', 'hidden');
      viewOf[view] = el;
      domMap.set(`view-${view}`, el);
    }
    for (const id of ['toast', 'sheet-backdrop', 'sheet-token-detail']) {
      const el = makeElement(id);
      domMap.set(id, el);
      if (id.startsWith('sheet-') && id !== 'sheet-backdrop') sheets.set(id, el);
    }
    if (!domMap.get('sheet-backdrop').classList) domMap.get('sheet-backdrop').classList = makeElement('x').classList;

    globalThis.document = {
      activeElement: null,
      documentElement: { lang: 'zh-CN', classList: makeElement('html').classList, style: { setProperty() {} }, scrollTop: 0 },
      body: makeElement('body'),
      createElement: () => makeElement(''),
      getElementById: (id) => domMap.get(id) || null,
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === '.nav-item') return navButtons;
        if (sel === '.bottom-sheet.open') return [...sheets.values()].filter((s) => s.classList.contains('open'));
        if (sel === '.bottom-sheet') return [...sheets.values()];
        return [];
      },
      addEventListener() {},
      removeEventListener() {}
    };
    globalThis.window = globalThis;
    scrolled = null;
    globalThis.scrollTo = (x, y) => { scrolled = [x, y]; };
    globalThis.fetch = async () => { throw new Error('network blocked in test'); };

    navCalls = [];
    const spy = (name) => (...args) => { navCalls.push(name); return nav[name](...args); };
    spiedUiNav = {
      planNavTransition: spy('planNavTransition'),
      recordNavVisit: spy('recordNavVisit'),
      planBackStack: spy('planBackStack'),
      planSheetScrollLock: spy('planSheetScrollLock'),
      planSheetScrollRestore: spy('planSheetScrollRestore'),
      clampSheetScrollTop: spy('clampSheetScrollTop'),
      pickSheetScrollTop: spy('pickSheetScrollTop'),
      resolveSheetStateClear: spy('resolveSheetStateClear'),
      resolveSheetResetFields: spy('resolveSheetResetFields'),
      planSheetDragStep: spy('planSheetDragStep'),
      resolveSheetDismissThreshold: spy('resolveSheetDismissThreshold'),
      shouldDismissSheet: spy('shouldDismissSheet')
    };

    state = makeTestState();
    bindNav();
    restoreEnv = () => {
      navStore.resetNavigationState();
      navStore.bindNavigationHost(null);
      delete globalThis.document;
      delete globalThis.window;
      delete globalThis.scrollTo;
      delete globalThis.fetch;
    };
  });

  afterAll(() => { if (restoreEnv) restoreEnv(); });

  beforeEach(() => {
    navCalls.length = 0;
    scrolled = null;
    globalThis.scrollY = 0;
    navStore.resetNavigationState();
    state = makeTestState();
    bindNav();
    for (const view of nav.NAV_TABS) viewOf[view].classList.add('hidden');
    for (const btn of navButtons) btn.classList.remove('active');
    for (const s of sheets.values()) s.classList.remove('open');
    globalThis.document.body.classList.remove('sheet-scroll-locked');
    globalThis.document.documentElement.classList.remove('sheet-scroll-locked');
    const wallet = stateCore.normalizeWalletRecord({ id: 'w_nav_spec', mnemonic: MNEMONIC, nearNamedAccount: 'nav.near' });
    state.wallets = [wallet];
    state.activeWalletId = wallet.id;
    state.activeTab = 'wallet';
  });

  it('switchTab 走 Domain 计划：面板显隐 + nav 高亮 + Earn 映射 wallet', () => {
    navStore.switchTab('swap');
    expect(navCalls).toContain('planNavTransition');
    expect(state.activeTab).toBe('swap');
    expect(viewOf.swap.classList.contains('hidden')).toBe(false);
    expect(viewOf.wallet.classList.contains('hidden')).toBe(true);
    expect(navButtons.find((b) => b.dataset['data-tab'] === 'swap').classList.contains('active')).toBe(true);

    navStore.switchTab('earn');
    expect(state.activeTab).toBe('earn');
    expect(viewOf.earn.classList.contains('hidden')).toBe(false);
    expect(navButtons.find((b) => b.dataset['data-tab'] === 'wallet').classList.contains('active')).toBe(true);
    expect(scrolled).toEqual([0, 0]);
  });

  it('非法 Tab 被拒绝：回退 wallet，且不产生新的可见面板', () => {
    navStore.switchTab('definitely-not-a-tab');
    expect(navCalls).toContain('planNavTransition');
    expect(state.activeTab).toBe('wallet');
    expect(viewOf.wallet.classList.contains('hidden')).toBe(false);
    expect(viewOf.swap.classList.contains('hidden')).toBe(true);
  });

  it('返回栈：wallet→swap→perp 退两次回到 wallet，第三次无目标', () => {
    navStore.switchTab('wallet');
    navStore.switchTab('swap');
    navStore.switchTab('perp');
    expect(state.activeTab).toBe('perp');

    expect(legacySurface.ui.goBackTab).toBeUndefined();
    expect(globalHandlers.goBackTab).toBeUndefined();
    expect(navStore.goBackTab()).toBe(true);
    expect(navCalls).toContain('planBackStack');
    expect(state.activeTab).toBe('swap');

    expect(navStore.goBackTab()).toBe(true);
    expect(state.activeTab).toBe('wallet');

    expect(navStore.goBackTab()).toBe(false);
    expect(state.activeTab).toBe('wallet');
  });

  it('打开面板锁定 420px 滚动，关闭后恢复并解锁', () => {
    globalThis.scrollY = 420;
    navStore.openSheet('sheet-token-detail');
    expect(navCalls).toContain('planSheetScrollRestore');
    expect(navCalls).toContain('planSheetScrollLock');
    expect(globalThis.document.body.classList.contains('sheet-scroll-locked')).toBe(true);

    navStore.closeAllSheets();
    expect(navCalls).toContain('resolveSheetStateClear');
    expect(navCalls).toContain('resolveSheetResetFields');
    expect(scrolled).toEqual([0, 420]);
    expect(globalThis.document.body.classList.contains('sheet-scroll-locked')).toBe(false);
  });

  it('下拉手势按 Domain 阈值决定位移与是否关闭', () => {
    const sheet = makeElement('sheet-gesture');
    sheet.offsetHeight = 360;
    const handle = makeElement('sheet-gesture-handle');
    sheet.querySelector = (sel) => (sel === '.sheet-handle' ? handle : null);
    sheets.set('sheet-gesture', sheet);
    domMap.set('sheet-gesture', sheet);

    navStore.openSheet('sheet-gesture');
    const touch = (x, y) => [{ clientX: x, clientY: y }];
    const move = (x, y) => ({ touches: touch(x, y), cancelable: true, preventDefault() {} });

    handle._listeners.touchstart[0]({ touches: touch(0, 0) });
    handle._listeners.touchmove[0](move(0, 6));
    expect(sheet.style.transform).toBe('');

    handle._listeners.touchmove[0](move(0, 80));
    expect(sheet.style.transform).toBe('translate(-50%, 80.0px)');
    handle._listeners.touchend[0]();
    expect(sheet.style.transform).toBe('');
    expect(sheet.classList.contains('open')).toBe(true);

    handle._listeners.touchstart[0]({ touches: touch(0, 0) });
    handle._listeners.touchmove[0](move(0, 200));
    expect(navCalls).toContain('planSheetDragStep');
    expect(sheet.style.transform).toBe('translate(-50%, 174.0px)');
    handle._listeners.touchend[0]();
    expect(navCalls).toContain('resolveSheetDismissThreshold');
    expect(navCalls).toContain('shouldDismissSheet');
    expect(sheet.classList.contains('open')).toBe(false);
  });
});
