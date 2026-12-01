// Domain 层 · Send 签名前实时 Gas 校准（编排纯逻辑，网络/状态/DOM 全部注入）。
// 依赖规则：不 import UI / Chains / Infra；实时 Gas 估算、余额换算、Gas 抵扣计划由调用方注入。
// 返回值只给 code + 参数与建议金额，绝不直接写 DOM 或全局状态。

import { SEND_PREFLIGHT_ERRORS, checkSolRentExemption } from './preflight.mjs';
import { SEND_LIVE_GAS_TTL_MS } from './send-asset.mjs';

/** 实时 Gas 暴涨、超出自动微调范围（余额已无法覆盖或涨幅过大）。 */
export const SEND_GAS_SPIKE = 'SEND_GAS_SPIKE';
/** Gas 暴涨判定：新预留 > 旧预留 3 倍且缺口 > 金额 1% → 不再自动微调。 */
export const SEND_GAS_SPIKE_RATIO = 3;
export const SEND_GAS_SPIKE_DEFICIT_RATIO = 0.01;
/** 自动微调幅度：缺口 ≤ 金额 5% 或 ≤ 旧预留 50%。 */
export const SEND_GAS_TRIM_DEFICIT_RATIO = 0.05;
export const SEND_GAS_TRIM_PREV_RESERVE_RATIO = 0.5;

function finiteOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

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
} = {}) {
  const amtStr = String(amountStr === undefined || amountStr === null ? '' : amountStr);
  const amt = Number(amtStr || 0);
  const neutral = {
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
  const hadSameKeyCache = Boolean(cached && cached.key === cacheKey && cached.data);
  const isFresh = Boolean(hadSameKeyCache && (Number(now()) - Number(cached.ts || 0)) < Number(ttlMs));

  if (!isFresh && (forceRefresh || isMaxSweep || hadSameKeyCache) && typeof prefetchLiveGas === 'function') {
    await Promise.resolve(prefetchLiveGas(true)).catch(() => null);
  }

  const nextPlan = typeof resolveGasPlan === 'function' ? resolveGasPlan() : gasPlan;
  if (!nextPlan) return neutral;
  const gasBuf = nextPlan.gasBuffer;
  const gasMeta = (nextPlan.liveGas && nextPlan.liveGas.meta) || {};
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
} = {}) {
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
export function resolveEffectiveSendBalance({ gasPlan = null, avail = null, fromBaseUnits = null, decimals = 18 } = {}) {
  const effectiveAvail = avail === null || avail === undefined || !Number.isFinite(Number(avail)) ? 0 : Number(avail);
  const rawUnits = gasPlan && gasPlan.liveGas && gasPlan.liveGas.liveBalanceBaseUnits
    ? gasPlan.liveGas.liveBalanceBaseUnits
    : null;
  if (!rawUnits || typeof fromBaseUnits !== 'function') return { effectiveAvail, rawUnits: null };
  const liveNum = Number(fromBaseUnits(rawUnits, decimals));
  if (Number.isFinite(liveNum) && liveNum > 0) return { effectiveAvail: liveNum, rawUnits };
  return { effectiveAvail, rawUnits: null };
}
