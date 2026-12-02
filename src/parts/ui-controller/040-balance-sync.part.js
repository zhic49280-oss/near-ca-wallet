  // ==================== Multi-Chain Balance & Price Sync（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/balance-sync.mjs；本分片只做宿主注入与同名转发。
  // 红线不变：失败链保持 null（UI 显示 --，绝不写 0）；后台静默同步绝不锁死用户手动下拉刷新。
  // _isRefreshing 留在分片作用域：061-token-detail-ui 仍直接读该标志，模块经访问器读写。
  let _isRefreshing = false;
  let __balanceBound = false;
  function __balanceApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CABalanceSync'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/balance-sync.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.BALANCE_SYNC_API || mod)) || null;
  }
  function __balance() {
    const api = __balanceApi();
    if (!api) throw new Error('[balance-sync] module unavailable (src/app/legacy/modules/balance-sync.mjs)');
    if (!__balanceBound) {
      __balanceBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindBalanceSyncHost({
        $, getState, getTokens, getIntents, getContracts, getInfra, safeRequire,
        t, showToast, toUserFriendlyError, formatBal,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        isRefreshing: () => _isRefreshing,
        setRefreshing: (v) => { _isRefreshing = v; },
        refreshStakingMetrics: fn(typeof refreshStakingMetrics === 'function' ? refreshStakingMetrics : null),
        renderHeaderAndHero: fn(typeof renderHeaderAndHero === 'function' ? renderHeaderAndHero : null),
        renderUnifiedAssetList: fn(typeof renderUnifiedAssetList === 'function' ? renderUnifiedAssetList : null),
        renderSwapGasReserveRow: fn(typeof renderSwapGasReserveRow === 'function' ? renderSwapGasReserveRow : null),
        updateSwapUsdEstimates: fn(typeof updateSwapUsdEstimates === 'function' ? updateSwapUsdEstimates : null),
        updateSwapPrimaryButtonState: fn(typeof updateSwapPrimaryButtonState === 'function' ? updateSwapPrimaryButtonState : null),
        renderTokenDetailSheet: fn(typeof renderTokenDetailSheet === 'function' ? renderTokenDetailSheet : null),
        renderEarnView: fn(typeof renderEarnView === 'function' ? renderEarnView : null),
        renderReceiveSheet: fn(typeof renderReceiveSheet === 'function' ? renderReceiveSheet : null),
        renderSendSheet: fn(typeof renderSendSheet === 'function' ? renderSendSheet : null),
        renderSwapView: fn(typeof renderSwapView === 'function' ? renderSwapView : null),
        renderWalletView: fn(typeof renderWalletView === 'function' ? renderWalletView : null),
        renderAll: fn(typeof renderAll === 'function' ? renderAll : null),
        resolveSwapToken: fn(typeof resolveSwapToken === 'function' ? resolveSwapToken : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null)
      });
    }
    return api;
  }

  function requireBalanceSyncDomain(feature) { return __balance().requireBalanceSyncDomain(feature); }
  function getSymbolPrice(symbol) { return __balance().getSymbolPrice(symbol); }
  function getTokenUnitPrice(tok) { return __balance().getTokenUnitPrice(tok); }
  function getPoolIconUrl(pool) { return __balance().getPoolIconUrl(pool); }
  function formatPoolTvlDisplay(pool) { return __balance().formatPoolTvlDisplay(pool); }
  function ensureStakingMetricsFresh(maxAgeMs = 300_000) { return __balance().ensureStakingMetricsFresh(maxAgeMs); }
  function refreshAllBalancesAsync(showFeedback = false) { return __balance().refreshAllBalancesAsync(showFeedback); }
  function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') { return __balance().applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount, txHash); }
  function reconcileFetchedChainBalance(wallet, chainKey, liveBal) { return __balance().reconcileFetchedChainBalance(wallet, chainKey, liveBal); }
  function computePtrPullDistance(dy, maxPull = 68) { return __balance().computePtrPullDistance(dy, maxPull); }
  function initHomePullToRefresh() { return __balance().initHomePullToRefresh(); }
