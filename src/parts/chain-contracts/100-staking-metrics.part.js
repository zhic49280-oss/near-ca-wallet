  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const findStakingPool = (...a) => __contractsCore().findStakingPool(...a); const fetchLiveStakingMetrics = (...a) => __contractsCore().fetchLiveStakingMetrics(...a);
