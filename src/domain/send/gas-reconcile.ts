// Domain 层 · Send 签名前实时 Gas 校准（编排纯逻辑，网络/状态/DOM 全部注入）。
// 依赖规则：不 import UI / Chains / Infra；实时 Gas 估算、余额换算、Gas 抵扣计划由调用方注入。
// 返回值只给 code + 参数与建议金额，绝不直接写 DOM 或全局状态。
//
// 类型口径：金额沿用迁移前的形状（人类可读单位 number / 十进制字符串，
// 最小单位为整数字符串），只做编译期收窄，不改判定顺序与返回值键。

import { SEND_PREFLIGHT_ERRORS, checkSolRentExemption } from './preflight.ts';
import { SEND_LIVE_GAS_TTL_MS, isNativeSendAsset } from './send-asset.ts';
import { isSendCrossQuoteFresh } from './cross-quote.mjs';
import type { AmountLike, NativeFeeDeductPlan } from '../amounts/fee-plan.ts';
import type { SendAssetLike } from './preflight.ts';
import type { SendAssetGasEstimate, SendAssetGasPlan, SendAssetLiveGasCache } from './send-asset.ts';

/** 实时 Gas 暴涨、超出自动微调范围（余额已无法覆盖或涨幅过大）。 */
export const SEND_GAS_SPIKE = 'SEND_GAS_SPIKE';
/** Gas 暴涨判定：新预留 > 旧预留 3 倍且缺口 > 金额 1% → 不再自动微调。 */
export const SEND_GAS_SPIKE_RATIO = 3;
export const SEND_GAS_SPIKE_DEFICIT_RATIO = 0.01;
/** 自动微调幅度：缺口 ≤ 金额 5% 或 ≤ 旧预留 50%。 */
export const SEND_GAS_TRIM_DEFICIT_RATIO = 0.05;
export const SEND_GAS_TRIM_PREV_RESERVE_RATIO = 0.5;

/** Gas 抵扣计划入参（数值与最小单位同时给出，供精确整数运算）。 */
export interface SendGasReconcileFeePlanArgs {
  amount: number;
  avail: number;
  isNative: boolean;
  gasBuffer: number | null;
  rawBaseUnits: string | null;
  exactFeeBaseUnits: string | null;
}

/** 校准端口：缓存读取、真实估算、计划重解、精度换算、Gas 抵扣计划（全部注入）。 */
export interface SendGasReconcilePorts {
  walletKey?: string;
  readLiveGasCache?: (() => SendAssetLiveGasCache | null) | null;
  prefetchLiveGas?: ((force: boolean) => Promise<unknown> | unknown) | null;
  resolveGasPlan?: (() => SendAssetGasPlan | null) | null;
  fromBaseUnits?: ((raw: string, decimals: number | string) => string) | null;
  resolveFeePlan?: ((args: SendGasReconcileFeePlanArgs) => NativeFeeDeductPlan | null) | null;
  describeError?: (res: unknown) => string;
}

/** Gas 自动微调后的提示数据（文案由 UI 生成）。 */
export interface SendGasAutoTrimToast {
  kind: 'gas_auto_trim';
  params: { amountStr: string; symbol: string | null | undefined };
}

/** 校准通过：给出可用余额、Gas 预留与（可选）抵扣计划；自动微调时带 applyAmountStr。 */
export interface SendGasReconcileOk {
  ok: true;
  trimmed: boolean;
  amtStr: string;
  amt: number;
  gasPlan: SendAssetGasPlan | null;
  gasBuffer: number | null;
  gasMeta: Record<string, unknown>;
  effectiveAvail: number;
  rawUnits: string | null;
  feePlan?: NativeFeeDeductPlan | null;
  code: '';
  applyAmountStr?: string;
  toast?: SendGasAutoTrimToast;
}

/** 校准拒绝：稳定 code + 参数 + 机器可读 reason（文案在 UI）。 */
export interface SendGasReconcileFailure {
  ok: false;
  trimmed: false;
  code: string;
  params?: Record<string, unknown>;
  reason: string;
}

export type SendGasReconcileResult = SendGasReconcileOk | SendGasReconcileFailure;

