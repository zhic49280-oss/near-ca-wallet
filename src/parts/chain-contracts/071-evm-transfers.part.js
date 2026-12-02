  // 薄壳（C-SHELL 收口）：EVM DEX 报价与执行；唯一实现见 src/chains/evm/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _evmDexHost = () => contractsHosts().evm;
  const quoteArcNetworkDexSwap = (...args) => _evmDexHost().quoteArcNetworkDexSwap(...args);
  const quoteEvmDexSwap = (...args) => _evmDexHost().quoteEvmDexSwap(...args);
  const executeEvmDexSwap = (...args) => _evmDexHost().executeEvmDexSwap(...args);
  const executeEvmRawSteps = (...args) => _evmDexHost().executeEvmRawSteps(...args);
