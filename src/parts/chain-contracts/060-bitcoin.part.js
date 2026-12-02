  // 薄壳（C-SHELL 收口）：Bitcoin Taproot 执行；唯一实现见 src/chains/bitcoin/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _bitcoinHost = () => contractsHosts().bitcoin;
  const bitcoinOutputScriptPubKey = (...args) => _bitcoinHost().bitcoinOutputScriptPubKey(...args);
  const buildSignedBitcoinTaprootTx = (...args) => _bitcoinHost().buildSignedBitcoinTaprootTx(...args);
  const fetchBitcoinNativeBalance = (...args) => _bitcoinHost().fetchBitcoinNativeBalance(...args);
  const executeBitcoinTransfer = (...args) => _bitcoinHost().executeBitcoinTransfer(...args);
