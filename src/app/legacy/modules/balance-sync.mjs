// 原 src/parts/ui-controller/040-balance-sync.part.js（307 行）→ ESM 唯一实现。
// 编排/对账/陈旧守卫/价格索引在 src/domain/wallet/{balance-sync,balance-sync-flow,balances}.mjs；
// 扇出并发上限与单飞在 src/infra/balance-fanout.mjs。本模块只保留桥接、DOM 与视图回调。
// 红线：失败链保持 null（UI 显示 --，绝不写 0）；后台静默同步绝不锁死用户手动下拉刷新。
// 宿主依赖由旧分片薄桥首次调用时注入；模块求值即发布全局桥（BRIDGE_KEY 见文件末尾）。

let _host = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindBalanceSyncHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  resetBalanceSyncState();
  return _host;
}

function host() {
  if (!_host) throw new Error('BALANCE_SYNC_HOST_MISSING');
  return _host;
}

const dep = (name) => {
  const fn = host()[name];
  return typeof fn === 'function' ? fn : null;
};
const call = (name, ...args) => {
  const fn = dep(name);
  return fn ? fn(...args) : undefined;
};
const $ = (id) => host().$(id);
// 刷新在途标志与 061-token-detail-ui 共享：状态仍留在旧分片作用域，这里经宿主访问器读写。
const isRefreshInFlight = () => Boolean(call('isRefreshing'));
const setRefreshInFlight = (value) => call('setRefreshing', Boolean(value));

let _bridges = {};
let _bridgeWarned = new Set();
let _bridgeMissing = new Set();
let _balanceFanout = null;
let _pendingSpendStore = null;
let _syncState = null;
let _priceIndexCache = null;
let _homeRefreshBaseText = '';
let _pendingPostRefresh = false;
let _ptrInitialized = false;

/** 单测用：回到冷启动（薄桥不用，生产只绑一次）。 */
export function resetBalanceSyncState() {
  _bridges = {};
  _bridgeWarned = new Set();
  _bridgeMissing = new Set();
  _balanceFanout = null;
  _pendingSpendStore = null;
  _syncState = null;
  _priceIndexCache = null;
  _homeRefreshBaseText = '';
  _pendingPostRefresh = false;
  _ptrInitialized = false;
}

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

export function loadBridge(key) {
  const spec = BRIDGE_SPECS[key];
  if (_bridges[key]) return _bridges[key];
  if (spec.stickyMiss && _bridgeMissing.has(key)) return null;
  const exec = call('getExecution') || null;
  const req = host().safeRequire;
  const mod = (exec && exec[key]) || (typeof req === 'function' ? req(spec.path) : null) || null;
  if (mod) return (_bridges[key] = mod);
  if (spec.stickyMiss) _bridgeMissing.add(key);
  if (!_bridgeWarned.has(key)) { _bridgeWarned.add(key); console.warn(spec.warn); }
  return null;
}

export function requireBridge(key, feature) {
  const mod = loadBridge(key);
  if (mod) return mod;
  const spec = BRIDGE_SPECS[key];
  throw Object.assign(new Error(call('t', spec.zh, spec.en)), { code: spec.code, feature });
}

// 180-near-keys.part.js 仍直接调用 requireBalanceSyncDomain
export const requireBalanceSyncDomain = (feature) => requireBridge('balanceSync', feature);

