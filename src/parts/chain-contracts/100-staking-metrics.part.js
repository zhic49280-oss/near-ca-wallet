  // 薄壳（C-SHELL 收口）：质押指标；唯一实现见 src/chains/near/staking-contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _stakingHost = () => contractsHosts().staking;
  const findStakingPool = (...args) => _stakingHost().findStakingPool(...args);
  const fetchLiveStakingMetrics = (...args) => _stakingHost().fetchLiveStakingMetrics(...args);
