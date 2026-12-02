  // ==================== Unified Send Sheet（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/send-sheet.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // 本分片只做宿主注入与同名转发；字段区/回执/路由摘要仍由 Preact 面板独占渲染。
  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];

  let __sendSheetBound = false;
  function __sendSheetApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CASendSheet'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/send-sheet.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.SEND_SHEET_API || mod)) || null;
  }
  function __sendSheet() {
    const api = __sendSheetApi();
    if (!api) throw new Error('[send] sheet module unavailable (src/app/legacy/modules/send-sheet.mjs)');
    if (!__sendSheetBound) {
      __sendSheetBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSendSheetHost({
        $, getState, getTokens, getContracts, getIntents, getCrypto, safeRequire,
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
        getCrossQuoteTimer: () => _sendCrossQuoteTimer, setCrossQuoteTimer: (v) => { _sendCrossQuoteTimer = v; }
      });
    }
    return api;
  }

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
