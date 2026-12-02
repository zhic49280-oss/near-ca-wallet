  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  // Ref / DCL 常量（REF_SMART_ROUTER_URL / DCL_CONTRACT_ID / NEAR_DCL_POOLS / PRL·QTC 资产 ID）随模块迁移，
  // NEAR_DCL_POOLS 仍是只读 lazy 代理，指向 Chains 的 ref-dex 唯一实现（不复制表）。
  const quoteNearDclPoolSwap = (...a) => __intentsCore().quoteNearDclPoolSwap(...a); const requestCrossChainDepositAddress = (...a) => __intentsCore().requestCrossChainDepositAddress(...a);
  const resolveOneClickAssetId = (...a) => __intentsCore().resolveOneClickAssetId(...a);
