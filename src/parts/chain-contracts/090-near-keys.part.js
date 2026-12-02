  // 薄壳（C-SHELL 收口）：NEAR 访问密钥；唯一实现见 src/chains/near/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _nearKeysHost = () => contractsHosts().near;
  const fetchNearAccessKeysAsync = (...args) => _nearKeysHost().fetchNearAccessKeysAsync(...args);
  const buildAddKeyActionBytes = (...args) => _nearKeysHost().buildAddKeyActionBytes(...args);
  const buildDeleteKeyActionBytes = (...args) => _nearKeysHost().buildDeleteKeyActionBytes(...args);
  const buildDeleteAccountActionBytes = (...args) => _nearKeysHost().buildDeleteAccountActionBytes(...args);
  const checkNearAccountAvailability = (...args) => _nearKeysHost().checkNearAccountAvailability(...args);
  const addNearAccessKeyAsync = (...args) => _nearKeysHost().addNearAccessKeyAsync(...args);
  const deleteNearAccessKeyAsync = (...args) => _nearKeysHost().deleteNearAccessKeyAsync(...args);
  const rotateNearAccountKeyAsync = (...args) => _nearKeysHost().rotateNearAccountKeyAsync(...args);
  const registerNearNamedAccountOnChain = (...args) => _nearKeysHost().registerNearNamedAccountOnChain(...args);
  const requestNearMpcChainSignature = (...args) => _nearKeysHost().requestNearMpcChainSignature(...args);
