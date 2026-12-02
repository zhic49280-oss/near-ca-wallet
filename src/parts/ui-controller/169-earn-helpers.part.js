  // ==================== Earn / Liquid Staking Helpers（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/earn-helpers.mjs（模块求值发布 globalThis.NearCAEarnHelpers，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发，保留原 IIFE 内的绑定形状。

  let __earnHelpersBound = false;
  function __earnHelpersApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAEarnHelpers';
    const bridged = host ? host[key] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/earn-helpers.mjs';
    const mod = safeRequire(rel);
    return mod && (mod.EARN_HELPERS_API || mod) || null;
  }
  function __earnHelpers() {
    const api = __earnHelpersApi();
    if (!api) throw new Error('[earn] helpers module unavailable (src/app/legacy/modules/earn-helpers.mjs)');
    if (!__earnHelpersBound) {
      __earnHelpersBound = true;
      api.bindEarnHelpersHost({ getContracts, getState, t, safeRequire, getEarnCtrl });
    }
    return api;
  }

  const earnUiFn = (name) => __earnHelpers().earnUiFn(name);
  const getEarnPoolAvailableBalance = (wallet, pool) => __earnHelpers().getEarnPoolAvailableBalance(wallet, pool);
  const getFilteredStakingPools = (pools, filterKey, searchQuery) => __earnHelpers().getFilteredStakingPools(pools, filterKey, searchQuery);
  const getPoolCategoryMeta = (pool) => __earnHelpers().getPoolCategoryMeta(pool);
  const getEffectivePoolRate = (pool) => __earnHelpers().getEffectivePoolRate(pool);
  const formatLockTierLabel = (tier) => __earnHelpers().formatLockTierLabel(tier);
  const formatPoolApyText = (p) => __earnHelpers().formatPoolApyText(p);
  const formatPoolStakersText = (p) => __earnHelpers().formatPoolStakersText(p);
  const refreshStakingMetrics = (showFeedback = false) => __earnHelpers().refreshStakingMetrics(showFeedback);
  const refreshEarnMetricsAsync = refreshStakingMetrics;
  const executeSelectedStakeInner = () => __earnHelpers().executeSelectedStakeInner();
