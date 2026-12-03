// Domain · 导航与面板状态机（纯函数：无 DOM、无 State、无 i18n、无网络）。
// 旧分片 020-navigation 只负责读 DOM、执行这里产出的计划并调用渲染：
// 1. Tab 切换：可见面板、底部导航高亮目标、是否停止 Perp 行情/清零检视、是否回顶；
// 2. 返回栈：Tab 访问历史（A→B→C 退两次回 A）的入栈/出栈；
// 3. 面板滚动：底部面板打开时的页面滚动锁定判定、关闭后的恢复阈值、
//    面板内容重开时的恢复/复位计划；
// 4. 底部面板下拉手势：7px 死区、横向取消、阻尼、关闭阈值。
// 说明：本模块不 import 任何上层；浏览器侧由旧分片的 NearCAExecution.uiNav 桥接接入，
// Node 单测/旧测试走 运行期 require 直连。

export const NAV_TABS = Object.freeze(['wallet', 'swap', 'perp', 'earn', 'hub']);

// 返回栈上限：只防内存无界增长，不影响 A→B→C 这类短路径。
export const NAV_HISTORY_LIMIT = 50;

// 滚动恢复阈值（px）：保存值低于此值视为「没有有效滚动」，直接回到顶部，
// 避免 1px 级别的抖动被当成需要恢复的位置。
export const SHEET_SCROLL_RESTORE_MIN_PX = 1;

export const SHEET_DRAG = Object.freeze({
  deadzonePx: 7,
  horizontalRatio: 1.2,
  dampStartPx: 160,
  dampFactor: 0.35,
  dismissMinPx: 72,
  dismissMaxPx: 120,
  dismissRatio: 0.25,
  defaultHeightPx: 360
});

/** Tab 切换计划（纯数据，宿主据此改 DOM）。 */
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

/** 面板滚动锁定 / 恢复计划（px）。 */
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

/** 关闭面板的内存复位计划（不含任何偏好，也不含金额）。 */
export interface SheetStateClearPlan {
  limitPickerSide: string | null;
  stakingAmountIn: string;
  send: Record<string, unknown>;
  perp: Record<string, unknown>;
}

/** Tab 名归一：非法 Tab 一律落回 wallet（旧行为）。 */
export function normalizeNavTab(tab: unknown): string {
  return NAV_TABS.includes(tab as string) ? (tab as string) : 'wallet';
}

/** 底部导航高亮目标：Earn 页复用 wallet 那个 nav-item（旧行为）。 */
export function resolveNavTarget(tab: unknown): string {
  const active = normalizeNavTab(tab);
  return active === 'earn' ? 'wallet' : active;
}

/**
 * Tab 切换计划。
 * @param {{ tab?: string, hasWallet?: boolean, activeTab?: string }} input
 * @returns {{
 *   ok: boolean, reason?: string, activeTab: string|null, navTarget: string|null,
 *   rejected: boolean, scrollToTop: boolean, stopPerp: boolean,
 *   visibility: Record<string, boolean>|null
 * }}
 */
export function planNavTransition({
  tab,
  hasWallet = true,
  activeTab
}: { tab?: unknown; hasWallet?: boolean; activeTab?: unknown } = {}): NavTransitionPlan {
  if (!hasWallet) {
    return {
      ok: false,
      reason: 'no_wallet',
      activeTab: normalizeNavTab(activeTab),
      navTarget: null,
      rejected: false,
      scrollToTop: false,
      stopPerp: false,
      visibility: null
    };
  }
  const active = normalizeNavTab(tab);
  const visibility: Record<string, boolean> = {};
  for (const name of NAV_TABS) visibility[name] = name === active;
  return {
    ok: true,
    activeTab: active,
    navTarget: resolveNavTarget(active),
    rejected: !NAV_TABS.includes(tab as string),
    scrollToTop: true,
    stopPerp: active !== 'perp',
    visibility
  };
}

/**
 * 记录一次 Tab 访问（去重相邻、超限截断），返回新数组，不改入参。
 * @param {{ stack?: string[], tab?: string }} input
 */
