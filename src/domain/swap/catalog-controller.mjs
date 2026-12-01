// Domain 层 · Swap 目录、Gas 预留、主按钮视图与签名前 Gas 对账控制器。
// 依赖规则：只依赖同层纯模块；链上估值/钱包余额/DOM 回调与 i18n 由调用方注入。

import { buildSwapTokenCatalog, createPrlCatalogToken, isSameChainContractSwap, isSwapTokenNative } from './catalog.mjs';
import { SWAP_EVM_CHAIN_KEYS, SOL_NATIVE_MINT, resolveChainGasSymbol } from './execution.mjs';
import { scaleLiveGasUnits, resolveEffectiveAvailableBalance } from './amounts.mjs';
import { isOneClickBestQuote } from './quote-select.mjs';
import { computeSwapPriceImpact, evaluateSwapImpactGate, describeSwapImpactMessage } from './price-impact.mjs';
import { isSwapMaxSweepActive } from './form-state.mjs';
import { evaluateSwapButtonState } from './button-state.mjs';

const ARC_USDC_LOWER = '0x3600000000000000000000000000000000000000';
const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const SELF_RECIPIENT_COMPOSITE_TYPES = new Set([
  'CROSS_CHAIN_TO_SOL_DEX', 'CROSS_CHAIN_TO_EVM_DEX', 'PRL_TO_NEAR_REF', 'PRL_TO_NEAR_DCL', 'NEAR_TO_PRL_REF'
]);
const EVM_SELF_CHECK_CHAINS = new Set(['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood']);

export const SWAP_STABLECOIN_SYMBOLS = new Set([
  'USDC', 'USDT', 'DAI', 'USDG', 'USDE', 'EURC', 'FDUSD', 'TUSD', 'USDS', 'PYUSD', 'FRAX', 'USD1', 'USDC.E', 'USDT.E'
]);

export function isStablecoinSymbol(sym) {
  return SWAP_STABLECOIN_SYMBOLS.has(String(sym || '').trim().replace(/^\$/, '').toUpperCase());
}

/** 目录记忆化缓存解析：只在核心列表/实时列表/PRL 价格变化时重建。 */
export function resolveCachedSwapCatalog(cache = null, { coreTokens = [], prlPrice = null, dexTokens = [], dynamicTokens = [], liveTokens = [] } = {}) {
  const c = cache || { list: null, liveRef: null, dynRef: null, prlPrice: null, coreLen: -1 };
  if (c.list && liveTokens === c.liveRef && dynamicTokens === c.dynRef && prlPrice === c.prlPrice && coreTokens.length === c.coreLen) {
    return c.list;
  }
  const list = buildSwapTokenCatalog({ coreTokens, prlToken: createPrlCatalogToken(prlPrice), dexTokens, dynamicTokens, liveTokens });
  c.liveRef = liveTokens;
  c.dynRef = dynamicTokens;
  c.prlPrice = prlPrice;
  c.coreLen = coreTokens.length;
  c.list = list;
  return list;
}

export function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) {
  if (!wallet || !chain || !contractAddress) return null;
  if (String(chain).toLowerCase() === 'near' && wallet.nearNep141Balances) {
    const entry = wallet.nearNep141Balances[String(contractAddress)];
    if (entry && entry.raw !== undefined && /^\d+$/.test(String(entry.raw))) return String(entry.raw);
  }
  return null;
}

export function isCustomThirdPartySwapRecipient(wallet, toToken, recipientAddress = '', deps = {}) {
  if (!wallet || !toToken) return false;
  const custom = String(recipientAddress || '').trim();
  if (!custom) return false;
  const getDefault = typeof deps.getDefaultRecipient === 'function' ? deps.getDefaultRecipient : () => '';
  const selfAddr = String(getDefault(wallet, toToken.blockchain) || '').trim();
  return Boolean(selfAddr && custom.toLowerCase() !== selfAddr.toLowerCase());
}

