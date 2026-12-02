  // 全局出口：只组装指针；intents 构造器仍走 Domain 唯一实现（src/domain/swap/intents.mjs）。
  function requireSwapIntentsDomain() {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (bridge && typeof bridge.createTransferIntent === 'function') return bridge;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.createTransferIntent === 'function') return fw;
    const mod = safeRequire('./domain/swap/intents.mjs');
    if (mod && typeof mod.createTransferIntent === 'function') return mod;
    throw new Error('Intents builders unavailable (src/domain/swap/intents.mjs missing); run npm run build');
  }

  const NearCAIntents = {
    APP_FEE_CONFIG, ARC_USDC_CONTRACT, BASE_USDC_1CLICK_ID, BASE_USDC_EVM, DCL_CONTRACT_ID,
    DEFAULT_NEAR_NEP141_CONTRACTS, DEFAULT_REFERRAL_ACCOUNT, INTENTS_CONTRACT_ID, NEAR_DCL_POOLS, NEAR_RPC_URL,
    NEAR_USDC_ASSET_ID, NEAR_USDC_CONTRACT, ONECLICK_API_URL, PRL_NEAR_ASSET_ID, PRL_NEAR_CONTRACT,
    PRL_PEARL_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_NEAR_CONTRACT, QTC_ORIGIN_ASSET_ID, REF_SMART_ROUTER_URL,
    SOLVER_RELAY_URL, authenticateNearcomConfidentialSession,
    createFtWithdrawIntent: (...args) => requireSwapIntentsDomain().createFtWithdrawIntent(...args),
    createNativeWithdrawIntent: (...args) => requireSwapIntentsDomain().createNativeWithdrawIntent(...args),
    createTokenDiffIntent: (...args) => requireSwapIntentsDomain().createTokenDiffIntent(...args),
    createTransferIntent: (...args) => requireSwapIntentsDomain().createTransferIntent(...args),
    executeNearcomConfidentialSwapAndWithdraw, fetchIntentsUnifiedBalances, fetchLiveDefuseTokenPrices, fetchNearNativeBalance, fetchNearNep141Balances,
    fetchNearcomConfidentialBalances, fetchNearcomConfidentialDepositStatus, fetchSwapOrderStatus, fromBaseUnits,
    getCachedDefuseTokens: () => intentsHosts().rt.getCachedDefuseTokens().slice(),
    quoteBestNearPairSwap, quoteCompositePrlSwap, quoteCrossChainWithDexRelay, quoteIntentSwapOrWithdraw, quoteLifiBridge,
    quoteNearDclPoolSwap, quoteNearcomConfidentialSwap, quoteRelayBridge, quoteSmartHubRoute, requestCrossChainDepositAddress,
    requestNearcomConfidentialDeposit, resolveOneClickAssetId, searchJupiterTokensV2, seedLivePricesCache, signAndPublishNep413Intent,
    submitExternalDepositTxHash, toBaseUnits,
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
