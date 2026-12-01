  // ==================== Earn / Liquid Staking Helpers (Thin Delegate) ====================
  // 编排逻辑已迁至 src/domain/earn/earn-controller.mjs；本分片仅保留 Domain 桥解析与薄转发函数。

  let _earnUiDomain;
  const _earnUiWarned = new Set();
  function earnUiFn(name) {
    if (_earnUiDomain === undefined) {
      const host = typeof globalThis !== 'undefined' ? globalThis : null;
      _earnUiDomain = [
        host && host.NearCAExecution ? host.NearCAExecution.earnUi : null,
        host ? host.NearCAFramework : null,
        safeRequire('./domain/earn/index.mjs'),
        safeRequire('./domain/earn/earn-controller.mjs'),
        safeRequire('./domain/earn/pools.mjs'),
        safeRequire('./domain/earn/available.mjs'),
        safeRequire('./domain/earn/position-items.mjs'),
        safeRequire('./domain/earn/actions.mjs'),
        safeRequire('./domain/earn/execute.mjs'),
        safeRequire('./domain/earn/errors.mjs')
      ].filter(Boolean);
    }
    for (const candidate of _earnUiDomain) {
      if (typeof candidate[name] === 'function') return candidate[name];
    }
    if (!_earnUiWarned.has(name)) { _earnUiWarned.add(name); console.warn(`[earn] Domain ${name} unavailable`); }
    return null;
  }

  const getEarnPoolAvailableBalance = (wallet, pool) => earnUiFn('resolveEarnPoolAvailableBalance')?.({ wallet, pool, contracts: getContracts() }) ?? null;
  const getFilteredStakingPools = (pools, filterKey, searchQuery) => earnUiFn('getFilteredStakingPools')?.(pools, filterKey, searchQuery) ?? [];
  const getPoolCategoryMeta = (pool) => earnUiFn('getPoolCategoryMeta')?.(pool, t) ?? { label: '', cls: 'cat-staking' };
  const getEffectivePoolRate = (pool) => earnUiFn('getEffectivePoolRate')?.(pool, getState().staking.lockDays || 181) ?? (pool ? pool.rate : null);
  const formatLockTierLabel = (tier) => earnUiFn('formatLockTierLabel')?.(tier, t) ?? '--';
  const formatPoolApyText = (p) => earnUiFn('formatPoolApyText')?.(p, t) ?? '--';
  const formatPoolStakersText = (p) => earnUiFn('resolvePoolStakersText')?.(p) ?? '--';

  const refreshStakingMetrics = (showFeedback = false) => getEarnCtrl().refreshMetrics(showFeedback);
  const refreshEarnMetricsAsync = refreshStakingMetrics;
  const executeSelectedStakeInner = () => getEarnCtrl().executeStakeInner();