export function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null, deps = {}) {
  if (!fromToken || !toToken) return false;
  const evmKeys = Array.isArray(deps.evmChainKeys) ? deps.evmChainKeys : SWAP_EVM_CHAIN_KEYS;
  if (isSameChainContractSwap(fromToken, toToken, evmKeys)) {
    return !(quoteData && (isOneClickBestQuote(quoteData) || quoteData.compositeType === 'NEARCOM_CONFIDENTIAL_SWAP'));
  }
  const toBc = String(toToken.blockchain || '').toLowerCase();
  if (quoteData) {
    const compType = String(quoteData.compositeType || '');
    if (compType === 'NEARCOM_CONFIDENTIAL_SWAP') return false;
    const stages = Array.isArray(quoteData.stages) ? quoteData.stages : [];
    if (compType === 'SMART_HUB_ROUTE' && stages.length > 0) {
      const lastType = stages[stages.length - 1]?.type;
      return lastType === 'DEST_DEX' || lastType === 'NEAR_SWAP';
    }
    if (SELF_RECIPIENT_COMPOSITE_TYPES.has(compType)) return true;
    if (compType === 'EVM_TO_ARC_MAINNET' || compType === 'CROSS_CHAIN_TO_ARC_MAINNET') {
      const arcDestLower = String(toToken.contractAddress || ARC_USDC_LOWER).toLowerCase();
      return Boolean(toToken.contractAddress && arcDestLower !== ARC_USDC_LOWER && arcDestLower !== EVM_NATIVE_SENTINEL);
    }
    return false;
  }
  if (toBc === 'arc') {
    const arcDestLower = String(toToken.contractAddress || ARC_USDC_LOWER).toLowerCase();
    return Boolean(toToken.contractAddress && arcDestLower !== ARC_USDC_LOWER && arcDestLower !== EVM_NATIVE_SENTINEL);
  }
  const resolveAsset = typeof deps.resolveOneClickAssetId === 'function' ? deps.resolveOneClickAssetId : null;
  const resolvedDest = resolveAsset ? resolveAsset(toToken, toBc) : String(toToken.assetId || '');
  const isOneClickDirect = /^(nep141:|nep245:|1cs_v1:)/i.test(String(resolvedDest || ''));
  if (toBc === 'sol' && toToken.contractAddress && toToken.contractAddress !== SOL_NATIVE_MINT && !isOneClickDirect) return true;
  return Boolean(EVM_SELF_CHECK_CHAINS.has(toBc) && toToken.contractAddress && toToken.contractAddress.toLowerCase() !== EVM_NATIVE_SENTINEL && !isOneClickDirect);
}

export function planSwapRecipientInputState({ wallet = null, fromToken = null, toToken = null, quoteData = null, recipientAddress = '', opts = {} } = {}, deps = {}) {
  const getDefault = typeof deps.getDefaultRecipient === 'function' ? deps.getDefaultRecipient : () => '';
  const keepNearThirdPartyEditable = Boolean(
    !quoteData && fromToken && toToken &&
    String(fromToken.blockchain || '').toLowerCase() === 'near' &&
    String(toToken.blockchain || '').toLowerCase() === 'near' &&
    isCustomThirdPartySwapRecipient(wallet, toToken, recipientAddress, deps)
  );
  const locked = doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData, deps) && !keepNearThirdPartyEditable;
  const defaultRecipient = toToken ? (getDefault(wallet, toToken.blockchain) || '') : '';
  const autoFill = Boolean(!locked && opts && opts.autoFillDefault && !recipientAddress && toToken);
  const nextRecipientAddress = autoFill ? defaultRecipient : recipientAddress;
  return { locked, autoFill, nextRecipientAddress, displayValue: locked ? defaultRecipient : (nextRecipientAddress || '') };
}

export function buildSwapPriceImpactView({ hasQuote = false, usdInVal = null, usdOutVal = null } = {}, deps = {}) {
  const impact = hasQuote ? computeSwapPriceImpact(usdInVal, usdOutVal) : { pct: null, level: 'none', usdIn: null, usdOut: null };
  const gate = evaluateSwapImpactGate(impact);
  if (!hasQuote || !gate.warn) return { impact, warn: false, isCritical: false, message: '' };
  return { impact, warn: true, isCritical: gate.level === 'critical', message: describeSwapImpactMessage(impact, { t: deps.t, formatUsd: deps.formatUsd }) };
}

