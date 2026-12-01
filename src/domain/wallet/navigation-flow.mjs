// Domain 层 · 导航、底部面板、返回栈与手势状态编排（零 DOM、零 State 模块依赖、零网络、零密钥）。
// 依赖规则：只依赖同层 ../ui/navigation.mjs（或注入的 uiNav 端口），严禁 import UI / Chains / Infra。

import * as defaultUiNav from '../ui/navigation.mjs';

export const SHEET_SCROLL_RESET_TARGETS = Object.freeze({
  'sheet-token-detail': ['#sheet-token-detail .sheet-body'],
  'sheet-tx-history': ['#sheet-tx-history .sheet-body', '#tx-history-full-list'],
  'sheet-tx-detail': ['#tx-detail-body'],
  'sheet-token-picker': ['#token-picker-list', '#sheet-token-picker .sheet-body'],
  'sheet-perp-markets': ['#perp-market-list', '#sheet-perp-markets .sheet-body']
});

/** 创建导航与底部面板运行时状态（仅保存非敏感视图状态，不含任何账户或密钥）。 */
export function createNavigationState() {
  return {
    lockedScrollY: 0,
    sheetScrollBound: false,
    sheetScrollPositions: Object.create(null),
    tabStack: []
  };
}

/** 计算可视视口高度与虚拟键盘底部内边距（px）。 */
export function computeVisualViewportVars({ viewportHeight = 0, offsetTop = 0, innerHeight = 800 } = {}) {
  const vh = Number(viewportHeight);
  const ih = Number(innerHeight) || 800;
  if (Number.isFinite(vh) && vh > 0) {
    return {
      vvHeightPx: Math.round(vh),
      kbInsetPx: Math.max(0, Math.round(ih - vh - (Number(offsetTop) || 0)))
    };
  }
  return { vvHeightPx: ih, kbInsetPx: 0 };
}

/** 计算下一次切换语言的目标语言与双语提示文案。 */
export function computeNextLanguage(currentLang) {
  const nextLang = currentLang === 'en' ? 'zh' : 'en';
  return { nextLang, toastText: nextLang === 'en' ? 'Switched to English' : '已切换为中文' };
}

/** 将关闭面板双清计划写回运行时状态对象（纯对象更新，不触碰偏好设置）。 */
export function applySheetStateClearToState(st, clearPlan) {
  if (!st || !clearPlan) return;
  if (st.limit) st.limit.pickerSide = clearPlan.limitPickerSide;
  if (st.staking) st.staking.amountIn = clearPlan.stakingAmountIn;
  if (st.send && typeof st.send === 'object') Object.assign(st.send, clearPlan.send);
  if (st.perp && typeof st.perp === 'object') Object.assign(st.perp, clearPlan.perp);
}

/**
 * 创建导航与面板编排控制器：
 * - 统一管理 Tab 切换、返回栈、面板滚动位置保存/恢复、滚动锁定、7px 手势死区下拉关闭、关闭面板双清；
 * - 所有 DOM / 宿主副作用通过 ports 注入，Domain 层保持纯编排与可单测性。
 */
