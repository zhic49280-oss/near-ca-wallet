  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Pearl Taproot 唯一实现见 src/chains/pearl/contracts-host.mjs。
  const pearlOutputScriptPubKey = (...a) => __contractsCore().pearlOutputScriptPubKey(...a); const buildSignedPearlTaprootTx = (...a) => __contractsCore().buildSignedPearlTaprootTx(...a);
  const executePearlTransfer = (...a) => __contractsCore().executePearlTransfer(...a); const fetchPearlNativeBalance = (...a) => __contractsCore().fetchPearlNativeBalance(...a);
