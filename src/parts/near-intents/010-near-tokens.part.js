  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  // 代币目录常量（DEFAULT_NEAR_NEP141_CONTRACTS 等）随模块迁移，由 090 出口惰性转发。
  const fetchNearNep141Balances = (...a) => __intentsCore().fetchNearNep141Balances(...a); const fetchIntentsUnifiedBalances = (...a) => __intentsCore().fetchIntentsUnifiedBalances(...a);
  const searchJupiterTokensV2 = (...a) => __intentsCore().searchJupiterTokensV2(...a);