export function computeSwapUsdEstimatesPlan({ swapState = {}, wallet = null, fromToken = null, toToken = null } = {}, deps = {}) {
  const st = swapState || {};
  const formatUsd = typeof deps.formatUsd === 'function' ? deps.formatUsd : (n) => String(n);
  const getPrice = typeof deps.getTokenUnitPrice === 'function' ? deps.getTokenUnitPrice : () => null;
  const amt = Number(st.amountIn);
  const q = st.quoteData || null;
  let usdInVal = null;
  if (Number.isFinite(amt) && amt > 0 && fromToken) {
    const qUsdIn = q && Number(q.amountInUsd) > 0 ? Number(q.amountInUsd) : null;
    const unitIn = getPrice(fromToken);
    usdInVal = qUsdIn !== null ? qUsdIn : (unitIn !== null ? amt * unitIn : null);
  }
  const outAmt = Number(st.amountOut);
  let numOut = null;
  if (Number.isFinite(outAmt) && outAmt > 0 && toToken && q && typeof deps.getGasReserveInfo === 'function' && typeof deps.computeNetOut === 'function') {
    const gInfo = deps.getGasReserveInfo(wallet, fromToken, toToken, st.gasReserveMode || 'auto', q);
    const { ratio } = deps.computeNetOut(q, toToken, gInfo);
    const qUsdOut = Number(q.amountOutUsd) > 0 ? Number(q.amountOutUsd) * ratio : null;
    const unitOut = getPrice(toToken);
    numOut = qUsdOut !== null ? qUsdOut : (unitOut !== null ? outAmt * unitOut : null);
  }
  const hasOut = Boolean(q && Number.isFinite(outAmt) && outAmt > 0);
  const clearOut = !Number.isFinite(outAmt) || outAmt <= 0;
  return {
    usdInVal,
    usdInText: usdInVal !== null ? formatUsd(usdInVal) : '--',
    updateUsdOut: hasOut || clearOut,
    usdOutVal: hasOut ? numOut : (clearOut ? null : undefined),
    usdOutText: hasOut ? (numOut !== null ? formatUsd(numOut) : '--') : (clearOut ? '--' : null)
  };
}

export function buildSwapGasReserveView({ wallet = null, fromToken = null, toToken = null, swapState = {} } = {}, deps = {}) {
  const tr = typeof deps.t === 'function' ? deps.t : (zh) => zh;
  const st = swapState || {};
  const bps = Number(st.slippageBps || 100);
  const summaryText = `${tr('滑点', 'Slippage')} ${(bps / 100).toString()}%`;
  const info = typeof deps.getGasReserveInfo === 'function'
    ? deps.getGasReserveInfo(wallet, fromToken, toToken, st.gasReserveMode || 'auto', st.quoteData || null)
    : { showSelector: false };
  if (!info || !info.showSelector) {
    return { info, summaryText, showSelector: false, activeMode: 'auto', labelText: '', autoText: '', extraText: '' };
  }
  const tag = info.isNewSolAta ? tr(' (含开户租金)', ' (+ATA rent)') : '';
  return {
    info, summaryText, showSelector: true,
    activeMode: st.gasReserveMode === 'extra' ? 'extra' : 'auto',
    labelText: `${tr('目标链 Gas 预留', 'Target Gas Reserve')}${tag}`,
    autoText: `${tr('默认', 'Auto')} (${info.recommendedReserve} ${info.gasSymbol})`,
    extraText: `${tr('多留', 'Extra')} (${info.extraReserve} ${info.gasSymbol})`
  };
}

