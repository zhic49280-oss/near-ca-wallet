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
