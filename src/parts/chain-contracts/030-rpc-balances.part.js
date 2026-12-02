  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  const discoverNearAccountsByPublicKeyAsync = (...a) => __contractsCore().discoverNearAccountsByPublicKeyAsync(...a); const fetchNearAccountStakingPositionsAsync = (...a) => __contractsCore().fetchNearAccountStakingPositionsAsync(...a);
  const fetchSolanaAccountStakingPositionsAsync = (...a) => __contractsCore().fetchSolanaAccountStakingPositionsAsync(...a); const ensureWalletSigningKeysAsync = (...a) => __contractsCore().ensureWalletSigningKeysAsync(...a);
  const resolveWalletChainBalance = (...a) => __contractsCore().resolveWalletChainBalance(...a); const validateSufficientChainBalance = (...a) => __contractsCore().validateSufficientChainBalance(...a);