export function computeGasReserveNetUpdate({ wallet = null, fromToken = null, toToken = null, gasReserveMode = 'auto', quoteData = null } = {}, deps = {}) {
  if (!quoteData || !fromToken || !toToken) return null;
  const formatBal = typeof deps.formatBal === 'function' ? deps.formatBal : (n) => String(n);
  const formatUsd = typeof deps.formatUsd === 'function' ? deps.formatUsd : (n) => String(n);
  const getPrice = typeof deps.getTokenUnitPrice === 'function' ? deps.getTokenUnitPrice : () => null;
  const info = deps.getGasReserveInfo(wallet, fromToken, toToken, gasReserveMode, quoteData);
  const { netOutNum, ratio } = deps.computeNetOut(quoteData, toToken, info);
  const amountOut = formatBal(netOutNum, 6);
  const outPrice = getPrice(toToken);
  const usdOutVal = quoteData.amountOutUsd && Number(quoteData.amountOutUsd) > 0
    ? Number(quoteData.amountOutUsd) * ratio
    : (outPrice !== null && Number.isFinite(netOutNum) ? netOutNum * outPrice : null);
  return { amountOut, usdOutVal, usdOutText: usdOutVal !== null ? formatUsd(usdOutVal) : '--' };
}

export function resolveSwapLiveBalance({ wallet = null, fromToken = null, gasPlan = null, isNative = false, avail = null } = {}, deps = {}) {
  if (!isNative) {
    return { available: avail, rawBaseUnits: getWalletTokenRawBaseUnits(wallet, fromToken?.blockchain, fromToken?.contractAddress) || null };
  }
  const arcScaled = scaleLiveGasUnits(
    fromToken,
    gasPlan && gasPlan.liveGas ? gasPlan.liveGas.liveBalanceBaseUnits : null,
    gasPlan ? gasPlan.exactFeeBaseUnits : null
  );
  const rawUnits = arcScaled && arcScaled.balanceUnits ? arcScaled.balanceUnits : null;
  const clamped = resolveEffectiveAvailableBalance({
    available: avail,
    rawBaseUnits: rawUnits,
    decimals: (fromToken && fromToken.decimals) || 18,
    fromBaseUnits: typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null
  });
  return Object.assign(clamped, { feeBaseUnits: arcScaled ? arcScaled.feeUnits : (gasPlan ? gasPlan.exactFeeBaseUnits : null) });
}

export function buildSwapRateDisplayState({ fromToken = null, toToken = null, rawOutPerIn = null, storedRate = null, rateInverted = false } = {}, deps = {}) {
  if (!fromToken || !toToken) return { text: '--', rateOutPerIn: null };
  const formatBal = typeof deps.formatBal === 'function' ? deps.formatBal : (n) => String(n);
  const getPrice = typeof deps.getTokenUnitPrice === 'function' ? deps.getTokenUnitPrice : () => null;
  let rateOutPerIn = Number(rawOutPerIn);
  if (!Number.isFinite(rateOutPerIn) || rateOutPerIn <= 0) rateOutPerIn = Number(storedRate);
  if (!Number.isFinite(rateOutPerIn) || rateOutPerIn <= 0) {
    const pIn = getPrice(fromToken), pOut = getPrice(toToken);
    if (pIn > 0 && pOut > 0) rateOutPerIn = pIn / pOut;
  }
  if (!Number.isFinite(rateOutPerIn) || rateOutPerIn <= 0) return { text: '--', rateOutPerIn: null };
  const text = rateInverted
    ? `1 ${toToken.symbol} ≈ ${formatBal(1 / rateOutPerIn, 5)} ${fromToken.symbol} ⇄`
    : `1 ${fromToken.symbol} ≈ ${formatBal(rateOutPerIn, 5)} ${toToken.symbol} ⇄`;
  return { text, rateOutPerIn };
}

export function buildSwapButtonRenderPlan({ wallet = null, fromToken = null, toToken = null, swapState = {}, impact = null } = {}, deps = {}) {
  const tr = typeof deps.t === 'function' ? deps.t : (zh) => zh;
  const formatAmount = typeof deps.formatAmount === 'function' ? deps.formatAmount : (n) => String(n);
  const st = swapState || {};
  const view = evaluateSwapButtonState({
    wallet, fromToken, toToken, amountIn: st.amountIn, quoteData: st.quoteData || null,
    quoteError: st._lastError || '', isQuoting: Boolean(st._quoting || st._quotePending),
    isExecuting: Boolean(st._executing), gasReserveMode: st.gasReserveMode || 'auto', priceImpact: impact
  }, deps);
  const showFixBanner = Boolean(view && view.reason === 'insufficient_gas' && view.maxSpendable > 0 && view.maxSpendableStr && view.maxSpendableStr !== '0');
  const fixText = showFixBanner
    ? tr(`需预留约 ${formatAmount(view.gasReserve, 6)} ${view.gasSymbol} Gas，最大可换 ${view.maxSpendableStr} ${view.tokenSymbol}`, `Reserve ~${formatAmount(view.gasReserve, 6)} ${view.gasSymbol} for gas. Max: ${view.maxSpendableStr} ${view.tokenSymbol}`)
    : '';
  return { view, showFixBanner, fixText };
}

