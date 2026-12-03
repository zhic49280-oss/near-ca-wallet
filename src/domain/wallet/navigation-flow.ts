// Domain 层 · 导航、底部面板、返回栈与手势状态编排（零 DOM、零 State 模块依赖、零网络、零密钥）。
// 依赖规则：只依赖同层 ../ui/navigation.mjs（或注入的 uiNav 端口），严禁 import UI / Chains / Infra。
//
// 类型口径：本模块只搬运视图状态与手势位移数字，不参与金额计算；所有 DOM 副作用经 ports 注入。
import * as defaultUiNav from '../ui/navigation.mjs';

export const SHEET_SCROLL_RESET_TARGETS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'sheet-token-detail': ['#sheet-token-detail .sheet-body'],
  'sheet-tx-history': ['#sheet-tx-history .sheet-body', '#tx-history-full-list'],
  'sheet-tx-detail': ['#tx-detail-body'],
  'sheet-token-picker': ['#token-picker-list', '#sheet-token-picker .sheet-body'],
  'sheet-perp-markets': ['#perp-market-list', '#sheet-perp-markets .sheet-body']
});

/** 导航运行时状态（仅保存非敏感视图状态，不含任何账户或密钥）。 */
export interface NavigationState {
  lockedScrollY: number;
  sheetScrollBound: boolean;
  sheetScrollPositions: Record<string, number>;
  tabStack: string[];
}

/** 可视视口计算结果（px）。 */
export interface VisualViewportVars {
  vvHeightPx: number;
  kbInsetPx: number;
}

/** 语言切换结果（目标语言 + 双语提示文案）。 */
export interface NextLanguageResult {
  nextLang: string;
  toastText: string;
}

/** 面板滚动锁计划。 */
export interface SheetScrollLockPlan {
  lock: boolean;
  lockedScrollY: number;
  restoreY: number;
}

/** 面板重开时的滚动恢复计划。 */
export interface SheetScrollRestorePlan {
  action: string;
  top: number;
  clearSaved: boolean;
}

/** 下拉手势单步计划。 */
export interface SheetDragStepPlan {
  action: string;
  offsetPx: number;
}

/** Tab 切换计划。 */
export interface NavTransitionPlan {
  ok: boolean;
  reason?: string;
  activeTab: string | null;
  navTarget: string | null;
  rejected: boolean;
  scrollToTop: boolean;
  stopPerp: boolean;
  visibility: Record<string, boolean> | null;
}

/** 返回栈出栈计划。 */
export interface BackStackPlan {
  ok: boolean;
  stack: string[];
  target: string | null;
}

/** 关闭面板的内存复位计划（不含偏好）。 */
export interface SheetStateClearPlan {
  limitPickerSide: unknown;
  stakingAmountIn: unknown;
  send: Record<string, unknown>;
  perp: Record<string, unknown>;
}

/** 滚动锁快照（宿主读取；Domain 只判定）。 */
export interface ScrollLockSnapshot {
  hasOpenSheet: boolean;
  wasLocked: boolean;
  scrollY?: number;
  htmlScrollTop?: number;
  bodyScrollTop?: number;
}

/** 导航上下文（无 State 时的只读回退）。 */
export interface NavContext {
  hasWallet?: boolean;
  activeTab?: string;
}

/** 应用视图状态（本模块只读写的子集）。 */
export interface AppStateLike {
  activeTab?: string;
  lang?: string;
  limit?: { pickerSide?: unknown; [key: string]: unknown };
  staking?: { amountIn?: unknown; filter?: unknown; [key: string]: unknown };
  send?: Record<string, unknown>;
  perp?: { inspectedCandleIdx?: unknown; subView?: unknown; [key: string]: unknown };
  getActiveWallet?: () => unknown;
  [key: string]: unknown;
}

/** 单个底部面板手柄下拉手势会话。 */
export interface SheetDragSession {
  isActive: () => boolean;
  isDragging: () => boolean;
  getLastDy: () => number;
  touchStart: (clientX: number, clientY: number) => void;
  touchMove: (clientX: number, clientY: number) => { action: string; preventDefault: boolean; offsetPx: number; started?: boolean };
  touchEnd: (sheetHeight?: number) => { action: string; dismiss: boolean; lastDy: number; threshold?: number };
}

