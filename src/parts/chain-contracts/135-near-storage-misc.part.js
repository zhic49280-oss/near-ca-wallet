  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // NEAR 存储回收与 Earn 退出唯一实现见 src/chains/near/storage-contracts-host.mjs。
  const scanNearReclaimableStorageAsync = (...a) => __contractsCore().scanNearReclaimableStorageAsync(...a); const executeNearStorageReclaim = (...a) => __contractsCore().executeNearStorageReclaim(...a);
  const unstakeFromNearValidator = (...a) => __contractsCore().unstakeFromNearValidator(...a); const withdrawFromNearValidator = (...a) => __contractsCore().withdrawFromNearValidator(...a);
  const withdrawFromBurrow = (...a) => __contractsCore().withdrawFromBurrow(...a); const unstakeFromNearLst = (...a) => __contractsCore().unstakeFromNearLst(...a);
  const claimRheaOrheaConversion = (...a) => __contractsCore().claimRheaOrheaConversion(...a); const withdrawFromAaveV3 = (...a) => __contractsCore().withdrawFromAaveV3(...a);
  const fetchEvmAccountStakingPositionsAsync = (...a) => __contractsCore().fetchEvmAccountStakingPositionsAsync(...a); const redeemErc4626Vault = (...a) => __contractsCore().redeemErc4626Vault(...a);
  const unstakeJupiterDao = (...a) => __contractsCore().unstakeJupiterDao(...a); const exitLiquidStakingToken = (...a) => __contractsCore().exitLiquidStakingToken(...a);
