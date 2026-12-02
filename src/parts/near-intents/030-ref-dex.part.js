  // 薄壳（C-SHELL 收口）：Ref/DCL 常量与转发；实现见 src/domain/swap/intents-refdex-host.mjs。
  const REF_SMART_ROUTER_URL = 'https://smartrouter.ref.finance/findPath';
  const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
  const PRL_PEARL_ASSET_ID = 'nep141:prl.omft.near';
  const PRL_NEAR_ASSET_ID = '1cs_v1:near:nep141:prl.omft.near';
  const PRL_NEAR_CONTRACT = 'prl.omft.near';
  const QTC_ORIGIN_ASSET_ID = 'nep141:qtc.omft.near';
  const QTC_NEAR_ASSET_ID = '1cs_v1:near:nep141:qtc.omft.near';
  const QTC_NEAR_CONTRACT = 'qtc.omft.near';
  const NEAR_USDC_ASSET_ID = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const NEAR_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
  const NEAR_ASSET_DECIMALS = (getInfra() && getInfra().NEAR_ASSET_DECIMALS) || Object.freeze({});
  const _nearDclPoolsTable = () => {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearRefDex) || null;
    const mod = bridge || (typeof require === 'function' && safeRequire('./chains/near/ref-dex.mjs')) || null;
    return mod ? mod.NEAR_DCL_POOLS : null;
  };
  const NEAR_DCL_POOLS = new Proxy({}, {
    get: (_t, key) => (_nearDclPoolsTable() || {})[key],
    has: (_t, key) => key in (_nearDclPoolsTable() || {}),
    ownKeys: () => Reflect.ownKeys(_nearDclPoolsTable() || {}),
    getOwnPropertyDescriptor: (_t, key) => {
      const table = _nearDclPoolsTable() || {};
      if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
      return { value: table[key], enumerable: true, configurable: true, writable: false };
    }
  });
  Object.assign(_intentsConsts, { REF_SMART_ROUTER_URL, DCL_CONTRACT_ID, NEAR_DCL_POOLS, NEAR_ASSET_DECIMALS });
  const _refdexHost = () => intentsHosts().refdex;
  const quoteNearDclPoolSwap = (...args) => _refdexHost().quoteNearDclPoolSwap(...args);
  const requestCrossChainDepositAddress = (...args) => _refdexHost().requestCrossChainDepositAddress(...args);
  const resolveOneClickAssetId = (...args) => _refdexHost().resolveOneClickAssetId(...args);
