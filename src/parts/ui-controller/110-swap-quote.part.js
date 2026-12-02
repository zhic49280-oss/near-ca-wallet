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
