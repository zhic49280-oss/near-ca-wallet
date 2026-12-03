// Domain 层 · 多链余额刷新编排、乐观扣款对账、陈旧请求守卫与组合快照整形（零 DOM / 零网络 / 不 import UI、Chains、Infra）。
import * as defaultBalanceSync from './balance-sync.mjs';
import * as defaultBalanceAggregate from './balances.mjs';

export const DEFAULT_EVM_CHAIN_KEYS = Object.freeze([
  'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'
]);
export const CHAIN_FETCH_TIMEOUT_MS = 3000;
export const PRICE_FETCH_TIMEOUT_MS = 2200;
export const STAKING_METRICS_MAX_AGE_MS = 300_000;
export const OPTIMISTIC_RECHECK_DELAYS_MS = Object.freeze([4000, 16000]);

/** 创建余额刷新运行时状态（供薄壳层持有，Domain 纯逻辑推进）。 */
export function createBalanceSyncState() {
  return {
    isRefreshing: false,
    feedbackRefreshing: false,
    refreshGen: 0,
    refreshingWalletId: null,
    lastStakingPositionsSyncAt: 0,
    nearDiscoverCooldown: new Map(),
    pendingPostRefresh: false
  };
}

/** 创建符号价格缓存（避免每次查价重复遍历代币表）。 */
export function createPriceIndexCache() {
  return { map: new Map(), liveRef: null, liveLen: -1, solLen: -1, updatedAt: -1 };
}

export function rebuildPriceIndexCache(cache, {
  liveTokens = [],
  coreTokens = [],
  dynamicSolTokens = [],
  dexTokensByChain = {},
  pricesUpdatedAt = 0,
  balanceAggregate = defaultBalanceAggregate
} = {}) {
  const target = cache || createPriceIndexCache();
  const dexLists = dexTokensByChain && typeof dexTokensByChain === 'object' ? Object.values(dexTokensByChain) : [];
  const nextLive = Array.isArray(liveTokens) ? liveTokens : [];
  const nextSol = Array.isArray(dynamicSolTokens) ? dynamicSolTokens : [];
  target.map = balanceAggregate && typeof balanceAggregate.buildPriceIndexMap === 'function'
    ? balanceAggregate.buildPriceIndexMap({
      tokenLists: [nextLive, Array.isArray(coreTokens) ? coreTokens : [], nextSol, ...dexLists]
    })
    : new Map();
  target.liveRef = Array.isArray(liveTokens) ? liveTokens : null;
  target.liveLen = nextLive.length;
  target.solLen = nextSol.length;
  target.updatedAt = Number(pricesUpdatedAt || 0);
  return target.map;
}

export function resolveCachedSymbolPrice(cache, params = {}) {
  const { symbol, liveTokens = [], dynamicSolTokens = [], pricesUpdatedAt = 0, balanceAggregate = defaultBalanceAggregate } = params;
  const target = cache || createPriceIndexCache();
  const curLiveLen = Array.isArray(liveTokens) ? liveTokens.length : 0;
  const curSolLen = Array.isArray(dynamicSolTokens) ? dynamicSolTokens.length : 0;
  const curUpdatedAt = Number(pricesUpdatedAt || 0);
  const liveRef = Array.isArray(liveTokens) ? liveTokens : null;
  if (liveRef !== target.liveRef || curLiveLen !== target.liveLen || curSolLen !== target.solLen || curUpdatedAt !== target.updatedAt) {
    rebuildPriceIndexCache(target, params);
  }
  return balanceAggregate && typeof balanceAggregate.resolveSymbolPrice === 'function'
    ? balanceAggregate.resolveSymbolPrice({ index: target.map, symbol })
    : null;
}

export function resolveTokenUnitPrice({ token = null, findTokenByAssetId = null, getSymbolPrice = null } = {}) {
  if (!token) return null;
  if (typeof token.price === 'number' && Number.isFinite(token.price) && token.price > 0) return token.price;
  if (typeof findTokenByAssetId === 'function' && token.assetId) {
    const fresh = findTokenByAssetId(token.assetId, token.blockchain || '');
    if (fresh && typeof fresh.price === 'number' && Number.isFinite(fresh.price) && fresh.price > 0) return fresh.price;
  }
  return typeof getSymbolPrice === 'function' ? getSymbolPrice(token.symbol) : null;
}

