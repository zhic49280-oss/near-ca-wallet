// Domain 层 · Swap 订单状态机与轮询停止判定（纯函数）。
// 状态：pending（等待源链充值）→ sending（跨链处理中）→ done / failed ↔ refund。
// 只返回判定结果，不写存储、不轮询、不渲染；i18n 文案仍由旧层 `getSwapOrderStatusLabel` 负责。
import { hasPendingSwapFollowUp as hasPendingSwapFollowUpRaw } from './execution.ts';

const hasPendingSwapFollowUp = hasPendingSwapFollowUpRaw as unknown as (order: SwapOrderLike) => boolean;

/** 订单（本模块只读状态机需要的字段；未知字段透传）。 */
export interface SwapOrderLike {
  depositAddress?: string;
  status?: unknown;
  followUpFailed?: boolean;
  followUpExecuted?: boolean;
  [field: string]: unknown;
}

/** 非法状态推进错误（Error + 稳定 code）。 */
export interface SwapOrderTransitionError extends Error {
  code?: string;
  from?: string;
  event?: string;
}

export const SWAP_ORDER_STATES = Object.freeze({
  PENDING: 'pending',
  SENDING: 'sending',
  DONE: 'done',
  FAILED: 'failed',
  REFUND: 'refund'
});

const STATE_BY_RAW_STATUS: Readonly<Record<string, string>> = Object.freeze({
  PENDING: 'pending',
  PENDING_DEPOSIT: 'pending',
  PENDING_ARC_BRIDGE: 'pending',
  PENDING_BASE_BRIDGE: 'pending',
  SENDING: 'sending',
  PROCESSING: 'sending',
  SUCCESS: 'done',
  COMPLETED: 'done',
  DONE: 'done',
  FAILED: 'failed',
  REFUNDED: 'refund',
  REFUND: 'refund'
});

const RAW_STATUS_BY_STATE: Readonly<Record<string, string>> = Object.freeze({
  pending: 'PENDING_DEPOSIT',
  sending: 'PROCESSING',
  done: 'SUCCESS',
  failed: 'FAILED',
  refund: 'REFUNDED'
});

/** 订单状态字符串 → 内部状态；未知状态按 pending 处理（宁可多查一次，不假装终态）。 */
export function classifySwapOrderState(rawStatus: unknown): string {
  const key = String(rawStatus === undefined || rawStatus === null ? '' : rawStatus).trim().toUpperCase();
  return STATE_BY_RAW_STATUS[key] || SWAP_ORDER_STATES.PENDING;
}

export function isSwapOrderStateTerminal(state: string): boolean {
  return state === SWAP_ORDER_STATES.DONE || state === SWAP_ORDER_STATES.FAILED || state === SWAP_ORDER_STATES.REFUND;
}

export function isSwapOrderTerminal(rawStatus: unknown): boolean {
  return isSwapOrderStateTerminal(classifySwapOrderState(rawStatus));
}

/** 合法状态推进：pending→sending→done；pending/sending→failed；failed→refund / retried→sending；done/refund 吸收态。 */
export const SWAP_ORDER_TRANSITIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  pending: Object.freeze({ deposit_detected: 'sending', delivered: 'done', failed: 'failed' }),
  sending: Object.freeze({ delivered: 'done', failed: 'failed', refunded: 'refund' }),
  failed: Object.freeze({ refunded: 'refund', retried: 'sending' }),
  done: Object.freeze({}),
  refund: Object.freeze({})
});

/**
 * 推进订单状态。非法推进（终态再前进、未知事件）抛 `SWAP_ORDER_ILLEGAL_TRANSITION`，
 * 由调用方决定提示与重试，不允许静默改写成"看起来成功"的状态。
 */
export function advanceSwapOrderStatus({ status = 'PENDING_DEPOSIT', event = '' }: { status?: unknown; event?: string } = {}): { from: string; state: string; status: string; terminal: boolean; changed: boolean } {
  const from = classifySwapOrderState(status);
  const next = SWAP_ORDER_TRANSITIONS[from] && SWAP_ORDER_TRANSITIONS[from][event];
  if (!next) {
    const err = new Error(`Illegal swap order transition: ${from} -(${event || 'unknown'})->`) as SwapOrderTransitionError;
    err.code = 'SWAP_ORDER_ILLEGAL_TRANSITION';
    err.from = from;
    err.event = event;
    throw err;
  }
  return {
    from,
    state: next,
    status: RAW_STATUS_BY_STATE[next],
    terminal: isSwapOrderStateTerminal(next),
    changed: next !== from
  };
}

/**
 * 是否还需要轮询订单状态（DOM 之外的纯判定）：
 * - 没有充值地址 → 不轮询（不是本应用创建的订单）；
 * - 终态且没有待执行的后续交付 → 停止；
 * - 终态但后续交付失败（followUpFailed）→ 停止自动轮询，留给用户手动续跑；
 * - 其余（含状态缺失）继续轮询。
 */
export function decideSwapOrderPolling(order: SwapOrderLike | null | undefined = null): { poll: boolean; reason: string; state: string | null; terminal: boolean } {
  if (!order || typeof order !== 'object') return { poll: false, reason: 'invalid_order', state: null, terminal: false };
  const depositAddress = String(order.depositAddress || '').trim();
  const state = classifySwapOrderState(order.status);
  const terminal = isSwapOrderStateTerminal(state);
  if (!depositAddress) return { poll: false, reason: 'no_deposit_address', state, terminal };
  const pendingFollowUp = hasPendingSwapFollowUp(order) && order.followUpFailed !== true;
  if (terminal && !pendingFollowUp) return { poll: false, reason: 'terminal', state, terminal };
  return { poll: true, reason: pendingFollowUp ? 'pending_follow_up' : 'in_flight', state, terminal };
}
