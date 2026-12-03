// Domain 层 · Send 表单「可用余额 / 实时 Gas 预取 / 最大可花 / Gas 提示条」的编排。
// 依赖规则：不 import UI / Chains / Infra；链上余额覆盖、实时 Gas 请求、状态读写全部走端口注入。
// 迁移自旧分片 080-send 的 resolveSendEffectiveAvail / updateSendAvailabilityUI /
// handleSendAmountInput / setSendMaxAmount 里的判定部分：旧层只保留 DOM 与 i18n 端口。
//
// 类型口径：金额沿用迁移前的形状（人类可读单位为 number / 十进制字符串，
// 最小单位为整数字符串），只做编译期收窄，不改换算逻辑与返回值键顺序。

import { SEND_LIVE_GAS_TTL_MS, isNativeSendAsset, resolveSendDecimals, resolveSendGasPlan } from './send-asset.mjs';
import { resolveEffectiveSendBalance } from './gas-reconcile.mjs';
import { evaluateSendAmountHint } from './preflight.ts';
import { formatSendGasFixText } from './errors.mjs';
import { computeExactMaxSpendable, formatMaxDecimalString } from '../amounts/fee-plan.ts';
import type { AmountLike, BaseUnitsInput, DecimalsInput, NativeFeeDeductPlan } from '../amounts/fee-plan.ts';
import type { SendAssetLike } from './preflight.ts';

/** 最小单位换算函数（Chains shared contracts 的 fromBaseUnits，按需注入）。 */
export type SendFromBaseUnits = (raw: string, decimals: number) => string;

/** 钱包最小形状：只读身份与余额表（Domain 不碰私钥/助记词）。 */
export interface SendWalletLike {
  id?: string | null;
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  nativeBalances?: Record<string, number | string | null> | null;
  nearNep141Balances?: Record<string, { formatted?: number | null } | null> | null;
  splBalances?: Record<string, number | null> | null;
}

/** 链上实时 Gas 估算结果（contracts.estimateLiveNativeGasAsync 的返回）。 */
export interface SendLiveGasEstimate {
  gasReserve?: number | string | null;
  exactFeeBaseUnits?: string | null;
  liveBalanceBaseUnits?: string | null;
  meta?: Record<string, unknown> | null;
}

/** 实时 Gas 缓存记录（`state.send._liveGas` 的形状）。 */
export interface SendLiveGasCacheRecord {
  key: string;
  ts: number;
  data: SendLiveGasEstimate;
}

/** Gas 计划：是否原生币 + 链默认/实时预留 + 精确费（base units）+ 实时估算。 */
export interface SendGasPlan {
  isNative: boolean;
  gasBuffer: number | null;
  exactFeeBaseUnits: string | null;
  liveGas: SendLiveGasEstimate | null;
}

/** 有效可用余额（实时 raw 余额命中时覆盖本地同步值）。 */
export interface SendEffectiveBalance {
  effectiveAvail: number;
  rawUnits: string | null;
}

/** 可用余额视图（余额未知时 availableEffective 保持 null）。 */
export interface SendAvailabilityView {
  available: number | string | null;
  availableEffective: number | null;
  availableText: string;
}

/** 金额提示条视图（feePlan 供「设为最大可花」继续使用）。 */
export interface SendAmountHintView {
  feePlan: NativeFeeDeductPlan | null;
  showFix: boolean;
  text: string;
  availableEffective: number | null;
  rawUnits: string | null;
}

/** 最大可花计划（ok=false 时带稳定 code，amountStr 为空）。 */
export interface SendMaxAmountPlan {
  ok: boolean;
  code: string;
  amountStr: string;
}

/** 实时 Gas 预取计划（shouldFetch=false 时 freshGas 为可复用的缓存）。 */
export interface SendLiveGasPrefetchPlan {
  shouldFetch: boolean;
  chain: string;
  walletKey: string;
  cacheKey: string;
  freshGas: SendLiveGasEstimate | null;
}

/** 链能力端口（Chains shared contracts 的实时 Gas 估算与主链余额）。 */
export interface SendContractsPort {
  fromBaseUnits?: (raw: string, decimals: number) => string;
  toBaseUnits?: (amountText: string, decimals: number) => string;
  DEFAULT_GAS_BUFFERS?: Record<string, number> | null;
  getNativeGasReserve?: (chain: string | null | undefined) => number;
  resolveWalletChainBalance?: (wallet: unknown, chain: string | null | undefined) => number | string | null;
  estimateLiveNativeGasAsync?: (args: { wallet: SendWalletLike; chain: string; kind: 'transfer' }) => Promise<SendLiveGasEstimate | null>;
}

