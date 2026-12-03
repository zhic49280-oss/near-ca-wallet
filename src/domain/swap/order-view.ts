// Domain 层 · Swap 订单列表与活动订单面板的纯视图模型：
// 列表选取/排序、状态文案、面板状态、关闭确认与轮询节奏（定时器本体留在旧层）。
// 依赖规则：不得依赖 UI / Chains / Infra；i18n 与数值/地址格式化一律由调用方注入。
import { getSwapOrderStatusLabel, hasPendingSwapFollowUp } from './execution.mjs';

/** i18n 端口（中英双语）。 */
type TrFn = (zh: string, en: string) => string;

/** 翻译注入面（缺省回落到中文字面量）。 */
export interface SwapOrderTrDeps {
  t?: TrFn;
  [field: string]: unknown;
}

/** 活动记录条目（只读读取字段，未知扩展字段原样透传）。 */
export interface SwapHistoryItemLike {
  type?: string;
  chain?: string;
  symbol?: string;
  toSymbol?: string;
  title?: string;
  amount?: unknown;
  txHash?: string;
  [field: string]: unknown;
}

/** 持久化订单的只读视图字段。 */
export interface SwapOrderLike {
  status?: string;
  originTxHash?: string;
  depositAddress?: string;
  pollTimedOut?: unknown;
  followUpFailed?: unknown;
  followUpError?: unknown;
  followUpExecuted?: unknown;
  autoBroadcasted?: unknown;
  _followUpInFlight?: unknown;
  [field: string]: unknown;
}

export const SWAP_HISTORY_LIMIT = 15;
/** 第一阶段（源链成交）已完成的状态；第二阶段（后续交付）仍可继续。 */
export const SWAP_STAGE1_DONE_STATUSES = ['SUCCESS', 'COMPLETED'];
export const SWAP_ORDER_POLL_BASE_MS = 6000;
export const SWAP_ORDER_POLL_MAX_COUNT = 240;
/** “仍要放弃?”二次确认窗口：窗口内再次点击才真正关闭订单。 */
export const SWAP_ORDER_DISMISS_WARN_MS = 6000;

const asTr = (t: unknown, deps?: SwapOrderTrDeps): TrFn => (typeof t === 'function'
  ? t as TrFn
  : (typeof (deps as SwapOrderTrDeps).t === 'function' ? (deps as SwapOrderTrDeps).t as TrFn : (zh: string) => zh));

/**
 * 活动记录 → 闪兑历史条目。
 * 保持旧层语义：只保留 type==='swap'，按传入顺序（activityHistory 新的在前）截断到 limit。
 */
export function selectSwapHistoryItems(activityHistory: unknown, limit: unknown = SWAP_HISTORY_LIMIT): SwapHistoryItemLike[] {
  if (!Array.isArray(activityHistory)) return [];
  const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Number(limit) : SWAP_HISTORY_LIMIT;
  return (activityHistory as SwapHistoryItemLike[]).filter((x) => x && x.type === 'swap').slice(0, max);
}

/**
 * 单条历史行的展示字段。金额/时间/地址缩短由调用方注入（Domain 不做本地化格式化）。
 * 缺金额时显示 `--`，绝不用 0 冒充。
 * deps: { shortNameOf?, formatAmount?, shorten?, relTime? }
 */
export interface SwapHistoryRowArgs {
  item?: SwapHistoryItemLike | null;
  activeOrder?: SwapOrderLike | null;
  t?: unknown;
}

export interface SwapHistoryRowDeps {
  shortNameOf?: (chain: string) => string;
  formatAmount?: (value: number) => string;
  shorten?: (value: string) => string;
  relTime?: unknown;
  t?: TrFn;
  [field: string]: unknown;
}

export function buildSwapHistoryRow({ item = null, activeOrder = null, t = null }: SwapHistoryRowArgs = {}, deps: SwapHistoryRowDeps = {}) {
  const row = (item || {}) as SwapHistoryItemLike;
  const tr = asTr(t, deps);
  const shortNameOf = typeof deps.shortNameOf === 'function' ? deps.shortNameOf : null;
  const formatAmount: (value: number) => string = typeof deps.formatAmount === 'function' ? deps.formatAmount : (n: number) => String(n);
  const shorten: (value: string) => string = typeof deps.shorten === 'function' ? deps.shorten : (s: string) => String(s || '');
  const chain = String(row.chain || '');
  const chainShort = shortNameOf ? shortNameOf(chain) : '';
  const pairLabel = row.toSymbol
    ? `${row.symbol || ''} ➔ ${row.toSymbol}`
    : (row.title || tr('闪兑', 'Swap'));
  const amountText = typeof row.amount === 'number' && Number.isFinite(row.amount)
    ? `${formatAmount(row.amount)} ${row.symbol || ''}`
    : '--';
  const txHash = String(row.txHash || '');
  const matchedActive = Boolean(
    activeOrder && txHash && activeOrder.originTxHash === txHash && activeOrder.status
  );
  return {
    pairLabel,
    amountText,
    netTag: chainShort || (chain ? chain.toUpperCase() : ''),
    statusText: matchedActive ? getSwapOrderStatusLabel((activeOrder as SwapOrderLike).status, tr) : tr('已发出', 'Sent'),
    matchedActive,
    txHash,
    chain,
    relTimeText: String(deps.relTime || ''),
    shortTx: txHash ? shorten(txHash) : ''
  };
}

