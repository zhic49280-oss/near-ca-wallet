  // 薄壳（C-SHELL 收口）：Pearl Taproot 执行；唯一实现见 src/chains/pearl/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _pearlHost = () => contractsHosts().pearl;
  const pearlOutputScriptPubKey = (...args) => _pearlHost().pearlOutputScriptPubKey(...args);
  const buildSignedPearlTaprootTx = (...args) => _pearlHost().buildSignedPearlTaprootTx(...args);
  const executePearlTransfer = (...args) => _pearlHost().executePearlTransfer(...args);
  const fetchPearlNativeBalance = (...args) => _pearlHost().fetchPearlNativeBalance(...args);
