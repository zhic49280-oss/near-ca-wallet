// Domain 层 · Swap 执行阶段的准入守卫（纯函数）。
// 只做三件事：广播结果是否真的拿到 txHash、桥订单是否拿到充值地址、失败码到双语文案的映射。
// 不发网络、不签名、不碰私钥、不写存储；文案 `t` 由旧层注入，错误一律带稳定 code。

import { shouldBlockNewSwap as shouldBlockNewSwapRaw } from './recovery.mjs';
import { resolveEffectiveAvailableBalance as resolveEffectiveAvailableBalanceRaw } from './amounts.mjs';

type TrFn = (zh: string, en: string) => string;

/** 带稳定 code 的执行错误（Error + 附加字段，行为与迁移前一致）。 */
export interface SwapGuardError extends Error {
  code?: string;
  stageKey?: string;
  operation?: string;
  depositAddress?: string;
  txHash?: string;
}

/** 广播结果（只要求 txHash）。 */
export interface SwapGuardTxResult {
  txHash?: string;
  [field: string]: unknown;
}

/** 桥订单结果（充值地址/备注/上游错误）。 */
export interface SwapGuardDepositResult {
  ok?: boolean;
  error?: string;
  depositAddress?: string;
  memo?: string | null;
  [field: string]: unknown;
}

/** 入口准入判定结果。 */
export interface SwapEntryPlan {
  blocked: boolean;
  code: string;
  params: Record<string, string | number>;
}

/** 可用余额口径结果。 */
export interface SwapEntryAvailability {
  available: number;
  liveApplied: boolean;
  rawBaseUnits: string | number | null;
}

const shouldBlockNewSwap = shouldBlockNewSwapRaw as unknown as (args: { activeOrder: SwapEntryOrderLike | null; walletId: string }) => boolean;
const resolveEffectiveAvailableBalance = resolveEffectiveAvailableBalanceRaw as unknown as (args: { available: number; rawBaseUnits: unknown; decimals: number; fromBaseUnits: (raw: string | number, decimals?: number) => string }) => { available: number; rawBaseUnits: string | number | null };

/** 多段在途订单（只读 admission 需要的字段）。 */
export interface SwapEntryOrderLike {
  depositAddress?: string;
  followUpExecuted?: boolean;
  followUpFailed?: boolean;
  [field: string]: unknown;
}

/** 执行阶段错误码（广播/桥订单）。 */
export const SWAP_EXEC_CODES = Object.freeze({
  TX_HASH_MISSING: 'SWAP_TX_HASH_MISSING',
  BRIDGE_DEPOSIT_MISSING: 'SWAP_BRIDGE_DEPOSIT_MISSING'
});

/** 入口准入读取的代币字段。 */
export interface SwapEntryTokenLike {
  assetId?: string;
  blockchain?: string;
  decimals?: number;
  [field: string]: unknown;
}

/** 入口准入判定码（任一命中都必须本地中止，零网络）。 */
export const SWAP_ENTRY_CODES = Object.freeze({
  PENDING_MULTI_STAGE: 'SWAP_ENTRY_PENDING_MULTI_STAGE',
  AMOUNT_EMPTY: 'SWAP_ENTRY_AMOUNT_EMPTY',
  PAIR_INVALID: 'SWAP_ENTRY_PAIR_INVALID',
  ORIGIN_UNSUPPORTED: 'SWAP_ENTRY_ORIGIN_UNSUPPORTED'
});

