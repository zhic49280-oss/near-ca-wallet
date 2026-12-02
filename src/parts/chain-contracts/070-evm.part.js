  // 薄壳（C-SHELL 收口）：EVM RPC / 合约执行；唯一实现见 src/chains/evm/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _evmHost = () => contractsHosts().evm;
  const encodeMulticall3Aggregate3 = (...args) => _evmHost().encodeMulticall3Aggregate3(...args);
  const decodeMulticall3Aggregate3Result = (...args) => _evmHost().decodeMulticall3Aggregate3Result(...args);
  const callEvmRpc = (...args) => _evmHost().callEvmRpc(...args);
  const waitForEvmTxConfirmation = (...args) => _evmHost().waitForEvmTxConfirmation(...args);
  const fetchEvmNativeAndErc20Balance = (...args) => _evmHost().fetchEvmNativeAndErc20Balance(...args);
  const fetchEvmChainBalancesBatch = (...args) => _evmHost().fetchEvmChainBalancesBatch(...args);
  const sendEvmContractCall = (...args) => _evmHost().sendEvmContractCall(...args);
  const sendEvmMpcSignedTransaction = (...args) => _evmHost().sendEvmMpcSignedTransaction(...args);
  const signEvmTypedDataUnified = (...args) => _evmHost().signEvmTypedDataUnified(...args);
  const executeEvmTransfer = (...args) => _evmHost().executeEvmTransfer(...args);