/**
 * 活动订单卡片的面板状态（渲染与 Preact props 共用同一份判定）：
 * 状态文案优先级：轮询超时 → 后续交付失败 → 阶段 1 完成待阶段 2 → 阶段 1/2 进行中 → 原始状态。
 */
export interface SwapActiveOrderViewArgs {
  order?: SwapOrderLike | null;
  t?: unknown;
}

export function buildSwapActiveOrderView({ order = null, t = null }: SwapActiveOrderViewArgs = {}) {
  if (!order || typeof order !== 'object') return { visible: false };
  const tr = asTr(t);
  const statusLabel = getSwapOrderStatusLabel(order.status, tr);
  const pendingFollow = hasPendingSwapFollowUp(order);
  const upper = String(order.status || '').toUpperCase();
  const isStage1Done = SWAP_STAGE1_DONE_STATUSES.includes(upper);
  const pollTimedOut = Boolean(order.pollTimedOut);
  const followUpFailed = Boolean(order.followUpFailed);
  const followUpError = order.followUpError || '';
  let statusText = statusLabel;
  if (pollTimedOut) {
    statusText = tr('仍在确认中 · 点击刷新', 'Still confirming · Tap Refresh');
  } else if (followUpFailed && followUpError) {
    statusText = `${statusLabel} · ⚠️ ${followUpError} (${tr('请点击下方按钮继续完成第二阶段兑换', 'Tap Resume below to complete stage 2')})`;
  } else if (pendingFollow && isStage1Done) {
    statusText = tr('阶段 1 已到账 · 正在自动执行阶段 2 兑换...', 'Stage 1 arrived · Executing stage 2 swap...');
  } else if (pendingFollow) {
    statusText = `${tr('阶段 1/2', 'Stage 1/2')}: ${statusLabel} (${tr('请保持页面开启，到账后自动执行阶段 2', 'Keep open; stage 2 runs automatically on arrival')})`;
  }
  const isAuto = Boolean(order.autoBroadcasted);
  return {
    visible: true,
    statusLabel,
    statusText,
    pendingFollow,
    isStage1Done,
    followUpFailed,
    followUpError,
    pollTimedOut,
    showResume: Boolean(followUpFailed || (pendingFollow && isStage1Done && !order._followUpInFlight)),
    isAuto,
    showManualBox: !isAuto,
    showQr: !isAuto,
    depositAddress: order.depositAddress || '',
    originTxHash: order.originTxHash || ''
  };
}

/**
 * 关闭活动订单的闸门：
 * - 第二阶段正在执行 → 一律拦截；
 * - 还有未完成的后续步骤（或已失败）→ 首次点击只提示，warnWindowMs 内再点才放行；
 * - FAILED / REFUNDED，以及阶段 1 成功且未失败的订单 → 直接放行。
 * 返回的 warnedAt 由调用方保存（0 表示清空确认窗口）。
 */
export interface PlanSwapOrderDismissArgs {
  order?: SwapOrderLike | null;
  nowMs?: unknown;
  warnedAt?: unknown;
  warnWindowMs?: unknown;
}

export function planSwapOrderDismiss({ order = null, nowMs = Date.now(), warnedAt = 0, warnWindowMs = SWAP_ORDER_DISMISS_WARN_MS }: PlanSwapOrderDismissArgs = {}) {
  if (!order || typeof order !== 'object') return { block: false, code: 'SWAP_ORDER_NONE', warnedAt: 0 };
  if (order._followUpInFlight) return { block: true, code: 'SWAP_ORDER_FOLLOWUP_IN_FLIGHT', warnedAt };
  if (order.followUpExecuted) return { block: false, code: 'SWAP_ORDER_OK', warnedAt: 0 };
  const pending = Boolean(order.followUpFailed) || hasPendingSwapFollowUp(order);
  if (!pending) return { block: false, code: 'SWAP_ORDER_OK', warnedAt: 0 };
  const upper = String(order.status || '').toUpperCase();
  if (['FAILED', 'REFUNDED'].includes(upper)) return { block: false, code: 'SWAP_ORDER_OK', warnedAt: 0 };
  if (upper === 'SUCCESS' && !order.followUpFailed) return { block: false, code: 'SWAP_ORDER_OK', warnedAt: 0 };
  const recentlyWarned = Boolean(warnedAt) && (Number(nowMs) - Number(warnedAt)) <= Number(warnWindowMs);
  if (recentlyWarned) return { block: false, code: 'SWAP_ORDER_CONFIRMED_DISMISS', warnedAt: 0 };
  return { block: true, code: 'SWAP_ORDER_NEEDS_CONFIRM', warnedAt: Number(nowMs) };
}

