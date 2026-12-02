  // 薄壳（C-SHELL 收口）：多链质押执行；唯一实现见 src/chains/near/staking-contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _stakingExecHost = () => contractsHosts().staking;
  const resolveWalletPoolTokenBalance = (...args) => _stakingExecHost().resolveWalletPoolTokenBalance(...args);
  const executeOnChainStaking = (...args) => _stakingExecHost().executeOnChainStaking(...args);
  const fetchAllStakingRates = fetchLiveStakingMetrics;
  const executePoolStake = executeOnChainStaking;