export function planSwapMaxSpendableFix({ wallet = null, fromToken = null, toToken = null, swapState = {} } = {}, deps = {}) {
  if (!wallet || !fromToken) return { apply: false };
  const view = evaluateSwapButtonState({
    wallet, fromToken, toToken, amountIn: (swapState && swapState.amountIn) || '',
    quoteData: (swapState && swapState.quoteData) || null, quoteError: '',
    isQuoting: false, isExecuting: false, gasReserveMode: (swapState && swapState.gasReserveMode) || 'auto', priceImpact: null
  }, deps);
  if (view && view.maxSpendableStr && view.maxSpendableStr !== '0') {
    return {
      apply: true, amountIn: view.maxSpendableStr,
      patch: { amountIn: view.maxSpendableStr, _isMaxSweep: true, _maxSweepAssetId: fromToken.assetId, _maxSweepAmount: view.maxSpendableStr }
    };
  }
  return { apply: false };
}

export async function prefetchSwapLiveGas({ swapState, wallet, fromToken, toToken, force = false, ttlMs = 15_000 } = {}, deps = {}) {
  if (!wallet || !fromToken || typeof deps.estimateLiveNativeGasAsync !== 'function' || !isSwapTokenNative(fromToken)) return null;
  const chain = String(fromToken.blockchain || '').toLowerCase();
  const kind = deps.isSameChainContractSwap(fromToken, toToken) ? 'dex_swap' : 'transfer';
  const quoteData = (swapState && swapState.quoteData) || null;
  const cacheKey = deps.buildLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData);
  const nowMs = typeof deps.now === 'function' ? deps.now() : Date.now();
  const cached = swapState && swapState._liveGas;
  if (!force && cached && cached.key === cacheKey && (nowMs - cached.ts) < ttlMs && cached.data) return cached.data;
  const res = await deps.estimateLiveNativeGasAsync({ wallet, chain, kind, fromToken, toToken, quoteData }).catch(() => null);
  if (res && swapState) {
    const cur = typeof deps.resolveCurrentTokens === 'function' ? deps.resolveCurrentTokens() : { fromToken, toToken };
    const curKind = deps.isSameChainContractSwap(cur.fromToken, cur.toToken) ? 'dex_swap' : 'transfer';
    const curKey = deps.buildLiveGasCacheKey(wallet, chain, curKind, cur.fromToken, cur.toToken, swapState.quoteData || null);
    if (curKey === cacheKey || (cur.fromToken && cur.fromToken.assetId === fromToken.assetId)) {
      swapState._liveGas = { key: cacheKey, ts: typeof deps.now === 'function' ? deps.now() : Date.now(), data: res };
      if (typeof deps.onButtonRefresh === 'function') deps.onButtonRefresh();
    }
  }
  return res;
}

