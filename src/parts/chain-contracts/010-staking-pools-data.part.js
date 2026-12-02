  // 薄壳（C-SHELL 收口）：质押池静态表引用；唯一实现在 src/infra/staking-pools.mjs。
  const STAKING_POOLS = (function (rootRef) {
    var infra = (rootRef && rootRef.NearCAInfra) || (typeof safeRequire === 'function' ? safeRequire('./infra.js') : null);
    if (!infra || !Array.isArray(infra.STAKING_POOLS)) {
      throw new Error('NearCAInfra.STAKING_POOLS unavailable: load src/infra.js before src/chain-contracts.js');
    }
    if (rootRef && !rootRef.NearCAInfra) rootRef.NearCAInfra = infra;
    return infra.STAKING_POOLS;
  })(typeof globalThis !== 'undefined' ? globalThis : this);
  _contractConsts.STAKING_POOLS = STAKING_POOLS;
