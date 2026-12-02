  // ==================== Token Picker Modal（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/token-picker.mjs（编排在 src/domain/wallet/picker-qr-controller.mjs）。
  // 本片只做 DOM 容器挂载与旧函数名转发；列表渲染仍由 Preact 桐（mountTokenPicker*）独占，禁止写 innerHTML。
  let __tokenPickerBound = false;
  function __tokenPicker() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CATokenPicker']) || (safeRequire('./app/legacy/modules/token-picker.mjs') || {}).TOKEN_PICKER_API;
    if (!api) throw new Error('[picker] token picker module unavailable (src/app/legacy/modules/token-picker.mjs)');
    if (!__tokenPickerBound) {
      __tokenPickerBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindTokenPickerHost({
        $, t, safeRequire, getState, getTokens, getIntents, getSwapDomain: fn(typeof getSwapDomain === 'function' ? getSwapDomain : null),
        formatBal, formatTokenPrice, getSymbolPrice, openSheet, closeAllSheets, resetFormFields,
        getLimitPickerCatalog: fn(typeof getLimitPickerCatalog === 'function' ? getLimitPickerCatalog : null),
        getLimitTokenBalance: fn(typeof getLimitTokenBalance === 'function' ? getLimitTokenBalance : null),
        getSwapTokenCatalog: fn(typeof getSwapTokenCatalog === 'function' ? getSwapTokenCatalog : null),
        isSwapOriginSupported: fn(typeof isSwapOriginSupported === 'function' ? isSwapOriginSupported : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null),
        refreshLimitMarketContextAsync: fn(typeof refreshLimitMarketContextAsync === 'function' ? refreshLimitMarketContextAsync : null),
        cancelPendingSwapQuote: fn(typeof cancelPendingSwapQuote === 'function' ? cancelPendingSwapQuote : null),
        resetSwapQuoteDisplay: fn(typeof resetSwapQuoteDisplay === 'function' ? resetSwapQuoteDisplay : null),
        setSwapError: fn(typeof setSwapError === 'function' ? setSwapError : null),
        renderSwapView: fn(typeof renderSwapView === 'function' ? renderSwapView : null),
        scheduleSwapQuote: fn(typeof scheduleSwapQuote === 'function' ? scheduleSwapQuote : null),
        renderLimitOrderView: fn(typeof renderLimitOrderView === 'function' ? renderLimitOrderView : null)
      });
    }
    return api;
  }

  function openTokenPicker(side) { return __tokenPicker().openTokenPicker(side); }
  function openLimitTokenPicker(side) { return __tokenPicker().openLimitTokenPicker(side); }
  function setTokenPickerChain(chainKey) { return __tokenPicker().setTokenPickerChain(chainKey); }
  function toggleTokenPickerMoreChains() { return __tokenPicker().toggleTokenPickerMoreChains(); }
  function toggleFavoriteSwapToken(assetId) { return __tokenPicker().toggleFavoriteSwapToken(assetId); }
  function renderTokenPickerList() { return __tokenPicker().renderTokenPickerList(); }
  function selectSwapToken(assetId) { return __tokenPicker().selectSwapToken(assetId); }