function execError(code: string, message: string, extra: Record<string, unknown> = {}): SwapGuardError {
  const err = new Error(message) as SwapGuardError;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

/** 执行阶段错误码 → 用户文案（中英双语，与旧分片逐字一致，避免行为漂移）。 */
export function describeSwapExecError(error: { code?: string | number; message?: string } | null | undefined, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const code = error && error.code ? String(error.code) : '';
  if (code === SWAP_EXEC_CODES.TX_HASH_MISSING) {
    return tr('转出失败，请检查余额与网络后重试', 'Transfer failed. Please check balance and network.');
  }
  if (code === SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING) {
    return tr('创建第一阶段跨链订单失败', 'Failed to create Stage 1 cross-chain order');
  }
  return (error && error.message) || code;
}

/**
 * 广播结果终态判定：没有 txHash 就不算“已广播”，绝不当成功继续下一段。
 * 返回 txHash 字符串；缺失时抛 SWAP_TX_HASH_MISSING（带 stageKey，便于定位失败段）。
 */
export function requireSwapTxHash(result: SwapGuardTxResult | null | undefined, { t = null, stageKey = '', operation = '' }: { t?: TrFn | null; stageKey?: string; operation?: string } = {}): string {
  const txHash = result && result.txHash ? String(result.txHash).trim() : '';
  if (!txHash) {
    throw execError(SWAP_EXEC_CODES.TX_HASH_MISSING, describeSwapExecError({ code: SWAP_EXEC_CODES.TX_HASH_MISSING }, t), {
      stageKey,
      operation,
      txHash: ''
    });
  }
  return txHash;
}

/**
 * 桥订单创建结果校验：必须拿到充值地址、且报价没被判失败，才能发源链交易。
 * 返回 { depositAddress, memo }；缺失/上游 ok:false 时抛 SWAP_BRIDGE_DEPOSIT_MISSING（优先透出上游 error 文案）。
 */
export function requireBridgeDeposit(result: SwapGuardDepositResult | null | undefined, { t = null, stageKey = '', zhMessage = '', enMessage = '' }: { t?: TrFn | null; stageKey?: string; zhMessage?: string; enMessage?: string } = {}): { depositAddress: string; memo: string | null } {
  const depositAddress = result && result.depositAddress ? String(result.depositAddress).trim() : '';
  // 上游明确失败（ok:false）时即使带了地址也不放行：宁可停下，也不把失败的报价当成可充值订单。
  const upstreamFailed = Boolean(result && result.ok === false);
  if (depositAddress && !upstreamFailed) return { depositAddress, memo: (result && result.memo) || null };
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const fallback = zhMessage || enMessage
    ? tr(zhMessage || '创建第一阶段跨链订单失败', enMessage || 'Failed to create Stage 1 cross-chain order')
    : describeSwapExecError({ code: SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING }, t);
  const upstream = result && result.error ? String(result.error) : '';
  throw execError(SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING, upstream || fallback, { stageKey, depositAddress: '' });
}

/**
 * 执行入口准入：多段在途 → 金额为空/非法 → 币对无效 → 源链不支持，按此顺序短路。
 * 全部本地判定，零网络；返回 { blocked, code, params }，文案由 describeSwapEntryError 生成。
 */
export function planSwapExecutionEntry({
  activeOrder = null,
  walletId = '',
  amountIn = 0,
  fromToken = null,
  toToken = null,
  isOriginSupported = true,
  blockNewSwap = null
}: {
  activeOrder?: SwapEntryOrderLike | null;
  walletId?: string;
  amountIn?: string | number;
  fromToken?: SwapEntryTokenLike | null;
  toToken?: SwapEntryTokenLike | null;
  isOriginSupported?: boolean;
  blockNewSwap?: ((args: { activeOrder: SwapEntryOrderLike | null; walletId: string }) => boolean) | null;
} = {}): SwapEntryPlan {
  // 多段在途判定优先用注入的 Domain 实现（旧层注入同一桥接对象，便于接线断言），缺省用本层实现。
  const blockedByPending = typeof blockNewSwap === 'function'
    ? Boolean(blockNewSwap({ activeOrder, walletId }))
    : shouldBlockNewSwap({ activeOrder, walletId });
  if (blockedByPending) {
    return { blocked: true, code: SWAP_ENTRY_CODES.PENDING_MULTI_STAGE, params: {} };
  }
  const amt = Number(amountIn);
  if (!Number.isFinite(amt) || amt <= 0) {
    return { blocked: true, code: SWAP_ENTRY_CODES.AMOUNT_EMPTY, params: {} };
  }
  if (!fromToken || !toToken || (fromToken.assetId && fromToken.assetId === toToken.assetId)) {
    return { blocked: true, code: SWAP_ENTRY_CODES.PAIR_INVALID, params: {} };
  }
  if (!isOriginSupported) {
    return {
      blocked: true,
      code: SWAP_ENTRY_CODES.ORIGIN_UNSUPPORTED,
      params: { chain: String(fromToken.blockchain || '').toUpperCase() }
    };
  }
  return { blocked: false, code: '', params: {} };
}

/** 入口判定 → 双语文案（与旧分片逐字一致）。 */
export function describeSwapEntryError(entry: SwapEntryPlan | null | undefined, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const code = entry && entry.code ? entry.code : '';
  const params = (entry && entry.params) || {};
  if (code === SWAP_ENTRY_CODES.PENDING_MULTI_STAGE) {
    return tr('当前有一笔多段闪兑正在执行，请等待完成后再发起新兑换', 'A multi-step swap is in progress. Please wait for it to finish.');
  }
  if (code === SWAP_ENTRY_CODES.AMOUNT_EMPTY) return tr('请输入兑换数量', 'Enter swap amount');
  if (code === SWAP_ENTRY_CODES.ORIGIN_UNSUPPORTED) {
    return tr(`暂不支持从 ${params.chain || ''} 发起闪兑`, `Swaps from ${params.chain || ''} are not supported yet`);
  }
  return '';
}

/**
 * 执行入口的可用余额口径：原生币且有实时链上余额时，与钱包缓存余额取小后采用。
 * liveGas 与 scaleLiveGasUnits/fromBaseUnits 由调用方注入（链精度/Arc 18→6 换算留在 Domain）。
 */
export function resolveSwapEntryAvailability({
  avail = null,
  isNative = false,
  liveGas = null,
  token = null,
  fromBaseUnits = null,
  scaleLiveGasUnits = null
}: {
  avail?: string | number | null;
  isNative?: boolean;
  liveGas?: { liveBalanceBaseUnits?: unknown; [field: string]: unknown } | null;
  token?: SwapEntryTokenLike | null;
  fromBaseUnits?: ((raw: string | number, decimals?: number) => string) | null;
  scaleLiveGasUnits?: ((token: SwapEntryTokenLike | null, raw: unknown, extra: unknown) => { balanceUnits?: unknown } | null) | null;
} = {}): SwapEntryAvailability {
  const cached = avail === null || avail === undefined || !Number.isFinite(Number(avail)) ? 0 : Number(avail);
  const raw = liveGas && liveGas.liveBalanceBaseUnits;
  if (!isNative || !raw || typeof fromBaseUnits !== 'function' || typeof scaleLiveGasUnits !== 'function') {
    return { available: cached, liveApplied: false, rawBaseUnits: null };
  }
  const scaled = scaleLiveGasUnits(token, raw, null);
  const effective = resolveEffectiveAvailableBalance({
    available: cached,
    rawBaseUnits: scaled && scaled.balanceUnits,
    decimals: (token && token.decimals) || 18,
    fromBaseUnits
  });
  return { available: effective.available, liveApplied: effective.rawBaseUnits !== null, rawBaseUnits: effective.rawBaseUnits };
}

/**
 * 执行入口的 Gas 判定：是否推迟过期实时 Gas 检查、以及非原生币所需的主链 Gas 预留。
 * maxSweep / 实时缓存键命中（同钱包同链同 kind）时推迟，Gas 由签名前校准重新核对。
 */
export function planSwapEntryGas({
  isNative = false,
  isMaxSweep = false,
  liveGas = null,
  expectedLiveGasKey = '',
  chain = '',
  getNativeGasReserve = null,
  defaultGasBuffers = null
}: {
  isNative?: boolean;
  isMaxSweep?: boolean;
  liveGas?: { data?: unknown; key?: string; [field: string]: unknown } | null;
  expectedLiveGasKey?: string;
  chain?: string;
  getNativeGasReserve?: ((chain: string) => string | number) | null;
  defaultGasBuffers?: Record<string, string | number> | null;
} = {}): { deferExpiredLiveGasCheck: boolean; minNativeGas: number; sameKeyCache: boolean } {
  const sameKeyCache = Boolean(liveGas && liveGas.data && expectedLiveGasKey && liveGas.key === expectedLiveGasKey);
  const deferExpiredLiveGasCheck = Boolean(isNative && (isMaxSweep || sameKeyCache));
  let minNativeGas = 0;
  if (!isNative) {
    const chainKey = String(chain || '').toLowerCase();
    minNativeGas = typeof getNativeGasReserve === 'function'
      ? Number(getNativeGasReserve(chainKey)) || 0
      : Number((defaultGasBuffers && defaultGasBuffers[chainKey]) || 0);
  }
  return { deferExpiredLiveGasCheck, minNativeGas, sameKeyCache };
}
