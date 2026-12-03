// Domain 层 · Send 执行编排（纯函数 + 一次性守卫；不做链上调用、不碰私钥/状态/DOM）。
// 依赖规则：不 import UI / Chains / Infra；签名能力只以布尔能力位传入。
//
// 类型口径：意图/订单/错误都来自外部注入（state 或旧层错误对象），这里只声明
// 实际读取的字段，判定顺序与返回值键保持不变。

import type { SendAssetLike } from './preflight.ts';

export const SEND_EXECUTION_ERRORS = Object.freeze({
  IN_FLIGHT: 'SEND_IN_FLIGHT',
  DUPLICATE_SUBMIT: 'SEND_DUPLICATE_SUBMIT',
  MULTI_STAGE_BLOCKED: 'SEND_MULTI_STAGE_BLOCKED',
  SIGNER_UNAVAILABLE: 'SEND_SIGNER_UNAVAILABLE'
});

export const SEND_STAGE_ORIGIN = 'origin';
export const SEND_STAGE_SETTLE = 'settle';

/** 重复提交窗口：同一意图在这个时间内再次提交视为误触。 */
export const SEND_DUPLICATE_WINDOW_MS = 8_000;

/** 发送意图的去重键组成（金额/地址为原始展示字符串）。 */
export interface SendIntentKeyParts {
  walletId?: string | number | null;
  chain?: string | number | null;
  assetId?: string | number | null;
  recipient?: string | number | null;
  amount?: string | number | null;
}

/** 守卫放行：返回本次意图键（finish 时按 key 记成功窗口）。 */
export interface SendGuardBeginOk {
  ok: true;
  code: '';
  key: string;
}

/** 守卫拦截：在途 / 重复提交（activeKey 供上层观测）。 */
export interface SendGuardBeginBlocked {
  ok: false;
  code: string;
  activeKey: string;
}

export type SendGuardBeginResult = SendGuardBeginOk | SendGuardBeginBlocked;

/** 单飞 + 重复提交守卫（Domain 单例，UI 只调用 begin/finish）。 */
export interface SendExecutionGuard {
  begin(intent?: SendIntentKeyParts): SendGuardBeginResult;
  finish(result?: { ok?: boolean }): { ok: true; key: string };
  isBusy(): boolean;
  reset(): void;
}

/** 多段闪兑订单的最小形状（只读 followUp 标记与状态）。 */
export interface MultiStageOrderLike {
  walletId?: string | null;
  followUpConfidentialSwap?: unknown;
  followUpRefSwap?: unknown;
  followUpDclSwap?: unknown;
  followUpBridgeOut?: unknown;
  followUpExecuted?: unknown;
  followUpFailed?: unknown;
  status?: string | null;
  [field: string]: unknown;
}

/** 签名方式：本地私钥 / MPC / 都没有（fail-closed）。 */
export type SendSigningMode = 'local' | 'mpc' | '';

/** 执行计划的一段（跨链时 second 段是目标链结算）。 */
export interface SendExecutionStage {
  id: string;
  chain: string;
}

/** 执行计划：阶段、收款角色、是否需要 ethers、签名方式。 */
export interface SendExecutionPlan {
  isSameChain: boolean;
  stages: SendExecutionStage[];
  stageOrder: string[];
  destinationRole: 'recipient' | 'depositAddress';
  requiresEthers: boolean;
  signerMode: SendSigningMode;
  canExecute: boolean;
}

/** 失败归因：稳定 code + 是否可重试 + 是否用户中止。 */
export interface SendFailureClassification {
  stage: string;
  code: string;
  retryable: boolean;
  aborted: boolean;
  closeTxFlow: true;
}

/** 实时 Gas 缓存（只读 key/data 判定可推迟前置 Gas 检查）。 */
export interface SendDeferredGasCacheLike {
  key?: string | null;
  data?: unknown;
  [field: string]: unknown;
}