/** 导航编排宿主端口（DOM / State / UI 全部注入）。 */
export interface NavigationFlowPorts {
  readSheetScrollTops?: (sheetId: string) => readonly unknown[] | null | undefined;
  writeSheetScrollTop?: (sheetId: string, top: number) => void;
  readScrollLockSnapshot?: () => ScrollLockSnapshot | null | undefined;
  applyBodyScrollLock?: (locked: boolean) => void;
  updateVisualViewportVars?: () => void;
  restoreScrollY?: (y: number) => void;
  bindGlobalSheetGuards?: () => void;
  prepareOpenSheet?: (sheetId: string) => unknown;
  schedulePostOpenScrollRestore?: (sheetId: string, top: number) => void;
  getState?: () => AppStateLike | null | undefined;
  performCloseAllSheets?: (info: { clearPlan: SheetStateClearPlan | null; resetFieldIds: readonly string[] }) => void;
  onRequireOnboarding?: () => void;
  applyTabTransition?: (plan: NavTransitionPlan) => void;
  getLanguage?: () => string | null | undefined;
  applyLanguageChange?: (nextLang: string, toastText: string) => void;
  readNavContext?: () => NavContext | null | undefined;
}

/** 导航编排控制器对外表面。 */
export interface NavigationController {
  state: NavigationState;
  saveSheetScrollPosition: (sheetId: string) => number;
  applySheetScrollPosition: (sheetId: string, top?: number) => number;
  syncSheetScrollLock: () => { locked: boolean; lockedScrollY?: number; restoreY?: number } | null;
  createSheetDragSession: () => SheetDragSession;
  ensureSheetInteractionGuards: () => boolean;
  openSheet: (sheetId: string, opts?: { restoreScroll?: boolean }) => void;
  closeAllSheets: () => void;
  switchTab: (tab: string) => NavTransitionPlan | null;
  goBackTab: () => boolean;
  toggleLanguage: () => string;
}

/** ui/navigation.mjs 的模块表面（注入端口可整体替换，故按 keyof 约束名字）。 */
export type UiNavModule = typeof defaultUiNav;

/** 端口调用守卫：非函数一律返回 undefined（与旧 `typeof ports[name] === 'function'` 等价）。 */
function invoke<A extends unknown[], R>(fn: ((...args: A) => R) | null | undefined, ...args: A): R | undefined {
  return typeof fn === 'function' ? fn(...args) : undefined;
}

/** 数组化守卫（与旧 `Array.isArray(x) ? x : []` 等价）。 */
function toArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 创建导航与底部面板运行时状态（仅保存非敏感视图状态，不含任何账户或密钥）。 */
export function createNavigationState(): NavigationState {
  return {
    lockedScrollY: 0,
    sheetScrollBound: false,
    sheetScrollPositions: Object.create(null) as Record<string, number>,
    tabStack: []
  };
}