/** 签名前「校准 + 免租复核」的统一返回（ok=false 时 error 已由注入端口本地化）。 */
export interface SendGasForSignOk {
  ok: true;
  code: '';
  error: '';
  gas: SendGasReconcileOk;
}

export interface SendGasForSignFailure {
  ok: false;
  code: string;
  error: string;
  gas: SendGasReconcileResult;
}

export type SendGasForSignResult = SendGasForSignOk | SendGasForSignFailure;

/** 有效可用余额：链上 raw 余额命中时覆盖本地同步值。 */
export interface SendEffectiveBalance {
  effectiveAvail: number;
  rawUnits: string | null;
}

/** 实时 Gas 重算计划（何时必须重算 + 稳定原因）。 */
export interface SendGasRecomputePlan {
  shouldFetch: boolean;
  reason: string;
  chain: string;
  cacheKey: string;
  amountChanged: boolean;
}

/** 跨链报价缓存记录（reuse 判定只读 key/ts/quote）。 */
export interface SendCrossQuoteCacheLike {
  key?: string | null;
  ts?: number | string | null;
  quote?: { ok?: unknown } | null;
  [field: string]: unknown;
}

/** 「设为最大可花」的落值计划。 */
export interface SendMaxFixPlan {
  apply: boolean;
  amountStr: string;
  reason: string;
}

/** Gas 抵扣计划入参（只读最大可花字符串）。 */
export interface SendMaxSpendablePlanLike {
  maxSpendableStr?: string | number | null;
  [field: string]: unknown;
}

function finiteOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * .mjs 边界收窄：`cross-quote.mjs` 的 `cached = null` 默认值会让 TS 把入参推成 `null`，
 * 这里按真实契约重新声明一次（只做编译期收窄，不改运行时）。
 */
const isQuoteFresh = isSendCrossQuoteFresh as unknown as (args: {
  cached: SendCrossQuoteCacheLike;
  key: string;
  now: number;
  ttlMs: number;
}) => boolean;

/**
 * 签名前重新核对实时 Gas 预留。
 *
 * ports：
 * - readLiveGasCache(): 当前缓存 `{ key, ts, data } | null`
 * - prefetchLiveGas(force): async，发起真实估算（网络调用留在旧层）
 * - resolveGasPlan(): 重新解析计划 `{ isNative, gasBuffer, exactFeeBaseUnits, liveGas }`
 * - fromBaseUnits(raw, decimals): 链精度换算（缺省则跳过实时余额覆盖）
 * - resolveFeePlan(args): Gas 抵扣计划（Domain 的 resolveNativeFeeDeductPlan）
 */
