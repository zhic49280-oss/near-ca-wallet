  // 薄壳（C-SHELL 收口）：Ref / DCL 交换执行；唯一实现见 src/chains/near/refdex-contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _refdexSwapHost = () => contractsHosts().refdex;
  const executeNearDclPoolSwap = (...args) => _refdexSwapHost().executeNearDclPoolSwap(...args);
  const executeNearRefFinanceSwap = (...args) => _refdexSwapHost().executeNearRefFinanceSwap(...args);