export async function prefetchDestDexLiveGas({ swapState, wallet, fromToken, toToken, force = false, ttlMs = 15_000 } = {}, deps = {}) {
  if (!wallet || !fromToken || !toToken || typeof deps.estimateDestDexGasAsync !== 'function') return null;
  const info = deps.getGasReserveInfo(wallet, fromToken, toToken, (swapState && swapState.gasReserveMode) || 'auto', (swapState && swapState.quoteData) || null);
  if (!info || !info.showSelector || !info.chainKey) return null;
  const destKey = `${info.chainKey}:${info.chainKey === 'sol' ? (info.isNewSolAta ? 1 : 0) : 0}`;
  const nowMs = typeof deps.now === 'function' ? deps.now() : Date.now();
  const cached = swapState && swapState._destDexLiveGas;
  if (!force && cached && cached.key === destKey && (nowMs - cached.ts) < ttlMs && cached.data) return cached.data;
  const res = await deps.estimateDestDexGasAsync({ chainKey: info.chainKey, wallet, isNewSolAta: info.isNewSolAta }).catch(() => null);
  if (res && res.isLive && swapState) {
    const cur = typeof deps.resolveCurrentTokens === 'function' ? deps.resolveCurrentTokens() : { fromToken, toToken };
    const curInfo = deps.getGasReserveInfo(wallet, cur.fromToken, cur.toToken, swapState.gasReserveMode || 'auto', swapState.quoteData || null);
    const curDestKey = curInfo && curInfo.chainKey ? `${curInfo.chainKey}:${curInfo.chainKey === 'sol' ? (curInfo.isNewSolAta ? 1 : 0) : 0}` : '';
    if (curDestKey === destKey) {
      swapState._destDexLiveGas = { key: destKey, ts: typeof deps.now === 'function' ? deps.now() : Date.now(), data: res };
      if (typeof deps.onDestGasUpdated === 'function') deps.onDestGasUpdated(wallet, cur.fromToken, cur.toToken);
    }
  }
  return res;
}