export function createNavigationController({ state = createNavigationState(), getUiNav = () => defaultUiNav, ports = {} } = {}) {
  const callPort = (name, ...args) => (typeof ports[name] === 'function' ? ports[name](...args) : undefined);

  const uiNavCall = (name, args, fallback) => {
    const injected = typeof getUiNav === 'function' ? getUiNav() : null;
    const fn = (injected && typeof injected[name] === 'function' ? injected[name] : null)
      || (typeof defaultUiNav[name] === 'function' ? defaultUiNav[name] : null);
    return fn ? fn(args) : fallback;
  };

  function saveSheetScrollPosition(sheetId) {
    if (!sheetId) return 0;
    const tops = callPort('readSheetScrollTops', sheetId) || [];
    const top = uiNavCall('pickSheetScrollTop', tops, 0);
    state.sheetScrollPositions[sheetId] = top;
    return top;
  }

  function applySheetScrollPosition(sheetId, top = 0) {
    const clamped = uiNavCall('clampSheetScrollTop', top, Math.max(0, Number(top) || 0));
    callPort('writeSheetScrollTop', sheetId, clamped);
    return clamped;
  }

  function syncSheetScrollLock() {
    const snap = callPort('readScrollLockSnapshot');
    if (!snap) return null;
    if (snap.hasOpenSheet) {
      if (!snap.wasLocked) {
        const plan = uiNavCall('planSheetScrollLock', {
          hasOpenSheet: true,
          scrollY: snap.scrollY,
          htmlScrollTop: snap.htmlScrollTop,
          bodyScrollTop: snap.bodyScrollTop
        }, { lock: true, lockedScrollY: 0, restoreY: 0 });
        state.lockedScrollY = Number(plan && plan.lockedScrollY) || 0;
        callPort('applyBodyScrollLock', true);
      }
      callPort('updateVisualViewportVars');
      return { locked: true, lockedScrollY: state.lockedScrollY };
    }
    callPort('applyBodyScrollLock', false);
    const plan = uiNavCall('planSheetScrollLock', { hasOpenSheet: false, lockedScrollY: state.lockedScrollY },
      { lock: false, lockedScrollY: 0, restoreY: state.lockedScrollY > 0 ? state.lockedScrollY : 0 });
    const restoreY = snap.wasLocked && plan && plan.restoreY > 0 ? plan.restoreY : 0;
    if (restoreY > 0) callPort('restoreScrollY', restoreY);
    state.lockedScrollY = 0;
    return { locked: false, restoreY };
  }

  /** 创建单个底部面板手柄下拉手势会话（保留 7px 触摸死区与横向防误触）。 */
  function createSheetDragSession() {
    let startX = 0, startY = 0, active = false, dragging = false, lastDy = 0;
    return {
      isActive: () => active,
      isDragging: () => dragging,
      getLastDy: () => lastDy,
      touchStart(clientX, clientY) {
        startX = Number(clientX) || 0;
        startY = Number(clientY) || 0;
        active = true;
        dragging = false;
        lastDy = 0;
      },
      touchMove(clientX, clientY) {
        if (!active) return { action: 'noop', preventDefault: false, offsetPx: 0 };
        const dx = (Number(clientX) || 0) - startX;
        const dy = (Number(clientY) || 0) - startY;
        const step = uiNavCall('planSheetDragStep', { dx, dy, dragging }, { action: dragging ? 'move' : 'ignore', offsetPx: 0 });
        if (step.action === 'ignore') return { action: 'ignore', preventDefault: false, offsetPx: 0 };
        if (step.action === 'cancel') { active = false; return { action: 'cancel', preventDefault: false, offsetPx: 0 }; }
        const started = !dragging;
        dragging = true;
        lastDy = Number(step.offsetPx) || 0;
        return { action: step.action, started, preventDefault: true, offsetPx: lastDy };
      },
      touchEnd(sheetHeight) {
        if (!active) return { action: 'noop', dismiss: false, lastDy: 0 };
        active = false;
        if (!dragging) return { action: 'noop', dismiss: false, lastDy: 0 };
        dragging = false;
        const dySnapshot = lastDy;
        lastDy = 0;
        const height = Number(sheetHeight) > 0 ? Number(sheetHeight) : 360;
        const threshold = uiNavCall('resolveSheetDismissThreshold', height, Math.min(120, Math.max(72, height * 0.25)));
        const dismiss = Boolean(uiNavCall('shouldDismissSheet', { lastDy: dySnapshot, threshold }, dySnapshot >= threshold));
        return { action: dismiss ? 'dismiss' : 'snapback', dismiss, lastDy: dySnapshot, threshold };
      }
    };
  }

  function ensureSheetInteractionGuards() {
    if (state.sheetScrollBound) return false;
    state.sheetScrollBound = true;
    callPort('bindGlobalSheetGuards');
    return true;
  }

  function openSheet(sheetId, opts = {}) {
    ensureSheetInteractionGuards();
    if (callPort('prepareOpenSheet', sheetId)) {
      const hasSaved = Object.prototype.hasOwnProperty.call(state.sheetScrollPositions, sheetId);
      const restore = uiNavCall('planSheetScrollRestore', {
        restoreScroll: Boolean(opts && opts.restoreScroll),
        hasSaved,
        savedTop: state.sheetScrollPositions[sheetId],
        isResetTarget: Boolean(SHEET_SCROLL_RESET_TARGETS[sheetId])
      }, { action: 'none', top: 0, clearSaved: false });
      if (restore.clearSaved) delete state.sheetScrollPositions[sheetId];
      if (restore.action === 'restore') {
        applySheetScrollPosition(sheetId, restore.top);
        callPort('schedulePostOpenScrollRestore', sheetId, restore.top);
      } else if (restore.action === 'reset') {
        applySheetScrollPosition(sheetId, 0);
      }
    }
    syncSheetScrollLock();
  }

  function closeAllSheets() {
    for (const k of Object.keys(state.sheetScrollPositions)) delete state.sheetScrollPositions[k];
    const clearPlan = uiNavCall('resolveSheetStateClear', null, null);
    const resetFieldIds = uiNavCall('resolveSheetResetFields', null, []);
    const st = callPort('getState');
    if (st) applySheetStateClearToState(st, clearPlan);
    callPort('performCloseAllSheets', { clearPlan, resetFieldIds });
    syncSheetScrollLock();
  }

  function switchTab(tab) {
    syncSheetScrollLock();
    const st = callPort('getState');
    const hasWallet = st && typeof st.getActiveWallet === 'function'
      ? Boolean(st.getActiveWallet())
      : Boolean(callPort('readNavContext')?.hasWallet);
    const activeTab = st ? st.activeTab : callPort('readNavContext')?.activeTab;
    const plan = uiNavCall('planNavTransition', { tab, hasWallet, activeTab },
      { ok: false, activeTab: null, navTarget: null, scrollToTop: false, stopPerp: false, visibility: null });
    if (!plan || !plan.ok) {
      callPort('onRequireOnboarding');
      return plan;
    }
    if (st) {
      st.activeTab = plan.activeTab;
      if (plan.stopPerp && st.perp) st.perp.inspectedCandleIdx = null;
      if (plan.activeTab === 'perp' && st.perp) st.perp.subView = 'overview';
      if (plan.activeTab === 'earn' && st.staking && !st.staking.filter) st.staking.filter = 'featured';
    }
    const nextStack = uiNavCall('recordNavVisit', { stack: state.tabStack, tab: plan.activeTab },
      state.tabStack.concat(plan.activeTab).slice(-50));
    state.tabStack = Array.isArray(nextStack) ? nextStack : [];
    callPort('applyTabTransition', plan);
    return plan;
  }

  function goBackTab() {
    const st = callPort('getState');
    const currentTab = st ? st.activeTab : callPort('readNavContext')?.activeTab;
    const plan = uiNavCall('planBackStack', { stack: state.tabStack, currentTab },
      { ok: false, stack: state.tabStack, target: null });
    state.tabStack = Array.isArray(plan && plan.stack) ? plan.stack : [];
    if (!plan || !plan.ok || !plan.target) return false;
    switchTab(plan.target);
    return true;
  }

  function toggleLanguage() {
    const st = callPort('getState');
    const currentLang = st ? st.lang : callPort('getLanguage');
    const result = computeNextLanguage(currentLang);
    callPort('applyLanguageChange', result.nextLang, result.toastText);
    return result.nextLang;
  }

  return {
    state,
    saveSheetScrollPosition,
    applySheetScrollPosition,
    syncSheetScrollLock,
    createSheetDragSession,
    ensureSheetInteractionGuards,
    openSheet,
    closeAllSheets,
    switchTab,
    goBackTab,
    toggleLanguage
  };
}