/** 计算可视视口高度与虚拟键盘底部内边距（px）。 */
export function computeVisualViewportVars({ viewportHeight = 0, offsetTop = 0, innerHeight = 800 }: {
  viewportHeight?: number;
  offsetTop?: number;
  innerHeight?: number;
} = {}): VisualViewportVars {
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
export function computeNextLanguage(currentLang: string | null | undefined): NextLanguageResult {
  const nextLang = currentLang === 'en' ? 'zh' : 'en';
  return { nextLang, toastText: nextLang === 'en' ? 'Switched to English' : '已切换为中文' };
}

/** 将关闭面板双清计划写回运行时状态对象（纯对象更新，不触碰偏好设置）。 */
export function applySheetStateClearToState(st: AppStateLike | null | undefined, clearPlan: SheetStateClearPlan | null | undefined): void {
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
export function createNavigationController({ state = createNavigationState(), getUiNav = () => defaultUiNav, ports = {} }: {
  state?: NavigationState;
  getUiNav?: () => Partial<UiNavModule> | null;
  ports?: NavigationFlowPorts;
} = {}): NavigationController {
  const uiNavCall = <T>(name: keyof UiNavModule, args: unknown, fallback: T): T => {
    const injected = typeof getUiNav === 'function' ? getUiNav() : null;
    const injectedBag = injected as Record<string, unknown> | null;
    const defaultBag = defaultUiNav as unknown as Record<string, unknown>;
    const fn = (injectedBag && typeof injectedBag[name] === 'function' ? injectedBag[name] : null)
      || (typeof defaultBag[name] === 'function' ? defaultBag[name] : null);
    return fn ? (fn as (a: unknown) => T)(args) : fallback;
  };

  function saveSheetScrollPosition(sheetId: string): number {
    if (!sheetId) return 0;
    const tops = invoke(ports.readSheetScrollTops, sheetId) || [];
    const top = uiNavCall('pickSheetScrollTop', tops, 0);
    state.sheetScrollPositions[sheetId] = top;
    return top;
  }

  function applySheetScrollPosition(sheetId: string, top = 0): number {
    const clamped = uiNavCall('clampSheetScrollTop', top, Math.max(0, Number(top) || 0));
    invoke(ports.writeSheetScrollTop, sheetId, clamped);
    return clamped;
  }

  function syncSheetScrollLock(): { locked: boolean; lockedScrollY?: number; restoreY?: number } | null {
    const snap = invoke(ports.readScrollLockSnapshot);
    if (!snap) return null;
    if (snap.hasOpenSheet) {
      if (!snap.wasLocked) {
        const plan = uiNavCall<SheetScrollLockPlan>('planSheetScrollLock', {
          hasOpenSheet: true,
          scrollY: snap.scrollY,
          htmlScrollTop: snap.htmlScrollTop,
          bodyScrollTop: snap.bodyScrollTop
        }, { lock: true, lockedScrollY: 0, restoreY: 0 });
        state.lockedScrollY = Number(plan && plan.lockedScrollY) || 0;
        invoke(ports.applyBodyScrollLock, true);
      }
      invoke(ports.updateVisualViewportVars);
      return { locked: true, lockedScrollY: state.lockedScrollY };
    }
    invoke(ports.applyBodyScrollLock, false);
    const plan = uiNavCall<SheetScrollLockPlan>('planSheetScrollLock', { hasOpenSheet: false, lockedScrollY: state.lockedScrollY },
      { lock: false, lockedScrollY: 0, restoreY: state.lockedScrollY > 0 ? state.lockedScrollY : 0 });
    const restoreY = snap.wasLocked && plan && plan.restoreY > 0 ? plan.restoreY : 0;
    if (restoreY > 0) invoke(ports.restoreScrollY, restoreY);
    state.lockedScrollY = 0;
    return { locked: false, restoreY };
  }

  /** 创建单个底部面板手柄下拉手势会话（保留 7px 触摸死区与横向防误触）。 */
  function createSheetDragSession(): SheetDragSession {
    let startX = 0, startY = 0, active = false, dragging = false, lastDy = 0;
    return {
      isActive: () => active,
      isDragging: () => dragging,
      getLastDy: () => lastDy,
      touchStart(clientX: number, clientY: number): void {
        startX = Number(clientX) || 0;
        startY = Number(clientY) || 0;
        active = true;
        dragging = false;
        lastDy = 0;
      },
      touchMove(clientX: number, clientY: number): { action: string; preventDefault: boolean; offsetPx: number; started?: boolean } {
        if (!active) return { action: 'noop', preventDefault: false, offsetPx: 0 };
        const dx = (Number(clientX) || 0) - startX;
        const dy = (Number(clientY) || 0) - startY;
        const step = uiNavCall<SheetDragStepPlan>('planSheetDragStep', { dx, dy, dragging }, { action: dragging ? 'move' : 'ignore', offsetPx: 0 });
        if (step.action === 'ignore') return { action: 'ignore', preventDefault: false, offsetPx: 0 };
        if (step.action === 'cancel') { active = false; return { action: 'cancel', preventDefault: false, offsetPx: 0 }; }
        const started = !dragging;
        dragging = true;
        lastDy = Number(step.offsetPx) || 0;
        return { action: step.action, started, preventDefault: true, offsetPx: lastDy };
      },
      touchEnd(sheetHeight?: number): { action: string; dismiss: boolean; lastDy: number; threshold?: number } {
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

  function ensureSheetInteractionGuards(): boolean {
    if (state.sheetScrollBound) return false;
    state.sheetScrollBound = true;
    invoke(ports.bindGlobalSheetGuards);
    return true;
  }

  function openSheet(sheetId: string, opts: { restoreScroll?: boolean } = {}): void {
    ensureSheetInteractionGuards();
    if (invoke(ports.prepareOpenSheet, sheetId)) {
      const hasSaved = Object.prototype.hasOwnProperty.call(state.sheetScrollPositions, sheetId);
      const restore = uiNavCall<SheetScrollRestorePlan>('planSheetScrollRestore', {
        restoreScroll: Boolean(opts && opts.restoreScroll),
        hasSaved,
        savedTop: state.sheetScrollPositions[sheetId],
        isResetTarget: Boolean(SHEET_SCROLL_RESET_TARGETS[sheetId])
      }, { action: 'none', top: 0, clearSaved: false });
      if (restore.clearSaved) delete state.sheetScrollPositions[sheetId];
      if (restore.action === 'restore') {
        applySheetScrollPosition(sheetId, restore.top);
        invoke(ports.schedulePostOpenScrollRestore, sheetId, restore.top);
      } else if (restore.action === 'reset') {
        applySheetScrollPosition(sheetId, 0);
      }
    }
    syncSheetScrollLock();
  }

  function closeAllSheets(): void {
    for (const k of Object.keys(state.sheetScrollPositions)) delete state.sheetScrollPositions[k];
    const clearPlan = uiNavCall<SheetStateClearPlan | null>('resolveSheetStateClear', null, null);
    const resetFieldIds = uiNavCall<readonly string[]>('resolveSheetResetFields', null, []);
    const st = invoke(ports.getState);
    if (st) applySheetStateClearToState(st, clearPlan);
    invoke(ports.performCloseAllSheets, { clearPlan, resetFieldIds });
    syncSheetScrollLock();
  }

  function switchTab(tab: string): NavTransitionPlan | null {
    syncSheetScrollLock();
    const st = invoke(ports.getState);
    const navCtx = invoke(ports.readNavContext);
    const hasWallet = st && typeof st.getActiveWallet === 'function'
      ? Boolean(st.getActiveWallet())
      : Boolean(navCtx?.hasWallet);
    const activeTab = st ? st.activeTab : navCtx?.activeTab;
    const plan = uiNavCall<NavTransitionPlan>('planNavTransition', { tab, hasWallet, activeTab },
      { ok: false, activeTab: null, navTarget: null, rejected: false, scrollToTop: false, stopPerp: false, visibility: null });
    if (!plan || !plan.ok) {
      invoke(ports.onRequireOnboarding);
      return plan;
    }
    if (st) {
      st.activeTab = plan.activeTab as string;
      if (plan.stopPerp && st.perp) st.perp.inspectedCandleIdx = null;
      if (plan.activeTab === 'perp' && st.perp) st.perp.subView = 'overview';
      if (plan.activeTab === 'earn' && st.staking && !st.staking.filter) st.staking.filter = 'featured';
    }
    const nextStack = uiNavCall<string[]>('recordNavVisit', { stack: state.tabStack, tab: plan.activeTab },
      state.tabStack.concat(plan.activeTab as string).slice(-50));
    state.tabStack = toArray<string>(nextStack);
    invoke(ports.applyTabTransition, plan);
    return plan;
  }

  function goBackTab(): boolean {
    const st = invoke(ports.getState);
    const navCtx = invoke(ports.readNavContext);
    const currentTab = st ? st.activeTab : navCtx?.activeTab;
    const plan = uiNavCall<BackStackPlan>('planBackStack', { stack: state.tabStack, currentTab },
      { ok: false, stack: state.tabStack, target: null });
    state.tabStack = toArray<string>(plan && plan.stack);
    if (!plan || !plan.ok || !plan.target) return false;
    switchTab(plan.target);
    return true;
  }

  function toggleLanguage(): string {
    const st = invoke(ports.getState);
    const currentLang = st ? st.lang : invoke(ports.getLanguage);
    const result = computeNextLanguage(currentLang);
    invoke(ports.applyLanguageChange, result.nextLang, result.toastText);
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
