  // 薄壳（C-SHELL 收口）：NEAR 原生 / MPC 执行；唯一实现见 src/chains/near/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _nearHost = () => contractsHosts().near;
  const getWalletNearSignerCredentials = (...args) => _nearHost().getWalletNearSignerCredentials(...args);
  const encodeNearPublicKeyBorsh = (...args) => _nearHost().encodeNearPublicKeyBorsh(...args);
  const nearRpcPostAsync = (...args) => _nearHost().nearRpcPostAsync(...args);
  const signAndSendNearFunctionCall = (...args) => _nearHost().signAndSendNearFunctionCall(...args);
  const signAndSendNearActionsBatch = (...args) => _nearHost().signAndSendNearActionsBatch(...args);
  const signAndSendNearTransfer = (...args) => _nearHost().signAndSendNearTransfer(...args);
  const executeNearNep141Transfer = (...args) => _nearHost().executeNearNep141Transfer(...args);
