  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const authenticateNearcomConfidentialSession = (...a) => __intentsCore().authenticateNearcomConfidentialSession(...a); const fetchNearcomConfidentialBalances = (...a) => __intentsCore().fetchNearcomConfidentialBalances(...a);
  const quoteNearcomConfidentialSwap = (...a) => __intentsCore().quoteNearcomConfidentialSwap(...a); const requestNearcomConfidentialDeposit = (...a) => __intentsCore().requestNearcomConfidentialDeposit(...a);
  const fetchNearcomConfidentialDepositStatus = (...a) => __intentsCore().fetchNearcomConfidentialDepositStatus(...a); const executeNearcomConfidentialSwapAndWithdraw = (...a) => __intentsCore().executeNearcomConfidentialSwapAndWithdraw(...a);
