// legacy surface module: send
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from '../../store/legacy-shared-state.mjs';
import { $, ensureEthersLoaded, formatBal, getContracts, getCrypto, getIntents, getState, getTokens, isValidHttpsUrl, resetFormFields, shortenAddr, showToast, t, toUserFriendlyError } from '../../store/legacy-core.mjs';
import { closeAllSheets, openSheet } from '../../store/navigation-host.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { closeTxFlowModal, createTxStepperController, formatTxFlowNum, formatTxFlowUsd, getSwapTokenCatalog, getTxFlowChainName, getWalletDefaultRecipientForChain, getWalletTokenRawBaseUnits, openTxPreviewModalAsync } from './swap.mjs';
import { hasPendingSwapFollowUp, renderSwapOrderCard, startOrderStatusPolling } from './swap-exec.mjs';
import { DEFAULT_VISIBLE_SYMBOLS, applyOptimisticChainSpend, buildAllOnChainAssetGroups, getExplorerTxUrl, getSymbolPrice, openTxDetailSheet, recordWalletActivity, refreshAllBalancesAsync } from './wallet.mjs';
import { createSendReceipt } from '../../store/send-receipt.mjs';
import { createSendSheet } from '../../store/send-sheet.mjs';
const root = globalThis;

  // ==================== Unified Send Sheet（薄桥） ====================
  // 唯一实现 src/app/store/send-sheet.mjs（宿主注入 + 同名转发）；字段区/回执/路由摘要仍由 Preact 面板独占渲染。
  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
  const SEND_FRAMEWORK_KEY = 'Near' + 'CAFramework';
  function __sendFramework() {
    const w = typeof window !== 'undefined' ? window : null;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    return (w && w[SEND_FRAMEWORK_KEY]) || (g && g[SEND_FRAMEWORK_KEY]) || null;
  }
  const fn = (f) => (typeof f === 'function' ? f : null);

  const __sendSheetApi = createSendSheet({
    $, getState, getTokens, getContracts, getIntents, getCrypto,
    t, showToast, formatBal, shortenAddr, toUserFriendlyError, openSheet, resetFormFields,
    getWalletTokenRawBaseUnits, buildAllOnChainAssetGroups, getWalletDefaultRecipientForChain,
    recordWalletActivity, applyOptimisticChainSpend, verifySecurityAuthAsync, refreshAllBalancesAsync,
    renderSwapOrderCard, startOrderStatusPolling, getSwapTokenCatalog: fn(typeof getSwapTokenCatalog === 'function' ? getSwapTokenCatalog : null),
    hasPendingSwapFollowUp: fn(typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null),
    resetSendTxReceipt: fn(typeof resetSendTxReceipt === 'function' ? resetSendTxReceipt : null),
    renderSendTxReceipt: fn(typeof renderSendTxReceipt === 'function' ? renderSendTxReceipt : null),
    buildSendTxFlowPlan: fn(typeof buildSendTxFlowPlan === 'function' ? buildSendTxFlowPlan : null),
    openTxPreviewModalAsync: fn(typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null),
    closeTxFlowModal: fn(typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
    createTxStepperController: fn(typeof createTxStepperController === 'function' ? createTxStepperController : null),
    ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
    evmChainKeys: EVM_CHAIN_KEYS, defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
    getCrossQuoteTimer: () => shared.sendCrossQuoteTimer, setCrossQuoteTimer: (v) => { shared.sendCrossQuoteTimer = v; },
    getFramework: __sendFramework
  });
  function __sendSheet() { return __sendSheetApi; }

  function openSendSheet(opts = {}) { return __sendSheet().openSendSheet(opts); }
  function handleSendAssetChange(symbol) { return __sendSheet().handleSendAssetChange(symbol); }
  function getSelectedSendAsset() { return __sendSheet().getSelectedSendAsset(); }
  function updateSendAvailabilityUI(sourceKey) { return __sendSheet().updateSendAvailabilityUI(sourceKey); }
  function handleSendAmountInput(opts = {}) { return __sendSheet().handleSendAmountInput(opts); }
  function applySendMaxSpendableFix() { return __sendSheet().applySendMaxSpendableFix(); }
  function setSendMaxAmount() { return __sendSheet().setSendMaxAmount(); }
  function pasteToSendAddress() { return __sendSheet().pasteToSendAddress(); }
  function handleSendRecipientInput(value) { return __sendSheet().handleSendRecipientInput(value); }
  function executeUnifiedSend() { return __sendSheet().executeUnifiedSend(); }
  function renderSendEvmChainPills() { return __sendSheet().renderSendEvmChainPills(); }
  function setSendTargetEvmChain(chainKey) { return __sendSheet().setSendTargetEvmChain(chainKey); }
  function resolveEffectiveSendGasPlan(wallet, asset) { return __sendSheet().resolveEffectiveSendGasPlan(wallet, asset); }
  function prefetchSendLiveGasAsync(force = false) { return __sendSheet().prefetchSendLiveGasAsync(force); }
  function checkChainAddressValid(crypto, net, addr) { return __sendSheet().checkChainAddressValid(crypto, net, addr); }
  function getSendSourceEntriesForWallet(wallet) { return __sendSheet().getSendSourceEntriesForWallet(wallet); }
  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) { return __sendSheet().getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress); }
  function isNativeSendAsset(asset) { return __sendSheet().isNativeSendAsset(asset); }
  function sendDec(asset, fallback = 8) { return __sendSheet().sendDec(asset, fallback); }
  function requireSendDomain(feature) { return __sendSheet().requireSendDomain(feature); }
  function pushSendPanelProps(slotId, props) { return __sendSheet().pushSendPanelProps(slotId, props); }
  // 回执面板（#send-tx-receipt）与确认步骤摘要的薄适配：唯一实现 src/app/store/send-receipt.mjs，
  // 视图模型在 src/domain/send/{receipt,preview}.mjs；本片只做宿主注入与同名转发。
  let __sendReceiptApi = null;
  function __sendReceipt() {
    if (!__sendReceiptApi) {
      const fn = (f) => (typeof f === 'function' ? f : null);
      __sendReceiptApi = createSendReceipt({
        $, t, formatBal, shortenAddr,
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        isValidHttpsUrl: fn(typeof isValidHttpsUrl === 'function' ? isValidHttpsUrl : null),
        openTxDetailSheet: fn(typeof openTxDetailSheet === 'function' ? openTxDetailSheet : null),
        closeAllSheets: fn(typeof closeAllSheets === 'function' ? closeAllSheets : null),
        getSymbolPrice: fn(typeof getSymbolPrice === 'function' ? getSymbolPrice : null),
        getTxFlowChainName: fn(typeof getTxFlowChainName === 'function' ? getTxFlowChainName : null),
        formatTxFlowNum: fn(typeof formatTxFlowNum === 'function' ? formatTxFlowNum : null),
        formatTxFlowUsd: fn(typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd : null)
      });
    }
    return __sendReceiptApi;
  }

  function resetSendTxReceipt() { return __sendReceipt().resetSendTxReceipt(); }
  function renderSendTxReceipt(args) { return __sendReceipt().renderSendTxReceipt(args); }
  function buildSendTxFlowPlan(args) { return __sendReceipt().buildSendTxFlowPlan(args); }
  // ==================== Send 执行/跨链报价（薄桥） ====================
  // 唯一实现在 src/app/store/send-sheet.mjs；报价的定时器/序号/缓存与路由预览逻辑都已在模块内。
  // 这里只保留 020-navigation 关闭 sheet 时直接清掉的定时器句柄，以及同名转发。


  function scheduleSendCrossQuoteAsync(args) { return __sendSheet().scheduleSendCrossQuoteAsync(args); }
  function updateSendRoutePreview(triggerAsyncQuote = true) { return __sendSheet().updateSendRoutePreview(triggerAsyncQuote); }
  function isOneClickAsset(tok, chain) { return __sendSheet().isOneClickAsset(tok, chain); }
  function resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain = 'eth') { return __sendSheet().resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain); }
  async function dispatchOnChainSend(args) { return __sendSheet().dispatchOnChainSend(args); }

export { EVM_CHAIN_KEYS, __sendFramework, __sendSheetApi, __sendSheet, openSendSheet, handleSendAssetChange, getSelectedSendAsset, updateSendAvailabilityUI, handleSendAmountInput, applySendMaxSpendableFix, setSendMaxAmount, pasteToSendAddress, handleSendRecipientInput, executeUnifiedSend, renderSendEvmChainPills, setSendTargetEvmChain, resolveEffectiveSendGasPlan, prefetchSendLiveGasAsync, checkChainAddressValid, getSendSourceEntriesForWallet, getWalletNativeBalanceForToken, isNativeSendAsset, sendDec, requireSendDomain, pushSendPanelProps, __sendReceiptApi, __sendReceipt, resetSendTxReceipt, renderSendTxReceipt, buildSendTxFlowPlan, scheduleSendCrossQuoteAsync, updateSendRoutePreview, isOneClickAsset, resolveDestinationAssetForNetwork, dispatchOnChainSend };
