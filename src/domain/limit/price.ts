// Domain 层 · Limit 价格显示方向 + 订单列表视图（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；稳定币判断 / i18n 文案函数由调用方注入。

function finiteOrNull(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function positiveOrNull(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 稳定币判定注入面（只回答 true/false，不做 I/O）。 */
export type StablecoinPredicate = (symbol: string) => boolean;

/** 中英语言选择函数（与旧层 `t(zh, en)` 同形）。 */
export type LimitTranslate = (zh: string, en: string) => string;

/** resolveLimitPriceOrientation 的入参。 */
export interface LimitPriceOrientationParams {
  sellSymbol?: string | null;
  buySymbol?: string | null;
  priceInverted?: boolean | null;
  isStablecoin?: StablecoinPredicate;
}

/** 价格展示方向：inverted 为 true 时 1 个 base 币 = ? quote 币。 */
export interface LimitPriceOrientation {
  inverted: boolean;
  baseSymbol: string;
  quoteSymbol: string;
}

export function resolveLimitPriceOrientation({
  sellSymbol,
  buySymbol,
  priceInverted,
  isStablecoin = () => false
}: LimitPriceOrientationParams = {}): LimitPriceOrientation {
  const sell = sellSymbol || '--';
  const buy = buySymbol || '--';
  if (!sellSymbol || !buySymbol) {
    return { inverted: false, baseSymbol: sell, quoteSymbol: buy };
  }
  const manual = priceInverted;
  const auto = isStablecoin(sellSymbol) && !isStablecoin(buySymbol);
  const inverted = (manual === true || manual === false) ? manual : auto;
  return {
    inverted,
    baseSymbol: inverted ? buy : sell,
    quoteSymbol: inverted ? sell : buy
  };
}

/** canonicalRateOutPerIn 是“1 个卖出币换多少买入币”；反转时取倒数。 */
export function toLimitDisplayPrice(canonicalRateOutPerIn: unknown, inverted: unknown): string {
  const rate = Number(canonicalRateOutPerIn);
  if (!Number.isFinite(rate) || rate <= 0) return '';
  const display = inverted ? (1 / rate) : rate;
  return Number(display.toPrecision(6)).toString();
}

/** 快捷偏移按钮的幅度表（0 / ±2% / ±5% / ±10%），索引越界按 0 处理。 */
export function limitRateOffsetMagnitude(index: unknown): number {
  const magnitudes = [0, 0.02, 0.05, 0.1];
  const mag = magnitudes[Number(index)];
  return Number.isFinite(mag) ? mag : 0;
}

/** computeLimitRateOffset 的入参。 */
export interface LimitRateOffsetParams {
  baseRate?: unknown;
  inverted?: boolean;
  pct?: unknown;
}

/**
 * 「按显示方向偏移 pct」→ 新的 canonical 汇率（1 卖出币 = ? 买入币）。
 * 基准价缺失/非正数或偏移后越界返回 null（UI 提示「暂无实时参考价」，绝不回填默认价）。
 */
export function computeLimitRateOffset({ baseRate, inverted = false, pct = 0 }: LimitRateOffsetParams = {}): number | null {
  const base = positiveOrNull(baseRate);
  if (base === null) return null;
  const display = inverted ? (1 / base) : base;
  const nextDisplay = display * (1 + Number(pct || 0));
  if (!Number.isFinite(nextDisplay) || nextDisplay <= 0) return null;
  return inverted ? (1 / nextDisplay) : nextDisplay;
}

/** 目标价劣于市价的百分比（0 表示不劣于市价 / 市价缺失）；市价缺失时返回 0，不猜测。 */
export function computeLimitWorseMarketPct({ rate, marketRate }: { rate?: unknown; marketRate?: unknown } = {}): number {
  const target = positiveOrNull(rate);
  const market = positiveOrNull(marketRate);
  if (target === null || market === null || target >= market) return 0;
  return ((market - target) / market) * 100;
}

// 下单可用性判定与价格/列表同属「限价单纯展示逻辑」，从本模块一并出口，
// 旧分片只挂一个 price.mjs 就能拿到全部纯函数（单一实现，不重复定义）。
export * from './eligibility.ts';
export * from './amounts.ts';

// ==================== 订单列表：状态码 / 视图分组 / 可操作性 ====================

export const LIMIT_ORDER_STATUS = Object.freeze({
  OPEN: 'open',
  FILLED: 'filled',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  DONE: 'done',
  UNKNOWN: 'unknown'
});

/** 限价单列表条目（只读取本模块需要的 status / 数量字段，其余原样忽略）。 */
export interface LimitOrderLike {
  status?: unknown;
  originalAmount?: unknown;
  remainingAmount?: unknown;
  executedAmount?: unknown;
  claimableAmount?: unknown;
  [field: string]: unknown;
}

/** 上游状态字符串 → 稳定状态码。 */
export interface LimitOrderStatusInfo {
  code: string;
  raw: string;
}

/**
 * 上游状态字符串 → 稳定状态码。空状态在「进行中」视为 open、在历史页视为 done。
 * 未知状态保留 raw，由调用方决定是否直出（绝不假装已成交）。
 */
export function resolveLimitOrderStatus(status: unknown, { isHistory = false }: { isHistory?: boolean } = {}): LimitOrderStatusInfo {
  const raw = String(status === null || status === undefined ? '' : status).trim();
  if (!raw) return { code: isHistory ? LIMIT_ORDER_STATUS.DONE : LIMIT_ORDER_STATUS.OPEN, raw: '' };
  const low = raw.toLowerCase();
  if (low === 'open' || low === 'presignaturepending') return { code: LIMIT_ORDER_STATUS.OPEN, raw };
  if (low === 'fulfilled' || low === 'filled') return { code: LIMIT_ORDER_STATUS.FILLED, raw };
  if (low === 'cancelled' || low === 'canceled') return { code: LIMIT_ORDER_STATUS.CANCELLED, raw };
  if (low === 'expired') return { code: LIMIT_ORDER_STATUS.EXPIRED, raw };
  return { code: LIMIT_ORDER_STATUS.UNKNOWN, raw };
}

/** 状态码 → 用户可见文案（中英由调用方 t 注入）。 */
export function formatLimitOrderStatusLabel(
  status: unknown,
  { isHistory = false, t = (zh) => zh }: { isHistory?: boolean; t?: LimitTranslate } = {}
): string {
  const { code, raw } = resolveLimitOrderStatus(status, { isHistory });
  if (code === LIMIT_ORDER_STATUS.OPEN) return t('挂单中', 'Open');
  if (code === LIMIT_ORDER_STATUS.FILLED) return t('已成交', 'Filled');
  if (code === LIMIT_ORDER_STATUS.CANCELLED) return t('已撤单', 'Cancelled');
  if (code === LIMIT_ORDER_STATUS.EXPIRED) return t('已过期', 'Expired');
  if (code === LIMIT_ORDER_STATUS.DONE) return t('已结束', 'Done');
  return raw || '--';
}

/** 成交进度百分比（0~100，1 位小数）。总量缺失/非正数返回 0；已成交优先，否则用剩余量反推。 */
export function computeLimitOrderProgress({
  total,
  remaining,
  executed
}: { total?: unknown; remaining?: unknown; executed?: unknown } = {}): number {
  const tot = positiveOrNull(total);
  if (tot === null) return 0;
  const exec = finiteOrNull(executed);
  const rem = finiteOrNull(remaining);
  const filled = exec !== null ? exec : (rem !== null ? tot - rem : null);
  if (filled === null) return 0;
  const pct = (filled / tot) * 100;
  if (!Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, Number(pct.toFixed(1))));
}

/** 历史页排序权重：仍在挂单 0 < 状态未知 1 < 已终结（成交/撤单/过期/已结束）2。 */
export function limitOrderLifecycleRank(item: LimitOrderLike | null | undefined): number {
  const { code } = resolveLimitOrderStatus(item && item.status, { isHistory: true });
  if (code === LIMIT_ORDER_STATUS.OPEN) return 0;
  if (code === LIMIT_ORDER_STATUS.UNKNOWN) return 1;
  return 2;
}

/** 稳定排序：先按生命周期分组，组内保持上游返回顺序；进行中标签页不动顺序。 */
export function sortLimitOrdersForView<T extends LimitOrderLike>(
  items: readonly T[] | null | undefined,
  { isHistory = true }: { isHistory?: boolean } = {}
): T[] {
  const list = Array.isArray(items) ? items.slice() : [];
  if (!isHistory) return list as T[];
  return (list as T[])
    .map((item, index) => ({ item, index, rank: limitOrderLifecycleRank(item) }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map((entry) => entry.item);
}

/** selectLimitOrdersView 的入参。 */
export interface SelectLimitOrdersViewParams<T extends LimitOrderLike> {
  active?: readonly T[] | null;
  history?: readonly T[] | null;
  tab?: string;
  limit?: number;
}

/** 某标签页要渲染的订单分页视图（total/hiddenCount 为真实数量，不做假截断）。 */
export interface LimitOrdersView<T extends LimitOrderLike> {
  isHistory: boolean;
  items: T[];
  total: number;
  hiddenCount: number;
}

/**
 * 标签页选表：返回该页要渲染的订单（已分组排序 + 截断），并给出真实总数/被截断数量。
 * 上游数组缺失时按空列表处理，不伪造条目。
 */
export function selectLimitOrdersView<T extends LimitOrderLike = LimitOrderLike>({
  active,
  history,
  tab = 'active',
  limit = 20
}: SelectLimitOrdersViewParams<T> = {}): LimitOrdersView<T> {
  const isHistory = tab === 'history';
  const source = Array.isArray(isHistory ? history : active) ? (isHistory ? history : active) : [];
  const sorted = sortLimitOrdersForView(source as readonly T[] | null | undefined, { isHistory });
  const max = Number.isInteger(limit) && limit > 0 ? limit : 20;
  return {
    isHistory,
    items: sorted.slice(0, max),
    total: sorted.length,
    hiddenCount: Math.max(0, sorted.length - max)
  };
}

/** 撤单可用性：历史页/在途请求/缺订单号都不可撤；NEAR DCL 还要求仍有剩余量。 */
export function canCancelLimitOrder({
  orderId,
  isHistory = false,
  hasRemaining = true,
  inFlight = false
}: { orderId?: unknown; isHistory?: boolean; hasRemaining?: unknown; inFlight?: boolean } = {}): boolean {
  if (isHistory || inFlight) return false;
  if (!orderId) return false;
  return Boolean(hasRemaining);
}

/** 领取可用性：只有进行中、确实有已成交未领取金额时出现「领取」按钮。 */
export function canClaimLimitOrder({
  orderId,
  claimableAmount,
  isHistory = false,
  inFlight = false
}: { orderId?: unknown; claimableAmount?: unknown; isHistory?: boolean; inFlight?: boolean } = {}): boolean {
  if (isHistory || inFlight || !orderId) return false;
  return positiveOrNull(claimableAmount) !== null;
}

// ==================== 有效期 ====================

export const LIMIT_EXPIRY_DEFAULT_DAYS = 7;
export const LIMIT_EXPIRY_MAX_DAYS = 90;

/** 有效期天数归一：非法/<=0 回落到 fallback（产品默认 7 天），上限 90 天，最小 1 天整数。 */
export function normalizeLimitExpiryDays(
  days: unknown,
  { fallback = LIMIT_EXPIRY_DEFAULT_DAYS, max = LIMIT_EXPIRY_MAX_DAYS }: { fallback?: number; max?: number } = {}
): number {
  const num = Number(days);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(max, Math.max(1, Math.floor(num)));
}

/** 有效期 → 绝对过期时间戳（秒）：now 以毫秒注入，避免测试依赖真实时钟。 */
export function resolveLimitExpiry({
  days,
  now = () => Date.now(),
  fallback,
  max
}: { days?: unknown; now?: () => number; fallback?: number; max?: number } = {}): {
  days: number;
  seconds: number;
  expiresAt: number | null;
} {
  const normalizedDays = normalizeLimitExpiryDays(days, { fallback, max });
  const nowMs = Number(now());
  const seconds = normalizedDays * 86400;
  return {
    days: normalizedDays,
    seconds,
    expiresAt: Number.isFinite(nowMs) ? Math.floor(nowMs / 1000) + seconds : null
  };
}