export function getBalanceFanout() {
  if (_balanceFanout) return _balanceFanout;
  const infra = call('getInfra');
  const api = (infra && typeof infra.createBalanceFanout === 'function') ? infra : (typeof host().safeRequire === 'function' ? host().safeRequire('./infra/balance-fanout.mjs') : null);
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

export const getPendingSpendStore = () => _pendingSpendStore || (_pendingSpendStore = requireBridge('balanceSync', 'pendingSpendStore').createPendingSpendStore());
export const getSyncState = () => _syncState || (_syncState = requireBridge('balanceSyncFlow', 'syncState').createBalanceSyncState());

export function priceQueryParams() {
  const st = host().getState(), tokens = host().getTokens();
  return {
    liveTokens: st.liveTokens || [], coreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
    dynamicSolTokens: st.dynamicSolTokens || [], dexTokensByChain: (tokens && tokens.DEX_CHAIN_TOKENS) || {},
    pricesUpdatedAt: st.pricesUpdatedAt || 0, balanceAggregate: loadBridge('balanceAggregate')
  };
}

export function rebuildPriceIndex() {
  const flow = loadBridge('balanceSyncFlow');
  if (!flow) return new Map();
  return flow.rebuildPriceIndexCache(_priceIndexCache || (_priceIndexCache = flow.createPriceIndexCache()), priceQueryParams());
}

export function getSymbolPrice(symbol) {
  const flow = loadBridge('balanceSyncFlow');
  if (!flow) return null;
  return flow.resolveCachedSymbolPrice(_priceIndexCache || (_priceIndexCache = flow.createPriceIndexCache()), { symbol, ...priceQueryParams() });
}

export function getTokenUnitPrice(tok) {
  const flow = loadBridge('balanceSyncFlow'), tokens = host().getTokens();
  const findTokenByAssetId = tokens && typeof tokens.findTokenByAssetId === 'function' ? tokens.findTokenByAssetId : null;
  if (flow) return flow.resolveTokenUnitPrice({ token: tok, findTokenByAssetId, getSymbolPrice });
  if (!tok) return null;
  return typeof tok.price === 'number' && Number.isFinite(tok.price) && tok.price > 0 ? tok.price : getSymbolPrice(tok.symbol);
}

export const getSymbolIcon = (symbol) => loadBridge('balanceSyncFlow')?.resolveSymbolIconUrl({ symbol, iconMap: host().getTokens()?.TOKEN_ICON_MAP, liveTokens: host().getState().liveTokens }) || '';
export const getPoolIconUrl = (pool) => loadBridge('balanceSyncFlow')?.resolvePoolIconUrl({ pool, iconMap: host().getTokens()?.TOKEN_ICON_MAP, liveTokens: host().getState().liveTokens }) || '';
export const formatCompactTvlNum = (val) => loadBridge('balanceSyncFlow')?.formatCompactTvlNumber(val, host().getState().lang) ?? null;
export const formatPoolTvlDisplay = (pool) => loadBridge('balanceSyncFlow')?.formatPoolTvlDisplayText(pool, { lang: host().getState().lang, getSymbolPrice }) ?? ((pool && pool.tvlText) || '--');

export function ensureStakingMetricsFresh(maxAgeMs = 300_000) {
  const { pools, updatedAt, loading } = host().getState().staking;
  if (requireBridge('balanceSync', 'stakingMetricsTtl').shouldRefreshStakingMetrics({ pools, updatedAt, loading, maxAgeMs })) call('refreshStakingMetrics', false);
}

export function renderActiveBalanceViews() {
  const st = host().getState(), wallet = st.getActiveWallet();
  if (st.activeTab === 'wallet') { call('renderHeaderAndHero'); call('renderUnifiedAssetList'); }
  else if (st.activeTab === 'swap') {
    const ft = call('resolveSwapToken', st.swap.fromAssetId, 0), tt = call('resolveSwapToken', st.swap.toAssetId, 1);
    const formatBal = (v, d) => call('formatBal', v, d);
    if ($('swap-from-balance')) $('swap-from-balance').textContent = `${formatBal(call('getSwapTokenAvailableBalance', ft), 6)} ${ft ? ft.symbol : ''}`;
    if ($('swap-to-balance')) $('swap-to-balance').textContent = `${formatBal(call('getSwapTokenAvailableBalance', tt), 6)} ${tt ? tt.symbol : ''}`;
    if (ft && tt && wallet) call('renderSwapGasReserveRow', wallet, ft, tt);
    call('updateSwapUsdEstimates'); call('updateSwapPrimaryButtonState');
  }
  const ds = $('sheet-token-detail');
  if (ds && ds.classList && ds.classList.contains('open')) call('renderTokenDetailSheet');
}

export async function refreshAllBalancesAsync(showFeedback = false) {
  const st = host().getState(), intents = host().getIntents(), contracts = host().getContracts(), tokens = host().getTokens();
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
        setRefreshInFlight(true);
        if (refreshBtn && !refreshBtn.disabled) {
          const rawText = String(refreshBtn.textContent || '').trim();
          if (rawText && rawText !== syncZh && rawText !== syncEn) _homeRefreshBaseText = rawText;
        }
        if (fb && refreshBtn) { refreshBtn.disabled = true; refreshBtn.textContent = call('t', syncZh, syncEn); }
        if (fb && ptrInd) {
          const sp = ptrInd.querySelector ? ptrInd.querySelector('.ptr-spinner') : null;
          if (sp) sp.style.transform = '';
          ptrInd.classList.remove('pulling'); ptrInd.classList.add('refreshing');
          if (ptrTxt) ptrTxt.textContent = call('t', '正在同步多链资产...', 'Syncing multi-chain balances...');
        }
      },
      onHeaderUpdate: () => call('renderHeaderAndHero'),
      onStakingUpdated: () => { if (st.activeTab === 'earn') call('renderEarnView'); },
      onAddressesRederived: ({ isRefreshing }) => {
        if ($('sheet-receive')?.classList?.contains('open') && dep('renderReceiveSheet')) call('renderReceiveSheet');
        if ($('sheet-send')?.classList?.contains('open') && dep('renderSendSheet')) call('renderSendSheet');
        if (st.activeTab === 'swap' && dep('renderSwapView')) call('renderSwapView');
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
      onSyncComplete: ({ wallet: w }) => { st.syncWalletCompatBalances(w); st.saveWallets(); call('renderAll'); },
      onSyncSummary: ({ showFeedback: fb, syncSummary }) => {
        if (syncSummary.failedChains.length > 0) console.warn('[balance-sync] chains failed:', syncSummary.failedChains.join(','));
        if (fb) call('showToast', syncSummary.anyTimedOut ? call('t', '部分链仍在后台同步中...', 'Syncing remaining chains...') : call('t', '多链资产已同步', 'Balances synced'));
      },
      onSyncError: ({ showFeedback: fb, error }) => {
        if (fb) call('showToast', call('toUserFriendlyError', error, '余额同步失败，请稍后重试', 'Sync failed, please try again'));
      },
      onRefreshFinally: ({ showFeedback: fb, hadPending }) => {
        setRefreshInFlight(false);
        const curBtn = $('btn-home-refresh') || refreshBtn;
        if (curBtn && (fb || curBtn.disabled || curBtn.textContent === syncZh || curBtn.textContent === syncEn)) {
          curBtn.disabled = false; curBtn.textContent = _homeRefreshBaseText || call('t', '刷新', 'Refresh');
        }
        const viewWallet = $('view-wallet');
        if (ptrInd) ptrInd.classList.remove('pulling', 'refreshing');
        if (viewWallet) {
          viewWallet.classList.add('ptr-spring'); viewWallet.style.transform = 'translate3d(0, 0, 0)';
          setTimeout(() => { if (viewWallet.style.transform === 'translate3d(0, 0, 0)') { viewWallet.style.transform = ''; viewWallet.classList.remove('ptr-spring'); } }, 300).unref?.();
        }
        const sp = ptrInd && ptrInd.querySelector ? ptrInd.querySelector('.ptr-spinner') : null;
        if (sp) sp.style.transform = '';
        if (ptrTxt) ptrTxt.textContent = call('t', '下拉刷新链上余额', 'Pull down to refresh');
        if (hadPending) _pendingPostRefresh = true;
        if (_pendingPostRefresh) { _pendingPostRefresh = false; refreshAllBalancesAsync(false).catch(() => {}); }
      }
    }
  });
}

