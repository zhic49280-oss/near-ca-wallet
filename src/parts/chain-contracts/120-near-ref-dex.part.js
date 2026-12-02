  // 薄壳（C-SHELL 收口）：Ref/DCL 常量与转发；实现见 src/chains/near/refdex-contracts-host.mjs。
  const _sharedNearIntents = (root && root.NearCAIntents) || null;
  const _refDexAtLoad = (typeof require === 'function' && safeRequire('./chains/near/ref-dex.mjs')) || null;
  const REF_FINANCE_CONTRACT = (_refDexAtLoad && _refDexAtLoad.REF_FINANCE_CONTRACT) || 'v2.ref-finance.near';
  const REF_SMART_ROUTER_URL = (_sharedNearIntents && _sharedNearIntents.REF_SMART_ROUTER_URL) || (_refDexAtLoad && _refDexAtLoad.REF_SMART_ROUTER_URL) || 'https://smartrouter.ref.finance/findPath';
  const DCL_CONTRACT_ID = (_sharedNearIntents && _sharedNearIntents.DCL_CONTRACT_ID) || (_refDexAtLoad && _refDexAtLoad.DCL_CONTRACT_ID) || 'dclv2.ref-labs.near';
  const WRAP_NEAR_CONTRACT = (_refDexAtLoad && _refDexAtLoad.WRAP_NEAR_CONTRACT) || 'wrap.near';
  const NEAR_USDC_CONTRACT_REF = (_sharedNearIntents && _sharedNearIntents.NEAR_USDC_CONTRACT) || (_refDexAtLoad && _refDexAtLoad.NEAR_USDC_CONTRACT) || '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const KNOWN_REF_V2_POOLS = (_sharedNearIntents && _sharedNearIntents.KNOWN_REF_V2_POOLS) || (_refDexAtLoad && _refDexAtLoad.KNOWN_REF_V2_POOLS) || {};
  const NEAR_DCL_POOLS = (_sharedNearIntents && _sharedNearIntents.NEAR_DCL_POOLS) || (_refDexAtLoad && _refDexAtLoad.NEAR_DCL_POOLS) || {};
  Object.assign(_contractConsts, { REF_FINANCE_CONTRACT, REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, WRAP_NEAR_CONTRACT, NEAR_USDC_CONTRACT_REF, KNOWN_REF_V2_POOLS, NEAR_DCL_POOLS });
  const _refdexHost = () => contractsHosts().refdex;
  const viewNearContractCall = (...args) => _refdexHost().viewNearContractCall(...args);
  const quoteNearDclPoolSwap = (...args) => _refdexHost().quoteNearDclPoolSwap(...args);
  const quoteNearRefFinanceSwap = (...args) => _refdexHost().quoteNearRefFinanceSwap(...args);
  const ensureNearNep141StorageRegistered = (...args) => _refdexHost().ensureNearNep141StorageRegistered(...args);
  const unwrapNearToNativeAsync = (...args) => _refdexHost().unwrapNearToNativeAsync(...args);
