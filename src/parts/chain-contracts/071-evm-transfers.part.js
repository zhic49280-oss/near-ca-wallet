  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // EVM DEX 报价与执行唯一实现见 src/chains/evm/contracts-host.mjs。
  const quoteArcNetworkDexSwap = (...a) => __contractsCore().quoteArcNetworkDexSwap(...a); const quoteEvmDexSwap = (...a) => __contractsCore().quoteEvmDexSwap(...a);
  const executeEvmDexSwap = (...a) => __contractsCore().executeEvmDexSwap(...a); const executeEvmRawSteps = (...a) => __contractsCore().executeEvmRawSteps(...a);