export async function reconcileSendLiveGasBeforeSign({
  asset = null,
  amountStr = '',
  avail = null,
  gasPlan = null,
  isMaxSweep = false,
  forceRefresh = false,
  liveDecimals = 18,
  now = () => Date.now(),
  ttlMs = SEND_LIVE_GAS_TTL_MS,
  ports = {}
}: {
  asset?: SendAssetLike | null;
  amountStr?: string | number | null;
  avail?: AmountLike;
  gasPlan?: SendAssetGasPlan | null;
  isMaxSweep?: boolean;
  forceRefresh?: boolean;
  liveDecimals?: number | string;
  now?: () => number;
  ttlMs?: number;
  ports?: SendGasReconcilePorts;
} = {}): Promise<SendGasReconcileResult> {
  const amtStr = String(amountStr === undefined || amountStr === null ? '' : amountStr);
  const amt = Number(amtStr || 0);
  const neutral: SendGasReconcileOk = {
    ok: true,
    trimmed: false,
    amtStr,
    amt,
    gasPlan,
    gasBuffer: null,
    gasMeta: {},
    effectiveAvail: avail === null || avail === undefined ? 0 : Number(avail),
    rawUnits: null,
    code: ''
  };
  if (!asset || !gasPlan || !gasPlan.isNative) return neutral;

  const {
    walletKey = 'default',
    readLiveGasCache = null,
    prefetchLiveGas = null,
    resolveGasPlan = null,
    fromBaseUnits = null,
    resolveFeePlan = null
  } = ports;
  const chain = String(asset.blockchain || '').toLowerCase();
  const cacheKey = `${walletKey}:${chain}:transfer`;
  const cached = typeof readLiveGasCache === 'function' ? readLiveGasCache() : null;
  let hadSameKeyCache = false;
  let isFresh = false;
  if (cached && cached.key === cacheKey && cached.data) {
    hadSameKeyCache = true;
    isFresh = (Number(now()) - Number(cached.ts || 0)) < Number(ttlMs);
  }

  if (!isFresh && (forceRefresh || isMaxSweep || hadSameKeyCache) && typeof prefetchLiveGas === 'function') {
    await Promise.resolve(prefetchLiveGas(true)).catch(() => null);
  }

  const nextPlan = typeof resolveGasPlan === 'function' ? resolveGasPlan() : gasPlan;
  if (!nextPlan) return neutral;
  const gasBuf = nextPlan.gasBuffer;
  const gasMeta = ((nextPlan.liveGas && nextPlan.liveGas.meta) || {}) as Record<string, unknown>;
  const liveBal = resolveEffectiveSendBalance({ gasPlan: nextPlan, avail, fromBaseUnits, decimals: liveDecimals });
  const effectiveAvail = liveBal.effectiveAvail;
  const rawUnits = liveBal.rawUnits;

  const feePlan = typeof resolveFeePlan === 'function'
    ? resolveFeePlan({
      amount: amt,
      avail: effectiveAvail,
      isNative: true,
      gasBuffer: gasBuf,
      rawBaseUnits: rawUnits,
      exactFeeBaseUnits: nextPlan.exactFeeBaseUnits
    })
    : null;

  if (feePlan && feePlan.mode === 'insufficient_balance') {
    return {
      ok: false,
      trimmed: false,
      code: SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT,
      params: { symbol: asset.symbol },
      reason: 'insufficient_balance'
    };
  }

  if (!feePlan || feePlan.mode !== 'insufficient_gas') {
    return {
      ok: true,
      trimmed: false,
      amtStr,
      amt,
      gasPlan: nextPlan,
      gasBuffer: gasBuf,
      gasMeta,
      effectiveAvail,
      rawUnits,
      feePlan,
      code: ''
    };
  }

  if (!isMaxSweep) {
    return {
      ok: false,
      trimmed: false,
      code: SEND_PREFLIGHT_ERRORS.GAS_INSUFFICIENT,
      params: { symbol: asset.symbol, gasSymbol: chain },
      reason: 'insufficient_gas'
    };
  }

  const prevGas = finiteOrNull(gasPlan.gasBuffer) || 0;
  const newGas = finiteOrNull(gasBuf) || 0;
  const maxOutNum = Number(feePlan.maxSpendable || 0);
  const deficit = Math.max(0, amt - maxOutNum);
  const ratioOk = !(prevGas > 0 && newGas > prevGas * SEND_GAS_SPIKE_RATIO && deficit > amt * SEND_GAS_SPIKE_DEFICIT_RATIO);
  const magOk = (deficit <= amt * SEND_GAS_TRIM_DEFICIT_RATIO) ||
    (prevGas > 0 && deficit <= prevGas * SEND_GAS_TRIM_PREV_RESERVE_RATIO);

  if (maxOutNum > 0 && feePlan.maxSpendableStr && feePlan.maxSpendableStr !== '0' && magOk && ratioOk) {
    return {
      ok: true,
      trimmed: true,
      amtStr: feePlan.maxSpendableStr,
      amt: Number(feePlan.maxSpendableStr),
      gasPlan: nextPlan,
      gasBuffer: gasBuf,
      gasMeta,
      effectiveAvail,
      rawUnits,
      feePlan,
      code: '',
      applyAmountStr: feePlan.maxSpendableStr,
      toast: { kind: 'gas_auto_trim', params: { amountStr: feePlan.maxSpendableStr, symbol: asset.symbol } }
    };
  }

  return {
    ok: false,
    trimmed: false,
    code: SEND_GAS_SPIKE,
    params: {
      symbol: asset.symbol,
      gasSymbol: chain,
      gasReserve: newGas,
      maxSpendableStr: feePlan.maxSpendableStr || '0'
    },
    reason: maxOutNum <= 0 ? 'gas_exceeds_balance' : 'gas_spike_too_large'
  };
}

