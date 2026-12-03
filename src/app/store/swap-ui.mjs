// legacy surface module: swap
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）；L3-F3 上提为 store 层装配：不再静态 import 仍是
// legacy surface 的模块（send / wallet）与同簇的 swap-exec，改为经 legacy-peers 按名取用；limit 簇同为本卡
// 迁移的 store 模块，但渲染回流仍在运行期发生（渲染限价视图），同样走端口表，静态依赖保持单向。
// 跨模块可变状态集中在 ./legacy-shared-state.mjs。

import { shared } from './legacy-shared-state.mjs';
import { $, escapeHtml, formatBal, formatTokenPrice, formatUsd, getContracts, getIntents, getState, getTokens, resetFormFields, shortenAddr, t, toUserFriendlyError } from './legacy-core.mjs';
import { legacyPeerFn } from './legacy-peers.mjs';
import { DEFAULT_EVM_CHAIN_KEYS as EVM_CHAIN_KEYS } from '../../domain/wallet/balance-sync-flow.mjs';
import { getExplorerTxUrl } from '../../domain/wallet/token-detail-format.mjs';
import { createTxFlowUi } from './tx-flow-ui.mjs';
import { createSwapState } from './swap-state.mjs';
import { createSwapCatalogFeature } from '../../domain/swap/catalog.mjs';
import { createSwapQuoteFeature } from '../../domain/swap/quote.mjs';
import { legacyHostPort } from './host-ports.mjs';
import { mountPanel } from './mount-panel.mjs';
import { SwapRouteInfoPanel } from '../components/SwapQuoteStatusPanel.jsx';
import * as amountsDomain from '../../domain/amounts/index.mjs';
import * as swapPlanDomain from '../../domain/swap/index.mjs';
const root = globalThis;

  // 迁移期端口：仍是 surface 的实现（send 的余额读法 / limit 的视图刷新 / swap-exec 的订单 API）按名取用。
  const renderLimitOrderView = legacyPeerFn('renderLimitOrderView');
  const getWalletNativeBalanceForToken = legacyPeerFn('getWalletNativeBalanceForToken');
  const __swapOrders = legacyPeerFn('__swapOrders');
  const getSymbolPrice = legacyPeerFn('getSymbolPrice');
  const getTokenUnitPrice = legacyPeerFn('getTokenUnitPrice');


  const __defaultSwapFramework = {
    ...amountsDomain,
    ...swapPlanDomain,
    mountSwapRouteInfoPanel: (containerEl, props = {}) => mountPanel(containerEl, SwapRouteInfoPanel, props)
  };

  /** 框架实例：直接组合 ESM Domain + mountPanel（测试可通过 testHooks.swapFramework 注入覆盖）。 */
  function __swapFramework() {
    return legacyHostPort('testHooks.swapFramework')
      || legacyHostPort('testHooks.framework')
      || __defaultSwapFramework;
  }

  // ==================== Unified Any-Chain Swap Controller（薄桥） ====================
  // 唯一实现：src/app/store/swap-state.mjs（规则全在 src/domain/swap/*，真 ESM import）。
  // 本片只做宿主端口注入与同名转发；目录/报价/订单三簇经 getSwapStateApi 访问本模块。
  let __swapStateBound = false;
  let __swapStateApi = null;
  function __swapState() {
    if (!__swapStateBound) {
      __swapStateBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      __swapStateApi = createSwapState({
        $, getState, getTokens, getContracts, getIntents, t, evmChainKeys: EVM_CHAIN_KEYS,
        getSymbolPrice: fn(typeof getSymbolPrice === 'function' ? getSymbolPrice : null),
        formatBal: fn(typeof formatBal === 'function' ? formatBal : null),
        formatUsd: fn(typeof formatUsd === 'function' ? formatUsd : null),
        getTokenUnitPrice: fn(typeof getTokenUnitPrice === 'function' ? getTokenUnitPrice : null),
        getWalletNativeBalanceForToken: fn(typeof getWalletNativeBalanceForToken === 'function' ? getWalletNativeBalanceForToken : null),
        getSwapCatalogApi: () => __swapCatalog()
      });
    }
    if (!__swapStateApi) throw new Error('[swap] state module unavailable (src/app/store/swap-state.mjs)');
    return __swapStateApi;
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
  // 唯一实现在 src/domain/swap/catalog.mjs#createSwapCatalogFeature（规则全在 src/domain/swap/*）。
  let __swapCatalogApi = null;
  function __swapCatalog() {
    if (__swapCatalogApi) return __swapCatalogApi;
    const fn = (f) => (typeof f === 'function' ? f : null);
    __swapCatalogApi = createSwapCatalogFeature({
      $, getState, getContracts, t, formatBal, formatUsd, evmChainKeys: EVM_CHAIN_KEYS, getFramework: __swapFramework,
      getDocument: () => (typeof document !== 'undefined' ? document : null),
      getTokenUnitPrice: fn(typeof getTokenUnitPrice === 'function' ? getTokenUnitPrice : null),
      getWalletNativeBalanceForToken: fn(typeof getWalletNativeBalanceForToken === 'function' ? getWalletNativeBalanceForToken : null),
      getWalletChainNativeBalance: fn(typeof getWalletChainNativeBalance === 'function' ? getWalletChainNativeBalance : null),
      getSwapStateApi: () => __swapState(),
      getSwapQuoteApi: () => __swapQuote()
    });
    return __swapCatalogApi;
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
  // 唯一实现：src/domain/swap/quote.mjs#createSwapQuoteFeature（Domain 在 src/domain/swap/quote-*.mjs）。
  // 状态/目录/按钮态经 getSwapStateApi / getSwapCatalogApi 取用，订单卡片刷新走 getSwapOrdersApi。
  let __swapQuoteApi = null;
  function __swapQuote() {
    if (__swapQuoteApi) return __swapQuoteApi;
    const fn = (f) => (typeof f === 'function' ? f : null);
    __swapQuoteApi = createSwapQuoteFeature({
      $, getState, getTokens, getContracts, getIntents, t,
      resolveDomainModule: (rel) => (typeof rel === 'string' && rel.startsWith('./domain/swap/') ? __swapState().getSwapDomain() : null),
      formatBal, formatUsd, formatTokenPrice, getTokenUnitPrice, escapeHtml, getFramework: __swapFramework,
      getDocument: () => (typeof document !== 'undefined' ? document : null),
      toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null),
      resetFormFields: fn(typeof resetFormFields === 'function' ? resetFormFields : null),
      renderLimitOrderView: fn(typeof renderLimitOrderView === 'function' ? renderLimitOrderView : null),
      getSwapStateApi: () => __swapState(),
      getSwapCatalogApi: () => __swapCatalog(),
      getSwapOrdersApi: () => __swapOrders()
    });
    return __swapQuoteApi;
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
  // ==================== Transaction Preview & Stepper Flow（ESM 直连） ====================
  // 唯一实现：src/app/store/tx-flow-ui.mjs（状态机与控制器在 src/domain/wallet/tx-flow/）。
  // 本片只做宿主注入与同名转发；`#sheet-tx-flow` 的真实渲染仍由 Preact TxFlowModal 独占。
  let __txFlowUiApi = null;
  function __txFlowUi() {
    if (!__txFlowUiApi) {
      const fn = (f) => (typeof f === 'function' ? f : null);
      __txFlowUiApi = createTxFlowUi({
        $, t, shortenAddr,
        getState: typeof getState === 'function' ? getState : null,
        getWalletDefaultRecipientForChain: fn(typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain : null),
        isDirectOneClickQuote: fn(typeof isDirectOneClickQuote === 'function' ? isDirectOneClickQuote : null),
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null)
      });
    }
    return __txFlowUiApi;
  }

  function isTxFlowBusy() { return __txFlowUi().isTxFlowBusy(); }
  function getTxFlowChainName(chainKey) { return __txFlowUi().getTxFlowChainName(chainKey); }
  function closeTxFlowModal() { return __txFlowUi().closeTxFlowModal(); }
  function formatTxFlowUsd(val) { return __txFlowUi().formatTxFlowUsd(val); }
  function formatTxFlowNum(val, maxDec = 6) { return __txFlowUi().formatTxFlowNum(val, maxDec); }
  function buildSwapTxFlowPlan(input) { return __txFlowUi().buildSwapTxFlowPlan(input); }
  function openTxPreviewModalAsync(previewConfig) { return __txFlowUi().openTxPreviewModalAsync(previewConfig); }
  function createTxStepperController(titleOrConfig, initialSteps = []) { return __txFlowUi().createTxStepperController(titleOrConfig, initialSteps); }

export { __swapStateBound, __swapState, getSwapDomain, getSwapTokenCatalog, resolveSwapToken, getSwapTokenAvailableBalance, isSameChainContractSwap, isPrlSwapToken, isSwapOriginSupported, buildSwapLiveGasCacheKey, validateSwapNearGasRequirement, resolveWalletEvmAddress, getWalletDefaultRecipientForChain, getTargetChainGasReserveInfo, computeNetSwapOutput, toggleSwapDetails, renderSwapGasReserveRow, setSwapGasReserveMode, isSwapTokenNative, isDirectOneClickQuote, isCustomThirdPartySwapRecipient, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact, updateSwapUsdEstimates, __swapCatalog, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable, resolveNativeFeeDeductPlan, scaleSwapLiveGasUnits, prefetchSwapLiveGasAsync, reconcileSwapLiveGasBeforeSignAsync, resolveEffectiveSwapGasPlan, isSwapMaxSweepActive, evaluateSwapButtonState, updateSwapPrimaryButtonState, applySwapMaxSpendableFix, isStablecoinSymbol, toggleSwapRateOrientation, __swapQuote, getSwapPlanDomain, warnSwapDomainFallback, renderSwapView, setSwapSlippage, handleSwapRecipientInput, resetSwapQuoteDisplay, handleSwapAmountInput, setSwapMaxAmount, fetchLiveSwapQuoteAsync, clearSwapAmountAndQuote, flipSwapTokens, scheduleSwapQuote, setSwapError, __txFlowUiApi, __txFlowUi, isTxFlowBusy, getTxFlowChainName, closeTxFlowModal, formatTxFlowUsd, formatTxFlowNum, buildSwapTxFlowPlan, openTxPreviewModalAsync, createTxStepperController };