export function buildSendIntentKey({
  walletId = '',
  chain = '',
  assetId = '',
  recipient = '',
  amount = ''
}: SendIntentKeyParts = {}): string {
  return [walletId, chain, assetId, recipient, amount].map((part) => String(part === undefined || part === null ? '' : part).trim()).join('|');
}

/**
 * 单飞 + 重复提交守卫。
 * - begin：已有在途执行 → IN_FLIGHT；刚成功过的同一意图（窗口内）→ DUPLICATE_SUBMIT；
 * - finish({ ok })：释放锁，成功的意图进入短窗口防重。
 */
export function createSendExecutionGuard({
  now = () => Date.now(),
  duplicateWindowMs = SEND_DUPLICATE_WINDOW_MS
}: { now?: () => number; duplicateWindowMs?: number } = {}): SendExecutionGuard {
  let inFlight: { key: string; startedAt: number } | null = null;
  let lastSucceeded: { key: string; at: number } | null = null;
  return {
    begin(intent: SendIntentKeyParts = {}): SendGuardBeginResult {
      if (inFlight) return { ok: false, code: SEND_EXECUTION_ERRORS.IN_FLIGHT, activeKey: inFlight.key };
      const key = buildSendIntentKey(intent);
      if (lastSucceeded && lastSucceeded.key === key && (Number(now()) - lastSucceeded.at) < Number(duplicateWindowMs)) {
        return { ok: false, code: SEND_EXECUTION_ERRORS.DUPLICATE_SUBMIT, activeKey: key };
      }
      inFlight = { key, startedAt: Number(now()) };
      return { ok: true, code: '', key };
    },
    finish({ ok = false }: { ok?: boolean } = {}): { ok: true; key: string } {
      const key = inFlight ? inFlight.key : '';
      inFlight = null;
      if (ok && key) lastSucceeded = { key, at: Number(now()) };
      return { ok: true, key };
    },
    isBusy(): boolean {
      return Boolean(inFlight);
    },
    reset(): void {
      inFlight = null;
      lastSucceeded = null;
    }
  };
}

/** 多段闪兑仍在执行时禁止再发起跨链发送（避免同一笔资金被两条路径同时搬走）。 */
export function hasBlockingMultiStageSend({
  order = null,
  walletId = '',
  hasPendingFollowUp = null
}: {
  order?: MultiStageOrderLike | null;
  walletId?: string;
  hasPendingFollowUp?: ((order: MultiStageOrderLike) => boolean) | null;
} = {}): boolean {
  if (!order) return false;
  if (walletId && order.walletId && order.walletId !== walletId) return false;
  const pending = typeof hasPendingFollowUp === 'function' ? Boolean(hasPendingFollowUp(order)) : Boolean(order.followUpConfidentialSwap || order.followUpRefSwap || order.followUpDclSwap || order.followUpBridgeOut);
  if (!pending) return false;
  if (order.followUpExecuted) return false;
  if (order.followUpFailed) return true;
  return !['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED'].includes(String(order.status || '').toUpperCase());
}

/**
 * 签名方式选择：只根据“是否持有本地私钥能力 / 是否有 MPC 签名端口”判定，
 * 私钥本身不进 Domain；两者都没有则显式失败（fail-closed，不落回假执行）。
 */
export function selectSendSigningMode({
  hasLocalKey = false,
  hasMpcSigner = false
}: { hasLocalKey?: boolean; hasMpcSigner?: boolean } = {}): SendSigningMode {
  if (hasLocalKey) return 'local';
  if (hasMpcSigner) return 'mpc';
  return '';
}

/**
 * 执行计划：同链 → 单段直接转给收款地址；跨链 → 源链转出到 1Click 充值地址 + 目标链结算。
 * requiresEthers 仅 EVM 源链为真，供旧层决定是否加载 ethers。
 */
