  // 意图构造唯一实现：src/domain/swap/intents.mjs（浏览器走 NearCAFramework，Node 走 safeRequire）。
  let _swapIntentsDomainCache;
  function requireSwapIntentsDomain() {
    if (_swapIntentsDomainCache) return _swapIntentsDomainCache;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (bridge && typeof bridge.createTransferIntent === 'function') return (_swapIntentsDomainCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.createTransferIntent === 'function') return (_swapIntentsDomainCache = fw);
    const mod = safeRequire('./domain/swap/intents.mjs');
    if (mod && typeof mod.createTransferIntent === 'function') return (_swapIntentsDomainCache = mod);
    throw new Error('Intents builders unavailable (src/domain/swap/intents.mjs missing); run npm run build');
  }

  function createTransferIntent(params) {
    return requireSwapIntentsDomain().createTransferIntent(params);
  }

  function createTokenDiffIntent(params) {
    return requireSwapIntentsDomain().createTokenDiffIntent(params);
  }

  function createFtWithdrawIntent(params) {
    return requireSwapIntentsDomain().createFtWithdrawIntent(params);
  }

  function createNativeWithdrawIntent(params) {
    return requireSwapIntentsDomain().createNativeWithdrawIntent(params);
  }

  const NearCAIntents = {
    NEAR_RPC_URL,
    ONECLICK_API_URL,
    SOLVER_RELAY_URL,
    REF_SMART_ROUTER_URL,
    DCL_CONTRACT_ID,
    NEAR_DCL_POOLS,
    INTENTS_CONTRACT_ID,
    DEFAULT_REFERRAL_ACCOUNT,
    APP_FEE_CONFIG,
    DEFAULT_NEAR_NEP141_CONTRACTS,
    PRL_PEARL_ASSET_ID,
    PRL_NEAR_ASSET_ID,
    PRL_NEAR_CONTRACT,
    QTC_ORIGIN_ASSET_ID,
    QTC_NEAR_ASSET_ID,
    QTC_NEAR_CONTRACT,
    NEAR_USDC_ASSET_ID,
    NEAR_USDC_CONTRACT,
    ARC_USDC_CONTRACT,
    BASE_USDC_1CLICK_ID,
    BASE_USDC_EVM,
    fetchNearNativeBalance,
    fetchNearNep141Balances,
    fetchIntentsUnifiedBalances,
    fetchLiveDefuseTokenPrices,
    seedLivePricesCache,
    searchJupiterTokensV2,
    quoteNearDclPoolSwap,
    requestCrossChainDepositAddress,
    quoteRelayBridge,
    quoteLifiBridge,
    quoteBestNearPairSwap,
    quoteCompositePrlSwap,
    quoteCrossChainWithDexRelay,
  quoteSmartHubRoute,
    quoteIntentSwapOrWithdraw,
    authenticateNearcomConfidentialSession,
    fetchNearcomConfidentialBalances,
    quoteNearcomConfidentialSwap,
    requestNearcomConfidentialDeposit,
    fetchNearcomConfidentialDepositStatus,
    executeNearcomConfidentialSwapAndWithdraw,
    resolveOneClickAssetId,
    signAndPublishNep413Intent,
    fetchSwapOrderStatus,
    submitExternalDepositTxHash,
    createTransferIntent,
    createTokenDiffIntent,
    createFtWithdrawIntent,
    createNativeWithdrawIntent,
    getCachedDefuseTokens: () => _cachedDefuseTokens.slice(),
    toBaseUnits,
    fromBaseUnits
  };

  if (root) {
    root.NearCAIntents = NearCAIntents;
    root.NearCA = root.NearCA || {};
    root.NearCA.intents = NearCAIntents;
  }
  if (typeof window !== 'undefined') {
    window.NearCAIntents = NearCAIntents;
    window.NearCA = window.NearCA || {};
    window.NearCA.intents = NearCAIntents;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NearCAIntents;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