export function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') {
  const st = host().getState(), contracts = host().getContracts();
  return requireBridge('balanceSyncFlow', 'applyOptimisticChainSpend').runOptimisticChainSpendFlow({
    wallet, chainKey, transferAmount, feeAmount, txHash,
    pendingSpendStore: getPendingSpendStore(), balanceSync: requireBridge('balanceSync', 'applyOptimisticChainSpend'),
    ports: {
      syncCompat: (w) => { if (st && typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(w); },
      saveWallets: () => { if (st && typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced(); else if (st && typeof st.saveWallets === 'function') st.saveWallets(); },
      onViewUpdate: () => {
        call('renderWalletView'); if (st && st.activeTab === 'swap') call('renderSwapView');
        const ds = $('sheet-token-detail'); if (ds && ds.classList && ds.classList.contains('open')) call('renderTokenDetailSheet');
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

export function reconcileFetchedChainBalance(wallet, chainKey, liveBal) {
  const flow = loadBridge('balanceSyncFlow');
  if (flow) return flow.reconcileWalletChainBalance({ pendingSpendStore: getPendingSpendStore(), wallet, chainKey, liveBalance: liveBal });
  return (!wallet || !wallet.id) ? liveBal : getPendingSpendStore().reconcile({ walletId: wallet.id, chain: chainKey, liveBalance: liveBal }).balance;
}

export function computePtrPullDistance(dy, maxPull = 68) {
  const flow = loadBridge('balanceSyncFlow');
  if (flow) return flow.computePtrPullDistance(dy, maxPull);
  const cleanDy = Number(dy);
  return (!Number.isFinite(cleanDy) || cleanDy <= 0) ? 0 : maxPull * (1 - Math.exp(-cleanDy / 72));
}

export function initHomePullToRefresh() {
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
  const isSyncBusy = () => isRefreshInFlight();
  const applyPullFrame = () => {
    if (!pulling) return;
    ind.classList.add('pulling'); setPullVisual(pendingPullPx, false);
    if (txt) {
      txt.textContent = isSyncBusy() ? call('t', '正在同步多链资产...', 'Syncing multi-chain balances...')
        : (pendingPullPx >= THRESHOLD ? call('t', '释放立即刷新', 'Release to refresh') : call('t', '下拉刷新链上余额', 'Pull down to refresh'));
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

export const BALANCE_SYNC_API = {
  bindBalanceSyncHost, resetBalanceSyncState, loadBridge, requireBridge, requireBalanceSyncDomain,
  getBalanceFanout, getPendingSpendStore, getSyncState, priceQueryParams, rebuildPriceIndex,
  getSymbolPrice, getTokenUnitPrice, getSymbolIcon, getPoolIconUrl, formatCompactTvlNum, formatPoolTvlDisplay,
  ensureStakingMetricsFresh, renderActiveBalanceViews, refreshAllBalancesAsync, applyOptimisticChainSpend,
  reconcileFetchedChainBalance, computePtrPullDistance, initHomePullToRefresh
};

const BRIDGE_KEY = 'Near' + 'CABalanceSync';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = BALANCE_SYNC_API;
}