export function resolveSymbolIconUrl({ symbol = '', iconMap = {}, liveTokens = [] } = {}) {
  const symUpper = String(symbol || '').trim().replace(/^\$/, '').toUpperCase();
  if (!symUpper) return '';
  if (iconMap && typeof iconMap === 'object' && iconMap[symUpper]) return iconMap[symUpper];
  const liveHit = Array.isArray(liveTokens)
    ? liveTokens.find((item) => item && String(item.symbol || '').trim().toUpperCase() === symUpper && item.logoURI)
    : null;
  return (liveHit && liveHit.logoURI) || '';
}

export function resolvePoolIconUrl({ pool = null, iconMap = {}, liveTokens = [] } = {}) {
  if (!pool) return '';
  return pool.icon || resolveSymbolIconUrl({ symbol: pool.outSymbol, iconMap, liveTokens }) || resolveSymbolIconUrl({ symbol: pool.inSymbol, iconMap, liveTokens }) || '';
}

export function formatCompactTvlNumber(val, lang = 'zh') {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (String(lang || '').toLowerCase().startsWith('en')) {
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return Math.round(n).toLocaleString('en-US');
  }
  if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString('en-US')}万`;
  return Math.round(n).toLocaleString('en-US');
}

export function formatPoolTvlDisplayText(pool, { lang = 'zh', getSymbolPrice = null } = {}) {
  if (!pool) return '--';
  if (typeof pool.tvlTokenAmount === 'number' && Number.isFinite(pool.tvlTokenAmount) && pool.tvlTokenAmount > 0) {
    let usdVal = (typeof pool.tvlUsd === 'number' && Number.isFinite(pool.tvlUsd) && pool.tvlUsd > 0) ? pool.tvlUsd : null;
    if (usdVal === null) {
      const symU = String(pool.inSymbol || '').toUpperCase();
      const px = (symU === 'USDC' || symU === 'USDT' || symU === 'USDE') ? 1.0 : (typeof getSymbolPrice === 'function' ? getSymbolPrice(pool.inSymbol) : null);
      if (typeof px === 'number' && Number.isFinite(px) && px > 0) usdVal = pool.tvlTokenAmount * px;
    }
    const cTok = formatCompactTvlNumber(pool.tvlTokenAmount, lang);
    if (cTok) {
      const cUsd = usdVal !== null ? formatCompactTvlNumber(usdVal, lang) : null;
      return cUsd ? `${cTok} ${pool.inSymbol} ($${cUsd})` : `${cTok} ${pool.inSymbol}`;
    }
  }
  return pool.tvlText || '--';
}

export function computePtrPullDistance(dy, maxPull = 68) {
  const cleanDy = Number(dy);
  return (!Number.isFinite(cleanDy) || cleanDy <= 0) ? 0 : maxPull * (1 - Math.exp(-cleanDy / 72));
}

function defaultSettle(promise) {
  return Promise.resolve(promise).then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
}

/** 根据计划目标分派到对应链余额抓取端口（失败保持 reject，由 fanout.settle 整形）。 */
export function fetchChainBalanceTarget({ target, wallet, nearAccountId, intents = {}, contracts = {} } = {}) {
  switch (target && target.kind) {
    case 'nearNative': return intents.fetchNearNativeBalance(nearAccountId);
    case 'nearNep141': return intents.fetchNearNep141Balances(nearAccountId);
    case 'solana': return contracts.fetchSolanaNativeAndSplBalances(wallet.solAddress, target.mints || []);
    case 'prl': return contracts.fetchPearlNativeBalance(wallet.address);
    case 'btc': return contracts.fetchBitcoinNativeBalance(wallet.btcAddress);
    case 'evm': {
      const qList = target.queries || [];
      return typeof contracts.fetchEvmChainBalancesBatch === 'function'
        ? contracts.fetchEvmChainBalancesBatch(target.chain, wallet.evmAddress, qList)
        : contracts.fetchEvmNativeAndErc20Balance(target.chain, wallet.evmAddress, qList[0]?.contract || null, qList[0]?.decimals || 18);
    }
    default:
      return Promise.reject(Object.assign(new Error(`unsupported balance target: ${target && target.kind}`), { code: 'INVALID_TARGET' }));
  }
}

function dispatchStakingPositionFetches({ wallet, nearAccountId, contracts, isStaleRefresh, saveWalletsDebounced, onStakingUpdated }) {
  if (!contracts) return;
  const applyPositions = (field, list) => {
    if (isStaleRefresh() || !Array.isArray(list)) return;
    wallet[field] = list;
    if (typeof saveWalletsDebounced === 'function') saveWalletsDebounced();
    if (typeof onStakingUpdated === 'function') onStakingUpdated();
  };
  if (nearAccountId && typeof contracts.fetchNearAccountStakingPositionsAsync === 'function') {
    Promise.resolve().then(() => contracts.fetchNearAccountStakingPositionsAsync(nearAccountId)).then((list) => applyPositions('nearStakingPositions', list)).catch(() => {});
  }
  if (wallet.solAddress && typeof contracts.fetchSolanaAccountStakingPositionsAsync === 'function') {
    Promise.resolve().then(() => contracts.fetchSolanaAccountStakingPositionsAsync(wallet.solAddress)).then((list) => applyPositions('solStakingPositions', list)).catch(() => {});
  }
  if (wallet.evmAddress && typeof contracts.fetchEvmAccountStakingPositionsAsync === 'function') {
    Promise.resolve().then(() => contracts.fetchEvmAccountStakingPositionsAsync(wallet)).then((list) => applyPositions('evmStakingPositions', list)).catch(() => {});
  }
}

/**
 * 多链余额刷新全流程编排：
 * - 并发闸门（后台静默同步绝不阻塞用户下拉/手动刷新）
 * - 代际与钱包切换陈旧请求守卫（stale-request guard）
 * - .near 命名账户非阻塞发现与重新派生自愈
 * - 质押仓位 TTL 同步 + 实时价格软超时 + 扇出受控多链抓取 + 乐观扣款对账
 * - 失败链绝不写入 0（保持 null / --）
 */
export async function runBalanceRefreshFlow({ state, showFeedback = false, ports = {} } = {}) {
  const syncState = state || createBalanceSyncState();
  const syncDomain = ports.balanceSync || defaultBalanceSync;
  const aggDomain = ports.balanceAggregate || defaultBalanceAggregate;
  const now = typeof ports.now === 'function' ? ports.now : () => Date.now();
  const callPort = (name, ...args) => (typeof ports[name] === 'function' ? ports[name](...args) : undefined);
  const wallet = callPort('getActiveWallet') || null;
  if (!wallet) return { ok: false, skipped: true, reason: 'NO_WALLET' };

  const isDifferentWallet = Boolean(syncState.refreshingWalletId && syncState.refreshingWalletId !== wallet.id);
  const gate = syncDomain.shouldSkipConcurrentRefresh({
    isRefreshing: syncState.isRefreshing, isDifferentWallet, showFeedback: Boolean(showFeedback), feedbackRefreshing: syncState.feedbackRefreshing
  });
  if (gate.skip) {
    if (gate.queueAfter) { syncState.pendingPostRefresh = true; callPort('onQueuePostRefresh'); }
    return { ok: true, skipped: true, queueAfter: Boolean(gate.queueAfter) };
  }

  syncState.isRefreshing = true;
  syncState.refreshingWalletId = wallet.id;
  if (showFeedback) syncState.feedbackRefreshing = true;
  const gen = ++syncState.refreshGen;
  const targetWalletId = wallet.id;
  const getActiveId = typeof ports.getActiveWalletId === 'function' ? ports.getActiveWalletId : () => wallet.id;
  const isStaleRefresh = () => gen !== syncState.refreshGen || getActiveId() !== targetWalletId;

  // 同步阶段立即通知 UI 禁用刷新按钮与展示 PTR 态（不能放到 await 之后）
  callPort('onRefreshStart', { showFeedback: Boolean(showFeedback), wallet });

  let progRenderTimer = null;
  const clearProgTimer = () => { if (progRenderTimer) { clearTimeout(progRenderTimer); progRenderTimer = null; } };
  const scheduleProgressiveRender = () => {
    if (isStaleRefresh() || progRenderTimer || typeof setTimeout !== 'function') return;
    progRenderTimer = setTimeout(() => {
      progRenderTimer = null;
      if (!isStaleRefresh()) callPort('onProgressiveRender', wallet);
    }, Number(ports.progressiveRenderMs) || 250);
  };

  try {
    const intents = ports.intents || {};
    const contracts = ports.contracts || {};
    const ensureKeys = typeof ports.ensureSigningKeys === 'function'
      ? () => ports.ensureSigningKeys(wallet)
      : () => (typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : Promise.resolve());

    const hasExistingAddresses = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.solAddress && wallet.evmAddress);
    if (hasExistingAddresses) Promise.resolve(ensureKeys()).catch(() => {});
    else {
      await Promise.resolve(ensureKeys()).catch(() => {});
      if (isStaleRefresh()) return { ok: true, stale: true };
    }

    const nearAccountId = wallet.nearNamedAccount || wallet.nearAddress;
    const initialSolAddr = String(wallet.solAddress || '');
    const initialEvmAddr = String(wallet.evmAddress || '');

    // 非阻塞发现 .near 命名账户（失败/空值进冷却，绝不永久锁死）
    let discoveredNamedAccount = null;
    const nearCheckKey = String(wallet.id || wallet.nearPublicKey || '');
    const canDiscover = typeof contracts.discoverNearAccountsByPublicKeyAsync === 'function';
    if (canDiscover && syncDomain.shouldDiscoverNearAccount({
      namedAccount: wallet.nearNamedAccount, publicKey: wallet.nearPublicKey, now: now(), lastCheckedAt: syncState.nearDiscoverCooldown.get(nearCheckKey) || 0
    })) {
      syncState.nearDiscoverCooldown.set(nearCheckKey, now());
      contracts.discoverNearAccountsByPublicKeyAsync(wallet.nearPublicKey).then((discovered) => {
        if (!Array.isArray(discovered) || discovered.length === 0) { syncState.nearDiscoverCooldown.set(nearCheckKey, now()); return; }
        syncState.nearDiscoverCooldown.delete(nearCheckKey);
        if (isStaleRefresh()) return;
        discoveredNamedAccount = discovered[0];
        wallet.nearNamedAccount = discovered[0];
        wallet.discoveredNearAccounts = discovered;
        wallet._nearAccountChecked = true;
        Promise.resolve(ensureKeys()).then(() => {
          if (!isStaleRefresh() && (String(wallet.solAddress || '') !== initialSolAddr || String(wallet.evmAddress || '') !== initialEvmAddr)) {
            if (syncState.isRefreshing) { syncState.pendingPostRefresh = true; callPort('onQueuePostRefresh'); }
            callPort('onAddressesRederived', { isRefreshing: syncState.isRefreshing });
          }
        }).catch(() => {});
        callPort('saveWalletsDebounced');
        callPort('onHeaderUpdate');
        if (typeof intents.fetchNearNativeBalance === 'function') {
          intents.fetchNearNativeBalance(wallet.nearNamedAccount).then((v) => {
            if (!isStaleRefresh() && typeof v === 'number' && Number.isFinite(v)) {
              if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
              wallet.nativeBalances.near = v;
              scheduleProgressiveRender();
            }
          }).catch(() => {});
        }
        if (typeof intents.fetchNearNep141Balances === 'function') {
          intents.fetchNearNep141Balances(wallet.nearNamedAccount).then((map) => {
            if (!isStaleRefresh() && map && typeof map === 'object') { wallet.nearNep141Balances = { ...map }; scheduleProgressiveRender(); }
          }).catch(() => {});
        }
        if (typeof contracts.fetchNearAccountStakingPositionsAsync === 'function') {
          contracts.fetchNearAccountStakingPositionsAsync(wallet.nearNamedAccount).then((list) => {
            if (!isStaleRefresh() && Array.isArray(list)) { wallet.nearStakingPositions = list; callPort('saveWalletsDebounced'); callPort('onStakingUpdated'); }
          }).catch(() => {});
        }
      }).catch(() => { syncState.nearDiscoverCooldown.set(nearCheckKey, now()); });
    }

    const evmChainKeys = Array.isArray(ports.evmChainKeys) && ports.evmChainKeys.length > 0 ? ports.evmChainKeys : DEFAULT_EVM_CHAIN_KEYS;
    const dexTokensByChain = ports.dexTokensByChain && typeof ports.dexTokensByChain === 'object' ? ports.dexTokensByChain : {};
    const solMints = aggDomain.buildSolanaSplMints({ tokens: Array.isArray(dexTokensByChain.sol) ? dexTokensByChain.sol : [] });
    const evmBatchQueriesByChain = aggDomain.buildEvmChainTokenQueries({ chainKeys: evmChainKeys, dexTokensByChain });

    const activeTab = callPort('getActiveTab') || '';
    if (syncDomain.shouldSyncStakingPositions({ now: now(), lastSyncAt: syncState.lastStakingPositionsSyncAt, activeTab, showFeedback: Boolean(showFeedback) })) {
      syncState.lastStakingPositionsSyncAt = now();
      dispatchStakingPositionFetches({
        wallet, nearAccountId, contracts, isStaleRefresh,
        saveWalletsDebounced: ports.saveWalletsDebounced, onStakingUpdated: ports.onStakingUpdated
      });
    }

    const chainTimeoutMs = Number(ports.chainTimeoutMs) || CHAIN_FETCH_TIMEOUT_MS;
    const priceTimeoutMs = Number(ports.priceTimeoutMs) || PRICE_FETCH_TIMEOUT_MS;
    const softCap = (promise, ms, extra = {}) => syncDomain.softCapPromise(promise, ms, { enabled: Boolean(showFeedback), ...extra });

    const targets = aggDomain.planChainSyncTargets({
      nearAccountId, solAddress: wallet.solAddress, evmAddress: wallet.evmAddress, prlAddress: wallet.address, btcAddress: wallet.btcAddress,
      evmChainKeys, evmQueriesByChain: evmBatchQueriesByChain, solMints,
      canFetch: {
        nearNative: typeof intents.fetchNearNativeBalance === 'function',
        nearNep141: typeof intents.fetchNearNep141Balances === 'function',
        prl: typeof contracts.fetchPearlNativeBalance === 'function',
        btc: typeof contracts.fetchBitcoinNativeBalance === 'function'
      }
    });

    const isTargetAddressCurrent = (target) => {
      if (target.kind === 'evm') return String(wallet.evmAddress || '') === initialEvmAddr;
      if (target.kind === 'solana') return String(wallet.solAddress || '') === initialSolAddr;
      return true;
    };
    const nearDiscoveryGatePassed = () => !discoveredNamedAccount || nearAccountId === discoveredNamedAccount;

    const pricesPromise = typeof intents.fetchLiveDefuseTokenPrices === 'function'
      ? softCap(
        intents.fetchLiveDefuseTokenPrices({
          useCache: !showFeedback,
          onFastUpdate: (partialRes) => {
            if (!isStaleRefresh() && Array.isArray(partialRes) && partialRes.length > 0) {
              callPort('onPricesUpdated', partialRes);
              scheduleProgressiveRender();
            }
          }
        }).then((res) => {
          if (!isStaleRefresh() && Array.isArray(res)) { callPort('onPricesUpdated', res); scheduleProgressiveRender(); }
          return res;
        }).catch(() => null),
        priceTimeoutMs
      )
      : Promise.resolve(null);

    const fanout = ports.fanout || {
      settle: defaultSettle,
      run: (list, worker) => Promise.all((Array.isArray(list) ? list : []).map((t, i) => worker(t, i)))
    };
    const settle = typeof fanout.settle === 'function' ? fanout.settle : defaultSettle;
    const fetchTarget = typeof ports.fetchTarget === 'function'
      ? ports.fetchTarget
      : (target) => fetchChainBalanceTarget({ target, wallet, nearAccountId, intents, contracts });

    const normalizedResults = await fanout.run(targets, async (target) => {
      const settled = await softCap(settle(fetchTarget(target)), chainTimeoutMs, {
        timeoutValue: { ok: false, error: { code: 'TIMEOUT', message: 'balance fetch timed out' } }
      });
      const normalized = aggDomain.normalizeChainFetchResult({ target, result: settled });
      const nearChainsAllowed = target.chain !== 'near' || nearDiscoveryGatePassed();
      if (!isStaleRefresh() && nearChainsAllowed && isTargetAddressCurrent(target)) {
        const applied = aggDomain.applyChainBalanceResults({
          wallet, results: [normalized],
          setErc20: (chain, contract, value) => callPort('setErc20', wallet, chain, contract, value),
          reconcileChainBalance: (chain, value) => (typeof ports.reconcileChainBalance === 'function' ? ports.reconcileChainBalance(wallet, chain, value) : value)
        });
        if (applied.appliedChains.length > 0) scheduleProgressiveRender();
      }
      return normalized;
    });

    const pricesRes = await pricesPromise;
    clearProgTimer();
    if (isStaleRefresh()) return { ok: true, stale: true };

    if (Array.isArray(pricesRes)) callPort('onPricesUpdated', pricesRes);
    callPort('onSyncComplete', { wallet, normalizedResults });

    const syncSummary = syncDomain.summarizeChainSync({ chains: aggDomain.buildChainSyncEntries({ results: normalizedResults }) });
    callPort('onSyncSummary', { showFeedback: Boolean(showFeedback), syncSummary });
    return { ok: true, stale: false, syncSummary, results: normalizedResults };
  } catch (error) {
    clearProgTimer();
    callPort('onSyncError', { showFeedback: Boolean(showFeedback), error });
    return { ok: false, error };
  } finally {
    clearProgTimer();
    if (gen === syncState.refreshGen) {
      syncState.isRefreshing = false;
      syncState.feedbackRefreshing = false;
      syncState.refreshingWalletId = null;
      const hadPending = Boolean(syncState.pendingPostRefresh);
      syncState.pendingPostRefresh = false;
      callPort('onRefreshFinally', { showFeedback: Boolean(showFeedback), hadPending });
    }
  }
}

export function reconcileWalletChainBalance({ pendingSpendStore, wallet, chainKey, liveBalance } = {}) {
  if (!wallet || !wallet.id || !pendingSpendStore) return liveBalance;
  return pendingSpendStore.reconcile({ walletId: wallet.id, chain: chainKey, liveBalance }).balance;
}

/** 乐观扣款与对账回查编排：立即扣减本地余额并记录待确认支出，按需调度后台复核。 */
export function runOptimisticChainSpendFlow({
  wallet, chainKey, transferAmount, feeAmount = 0, txHash = '',
  pendingSpendStore, balanceSync = defaultBalanceSync, ports = {}
} = {}) {
  if (!wallet || !wallet.id || !chainKey) return null;
  const ck = String(chainKey).toLowerCase();
  if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
  const optimistic = balanceSync.computeOptimisticBalance({
    prevBalance: wallet.nativeBalances[ck], transferAmount, feeAmount
  });
  if (!optimistic) return null;
  const { prevBal, spentTotal, nextBal } = optimistic;
  wallet.nativeBalances[ck] = nextBal;
  if (typeof ports.syncCompat === 'function') ports.syncCompat(wallet);
  if (pendingSpendStore && typeof pendingSpendStore.record === 'function') {
    pendingSpendStore.record({ walletId: wallet.id, chain: ck, txHash, prevBal, spentTotal });
  }
  if (typeof ports.saveWallets === 'function') ports.saveWallets();
  if (typeof ports.onViewUpdate === 'function') ports.onViewUpdate();

  const fetcher = typeof ports.createRecheckFetcher === 'function' ? ports.createRecheckFetcher(wallet, ck) : null;
  if (typeof fetcher === 'function') {
    const delays = Array.isArray(ports.recheckDelaysMs) ? ports.recheckDelaysMs : OPTIMISTIC_RECHECK_DELAYS_MS;
    for (const delayMs of delays) {
      const tm = setTimeout(async () => {
        if (typeof ports.canApplyRecheck === 'function' && !ports.canApplyRecheck(wallet.id)) return;
        const res = await fetcher().catch(() => null);
        const liveBal = res && typeof res.formatted === 'number' ? res.formatted : null;
        if (liveBal !== null && Number.isFinite(liveBal)) {
          wallet.nativeBalances[ck] = reconcileWalletChainBalance({
            pendingSpendStore, wallet, chainKey: ck, liveBalance: liveBal
          });
          if (typeof ports.syncCompat === 'function') ports.syncCompat(wallet);
          if (typeof ports.onViewUpdate === 'function') ports.onViewUpdate();
        }
      }, delayMs);
      if (tm && typeof tm.unref === 'function') tm.unref();
    }
  }
  return { prevBal, spentTotal, nextBal };
}

/**
 * 价格 / 图标 / TVL 展示外观（迁移自 legacy/modules/balance-sync.mjs 的薄包装）。
 * 状态与代币表由调用方注入（Domain 不 import UI / State），价格索引缓存对象由本工厂持有；
 * 与旧实现同口径：缺价返回 null（UI 显示 --），绝不写 0 冒充行情。
 */
export function createBalanceSyncPriceFacade({ getState = () => ({}), getTokens = () => ({}) } = {}) {
  const cache = createPriceIndexCache();
  const state = () => getState() || {};
  const tokens = () => getTokens() || {};
  const queryParams = () => ({
    liveTokens: state().liveTokens || [],
    coreTokens: tokens().UNIFIED_CORE_TOKENS || [],
    dynamicSolTokens: state().dynamicSolTokens || [],
    dexTokensByChain: tokens().DEX_CHAIN_TOKENS || {},
    pricesUpdatedAt: state().pricesUpdatedAt || 0,
    balanceAggregate: defaultBalanceAggregate
  });
  const symbolPrice = (symbol) => resolveCachedSymbolPrice(cache, { symbol, ...queryParams() });
  const findTokenByAssetId = (assetId, chain) => {
    const table = tokens();
    return typeof table.findTokenByAssetId === 'function' ? table.findTokenByAssetId(assetId, chain) : null;
  };
  return {
    reset() {
      cache.map = new Map();
      cache.liveRef = null;
      cache.liveLen = -1;
      cache.solLen = -1;
      cache.updatedAt = -1;
    },
    priceQueryParams: queryParams,
    rebuildPriceIndex: () => rebuildPriceIndexCache(cache, queryParams()),
    getSymbolPrice: symbolPrice,
    getTokenUnitPrice: (tok) => resolveTokenUnitPrice({ token: tok, findTokenByAssetId, getSymbolPrice: symbolPrice }),
    getSymbolIcon: (symbol) => resolveSymbolIconUrl({ symbol, iconMap: tokens().TOKEN_ICON_MAP, liveTokens: state().liveTokens }),
    getPoolIconUrl: (pool) => resolvePoolIconUrl({ pool, iconMap: tokens().TOKEN_ICON_MAP, liveTokens: state().liveTokens }),
    formatCompactTvlNum: (val) => formatCompactTvlNumber(val, state().lang),
    formatPoolTvlDisplay: (pool) => formatPoolTvlDisplayText(pool, { lang: state().lang, getSymbolPrice: symbolPrice })
  };
}