/** resolveSendMaxAmount 的注入依赖。 */
export interface SendMaxAmountDeps {
  contracts?: SendContractsPort | null;
  readRawUnits?: (() => BaseUnitsInput) | null;
  prefetchLiveGas?: ((force: boolean) => unknown) | null;
  resolveGasPlan?: (() => SendGasPlan | null) | null;
  fromBaseUnits?: SendFromBaseUnits | null;
}

/** runSendLiveGasPrefetch 的注入依赖（缓存读写与提示条刷新由调用方提供）。 */
export interface SendLiveGasPrefetchDeps {
  contracts?: SendContractsPort | null;
  readCache?: (() => SendLiveGasCacheRecord | null) | null;
  writeCache?: ((record: SendLiveGasCacheRecord) => void) | null;
  onUpdated?: (() => void) | null;
}

/**
 * JS 边界收窄：`.mjs` 里的 `param = null` 默认值会让 TS 把入参类型推成 `null`，
 * 这里按真实契约重新声明一次，避免在每个调用点 `as unknown as`。
 */
interface SendGasPlanArgs {
  asset: unknown;
  walletKey: string;
  liveGasCache: SendLiveGasCacheRecord | null;
  buffers: Record<string, number>;
  now: number;
  ttlMs?: number;
}
interface EffectiveBalanceArgs {
  gasPlan: SendGasPlan | null;
  avail: AmountLike;
  fromBaseUnits: SendFromBaseUnits | null;
  decimals: DecimalsInput;
}
interface GasFixTextArgs {
  gasReserve: number;
  gasSymbol: string;
  maxSpendableStr: string;
  symbol?: string | null;
  t?: ((zh: string, en?: string) => string) | null;
  formatBalance?: ((value: number) => string) | null;
}
const resolveGasPlanOf = resolveSendGasPlan as unknown as (args: SendGasPlanArgs) => SendGasPlan;
const resolveEffectiveBalance = resolveEffectiveSendBalance as unknown as (args: EffectiveBalanceArgs) => SendEffectiveBalance;
const formatGasFixText = formatSendGasFixText as unknown as (args: GasFixTextArgs) => string;

/** 钱包级 Gas 计划：walletKey 派生 + 实时缓存 + 链默认 buffer（旧层不再自己拼 key）。 */
export function resolveWalletSendGasPlan({
  asset = null,
  wallet = null,
  liveGasCache = null,
  buffers = {},
  now = Date.now()
}: {
  asset?: SendAssetLike | null;
  wallet?: SendWalletLike | null;
  liveGasCache?: SendLiveGasCacheRecord | null;
  buffers?: Record<string, number>;
  now?: number;
} = {}): SendGasPlan {
  const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
  return resolveGasPlanOf({ asset, walletKey, liveGasCache, buffers, now });
}

/** 有效可用余额：链上 raw 余额可用时覆盖本地同步值（需要链精度换算能力）。 */
export function resolveSendAvailableBalance({
  asset = null,
  avail = null,
  gasPlan = null,
  fromBaseUnits = null
}: {
  asset?: SendAssetLike | null;
  avail?: AmountLike;
  gasPlan?: SendGasPlan | null;
  fromBaseUnits?: SendFromBaseUnits | null;
} = {}): SendEffectiveBalance {
  return resolveEffectiveBalance({
    gasPlan,
    avail,
    fromBaseUnits,
    decimals: resolveSendDecimals(asset, 18)
  });
}

/**
 * 面板可用余额视图：原始余额 / 扣 Gas 预留后的可用余额 / 展示文本。
 * 余额未知（同步中）时 availableEffective 保持 null，面板不得伪造“余额不足”。
 */
export function buildSendAvailabilityView({
  asset = null,
  avail = null,
  gasPlan = null,
  fromBaseUnits = null,
  formatBalance = null
}: {
  asset?: SendAssetLike | null;
  avail?: AmountLike;
  gasPlan?: SendGasPlan | null;
  fromBaseUnits?: SendFromBaseUnits | null;
  formatBalance?: ((value: number) => string) | null;
} = {}): SendAvailabilityView {
  const fmt = typeof formatBalance === 'function'
    ? formatBalance
    : (v: number | null | undefined): string => (v === null || v === undefined ? '' : String(v));
  const effectiveAvail = resolveSendAvailableBalance({ asset, avail, gasPlan, fromBaseUnits }).effectiveAvail;
  const availableEffective = asset && avail !== null && avail !== undefined ? effectiveAvail : null;
  return {
    available: avail === undefined ? null : avail,
    availableEffective,
    availableText: availableEffective === null ? '--' : fmt(availableEffective)
  };
}