export function recordNavVisit({ stack, tab }: { stack?: unknown; tab?: unknown } = {}): string[] {
  const history = Array.isArray(stack) ? stack.slice() : [];
  const next = normalizeNavTab(tab);
  if (history[history.length - 1] === next) return history;
  history.push(next);
  return history.length > NAV_HISTORY_LIMIT ? history.slice(history.length - NAV_HISTORY_LIMIT) : history;
}

/**
 * 返回栈出栈：弹出当前 Tab，回到上一个访问的 Tab。
 * A→B→C 依次入栈后，退两次得到 B、A；再退（栈只剩 A）返回 ok:false。
 * @param {{ stack?: string[], currentTab?: string }} input
 */
export function planBackStack({ stack, currentTab }: { stack?: unknown; currentTab?: unknown } = {}): BackStackPlan {
  const history = Array.isArray(stack) ? stack.slice() : [];
  const current = currentTab === undefined || currentTab === null
    ? history[history.length - 1]
    : normalizeNavTab(currentTab);
  if (history.length && history[history.length - 1] === current) history.pop();
  if (!history.length) return { ok: false, stack: history, target: null };
  return { ok: true, stack: history, target: history[history.length - 1] };
}

const toNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * 底部面板开合时的页面滚动锁定判定。
 * 打开：取 window.scrollY → html.scrollTop → body.scrollTop 里第一个正值作为锁定位置；
 * 关闭：返回恢复位置（低于 SHEET_SCROLL_RESTORE_MIN_PX 不恢复，避免抖动）。
 * @param {{ hasOpenSheet?: boolean, scrollY?: number, htmlScrollTop?: number, bodyScrollTop?: number, lockedScrollY?: number }} input
 */
export function planSheetScrollLock({
  hasOpenSheet = false,
  scrollY,
  htmlScrollTop,
  bodyScrollTop,
  lockedScrollY = 0
}: {
  hasOpenSheet?: boolean;
  scrollY?: unknown;
  htmlScrollTop?: unknown;
  bodyScrollTop?: unknown;
  lockedScrollY?: unknown;
} = {}): SheetScrollLockPlan {
  if (hasOpenSheet) {
    const firstPositive = [scrollY, htmlScrollTop, bodyScrollTop]
      .map(toNumber)
      .find((value) => value > 0);
    return { lock: true, lockedScrollY: firstPositive || 0, restoreY: 0 };
  }
  const saved = Math.max(0, toNumber(lockedScrollY));
  return {
    lock: false,
    lockedScrollY: 0,
    restoreY: saved >= SHEET_SCROLL_RESTORE_MIN_PX ? saved : 0
  };
}

export function clampSheetScrollTop(top: unknown): number {
  return Math.max(0, toNumber(top));
}

/** 保存面板滚动位置：取目标列表里第一个有效正值（旧行为），无则 0。 */
export function pickSheetScrollTop(tops: unknown): number {
  if (!Array.isArray(tops)) return 0;
  const found = tops.map(toNumber).find((value) => value > 0);
  return found || 0;
}

// 关闭面板要清空的表单字段（AGENTS §4 双清清单；顺序与原分片一致）。
export const SHEET_RESET_FORM_FIELDS = Object.freeze([
  'earn-amount-in',
  'send-amount-input',
  'send-recipient-input',
  'token-picker-search',
  'perp-market-search',
  'perp-oc-amount',
  'perp-arb-amount',
  'perp-withdraw-amount',
  'perp-pos-tp-input',
  'perp-pos-sl-input',
  'contact-name-input',
  'contact-addr-input',
  'prl-bind-mnemonic-input',
  'near-keys-rotate-mnemonic',
  'hub-near-domain-input',
  'hub-near-bind-auth-input',
  'wc-uri-input',
  'dapp-url-input'
]);

/** 关闭面板要复位的内存状态（不回写偏好；金额/报价/搜索一律清空）。 */
export function resolveSheetStateClear(): SheetStateClearPlan {
  return {
    limitPickerSide: null,
    stakingAmountIn: '',
    send: { recipient: '', amount: '', detectedNetwork: null, quote: null },
    perp: {
      fundingAmount: '',
      fundingQuote: null,
      fundingQuoteError: '',
      fundingQuoting: false,
      editingTpslCoin: '',
      marketSearch: ''
    }
  };
}

