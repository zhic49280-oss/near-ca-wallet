  // ==================== Multi-Chain Balance & Price Sync ====================
  // 编排/对账/陈旧守卫/价格索引均在 src/domain/wallet/{balance-sync,balance-sync-flow,balances}.mjs；
  // 扇出并发上限与单飞位于 src/infra/balance-fanout.mjs。本分片仅保留桥接、DOM 与视图回调。
  // 红线：失败链保持 null（UI 显示 --，绝不写 0）；后台静默同步绝不锁死用户手动下拉刷新。

  const _bridges = {};
  const _bridgeWarned = new Set();
  const _bridgeMissing = new Set();
  let _balanceFanout = null;
  let _pendingSpendStore = null;
  let _syncState = null;
  let _priceIndexCache = null;
  let _homeRefreshBaseText = '';
  let _isRefreshing = false;
  let _pendingPostRefresh = false;
  let _ptrInitialized = false;

  const BRIDGE_SPECS = {
    balanceSync: {
      path: './domain/wallet/balance-sync.mjs', code: 'BALANCE_SYNC_DOMAIN_UNAVAILABLE',
      warn: '[legacy] balance-sync domain bridge unavailable (NearCAExecution.balanceSync / src/domain/wallet/balance-sync.mjs); balance sync will fail explicitly',
      zh: '余额同步模块不可用，请更新应用后重试', en: 'Balance sync module unavailable; please update the app'
    },
    balanceSyncFlow: {
      path: './domain/wallet/balance-sync-flow.mjs', code: 'BALANCE_SYNC_FLOW_UNAVAILABLE',
      warn: '[legacy] balance-sync-flow domain bridge unavailable (NearCAExecution.balanceSyncFlow / src/domain/wallet/balance-sync-flow.mjs)',
      zh: '余额同步编排模块不可用，请更新应用后重试', en: 'Balance sync flow module unavailable; please update the app'
    },
    balanceAggregate: {
      path: './domain/wallet/balances.mjs', code: 'BALANCE_AGGREGATE_UNAVAILABLE', stickyMiss: true,
      warn: '[legacy] balance aggregate domain bridge unavailable (NearCAExecution.balanceAggregate / src/domain/wallet/balances.mjs); balances will fail explicitly and prices degrade to --',
      zh: '余额聚合模块不可用，请更新应用后重试', en: 'Balance aggregation module unavailable; please update the app'
    }
  };

  function loadBridge(key) {
    const spec = BRIDGE_SPECS[key];
    if (_bridges[key]) return _bridges[key];
    if (spec.stickyMiss && _bridgeMissing.has(key)) return null;
    const exec = globalThis.NearCAExecution;
    const mod = (exec && exec[key]) || safeRequire(spec.path) || null;
    if (mod) return (_bridges[key] = mod);
    if (spec.stickyMiss) _bridgeMissing.add(key);
    if (!_bridgeWarned.has(key)) { _bridgeWarned.add(key); console.warn(spec.warn); }
    return null;
  }

  function requireBridge(key, feature) {
    const mod = loadBridge(key);
    if (mod) return mod;
    const spec = BRIDGE_SPECS[key];
    throw Object.assign(new Error(t(spec.zh, spec.en)), { code: spec.code, feature });
  }
  // 180-near-keys.part.js 仍直接调用 requireBalanceSyncDomain
  const requireBalanceSyncDomain = (feature) => requireBridge('balanceSync', feature);

  function getBalanceFanout() {
    if (_balanceFanout) return _balanceFanout;
    const infra = getInfra();
    const api = (infra && typeof infra.createBalanceFanout === 'function') ? infra : safeRequire('./infra/balance-fanout.mjs');
    const settle = (p) => Promise.resolve(p).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
    if (api && typeof api.createBalanceFanout === 'function') {
      _balanceFanout = api.createBalanceFanout({});
      _balanceFanout.settle = typeof api.settleFetch === 'function' ? api.settleFetch : settle;
    } else {
      if (!_bridgeWarned.has('balanceFanout')) {
        _bridgeWarned.add('balanceFanout');
        console.warn('[legacy] infra balance-fanout unavailable (NearCAInfra.createBalanceFanout / src/infra/balance-fanout.mjs); falling back to unbounded Promise.all');
      }
      _balanceFanout = { settle, run: (targets, worker) => Promise.all((Array.isArray(targets) ? targets : []).map((tgt, i) => worker(tgt, i))), clear: () => {} };
    }
    return _balanceFanout;
  }

  const getPendingSpendStore = () => _pendingSpendStore || (_pendingSpendStore = requireBridge('balanceSync', 'pendingSpendStore').createPendingSpendStore());
  const getSyncState = () => _syncState || (_syncState = requireBridge('balanceSyncFlow', 'syncState').createBalanceSyncState());

  function priceQueryParams() {
    const st = getState(), tokens = getTokens();
    return {
      liveTokens: st.liveTokens || [], coreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
      dynamicSolTokens: st.dynamicSolTokens || [], dexTokensByChain: (tokens && tokens.DEX_CHAIN_TOKENS) || {},
      pricesUpdatedAt: st.pricesUpdatedAt || 0, balanceAggregate: loadBridge('balanceAggregate')
    };
  }

  function rebuildPriceIndex() {
    const flow = loadBridge('balanceSyncFlow');
    if (!flow) return new Map();
    return flow.rebuildPriceIndexCache(_priceIndexCache || (_priceIndexCache = flow.createPriceIndexCache()), priceQueryParams());
  }

  function getSymbolPrice(symbol) {
    const flow = loadBridge('balanceSyncFlow');
    if (!flow) return null;
    return flow.resolveCachedSymbolPrice(_priceIndexCache || (_priceIndexCache = flow.createPriceIndexCache()), { symbol, ...priceQueryParams() });
  }

  function getTokenUnitPrice(tok) {
    const flow = loadBridge('balanceSyncFlow'), tokens = getTokens();
    const findTokenByAssetId = tokens && typeof tokens.findTokenByAssetId === 'function' ? tokens.findTokenByAssetId : null;
    if (flow) return flow.resolveTokenUnitPrice({ token: tok, findTokenByAssetId, getSymbolPrice });
    if (!tok) return null;
    return typeof tok.price === 'number' && Number.isFinite(tok.price) && tok.price > 0 ? tok.price : getSymbolPrice(tok.symbol);
  }

  const getSymbolIcon = (symbol) => loadBridge('balanceSyncFlow')?.resolveSymbolIconUrl({ symbol, iconMap: getTokens()?.TOKEN_ICON_MAP, liveTokens: getState().liveTokens }) || '';
  const getPoolIconUrl = (pool) => loadBridge('balanceSyncFlow')?.resolvePoolIconUrl({ pool, iconMap: getTokens()?.TOKEN_ICON_MAP, liveTokens: getState().liveTokens }) || '';
  const formatCompactTvlNum = (val) => loadBridge('balanceSyncFlow')?.formatCompactTvlNumber(val, getState().lang) ?? null;
  const formatPoolTvlDisplay = (pool) => loadBridge('balanceSyncFlow')?.formatPoolTvlDisplayText(pool, { lang: getState().lang, getSymbolPrice }) ?? ((pool && pool.tvlText) || '--');

  function ensureStakingMetricsFresh(maxAgeMs = 300_000) {
    const { pools, updatedAt, loading } = getState().staking;
    if (requireBridge('balanceSync', 'stakingMetricsTtl').shouldRefreshStakingMetrics({ pools, updatedAt, loading, maxAgeMs })) refreshStakingMetrics(false);
  }

  function renderActiveBalanceViews() {
    const st = getState(), wallet = st.getActiveWallet();
    if (st.activeTab === 'wallet') { renderHeaderAndHero(); renderUnifiedAssetList(); }
    else if (st.activeTab === 'swap') {
      const ft = resolveSwapToken(st.swap.fromAssetId, 0), tt = resolveSwapToken(st.swap.toAssetId, 1);
      if ($('swap-from-balance')) $('swap-from-balance').textContent = `${formatBal(getSwapTokenAvailableBalance(ft), 6)} ${ft ? ft.symbol : ''}`;
      if ($('swap-to-balance')) $('swap-to-balance').textContent = `${formatBal(getSwapTokenAvailableBalance(tt), 6)} ${tt ? tt.symbol : ''}`;
      if (ft && tt && wallet) renderSwapGasReserveRow(wallet, ft, tt);
      updateSwapUsdEstimates(); updateSwapPrimaryButtonState();
    }
    const ds = $('sheet-token-detail');
    if (ds && ds.classList && ds.classList.contains('open')) renderTokenDetailSheet();
  }

  async function refreshAllBalancesAsync(showFeedback = false) {
    const st = getState(), intents = getIntents(), contracts = getContracts(), tokens = getTokens();
    const flow = requireBridge('balanceSyncFlow', 'refreshAllBalancesAsync');
    const balanceSync = requireBridge('balanceSync', 'refreshGate');
    const balanceAggregate = requireBridge('balanceAggregate', 'planChainSync');
    const refreshBtn = $('btn-home-refresh'), ptrInd = $('home-ptr-indicator'), ptrTxt = $('home-ptr-text');
    const syncZh = '同步中...', syncEn = 'Syncing...';

    return flow.runBalanceRefreshFlow({
      state: getSyncState(), showFeedback,
      ports: {
        balanceSync, balanceAggregate, intents, contracts,
        dexTokensByChain: (tokens && tokens.DEX_CHAIN_TOKENS) || {}, fanout: getBalanceFanout(),
        getActiveWallet: () => st.getActiveWallet(), getActiveWalletId: () => st.activeWalletId, getActiveTab: () => st.activeTab,
        ensureSigningKeys: (w) => contracts.ensureWalletSigningKeysAsync(w),
        saveWalletsDebounced: () => { if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced(); },
        onQueuePostRefresh: () => { _pendingPostRefresh = true; },
        onRefreshStart: ({ showFeedback: fb }) => {
          _isRefreshing = true;
          if (refreshBtn && !refreshBtn.disabled) {
            const rawText = String(refreshBtn.textContent || '').trim();
            if (rawText && rawText !== syncZh && rawText !== syncEn) _homeRefreshBaseText = rawText;
          }
          if (fb && refreshBtn) { refreshBtn.disabled = true; refreshBtn.textContent = t(syncZh, syncEn); }
          if (fb && ptrInd) {
            const sp = ptrInd.querySelector ? ptrInd.querySelector('.ptr-spinner') : null;
            if (sp) sp.style.transform = '';
            ptrInd.classList.remove('pulling'); ptrInd.classList.add('refreshing');
            if (ptrTxt) ptrTxt.textContent = t('正在同步多链资产...', 'Syncing multi-chain balances...');
          }
        },
        onHeaderUpdate: () => renderHeaderAndHero(),
        onStakingUpdated: () => { if (st.activeTab === 'earn') renderEarnView(); },
        onAddressesRederived: ({ isRefreshing }) => {
          if ($('sheet-receive')?.classList?.contains('open') && typeof renderReceiveSheet === 'function') renderReceiveSheet();
          if ($('sheet-send')?.classList?.contains('open') && typeof renderSendSheet === 'function') renderSendSheet();
          if (st.activeTab === 'swap' && typeof renderSwapView === 'function') renderSwapView();
          if (isRefreshing) _pendingPostRefresh = true;
          else refreshAllBalancesAsync(false).catch(() => {});
        },
        onPricesUpdated: (res) => {
          st.liveTokens = res; st.pricesUpdatedAt = Date.now(); rebuildPriceIndex();
          if (typeof st.saveCachedLiveTokens === 'function') st.saveCachedLiveTokens(res);
        },
        setErc20: (w, chain, contract, value) => st.setWalletErc20Balance(w, chain, contract, value),
        reconcileChainBalance: (w, chain, value) => reconcileFetchedChainBalance(w, chain, value),
        onProgressiveRender: (w) => {
          st.syncWalletCompatBalances(w);
          if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
          renderActiveBalanceViews();
        },
        onSyncComplete: ({ wallet: w }) => { st.syncWalletCompatBalances(w); st.saveWallets(); renderAll(); },
        onSyncSummary: ({ showFeedback: fb, syncSummary }) => {
          if (syncSummary.failedChains.length > 0) console.warn('[balance-sync] chains failed:', syncSummary.failedChains.join(','));
          if (fb) showToast(syncSummary.anyTimedOut ? t('部分链仍在后台同步中...', 'Syncing remaining chains...') : t('多链资产已同步', 'Balances synced'));
        },
        onSyncError: ({ showFeedback: fb, error }) => {
          if (fb) showToast(toUserFriendlyError(error, '余额同步失败，请稍后重试', 'Sync failed, please try again'));
        },
        onRefreshFinally: ({ showFeedback: fb, hadPending }) => {
          _isRefreshing = false;
          const curBtn = $('btn-home-refresh') || refreshBtn;
          if (curBtn && (fb || curBtn.disabled || curBtn.textContent === syncZh || curBtn.textContent === syncEn)) {
            curBtn.disabled = false; curBtn.textContent = _homeRefreshBaseText || t('刷新', 'Refresh');
          }
          const viewWallet = $('view-wallet');
          if (ptrInd) ptrInd.classList.remove('pulling', 'refreshing');
          if (viewWallet) {
            viewWallet.classList.add('ptr-spring'); viewWallet.style.transform = 'translate3d(0, 0, 0)';
            setTimeout(() => { if (viewWallet.style.transform === 'translate3d(0, 0, 0)') { viewWallet.style.transform = ''; viewWallet.classList.remove('ptr-spring'); } }, 300).unref?.();
          }
          const sp = ptrInd && ptrInd.querySelector ? ptrInd.querySelector('.ptr-spinner') : null;
          if (sp) sp.style.transform = '';
          if (ptrTxt) ptrTxt.textContent = t('下拉刷新链上余额', 'Pull down to refresh');
          if (hadPending) _pendingPostRefresh = true;
          if (_pendingPostRefresh) { _pendingPostRefresh = false; refreshAllBalancesAsync(false).catch(() => {}); }
        }
      }
    });
  }

  function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') {
    const st = getState(), contracts = getContracts();
    return requireBridge('balanceSyncFlow', 'applyOptimisticChainSpend').runOptimisticChainSpendFlow({
      wallet, chainKey, transferAmount, feeAmount, txHash,
      pendingSpendStore: getPendingSpendStore(), balanceSync: requireBridge('balanceSync', 'applyOptimisticChainSpend'),
      ports: {
        syncCompat: (w) => { if (st && typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(w); },
        saveWallets: () => { if (st && typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced(); else if (st && typeof st.saveWallets === 'function') st.saveWallets(); },
        onViewUpdate: () => {
          renderWalletView(); if (st && st.activeTab === 'swap') renderSwapView();
          const ds = $('sheet-token-detail'); if (ds && ds.classList && ds.classList.contains('open')) renderTokenDetailSheet();
        },
        canApplyRecheck: (walletId) => typeof window !== 'undefined' && typeof document !== 'undefined' && st.activeWalletId === walletId,
        createRecheckFetcher: (w, ck) => {
          if (typeof window === 'undefined' || typeof document === 'undefined') return null;
          if (ck === 'prl' && w.address && contracts?.fetchPearlNativeBalance) return () => contracts.fetchPearlNativeBalance(w.address);
          if (ck === 'btc' && w.btcAddress && contracts?.fetchBitcoinNativeBalance) return () => contracts.fetchBitcoinNativeBalance(w.btcAddress);
          return null;
        }
      }
    });
  }

  function reconcileFetchedChainBalance(wallet, chainKey, liveBal) {
    const flow = loadBridge('balanceSyncFlow');
    if (flow) return flow.reconcileWalletChainBalance({ pendingSpendStore: getPendingSpendStore(), wallet, chainKey, liveBalance: liveBal });
    return (!wallet || !wallet.id) ? liveBal : getPendingSpendStore().reconcile({ walletId: wallet.id, chain: chainKey, liveBalance: liveBal }).balance;
  }

  function computePtrPullDistance(dy, maxPull = 68) {
    const flow = loadBridge('balanceSyncFlow');
    if (flow) return flow.computePtrPullDistance(dy, maxPull);
    const cleanDy = Number(dy);
    return (!Number.isFinite(cleanDy) || cleanDy <= 0) ? 0 : maxPull * (1 - Math.exp(-cleanDy / 72));
  }

  function initHomePullToRefresh() {
    if (_ptrInitialized || typeof document === 'undefined') return;
    const viewWallet = $('view-wallet'), ind = $('home-ptr-indicator'), txt = $('home-ptr-text');
    if (!viewWallet || !ind || typeof viewWallet.addEventListener !== 'function') return;
    _ptrInitialized = true;

    const spinner = ind.querySelector ? ind.querySelector('.ptr-spinner') : null;
    let startX = null, startY = null, pulling = false, latestDy = 0, ptrRafId = 0, pendingPullPx = 0;
    const MAX_PULL = 68, THRESHOLD = 46;
    const cancelPtrRaf = () => { if (ptrRafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(ptrRafId); ptrRafId = 0; };
    const getScrollTop = () => (typeof window !== 'undefined' && typeof window.scrollY === 'number' && window.scrollY > 0)
      ? window.scrollY : ((document.documentElement && document.documentElement.scrollTop) || viewWallet.scrollTop || 0);
    const setPullVisual = (pullPx, spring = false) => {
      viewWallet.classList[spring ? 'add' : 'remove']('ptr-spring');
      viewWallet.style.transform = pullPx > 0 ? `translate3d(0, ${pullPx.toFixed(1)}px, 0)` : (spring ? 'translate3d(0, 0, 0)' : '');
      if (spinner) spinner.style.transform = pullPx > 0 ? `rotate(${Math.round((pullPx / THRESHOLD) * 260)}deg)` : '';
    };
    const isSyncBusy = () => _isRefreshing;
    const applyPullFrame = () => {
      if (!pulling) return;
      ind.classList.add('pulling'); setPullVisual(pendingPullPx, false);
      if (txt) {
        txt.textContent = isSyncBusy() ? t('正在同步多链资产...', 'Syncing multi-chain balances...')
          : (pendingPullPx >= THRESHOLD ? t('释放立即刷新', 'Release to refresh') : t('下拉刷新链上余额', 'Pull down to refresh'));
      }
    };
    const resetPullState = () => { cancelPtrRaf(); startX = null; startY = null; pulling = false; latestDy = 0; pendingPullPx = 0; viewWallet.classList.remove('ptr-pulling'); };

    viewWallet.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1 || getScrollTop() > 2) return;
      resetPullState(); startX = e.touches[0].clientX; startY = e.touches[0].clientY; viewWallet.classList.remove('ptr-spring');
    }, { passive: true });
    viewWallet.addEventListener('touchmove', (e) => {
      if (startY === null || !e.touches || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - (startX ?? e.touches[0].clientX), dy = e.touches[0].clientY - startY, dist = Math.hypot(dx, dy);
      if (!pulling && dist > 8 && Math.abs(dx) > Math.abs(dy) * 1.5) { startY = null; startX = null; return; }
      if (dy <= 2 || (!pulling && getScrollTop() > 2)) {
        if (dy < -8 && !pulling) { startY = null; startX = null; }
        if (pulling) { cancelPtrRaf(); ind.classList.remove('pulling'); viewWallet.classList.remove('ptr-pulling'); setPullVisual(0, true); pulling = false; }
        return;
      }
      if (dist <= 6 && !pulling) return;
      pulling = true; latestDy = dy; viewWallet.classList.add('ptr-pulling');
      if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
      pendingPullPx = computePtrPullDistance(dy, MAX_PULL);
      if (typeof requestAnimationFrame === 'function') { if (!ptrRafId) ptrRafId = requestAnimationFrame(() => { ptrRafId = 0; applyPullFrame(); }); }
      else applyPullFrame();
    }, { passive: false });
    viewWallet.addEventListener('touchend', () => {
      if (startY === null) return;
      const pullPx = computePtrPullDistance(latestDy, MAX_PULL), triggered = pulling && pullPx >= THRESHOLD;
      resetPullState();
      if (triggered) { setPullVisual(42, true); refreshAllBalancesAsync(true); }
      else {
        ind.classList.remove('pulling'); setPullVisual(0, true);
        setTimeout(() => { if (!pulling && !isSyncBusy()) { viewWallet.style.transform = ''; viewWallet.classList.remove('ptr-spring'); } }, 300).unref?.();
      }
    }, { passive: true });
    viewWallet.addEventListener('touchcancel', () => { resetPullState(); ind.classList.remove('pulling'); setPullVisual(0, true); }, { passive: true });
  }
