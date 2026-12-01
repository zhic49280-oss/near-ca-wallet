// Domain 层 · Send 表单「可用余额 / 实时 Gas 预取 / 最大可花 / Gas 提示条」的编排。
// 依赖规则：不 import UI / Chains / Infra；链上余额覆盖、实时 Gas 请求、状态读写全部走端口注入。
// 迁移自旧分片 080-send 的 resolveSendEffectiveAvail / updateSendAvailabilityUI /
// handleSendAmountInput / setSendMaxAmount 里的判定部分：旧层只保留 DOM 与 i18n 端口。

import { SEND_LIVE_GAS_TTL_MS, isNativeSendAsset, resolveSendDecimals, resolveSendGasPlan } from './send-asset.mjs';
import { resolveEffectiveSendBalance } from './gas-reconcile.mjs';
import { evaluateSendAmountHint } from './preflight.mjs';
import { formatSendGasFixText } from './errors.mjs';
import { computeExactMaxSpendable, formatMaxDecimalString } from '../amounts/fee-plan.mjs';

/** 钱包级 Gas 计划：walletKey 派生 + 实时缓存 + 链默认 buffer（旧层不再自己拼 key）。 */
export function resolveWalletSendGasPlan({ asset = null, wallet = null, liveGasCache = null, buffers = {}, now = Date.now() } = {}) {
  const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
  return resolveSendGasPlan({ asset, walletKey, liveGasCache, buffers, now });
}

/** 有效可用余额：链上 raw 余额可用时覆盖本地同步值（需要链精度换算能力）。 */
export function resolveSendAvailableBalance({ asset = null, avail = null, gasPlan = null, fromBaseUnits = null } = {}) {
  return resolveEffectiveSendBalance({ gasPlan, avail, fromBaseUnits, decimals: resolveSendDecimals(asset, 18) });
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
} = {}) {
  const fmt = typeof formatBalance === 'function' ? formatBalance : (v) => (v === null || v === undefined ? '' : String(v));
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
} = {}) {
  const empty = { feePlan: null, showFix: false, text: '', availableEffective: null, rawUnits: null };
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
    ? formatSendGasFixText({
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
} = {}) {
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
export async function resolveSendMaxAmount({ asset = null, bal = null, deps = {}, isStale = null } = {}) {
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
export async function runSendLiveGasPrefetch({ asset = null, wallet = null, force = false, deps = {} } = {}) {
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
} = {}) {
  if (!asset || !isNativeSendAsset(asset)) {
    return { shouldFetch: false, chain: '', walletKey: '', cacheKey: '', freshGas: null };
  }
  const chain = String(asset.blockchain || '').toLowerCase();
  const walletKey = wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none';
  const plan = resolveSendGasPlan({ asset, walletKey, liveGasCache: liveGasCache || null, buffers: {}, now, ttlMs });
  return {
    shouldFetch: Boolean(force || !plan.liveGas),
    chain,
    walletKey,
    cacheKey: `${walletKey}:${chain}:transfer`,
    freshGas: plan.liveGas || null
  };
}