/**
 * 金额输入 → Gas 抵扣计划 + 「设为最大可用」提示条（showFix + 已本地化正文）。
 * 非原生币、非法/零金额一律不显示提示条，与迁移前一致。
 */
export function evaluateSendAmountHintView({
  asset = null,
  amountStr = '',
  avail = null,
  gasPlan = null,
  fromBaseUnits = null,
  contracts = null,
  t = null,
  formatBalance = null,
  formatGas = null
}: {
  asset?: SendAssetLike | null;
  amountStr?: string | number | null;
  avail?: AmountLike;
  gasPlan?: SendGasPlan | null;
  fromBaseUnits?: SendFromBaseUnits | null;
  contracts?: SendContractsPort | null;
  t?: ((zh: string, en?: string) => string) | null;
  formatBalance?: ((value: number) => string) | null;
  formatGas?: ((value: number) => string) | null;
} = {}): SendAmountHintView {
  const empty: SendAmountHintView = { feePlan: null, showFix: false, text: '', availableEffective: null, rawUnits: null };
  const amount = Number(String(amountStr === undefined || amountStr === null ? '' : amountStr) || 0);
  if (!asset || !Number.isFinite(amount) || amount <= 0 || !isNativeSendAsset(asset) || !gasPlan) return empty;
  const balance = resolveSendAvailableBalance({ asset, avail, gasPlan, fromBaseUnits });
  const hint = evaluateSendAmountHint({
    asset,
    amount,
    balance: balance.effectiveAvail,
    gasBuffer: gasPlan.gasBuffer,
    decimals: resolveSendDecimals(asset, 6),
    rawBaseUnits: balance.rawUnits,
    exactFeeBaseUnits: gasPlan.exactFeeBaseUnits,
    contracts
  });
  const text = hint.showFix
    ? formatGasFixText({
      gasReserve: hint.gasReserve,
      gasSymbol: hint.gasSymbol,
      maxSpendableStr: hint.maxSpendableStr,
      symbol: asset.symbol,
      t,
      formatBalance: formatGas || formatBalance
    })
    : '';
  return {
    feePlan: hint.feePlan,
    showFix: Boolean(hint.showFix),
    text,
    availableEffective: balance.effectiveAvail,
    rawUnits: balance.rawUnits
  };
}

/**
 * 「全部」按钮的最大可花金额：非原生币按原始 base units 截断，原生币扣实时 Gas 预留。
 * 余额同步中 / 零余额不返回金额（旧层只给 toast 或直接返回，不写 0）。
 */
export function planSendMaxAmount({
  asset = null,
  bal = null,
  gasPlan = null,
  fromBaseUnits = null,
  rawUnits = null,
  contracts = null
}: {
  asset?: SendAssetLike | null;
  bal?: AmountLike;
  gasPlan?: SendGasPlan | null;
  fromBaseUnits?: SendFromBaseUnits | null;
  rawUnits?: BaseUnitsInput;
  contracts?: SendContractsPort | null;
} = {}): SendMaxAmountPlan {
  if (!asset) return { ok: false, code: 'SEND_ASSET_MISSING', amountStr: '' };
  if (bal === null || bal === undefined || !Number.isFinite(Number(bal))) {
    return { ok: false, code: 'SEND_BALANCE_SYNCING', amountStr: '' };
  }
  if (!(Number(bal) > 0)) return { ok: false, code: 'SEND_BALANCE_EMPTY', amountStr: '' };

  if (!isNativeSendAsset(asset)) {
    const maxStr = formatMaxDecimalString(Number(bal), resolveSendDecimals(asset, 6), rawUnits, contracts);
    return { ok: true, code: '', amountStr: maxStr };
  }

  const balance = resolveSendAvailableBalance({ asset, avail: bal, gasPlan, fromBaseUnits });
  const maxInfo = computeExactMaxSpendable({
    balance: balance.effectiveAvail,
    rawBaseUnits: balance.rawUnits,
    decimals: resolveSendDecimals(asset, 6),
    isNative: true,
    gasReserve: (gasPlan && gasPlan.gasBuffer) || 0,
    exactFeeBaseUnits: gasPlan && gasPlan.exactFeeBaseUnits,
    contracts
  });
  return { ok: true, code: '', amountStr: maxInfo.maxAmountStr || '0' };
}