export async function reconcileSwapLiveGasBeforeSign({ swapState, wallet, fromToken, toToken, amtStr, quoteData = null, forceRefresh = false, ttlMs = 15_000 } = {}, deps = {}) {
  const tr = typeof deps.t === 'function' ? deps.t : (zh) => zh;
  const formatBal = typeof deps.formatBal === 'function' ? deps.formatBal : (n) => String(n);
  const isNative = Boolean(fromToken && isSwapTokenNative(fromToken));
  const gasMode = (swapState && swapState.gasReserveMode) || 'auto';
  const prePlan = deps.resolveEffectiveGasPlan(wallet, fromToken, toToken, gasMode, quoteData);
  if (!wallet || !fromToken || !isNative) return { ok: true, trimmed: false, amtStr: String(amtStr || ''), amt: Number(amtStr || 0), gasPlan: prePlan };
  const chain = String(fromToken.blockchain || '').toLowerCase();
  const kind = deps.isSameChainContractSwap(fromToken, toToken) ? 'dex_swap' : 'transfer';
  const cacheKey = deps.buildLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData);
  const cached = swapState && swapState._liveGas;
  const hadSameKeyCache = Boolean(cached && cached.key === cacheKey && cached.data);
  const nowMs = typeof deps.now === 'function' ? deps.now() : Date.now();
  const isFresh = Boolean(hadSameKeyCache && (nowMs - cached.ts) < ttlMs);
  const isMax = isSwapMaxSweepActive(swapState, fromToken, amtStr);
  const availBase = deps.getAvailable(fromToken, wallet) ?? 0;
  const amt = Number(amtStr || 0), prevGas = Number(prePlan.gasBuffer || 0);
  const isTight = Number.isFinite(amt) && amt > 0 && (amt + prevGas * 1.5 >= availBase - 1e-12);
  if (!isFresh && (forceRefresh || isMax || hadSameKeyCache || isTight) && typeof deps.prefetchLiveGas === 'function') {
    await deps.prefetchLiveGas(true).catch(() => null);
  }
  const newPlan = deps.resolveEffectiveGasPlan(wallet, fromToken, toToken, gasMode, quoteData);
  const arcScaled = scaleLiveGasUnits(fromToken, newPlan.liveGas && newPlan.liveGas.liveBalanceBaseUnits, newPlan.exactFeeBaseUnits);
  let effectiveAvail = availBase;
  let checkedRawUnits = arcScaled && arcScaled.balanceUnits ? arcScaled.balanceUnits : null;
  if (checkedRawUnits && typeof deps.fromBaseUnits === 'function') {
    const liveNum = Number(deps.fromBaseUnits(checkedRawUnits, fromToken.decimals || 18));
    if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= effectiveAvail + 1e-12) effectiveAvail = liveNum;
    else checkedRawUnits = null;
  }
  const feePlan = deps.resolveFeePlan({
    wallet, chain: fromToken.blockchain, amount: amt, avail: effectiveAvail, isNative: true,
    gasBuffer: newPlan.gasBuffer, decimals: fromToken.decimals || 6,
    rawBaseUnits: checkedRawUnits, exactFeeBaseUnits: arcScaled ? arcScaled.feeUnits : newPlan.exactFeeBaseUnits
  });
  const nearReq = chain === 'near' && typeof deps.resolveNearGasPlan === 'function'
    ? deps.resolveNearGasPlan({ wallet, fromToken, toToken, quoteData, amountIn: amt }) : { requiredNear: 0, availNearForGas: 0 };
  const nearGasShort = Boolean(nearReq.requiredNear > 0 && nearReq.availNearForGas + 1e-12 < nearReq.requiredNear);
  if (feePlan.mode !== 'insufficient_gas' && !nearGasShort) {
    return { ok: true, trimmed: false, amtStr: String(amtStr), amt, gasPlan: newPlan, effectiveAvail };
  }
  const newGas = Number(newPlan.gasBuffer || nearReq.requiredNear || 0), gasSym = resolveChainGasSymbol(chain);
  if (!isMax) {
    if (typeof deps.onButtonRefresh === 'function') deps.onButtonRefresh();
    return {
      ok: false, trimmed: false, reason: 'insufficient_gas', gasPlan: newPlan,
      error: tr(`${gasSym} 网络 Gas 上涨（需约 ${formatBal(newGas, 6)} ${gasSym}），当前金额会导致余额不足，请减少数量或使用全部(Max)`, `${gasSym} network gas increased (~${formatBal(newGas, 6)} ${gasSym} needed). Reduce amount or tap Max.`)
    };
  }
  const maxOutNum = Number(feePlan.maxSpendable || 0), deficit = Math.max(0, amt - maxOutNum);
  const ratioOk = !(prevGas > 0 && newGas > prevGas * 3 && deficit > amt * 0.01);
  const magOk = (deficit <= amt * 0.05) || (prevGas > 0 && deficit <= prevGas * 0.5);
  if (maxOutNum > 0 && feePlan.maxSpendableStr && feePlan.maxSpendableStr !== '0' && magOk && ratioOk) {
    if (swapState) { swapState.amountIn = feePlan.maxSpendableStr; swapState._maxSweepAmount = feePlan.maxSpendableStr; }
    if (typeof deps.onTrimmedAmount === 'function') deps.onTrimmedAmount(feePlan.maxSpendableStr);
    if (typeof deps.onButtonRefresh === 'function') deps.onButtonRefresh();
    return {
      ok: true, trimmed: true, amtStr: feePlan.maxSpendableStr, amt: Number(feePlan.maxSpendableStr), gasPlan: newPlan, effectiveAvail,
      toastMsg: tr(`Gas 略有上涨，已自动将兑换数量微调为 ${feePlan.maxSpendableStr} ${fromToken.symbol}`, `Gas increased slightly; auto-adjusted amount to ${feePlan.maxSpendableStr} ${fromToken.symbol}`)
    };
  }
  if (typeof deps.onButtonRefresh === 'function') deps.onButtonRefresh();
  return {
    ok: false, trimmed: false, reason: 'gas_spike_too_large', gasPlan: newPlan,
    error: maxOutNum <= 0
      ? tr(`当前 ${gasSym} Gas 暴涨（需约 ${formatBal(newGas, 6)} ${gasSym}），余额已不足支付手续费`, `${gasSym} gas spiked (~${formatBal(newGas, 6)} ${gasSym}); balance cannot cover fee`)
      : tr(`当前 ${gasSym} Gas 突然大幅上涨（需约 ${formatBal(newGas, 6)} ${gasSym}），已超出自动微调范围，请重新确认金额`, `${gasSym} gas spiked sharply (~${formatBal(newGas, 6)} ${gasSym}), exceeding safe auto-trim limit. Please re-confirm amount.`)
  };
}
