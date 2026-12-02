  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  const quoteSmartHubRoute = (...a) => __intentsCore().quoteSmartHubRoute(...a); const quoteCrossChainWithDexRelay = (...a) => __intentsCore().quoteCrossChainWithDexRelay(...a);