/**
 * 签名前实时 Gas 校准 + Solana 免租复核的单一顺序（签名前后各调用一次）。
 * 返回 { ok, code, error, gas }：文案由注入的 describeError 生成，判定全部在本层。
 */
export async function resolveSendLiveGasForSign({
  asset = null,
  avail = null,
  rawAmtStr = '',
  isNative = true,
  isMaxSweep = false,
  gasPlan = null,
  liveDecimals = 18,
  forceRefresh = false,
  ports = {}
}: {
  asset?: SendAssetLike | null;
  avail?: AmountLike;
  rawAmtStr?: string | number | null;
  isNative?: boolean;
  isMaxSweep?: boolean;
  gasPlan?: SendAssetGasPlan | null;
  liveDecimals?: number | string;
  forceRefresh?: boolean;
  ports?: SendGasReconcilePorts;
} = {}): Promise<SendGasForSignResult> {
  const describe = typeof ports.describeError === 'function' ? ports.describeError : () => '';
  const gas = await reconcileSendLiveGasBeforeSign({
    asset,
    amountStr: rawAmtStr,
    avail,
    gasPlan,
    isMaxSweep,
    forceRefresh,
    liveDecimals,
    ports
  });
  if (!gas.ok) return { ok: false, code: gas.code || '', error: describe(gas) || '', gas };
  const rent = checkSolRentExemption({
    chain: asset && asset.blockchain,
    isNative,
    available: gas.effectiveAvail,
    amount: gas.amt,
    gasBuffer: gas.gasBuffer
  });
  if (!rent.ok) return { ok: false, code: rent.code || '', error: describe(rent) || '', gas };
  return { ok: true, code: '', error: '', gas };
}

/**
 * 实时余额覆盖：链上 raw 余额可用且 > 0 时用它，否则回落到本地同步余额。
 * 返回值同时给出 rawUnits（供 Gas 抵扣计划做精确整数运算）。
 */
export function resolveEffectiveSendBalance({
  gasPlan = null,
  avail = null,
  fromBaseUnits = null,
  decimals = 18
}: {
  gasPlan?: SendAssetGasPlan | null;
  avail?: AmountLike;
  fromBaseUnits?: ((raw: string, decimals: number | string) => string) | null;
  decimals?: number | string;
} = {}): SendEffectiveBalance {
  const effectiveAvail = avail === null || avail === undefined || !Number.isFinite(Number(avail)) ? 0 : Number(avail);
  const rawUnits = gasPlan && gasPlan.liveGas && gasPlan.liveGas.liveBalanceBaseUnits
    ? gasPlan.liveGas.liveBalanceBaseUnits
    : null;
  if (!rawUnits || typeof fromBaseUnits !== 'function') return { effectiveAvail, rawUnits: null };
  const liveNum = Number(fromBaseUnits(rawUnits, decimals));
  if (Number.isFinite(liveNum) && liveNum > 0) return { effectiveAvail: liveNum, rawUnits };
  return { effectiveAvail, rawUnits: null };
}

/** 重算触发原因（稳定字符串，便于 UI 提示与测试断言）。 */
export const SEND_GAS_RECOMPUTE_REASONS = Object.freeze({
  NOT_NATIVE: 'not_native',
  FORCED: 'forced',
  MAX_SWEEP: 'max_sweep',
  MISSING: 'cache_missing',
  AMOUNT_CHANGED: 'amount_changed',
  CHAIN_CHANGED: 'chain_changed',
  TTL_EXPIRED: 'ttl_expired',
  FRESH: 'fresh'
});

function amountKey(value: string | number | null | undefined): string {
  const n = Number(String(value === undefined || value === null ? '' : value).trim() || 0);
  return Number.isFinite(n) ? String(n) : String(value || '');
}

/**
 * 「何时重算实时 Gas」的唯一判定（链变 / 金额变 / TTL 过期 / 强制）。
 * 不发起网络：只回答 shouldFetch 与原因，真实估算由调用方按此结果执行一次。
 * - 链或钱包变了 → 缓存键不匹配，必须重算（即使 TTL 未到也不能复用别条链的 Gas）；
 * - 金额变了 → 只在缓存已缺失/过期时重算，避免每次按键都打网络；
 * - force / Max 扫单 → 直接重算。
 */
