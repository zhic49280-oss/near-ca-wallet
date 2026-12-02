  // 薄壳（C-SHELL 收口）：实时 Gas 估算；唯一实现见 src/chains/shared/gas-contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _gasHost = () => contractsHosts().gas;
  const estimateLiveNativeGasAsync = (...args) => _gasHost().estimateLiveNativeGasAsync(...args);
  const estimateDestDexGasAsync = (...args) => _gasHost().estimateDestDexGasAsync(...args);