/** 表单字段清单副本（调用方 resetFormFields 不应改到冻结源）。 */
export function resolveSheetResetFields(): string[] {
  return SHEET_RESET_FORM_FIELDS.slice();
}

/**
 * 面板内容重开时的滚动计划：
 * - opts.restoreScroll 且有保存值：保存值 ≥ 阈值 → restore；低于阈值 → reset（等价旧行为）；
 * - 无保存值但该面板在复位清单里 → reset；
 * - 其余 → none（保持当前滚动）。
 * clearSaved 表示旧层是否需要删除该面板的保存值。
 * @param {{ restoreScroll?: boolean, hasSaved?: boolean, savedTop?: number, isResetTarget?: boolean }} input
 */
export function planSheetScrollRestore({
  restoreScroll = false,
  hasSaved = false,
  savedTop = 0,
  isResetTarget = false
}: {
  restoreScroll?: boolean;
  hasSaved?: boolean;
  savedTop?: unknown;
  isResetTarget?: boolean;
} = {}): SheetScrollRestorePlan {
  if (restoreScroll && hasSaved) {
    const top = clampSheetScrollTop(savedTop);
    if (top >= SHEET_SCROLL_RESTORE_MIN_PX) return { action: 'restore', top, clearSaved: true };
    return { action: 'reset', top: 0, clearSaved: true };
  }
  if (isResetTarget) return { action: 'reset', top: 0, clearSaved: true };
  return { action: 'none', top: 0, clearSaved: false };
}

/** 下拉阻尼：<=160px 线性，之后按 35% 衰减。 */
export function dampSheetDragOffset(dy: unknown): number {
  const value = toNumber(dy);
  if (value <= 0) return 0;
  if (value <= SHEET_DRAG.dampStartPx) return value;
  return SHEET_DRAG.dampStartPx + (value - SHEET_DRAG.dampStartPx) * SHEET_DRAG.dampFactor;
}

/**
 * 下拉手势单步计划。
 * - ignore：未过 7px 死区，不启动；
 * - cancel：向上或横向为主，放弃本次手势；
 * - start/move：进入拖动，offsetPx 为阻尼后的位移。
 * @param {{ dx?: number, dy?: number, dragging?: boolean }} input
 */
export function planSheetDragStep({
  dx,
  dy,
  dragging = false
}: { dx?: unknown; dy?: unknown; dragging?: boolean } = {}): SheetDragStepPlan {
  const deltaX = toNumber(dx);
  const deltaY = toNumber(dy);
  if (!dragging) {
    const distance = Math.hypot(deltaX, deltaY);
    if (distance < SHEET_DRAG.deadzonePx) return { action: 'ignore', offsetPx: 0 };
    if (deltaY <= 0 || Math.abs(deltaX) > Math.abs(deltaY) * SHEET_DRAG.horizontalRatio) {
      return { action: 'cancel', offsetPx: 0 };
    }
    return { action: 'start', offsetPx: dampSheetDragOffset(deltaY) };
  }
  return { action: 'move', offsetPx: dampSheetDragOffset(deltaY) };
}

/** 关闭阈值：面板高度的 25%，夹在 72–120px；高度缺失按 360px。 */
export function resolveSheetDismissThreshold(sheetHeight: unknown): number {
  const height = toNumber(sheetHeight) > 0 ? toNumber(sheetHeight) : SHEET_DRAG.defaultHeightPx;
  return Math.min(SHEET_DRAG.dismissMaxPx, Math.max(SHEET_DRAG.dismissMinPx, height * SHEET_DRAG.dismissRatio));
}

/** 松手时是否达到关闭阈值。 */
export function shouldDismissSheet({ lastDy, threshold }: { lastDy?: unknown; threshold?: unknown } = {}): boolean {
  return toNumber(lastDy) >= toNumber(threshold);
}