/**
 * 开始轮询的规则：后台不轮询；超时后的恢复必须清掉 pollTimedOut 并重置计数。
 */
export interface PlanSwapOrderPollingStartArgs {
  order?: SwapOrderLike | null;
  appInBackground?: unknown;
  immediate?: unknown;
}

export function planSwapOrderPollingStart({ order = null, appInBackground = false, immediate = true }: PlanSwapOrderPollingStartArgs = {}) {
  if (appInBackground) {
    return { start: false, immediateRefresh: false, clearTimedOut: false, resetCount: false, reason: 'background' };
  }
  const clearTimedOut = Boolean(order && order.pollTimedOut);
  return {
    start: true,
    immediateRefresh: Boolean(immediate),
    clearTimedOut,
    resetCount: true,
    reason: clearTimedOut ? 'resume_after_timeout' : 'start'
  };
}

/**
 * 每次轮询 tick 的节奏：前 10 次 6s，11~30 次 12s，之后 30s；超过 maxPolls 判定超时并停止。
 * due 由 lastPolledAt 决定（调用方只在 due 时真正发请求），因此退避不会改变超时计数。
 */
export interface PlanSwapOrderPollTickArgs {
  pollCount?: unknown;
  lastPolledAt?: unknown;
  nowMs?: unknown;
  baseMs?: unknown;
  maxPolls?: unknown;
}

export function planSwapOrderPollTick({
  pollCount = 0,
  lastPolledAt = 0,
  nowMs = Date.now(),
  baseMs = SWAP_ORDER_POLL_BASE_MS,
  maxPolls = SWAP_ORDER_POLL_MAX_COUNT
}: PlanSwapOrderPollTickArgs = {}) {
  const next = Number(pollCount) + 1;
  const base = Number(baseMs) > 0 ? Number(baseMs) : SWAP_ORDER_POLL_BASE_MS;
  const cap = Number(maxPolls) > 0 ? Number(maxPolls) : SWAP_ORDER_POLL_MAX_COUNT;
  if (next > cap) {
    return { pollCount: next, intervalMs: 0, due: false, stop: true, timedOut: true, tier: 'timeout' };
  }
  const tier = next <= 10 ? 'fast' : (next <= 30 ? 'slow' : 'idle');
  const intervalMs = tier === 'fast' ? base : (tier === 'slow' ? base * 2 : base * 5);
  const elapsed = lastPolledAt ? Number(nowMs) - Number(lastPolledAt) : Infinity;
  return {
    pollCount: next,
    intervalMs,
    due: !lastPolledAt || elapsed >= intervalMs,
    stop: false,
    timedOut: false,
    tier
  };
}

/** 手动刷新后“当前状态”提示文案。 */
export interface DescribeSwapOrderStatusToastArgs {
  status?: unknown;
  t?: unknown;
}

export function describeSwapOrderStatusToast({ status = '', t = null }: DescribeSwapOrderStatusToastArgs = {}) {
  const tr = asTr(t);
  return `${tr('当前状态', 'Status')}: ${getSwapOrderStatusLabel(status, tr)}`;
}

/**
 * 刷新失败/无更新提示：有错误走错误归并，否则回落到“当前状态”。
 * showCurrent=false 时输出“暂未获取到新状态，当前: …”。
 */
export interface DescribeSwapOrderNoUpdateToastArgs {
  status?: unknown;
  error?: unknown;
  t?: unknown;
  toUserFriendlyError?: ((error: unknown, zh: string, en: string) => string) | null;
  showCurrent?: unknown;
}

export function describeSwapOrderNoUpdateToast({
  status = '',
  error = null,
  t = null,
  toUserFriendlyError = null,
  showCurrent = true
}: DescribeSwapOrderNoUpdateToastArgs = {}) {
  const tr = asTr(t);
  if (error) {
    return typeof toUserFriendlyError === 'function'
      ? toUserFriendlyError(error, '暂未获取到新状态，请稍后重试', 'No update yet. Please try again.')
      : tr('暂未获取到新状态，请稍后重试', 'No update yet. Please try again.');
  }
  if (showCurrent) return describeSwapOrderStatusToast({ status, t: tr });
  return `${tr('暂未获取到新状态，当前', 'No update yet; status')}: ${getSwapOrderStatusLabel(status, tr)}`;
}
