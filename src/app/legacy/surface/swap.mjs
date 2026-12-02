// legacy surface module: swap
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, escapeHtml, formatBal, formatTokenPrice, formatUsd, getContracts, getIntents, getState, getTokens, resetFormFields, safeRequire, shortenAddr, t, toUserFriendlyError } from './core.mjs';
import { renderLimitOrderView } from './limit.mjs';
import { EVM_CHAIN_KEYS, getWalletNativeBalanceForToken } from './send.mjs';
import { __swapOrders } from './swap-exec.mjs';
import { getExplorerTxUrl, getSymbolPrice, getTokenUnitPrice } from './wallet.mjs';
const root = globalThis;

  // ==================== Unified Any-Chain Swap Controller（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/swap-state.mjs（规则全在 src/domain/swap/*）。
  // 本片只做 Domain/控制器桥的宿主注入与同名转发；目录/报价/订单三簇经 getSwapStateApi 访问本模块。
  let __swapStateBound = false;
  function __swapState() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapState']) || (safeRequire('./app/legacy/modules/swap-state.mjs') || {}).SWAP_STATE_API;
    if (!api) throw new Error('[swap] state module unavailable (src/app/legacy/modules/swap-state.mjs)');
    if (!__swapStateBound) {
      __swapStateBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapStateHost({
        $, getState, getTokens, getContracts, getIntents, t, safeRequire, evmChainKeys: EVM_CHAIN_KEYS,
        getSymbolPrice: fn(typeof getSymbolPrice === 'function' ? getSymbolPrice : null),
        formatBal: fn(typeof formatBal === 'function' ? formatBal : null),
        formatUsd: fn(typeof formatUsd === 'function' ? formatUsd : null),
        getTokenUnitPrice: fn(typeof getTokenUnitPrice === 'function' ? getTokenUnitPrice : null),
        getWalletNativeBalanceForToken: fn(typeof getWalletNativeBalanceForToken === 'function' ? getWalletNativeBalanceForToken : null),
        getSwapCatalogApi: () => __swapCatalog()
      });
    }
    return api;
  }

  function getSwapDomain() { return __swapState().getSwapDomain(); }
  function getSwapTokenCatalog() { return __swapState().getSwapTokenCatalog(); }
  function resolveSwapToken(assetId, fallbackIdx = 0) { return __swapState().resolveSwapToken(assetId, fallbackIdx); }
  function getSwapTokenAvailableBalance(token) { return __swapState().getSwapTokenAvailableBalance(token); }
  function isSameChainContractSwap(fromToken, toToken) { return __swapState().isSameChainContractSwap(fromToken, toToken); }
  function isPrlSwapToken(tok) { return __swapState().isPrlSwapToken(tok); }
  function isSwapOriginSupported(token) { return __swapState().isSwapOriginSupported(token); }
  function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null) { return __swapState().buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData); }
  function validateSwapNearGasRequirement(options = {}) { return __swapState().validateSwapNearGasRequirement(options); }
  function resolveWalletEvmAddress(wallet) { return __swapState().resolveWalletEvmAddress(wallet); }
  function getWalletDefaultRecipientForChain(wallet, blockchain) { return __swapState().getWalletDefaultRecipientForChain(wallet, blockchain); }
  function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null) { return __swapState().getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode, quoteData); }
  function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null) { return __swapState().computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride); }
  function toggleSwapDetails() { return __swapState().toggleSwapDetails(); }
  function renderSwapGasReserveRow(wallet, fromToken, toToken) { return __swapState().renderSwapGasReserveRow(wallet, fromToken, toToken); }
  function setSwapGasReserveMode(mode) { return __swapState().setSwapGasReserveMode(mode); }
  function isSwapTokenNative(tok) { return __swapState().isSwapTokenNative(tok); }
  function isDirectOneClickQuote(quoteData) { return __swapState().isDirectOneClickQuote(quoteData); }
  function isCustomThirdPartySwapRecipient(wallet, toToken) { return __swapState().isCustomThirdPartySwapRecipient(wallet, toToken); }
  function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null) { return __swapState().doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData); }
  function computeSwapPriceImpact(usdIn, usdOut) { return __swapState().computeSwapPriceImpact(usdIn, usdOut); }
  function updateSwapUsdEstimates() { return __swapState().updateSwapUsdEstimates(); }
  // 兑换按钮态 / 最大可花 / Gas 预留与实时 Gas 预热 / 汇率展示（薄桥）：
  // 唯一实现在 src/app/legacy/modules/swap-catalog.mjs，规则全在 src/domain/swap/*。
  let __swapCatalogBound = false;
  function __swapCatalog() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapCatalog']) || (safeRequire('./app/legacy/modules/swap-catalog.mjs') || {}).SWAP_CATALOG_API;
    if (!api) throw new Error('[swap] catalog module unavailable (src/app/legacy/modules/swap-catalog.mjs)');
    if (!__swapCatalogBound) {
      __swapCatalogBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapCatalogHost({
        $, getState, getContracts, t, formatBal, formatUsd, evmChainKeys: EVM_CHAIN_KEYS,
        getTokenUnitPrice: fn(typeof getTokenUnitPrice === 'function' ? getTokenUnitPrice : null),
        getWalletNativeBalanceForToken: fn(typeof getWalletNativeBalanceForToken === 'function' ? getWalletNativeBalanceForToken : null),
        getWalletChainNativeBalance: fn(typeof getWalletChainNativeBalance === 'function' ? getWalletChainNativeBalance : null),
        getSwapStateApi: () => __swapState(),
        getSwapQuoteApi: () => __swapQuote()
      });
    }
    return api;
  }

  function floorToDecimals(val, decimals = 6) { return __swapCatalog().floorToDecimals(val, decimals); }
  function formatMaxDecimalString(amountNum, decimals = 6, rawBaseUnits = null) { return __swapCatalog().formatMaxDecimalString(amountNum, decimals, rawBaseUnits); }
  function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) { return __swapCatalog().getWalletTokenRawBaseUnits(wallet, chain, contractAddress); }
  function computeExactMaxSpendable(opts = {}) { return __swapCatalog().computeExactMaxSpendable(opts); }
  function resolveNativeFeeDeductPlan(opts = {}) { return __swapCatalog().resolveNativeFeeDeductPlan(opts); }
  function scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw) { return __swapCatalog().scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw); }
  function prefetchSwapLiveGasAsync(force = false) { return __swapCatalog().prefetchSwapLiveGasAsync(force); }
  function reconcileSwapLiveGasBeforeSignAsync(args = {}) { return __swapCatalog().reconcileSwapLiveGasBeforeSignAsync(args); }
  function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null) { return __swapCatalog().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData); }
  function isSwapMaxSweepActive(st, fromToken, amtStr) { return __swapCatalog().isSwapMaxSweepActive(st, fromToken, amtStr); }
  function evaluateSwapButtonState(opts = {}) { return __swapCatalog().evaluateSwapButtonState(opts); }
  function updateSwapPrimaryButtonState() { return __swapCatalog().updateSwapPrimaryButtonState(); }
  function applySwapMaxSpendableFix() { return __swapCatalog().applySwapMaxSpendableFix(); }
  function isStablecoinSymbol(sym) { return __swapCatalog().isStablecoinSymbol(sym); }
  function toggleSwapRateOrientation() { return __swapCatalog().toggleSwapRateOrientation(); }
  // ==================== C3-SWAP-EXEC：报价与视图刷新（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/swap-quote.mjs（Domain 在 src/domain/swap/quote-*.mjs）。
  // 状态/目录/按钮态经 getSwapStateApi / getSwapCatalogApi 取用，订单卡片刷新走 getSwapOrdersApi。
  let __swapQuoteBound = false;
  function __swapQuote() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapQuote']) || (safeRequire('./app/legacy/modules/swap-quote.mjs') || {}).SWAP_QUOTE_API;
    if (!api) throw new Error('[swap] quote module unavailable (src/app/legacy/modules/swap-quote.mjs)');
    if (!__swapQuoteBound) {
      __swapQuoteBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapQuoteHost({
        $, getState, getTokens, getContracts, getIntents, t, safeRequire, formatBal, formatUsd, formatTokenPrice, getTokenUnitPrice, escapeHtml,
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null),
        resetFormFields: fn(typeof resetFormFields === 'function' ? resetFormFields : null),
        renderLimitOrderView: fn(typeof renderLimitOrderView === 'function' ? renderLimitOrderView : null),
        getSwapStateApi: () => __swapState(),
        getSwapCatalogApi: () => __swapCatalog(),
        getSwapOrdersApi: () => __swapOrders()
      });
    }
    return api;
  }

  function getSwapPlanDomain() { return __swapQuote().getSwapPlanDomain(); }
  function warnSwapDomainFallback(feature) { return __swapQuote().warnSwapDomainFallback(feature); }
  function renderSwapView() { return __swapQuote().renderSwapView(); }
  function setSwapSlippage(bps) { return __swapQuote().setSwapSlippage(bps); }
  function handleSwapRecipientInput() { return __swapQuote().handleSwapRecipientInput(); }
  function resetSwapQuoteDisplay() { return __swapQuote().resetSwapQuoteDisplay(); }
  function handleSwapAmountInput(opts = {}) { return __swapQuote().handleSwapAmountInput(opts); }
  function setSwapMaxAmount() { return __swapQuote().setSwapMaxAmount(); }
  function fetchLiveSwapQuoteAsync() { return __swapQuote().fetchLiveSwapQuoteAsync(); }
  function clearSwapAmountAndQuote() { return __swapQuote().clearSwapAmountAndQuote(); }
  function flipSwapTokens() { return __swapQuote().flipSwapTokens(); }
  function scheduleSwapQuote() { return __swapQuote().scheduleSwapQuote(); }
  function setSwapError(msg) { return __swapQuote().setSwapError(msg); }
  // ==================== Transaction Preview & Stepper Flow（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/tx-flow-ui.mjs（状态机与步骤更新在 src/domain/{wallet/tx-flow*,tools/tools-ui-controller}.mjs）。
  // 本片只做宿主注入与同名转发；`#sheet-tx-flow` 的真实渲染仍由 Preact TxFlowModal 独占。
  let __txFlowUiBound = false;
  function __txFlowUi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CATxFlowUi']) || (safeRequire('./app/legacy/modules/tx-flow-ui.mjs') || {}).TX_FLOW_UI_API;
    if (!api) throw new Error('[tx-flow] ui module unavailable (src/app/legacy/modules/tx-flow-ui.mjs)');
    if (!__txFlowUiBound) {
      __txFlowUiBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindTxFlowUiHost({
        $, t, shortenAddr, safeRequire,
        getState: typeof getState === 'function' ? getState : null,
        getWalletDefaultRecipientForChain: fn(typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain : null),
        isDirectOneClickQuote: fn(typeof isDirectOneClickQuote === 'function' ? isDirectOneClickQuote : null),
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null)
      });
    }
    return api;
  }

  function isTxFlowBusy() { return __txFlowUi().isTxFlowBusy(); }
  function getTxFlowChainName(chainKey) { return __txFlowUi().getTxFlowChainName(chainKey); }
  function closeTxFlowModal() { return __txFlowUi().closeTxFlowModal(); }
  function formatTxFlowUsd(val) { return __txFlowUi().formatTxFlowUsd(val); }
  function formatTxFlowNum(val, maxDec = 6) { return __txFlowUi().formatTxFlowNum(val, maxDec); }
  function buildSwapTxFlowPlan(input) { return __txFlowUi().buildSwapTxFlowPlan(input); }
  function openTxPreviewModalAsync(previewConfig) { return __txFlowUi().openTxPreviewModalAsync(previewConfig); }
  function createTxStepperController(titleOrConfig, initialSteps = []) { return __txFlowUi().createTxStepperController(titleOrConfig, initialSteps); }

