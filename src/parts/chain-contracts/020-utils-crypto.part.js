  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const toUserFriendlyError = (...a) => __contractsCore().toUserFriendlyError(...a); const deriveMpcEvmAddressAsync = (...a) => __contractsCore().deriveMpcEvmAddressAsync(...a);
  const toBaseUnits = (...a) => __contractsCore().toBaseUnits(...a); const fromBaseUnits = (...a) => __contractsCore().fromBaseUnits(...a);
