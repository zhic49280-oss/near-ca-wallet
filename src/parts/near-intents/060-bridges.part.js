  // 薄桥：转发 src/app/legacy/modules/near-intents.mjs（取桥与宿主注入见 000-core-utils）。
  // 桥接常量（ARC_BRIDGE_EVM_CHAINS / ARC_USDC_CONTRACT / BASE_USDC_*）随模块迁移，由 090 出口惰性转发。
  const quoteRelayBridge = (...a) => __intentsCore().quoteRelayBridge(...a); const quoteLifiBridge = (...a) => __intentsCore().quoteLifiBridge(...a);
