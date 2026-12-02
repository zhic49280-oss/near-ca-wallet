  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Ref / DCL 常量（REF_FINANCE_CONTRACT / DCL_CONTRACT_ID / NEAR_DCL_POOLS 等）随模块迁移，由 140 出口惰性转发。
  const viewNearContractCall = (...a) => __contractsCore().viewNearContractCall(...a); const quoteNearDclPoolSwap = (...a) => __contractsCore().quoteNearDclPoolSwap(...a);
  const quoteNearRefFinanceSwap = (...a) => __contractsCore().quoteNearRefFinanceSwap(...a); const ensureNearNep141StorageRegistered = (...a) => __contractsCore().ensureNearNep141StorageRegistered(...a);
  const unwrapNearToNativeAsync = (...a) => __contractsCore().unwrapNearToNativeAsync(...a);
