  // 质押/理财池静态表（21 个池 + 图标）的唯一实现已迁到 Infra：`src/infra/staking-pools.mjs`。
  // 本分片只保留引用转发：同一数组引用（不是副本），指标回填 Object.assign 后旧消费者（state/169/170/030）立即可见。
  // 加载顺序：index.html 先加载 src/infra.js；Node/CommonJS 直接 require 拼接产物时在这里自举 src/infra.js。
  // 图标与池字段不再在旧层维护第二份（旧 POOL_ICON_* 常量已删除，只存在于 Infra 表内）。
  const _stakingPoolsInfra = (function (root) {
    var infraSpecifier = './infra.js';
    var infra = (root && root.NearCAInfra) || null;
    if (!infra && typeof require === 'function') {
      try {
        infra = require(infraSpecifier);
      } catch (_) {
        infra = null;
      }
    }
    if (!infra || !Array.isArray(infra.STAKING_POOLS)) {
      throw new Error('NearCAInfra.STAKING_POOLS unavailable: load src/infra.js before src/chain-contracts.js');
    }
    if (root && !root.NearCAInfra) root.NearCAInfra = infra;
    return infra;
  })(typeof globalThis !== 'undefined' ? globalThis : this);
  const STAKING_POOLS = _stakingPoolsInfra.STAKING_POOLS;
