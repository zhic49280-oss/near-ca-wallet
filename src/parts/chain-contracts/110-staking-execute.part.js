  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const resolveWalletPoolTokenBalance = (...a) => __contractsCore().resolveWalletPoolTokenBalance(...a); const executeOnChainStaking = (...a) => __contractsCore().executeOnChainStaking(...a);
  // 历史别名：与迁移前一样指向同一函数对象。
  const fetchAllStakingRates = fetchLiveStakingMetrics; const executePoolStake = executeOnChainStaking;