export { __swapStateBound, __swapState, getSwapDomain, getSwapTokenCatalog, resolveSwapToken, getSwapTokenAvailableBalance, isSameChainContractSwap, isPrlSwapToken, isSwapOriginSupported, buildSwapLiveGasCacheKey, validateSwapNearGasRequirement, resolveWalletEvmAddress, getWalletDefaultRecipientForChain, getTargetChainGasReserveInfo, computeNetSwapOutput, toggleSwapDetails, renderSwapGasReserveRow, setSwapGasReserveMode, isSwapTokenNative, isDirectOneClickQuote, isCustomThirdPartySwapRecipient, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact, updateSwapUsdEstimates, __swapCatalogBound, __swapCatalog, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable, resolveNativeFeeDeductPlan, scaleSwapLiveGasUnits, prefetchSwapLiveGasAsync, reconcileSwapLiveGasBeforeSignAsync, resolveEffectiveSwapGasPlan, isSwapMaxSweepActive, evaluateSwapButtonState, updateSwapPrimaryButtonState, applySwapMaxSpendableFix, isStablecoinSymbol, toggleSwapRateOrientation, __swapQuoteBound, __swapQuote, getSwapPlanDomain, warnSwapDomainFallback, renderSwapView, setSwapSlippage, handleSwapRecipientInput, resetSwapQuoteDisplay, handleSwapAmountInput, setSwapMaxAmount, fetchLiveSwapQuoteAsync, clearSwapAmountAndQuote, flipSwapTokens, scheduleSwapQuote, setSwapError, __txFlowUiBound, __txFlowUi, isTxFlowBusy, getTxFlowChainName, closeTxFlowModal, formatTxFlowUsd, formatTxFlowNum, buildSwapTxFlowPlan, openTxPreviewModalAsync, createTxStepperController };
