  // 薄壳（C-SHELL 收口）：NEAR 存储回收与 Earn 退出；唯一实现见 src/chains/near/storage-contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _storageHost = () => contractsHosts().storage;
  const scanNearReclaimableStorageAsync = (...args) => _storageHost().scanNearReclaimableStorageAsync(...args);
  const executeNearStorageReclaim = (...args) => _storageHost().executeNearStorageReclaim(...args);
  const unstakeFromNearValidator = (...args) => _storageHost().unstakeFromNearValidator(...args);
  const withdrawFromNearValidator = (...args) => _storageHost().withdrawFromNearValidator(...args);
  const withdrawFromBurrow = (...args) => _storageHost().withdrawFromBurrow(...args);
  const unstakeFromNearLst = (...args) => _storageHost().unstakeFromNearLst(...args);
  const claimRheaOrheaConversion = (...args) => _storageHost().claimRheaOrheaConversion(...args);
  const withdrawFromAaveV3 = (...args) => _storageHost().withdrawFromAaveV3(...args);
  const fetchEvmAccountStakingPositionsAsync = (...args) => _storageHost().fetchEvmAccountStakingPositionsAsync(...args);
  const redeemErc4626Vault = (...args) => _storageHost().redeemErc4626Vault(...args);
  const unstakeJupiterDao = (...args) => _storageHost().unstakeJupiterDao(...args);
  const exitLiquidStakingToken = (...args) => _storageHost().exitLiquidStakingToken(...args);