/**
 * 「全部」按钮的完整编排：非原生币按原始 base units 截断，原生币先补实时 Gas 再扣预留。
 * 网络（实时 Gas 估算）、当前资产是否已切走（isStale）、链精度换算全部由调用方注入。
 * 余额同步中 / 零余额不返回金额（旧层只给 toast 或直接返回，不写 0）。
 */
export async function resolveSendMaxAmount({
  asset = null,
  bal = null,
  deps = {},
  isStale = null
}: {
  asset?: SendAssetLike | null;
  bal?: AmountLike;
  deps?: SendMaxAmountDeps;
  isStale?: (() => boolean) | null;
} = {}): Promise<SendMaxAmountPlan> {
  if (!asset) return { ok: false, code: 'SEND_ASSET_MISSING', amountStr: '' };
  if (bal === null || bal === undefined || !Number.isFinite(Number(bal))) {
    return { ok: false, code: 'SEND_BALANCE_SYNCING', amountStr: '' };
  }
  if (!(Number(bal) > 0)) return { ok: false, code: 'SEND_BALANCE_EMPTY', amountStr: '' };
  const contracts = deps.contracts || null;

  if (!isNativeSendAsset(asset)) {
    const rawUnits = typeof deps.readRawUnits === 'function' ? deps.readRawUnits() : null;
    return planSendMaxAmount({ asset, bal, rawUnits, contracts });
  }

  if (typeof deps.prefetchLiveGas === 'function') await Promise.resolve(deps.prefetchLiveGas(false)).catch(() => null);
  if (typeof isStale === 'function' && isStale()) return { ok: false, code: 'SEND_MAX_STALE', amountStr: '' };
  const gasPlan = typeof deps.resolveGasPlan === 'function' ? deps.resolveGasPlan() : null;
  return planSendMaxAmount({
    asset,
    bal,
    gasPlan,
    fromBaseUnits: typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null,
    contracts
  });
}

/**
 * 实时 Gas 预取编排：TTL 判定 → 真实估算（端口）→ 写缓存 → 通知重算金额提示条。
 * 网络客户端（contracts）、缓存读写与「刷新提示条」全部由调用方注入。
 */
export async function runSendLiveGasPrefetch({
  asset = null,
  wallet = null,
  force = false,
  deps = {}
}: {
  asset?: SendAssetLike | null;
  wallet?: SendWalletLike | null;
  force?: boolean;
  deps?: SendLiveGasPrefetchDeps;
} = {}): Promise<SendLiveGasEstimate | null> {
  const contracts = deps.contracts || null;
  if (!asset || !wallet || !contracts || typeof contracts.estimateLiveNativeGasAsync !== 'function') return null;
  const plan = planSendLiveGasPrefetch({
    asset,
    wallet,
    liveGasCache: typeof deps.readCache === 'function' ? deps.readCache() : null,
    force
  });
  if (!plan.shouldFetch) return plan.freshGas;
  const res = await contracts.estimateLiveNativeGasAsync({ wallet, chain: plan.chain, kind: 'transfer' }).catch(() => null);
  if (!res) return null;
  if (typeof deps.writeCache === 'function') deps.writeCache({ key: plan.cacheKey, ts: Date.now(), data: res });
  if (typeof deps.onUpdated === 'function') deps.onUpdated();
  return res;
}

/**
 * 实时 Gas 预取计划：是否需要真的打网络（TTL 内的缓存直接复用）。
 * 网络请求本身由旧层通过 contracts.estimateLiveNativeGasAsync 执行。
 */
export function planSendLiveGasPrefetch({
  asset = null,
  wallet = null,
  liveGasCache = null,
  force = false,
  now = Date.now(),
  ttlMs = SEND_LIVE_GAS_TTL_MS
}: {
  asset?: SendAssetLike | null;
  wallet?: SendWalletLike | null;
  liveGasCache?: SendLiveGasCacheRecord | null;
  force?: boolean;
  now?: number;
  ttlMs?: number;
} = {}): SendLiveGasPrefetchPlan {
  if (!asset || !isNativeSendAsset(asset)) {
    return { shouldFetch: false, chain: '', walletKey: '', cacheKey: '', freshGas: null };
  }
  const chain = String(asset.blockchain || '').toLowerCase();
  const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
  const plan = resolveGasPlanOf({ asset, walletKey, liveGasCache: liveGasCache || null, buffers: {}, now, ttlMs });
  return {
    shouldFetch: Boolean(force || !plan.liveGas),
    chain,
    walletKey,
    cacheKey: `${walletKey}:${chain}:transfer`,
    freshGas: plan.liveGas || null
  };
}
