  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const estimateLiveNativeGasAsync = (...a) => __contractsCore().estimateLiveNativeGasAsync(...a); const estimateDestDexGasAsync = (...a) => __contractsCore().estimateDestDexGasAsync(...a);
