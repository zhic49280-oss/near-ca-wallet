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
