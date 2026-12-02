  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Bitcoin Taproot 唯一实现见 src/chains/bitcoin/contracts-host.mjs。
  const bitcoinOutputScriptPubKey = (...a) => __contractsCore().bitcoinOutputScriptPubKey(...a); const buildSignedBitcoinTaprootTx = (...a) => __contractsCore().buildSignedBitcoinTaprootTx(...a);
  const fetchBitcoinNativeBalance = (...a) => __contractsCore().fetchBitcoinNativeBalance(...a); const executeBitcoinTransfer = (...a) => __contractsCore().executeBitcoinTransfer(...a);
