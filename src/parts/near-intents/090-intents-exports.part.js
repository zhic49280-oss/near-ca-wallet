  // 全局出口：只组装指针（键集合 + 顺序 + typeof 与迁移前逐字一致，见 test/unit/legacy-shells.spec.mjs）。
  // 常量走惰性 getter：唯一实现（src/app/legacy/modules/near-intents.mjs）随 framework-ui.js 求值，晚于本片；
  // 函数走各片同名转发；意图构造器由模块转发到 Domain 唯一实现（src/domain/swap/intents.mjs）。
  const __CONST_EXPORT_KEYS = [
    'APP_FEE_CONFIG', 'ARC_USDC_CONTRACT', 'BASE_USDC_1CLICK_ID', 'BASE_USDC_EVM', 'DCL_CONTRACT_ID', 'DEFAULT_NEAR_NEP141_CONTRACTS',
    'DEFAULT_REFERRAL_ACCOUNT', 'INTENTS_CONTRACT_ID', 'NEAR_DCL_POOLS', 'NEAR_RPC_URL', 'NEAR_USDC_ASSET_ID', 'NEAR_USDC_CONTRACT',
    'ONECLICK_API_URL', 'PRL_NEAR_ASSET_ID', 'PRL_NEAR_CONTRACT', 'PRL_PEARL_ASSET_ID', 'QTC_NEAR_ASSET_ID', 'QTC_NEAR_CONTRACT',
    'QTC_ORIGIN_ASSET_ID', 'REF_SMART_ROUTER_URL', 'SOLVER_RELAY_URL'
  ];
  const NearCAIntents = {};
  for (const key of __CONST_EXPORT_KEYS) Object.defineProperty(NearCAIntents, key, { enumerable: true, configurable: true, get: () => __intentsCore()[key] });
  // 意图构造器：模块转发到 Domain 唯一实现（src/domain/swap/intents.mjs），这里只保留同名入口。
  const createFtWithdrawIntent = (...a) => __intentsCore().createFtWithdrawIntent(...a); const createNativeWithdrawIntent = (...a) => __intentsCore().createNativeWithdrawIntent(...a);
  const createTokenDiffIntent = (...a) => __intentsCore().createTokenDiffIntent(...a); const createTransferIntent = (...a) => __intentsCore().createTransferIntent(...a);
  Object.assign(NearCAIntents, {
    authenticateNearcomConfidentialSession, createFtWithdrawIntent, createNativeWithdrawIntent, createTokenDiffIntent, createTransferIntent, executeNearcomConfidentialSwapAndWithdraw,
    fetchIntentsUnifiedBalances, fetchLiveDefuseTokenPrices, fetchNearNativeBalance, fetchNearNep141Balances, fetchNearcomConfidentialBalances, fetchNearcomConfidentialDepositStatus,
    fetchSwapOrderStatus, fromBaseUnits, getCachedDefuseTokens, quoteBestNearPairSwap, quoteCompositePrlSwap, quoteCrossChainWithDexRelay,
    quoteIntentSwapOrWithdraw, quoteLifiBridge, quoteNearDclPoolSwap, quoteNearcomConfidentialSwap, quoteRelayBridge, quoteSmartHubRoute,
    requestCrossChainDepositAddress, requestNearcomConfidentialDeposit, resolveOneClickAssetId, searchJupiterTokensV2, seedLivePricesCache, signAndPublishNep413Intent,
    submitExternalDepositTxHash, toBaseUnits
  });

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
