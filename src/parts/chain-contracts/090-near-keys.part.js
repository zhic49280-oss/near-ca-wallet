  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 访问密钥唯一实现见 src/chains/near/contracts-host.mjs。
  const fetchNearAccessKeysAsync = (...a) => __contractsCore().fetchNearAccessKeysAsync(...a); const buildAddKeyActionBytes = (...a) => __contractsCore().buildAddKeyActionBytes(...a);
  const buildDeleteKeyActionBytes = (...a) => __contractsCore().buildDeleteKeyActionBytes(...a); const buildDeleteAccountActionBytes = (...a) => __contractsCore().buildDeleteAccountActionBytes(...a);
  const checkNearAccountAvailability = (...a) => __contractsCore().checkNearAccountAvailability(...a); const addNearAccessKeyAsync = (...a) => __contractsCore().addNearAccessKeyAsync(...a);
  const deleteNearAccessKeyAsync = (...a) => __contractsCore().deleteNearAccessKeyAsync(...a); const rotateNearAccountKeyAsync = (...a) => __contractsCore().rotateNearAccountKeyAsync(...a);
  const registerNearNamedAccountOnChain = (...a) => __contractsCore().registerNearNamedAccountOnChain(...a); const requestNearMpcChainSignature = (...a) => __contractsCore().requestNearMpcChainSignature(...a);
