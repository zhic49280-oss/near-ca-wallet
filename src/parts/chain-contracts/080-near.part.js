  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 原生 / MPC 执行唯一实现见 src/chains/near/contracts-host.mjs。
  const getWalletNearSignerCredentials = (...a) => __contractsCore().getWalletNearSignerCredentials(...a); const encodeNearPublicKeyBorsh = (...a) => __contractsCore().encodeNearPublicKeyBorsh(...a);
  const nearRpcPostAsync = (...a) => __contractsCore().nearRpcPostAsync(...a); const signAndSendNearFunctionCall = (...a) => __contractsCore().signAndSendNearFunctionCall(...a);
  const signAndSendNearActionsBatch = (...a) => __contractsCore().signAndSendNearActionsBatch(...a); const signAndSendNearTransfer = (...a) => __contractsCore().signAndSendNearTransfer(...a);
  const executeNearNep141Transfer = (...a) => __contractsCore().executeNearNep141Transfer(...a);