export function buildSendExecutionPlan({
  asset = null,
  isSameChain = true,
  isEvmOrigin = false,
  hasLocalKey = false,
  hasMpcSigner = false
}: {
  asset?: SendAssetLike | null;
  isSameChain?: boolean;
  isEvmOrigin?: boolean;
  hasLocalKey?: boolean;
  hasMpcSigner?: boolean;
} = {}): SendExecutionPlan {
  const signerMode = selectSendSigningMode({ hasLocalKey, hasMpcSigner });
  const stages = isSameChain
    ? [{ id: SEND_STAGE_ORIGIN, chain: String((asset && asset.blockchain) || '').toLowerCase() }]
    : [
      { id: SEND_STAGE_ORIGIN, chain: String((asset && asset.blockchain) || '').toLowerCase() },
      { id: SEND_STAGE_SETTLE, chain: '' }
    ];
  return {
    isSameChain,
    stages,
    stageOrder: stages.map((s) => s.id),
    destinationRole: isSameChain ? 'recipient' : 'depositAddress',
    requiresEthers: Boolean(isEvmOrigin),
    signerMode,
    canExecute: Boolean(signerMode)
  };
}

/** 错误对象上实际读取的字段（旧层/Chains 的 Error 可能带 code/message）。 */
function errorFieldOf(err: unknown, key: 'code' | 'message'): unknown {
  return err && typeof err === 'object' ? (err as Record<string, unknown>)[key] : undefined;
}

/**
 * 失败归因：区分“可重试的网络/路由失败”和“确定性拒绝”，供 UI 决定提示与是否保留订单。
 */
export function classifySendFailure({
  error = null,
  stage = SEND_STAGE_ORIGIN
}: { error?: unknown; stage?: string } = {}): SendFailureClassification {
  const code = String(errorFieldOf(error, 'code') || '');
  const message = String(errorFieldOf(error, 'message') || error || '');
  const deterministic = [
    'SEND_BALANCE_INSUFFICIENT',
    'SEND_GAS_INSUFFICIENT',
    'SEND_NATIVE_GAS_INSUFFICIENT',
    'SEND_SOL_RENT_EXEMPT',
    'SEND_AMOUNT_INVALID',
    'SEND_RECIPIENT_INVALID',
    'SEND_RECIPIENT_UNRECOGNIZED',
    'SEND_SIGNER_UNAVAILABLE'
  ].includes(code);
  const aborted = /abort|cancel|user rejected|rejected by user|denied/i.test(code) || /reject|cancel/i.test(message);
  return {
    stage,
    code: code || (deterministic ? 'SEND_DETERMINISTIC' : 'SEND_FAILED'),
    retryable: !deterministic && !aborted,
    aborted,
    closeTxFlow: true
  };
}

/**
 * 原生币提交前是否“推迟过期实时 Gas 检查”：
 * Max 扫单或命中同 key 实时 Gas 缓存时，签名前会重新校准，前置只校验金额不超过余额。
 */
export function shouldDeferStaleNativeGasCheck({
  isNative = false,
  isMaxSweep = false,
  liveGas = null,
  cacheKey = ''
}: {
  isNative?: boolean;
  isMaxSweep?: boolean;
  liveGas?: SendDeferredGasCacheLike | null;
  cacheKey?: string;
} = {}): boolean {
  if (!isNative) return false;
  if (isMaxSweep) return true;
  return Boolean(liveGas && cacheKey && liveGas.key === cacheKey && liveGas.data);
}

/**
 * 共享执行守卫单例（同一页面内所有发送入口共用，防并发双击/刚成功重复提交）。
 * 单例生命周期归 Domain；旧层只调用 begin/finish。
 */
let _sharedSendGuard: SendExecutionGuard | null = null;
export function getSendExecutionGuard(): SendExecutionGuard {
  if (!_sharedSendGuard) _sharedSendGuard = createSendExecutionGuard();
  return _sharedSendGuard;
}

/** 测试与「换钱包」场景可重置共享守卫。 */
export function resetSendExecutionGuard(): void {
  _sharedSendGuard = null;
}