export function planSendGasRecompute({
  asset = null,
  walletKey = 'default',
  amountStr = '',
  prevAmountStr = '',
  liveGasCache = null,
  force = false,
  isMaxSweep = false,
  now = Date.now(),
  ttlMs = SEND_LIVE_GAS_TTL_MS
}: {
  asset?: SendAssetLike | null;
  walletKey?: string;
  amountStr?: string | number | null;
  prevAmountStr?: string | number | null;
  liveGasCache?: SendAssetLiveGasCache | null;
  force?: boolean;
  isMaxSweep?: boolean;
  now?: number;
  ttlMs?: number;
} = {}): SendGasRecomputePlan {
  if (!asset || !isNativeSendAsset(asset)) {
    return { shouldFetch: false, reason: SEND_GAS_RECOMPUTE_REASONS.NOT_NATIVE, chain: '', cacheKey: '', amountChanged: false };
  }
  const chain = String(asset.blockchain || '').toLowerCase();
  const cacheKey = `${walletKey || 'default'}:${chain}:transfer`;
  const amountChanged = amountKey(amountStr) !== amountKey(prevAmountStr);
  const cached = liveGasCache && liveGasCache.data ? liveGasCache : null;
  const base = { chain, cacheKey, amountChanged };
  if (force) return { shouldFetch: true, reason: SEND_GAS_RECOMPUTE_REASONS.FORCED, ...base };
  if (isMaxSweep) return { shouldFetch: true, reason: SEND_GAS_RECOMPUTE_REASONS.MAX_SWEEP, ...base };
  if (!cached) {
    return { shouldFetch: true, reason: amountChanged ? SEND_GAS_RECOMPUTE_REASONS.AMOUNT_CHANGED : SEND_GAS_RECOMPUTE_REASONS.MISSING, ...base };
  }
  if (String(cached.key || '') !== cacheKey) return { shouldFetch: true, reason: SEND_GAS_RECOMPUTE_REASONS.CHAIN_CHANGED, ...base };
  const fresh = (Number(now) - Number(cached.ts || 0)) < Number(ttlMs);
  if (!fresh) return { shouldFetch: true, reason: SEND_GAS_RECOMPUTE_REASONS.TTL_EXPIRED, ...base };
  return { shouldFetch: false, reason: SEND_GAS_RECOMPUTE_REASONS.FRESH, ...base };
}

/** 跨链报价过期判定：缓存键命中 + TTL 内 + 上游报价 ok，三者同时成立才可复用。 */
export function planSendCrossQuoteReuse({
  cached = null,
  key = '',
  now = Date.now(),
  ttlMs = SEND_LIVE_GAS_TTL_MS
}: {
  cached?: SendCrossQuoteCacheLike | null;
  key?: string;
  now?: number;
  ttlMs?: number;
} = {}): { reusable: boolean; reason: string } {
  if (!cached || !cached.quote) return { reusable: false, reason: 'missing' };
  if (!isQuoteFresh({ cached, key, now, ttlMs })) return { reusable: false, reason: 'expired' };
  if (cached.quote.ok !== true) return { reusable: false, reason: 'quote_failed' };
  return { reusable: true, reason: 'fresh' };
}

/**
 * 「设为最大可花」的落值判定：只取 Gas 抵扣计划给出的最大可花，且不得超过当前可用余额。
 * 为零/缺失/超余额一律不落值（UI 只执行，不自行裁剪数字）。
 */
export function planSendMaxFixAmount({
  feePlan = null,
  avail = null
}: {
  feePlan?: SendMaxSpendablePlanLike | null;
  avail?: number | string | null;
} = {}): SendMaxFixPlan {
  const raw = feePlan && feePlan.maxSpendableStr ? String(feePlan.maxSpendableStr).trim() : '';
  const num = Number(raw || 0);
  if (!raw || !Number.isFinite(num) || num <= 0) return { apply: false, amountStr: '', reason: 'empty' };
  const availNum = Number(avail);
  if (Number.isFinite(availNum) && availNum > 0 && num > availNum + 1e-12) {
    return { apply: false, amountStr: '', reason: 'exceeds_available' };
  }
  return { apply: true, amountStr: raw, reason: '' };
}
