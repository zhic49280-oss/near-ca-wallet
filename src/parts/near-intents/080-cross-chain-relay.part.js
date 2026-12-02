  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const signAndPublishNep413Intent = (...a) => __intentsCore().signAndPublishNep413Intent(...a); const fetchSwapOrderStatus = (...a) => __intentsCore().fetchSwapOrderStatus(...a);
  const submitExternalDepositTxHash = (...a) => __intentsCore().submitExternalDepositTxHash(...a);
