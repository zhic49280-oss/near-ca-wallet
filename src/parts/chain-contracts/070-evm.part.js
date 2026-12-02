  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // EVM RPC / 合约执行唯一实现见 src/chains/evm/contracts-host.mjs。
  const encodeMulticall3Aggregate3 = (...a) => __contractsCore().encodeMulticall3Aggregate3(...a); const decodeMulticall3Aggregate3Result = (...a) => __contractsCore().decodeMulticall3Aggregate3Result(...a);
  const callEvmRpc = (...a) => __contractsCore().callEvmRpc(...a); const waitForEvmTxConfirmation = (...a) => __contractsCore().waitForEvmTxConfirmation(...a);
  const fetchEvmNativeAndErc20Balance = (...a) => __contractsCore().fetchEvmNativeAndErc20Balance(...a); const fetchEvmChainBalancesBatch = (...a) => __contractsCore().fetchEvmChainBalancesBatch(...a);
  const sendEvmContractCall = (...a) => __contractsCore().sendEvmContractCall(...a); const sendEvmMpcSignedTransaction = (...a) => __contractsCore().sendEvmMpcSignedTransaction(...a);
  const signEvmTypedDataUnified = (...a) => __contractsCore().signEvmTypedDataUnified(...a); const executeEvmTransfer = (...a) => __contractsCore().executeEvmTransfer(...a);
