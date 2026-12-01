  // ==================== Multi-Chain Balance & Price Sync ====================
  // 这一片只剩「请求编排 + DOM + renderAll」：
  // - 纯判定（并发闸门、质押/发现 TTL、乐观扣款对账、软超时、失败降级）→ src/domain/wallet/balance-sync.mjs；
  // - 聚合/去重/整形/写回/价格索引 → src/domain/wallet/balances.mjs；
  // - 扇出并发上限与单飞 → src/infra/balance-fanout.mjs（内部复用 rpc-pool）。
  // 失败链一律 `isLive=false` + 金额 `null`（UI 显示 `--`，绝不写 0）；缺桥时 console.warn 一次并明确失败。

  let _balanceSyncDomain = null;
  let _balanceSyncWarned = false;
  function requireBalanceSyncDomain(feature) {
    if (!_balanceSyncDomain) {
      _balanceSyncDomain = (globalThis.NearCAExecution && globalThis.NearCAExecution.balanceSync) || safeRequire('./domain/wallet/balance-sync.mjs') || null;
      if (!_balanceSyncDomain && !_balanceSyncWarned) {
        _balanceSyncWarned = true;
        console.warn('[legacy] balance-sync domain bridge unavailable (NearCAExecution.balanceSync / src/domain/wallet/balance-sync.mjs); balance sync will fail explicitly');
      }
    }
    if (_balanceSyncDomain) return _balanceSyncDomain;
    const err = new Error(t('余额同步模块不可用，请更新应用后重试', 'Balance sync module unavailable; please update the app'));
    err.code = 'BALANCE_SYNC_DOMAIN_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  let _pendingSpendStore = null;
  function getPendingSpendStore() {
    if (!_pendingSpendStore) _pendingSpendStore = requireBalanceSyncDomain('pendingSpendStore').createPendingSpendStore();
    return _pendingSpendStore;
  }

  // 多链余额聚合（查询列去重 / 结果整形 / 幂等写回 / 价格索引）的唯一实现在
  // src/domain/wallet/balances.mjs。缺桥时价格类读取降级为 null（UI 显示 `--`，绝不编造），
  // 余额写回路径调用 requireBalanceAggregate 显式失败。
  let _balanceAggregateDomain = null;
  let _balanceAggregateWarned = false;
  let _balanceAggregateMissing = false;
  function loadBalanceAggregate(feature) {
    if (!_balanceAggregateDomain && !_balanceAggregateMissing) {
      _balanceAggregateDomain = (globalThis.NearCAExecution && globalThis.NearCAExecution.balanceAggregate) || safeRequire('./domain/wallet/balances.mjs') || null;
      if (!_balanceAggregateDomain) {
        _balanceAggregateMissing = true;
        if (!_balanceAggregateWarned) {
          _balanceAggregateWarned = true;
          console.warn('[legacy] balance aggregate domain bridge unavailable (NearCAExecution.balanceAggregate / src/domain/wallet/balances.mjs); balances will fail explicitly and prices degrade to --');
        }
      }
    }
    return _balanceAggregateDomain;
  }
  function requireBalanceAggregate(feature) {
    const domain = loadBalanceAggregate(feature);
    if (domain) return domain;
    const err = new Error(t('余额聚合模块不可用，请更新应用后重试', 'Balance aggregation module unavailable; please update the app'));
    err.code = 'BALANCE_AGGREGATE_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  // 扇出编排（并发上限 + 单飞）的唯一实现在 src/infra/balance-fanout.mjs。
  // 缺桥时显式回退到旧的 Promise.all 全并发，并只告警一次。
  const CHAIN_FETCH_TIMEOUT_MS = 3000;
  let _balanceFanout = null;
  let _balanceFanoutWarned = false;
  function getBalanceFanout() {
    if (_balanceFanout) return _balanceFanout;
    const infra = getInfra();
    const api = (infra && typeof infra.createBalanceFanout === 'function') ? infra : safeRequire('./infra/balance-fanout.mjs');
    const settle = (promise) => Promise.resolve(promise).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error })
    );
    if (api && typeof api.createBalanceFanout === 'function') {
      _balanceFanout = api.createBalanceFanout({});
      _balanceFanout.settle = typeof api.settleFetch === 'function' ? api.settleFetch : settle;
    } else {
      if (!_balanceFanoutWarned) {
        _balanceFanoutWarned = true;
        console.warn('[legacy] infra balance-fanout unavailable (NearCAInfra.createBalanceFanout / src/infra/balance-fanout.mjs); falling back to unbounded Promise.all');
      }
      _balanceFanout = {
        settle,
        run: (targets, worker) => Promise.all((Array.isArray(targets) ? targets : []).map((target, index) => worker(target, index))),
        clear: () => {}
      };
    }
    return _balanceFanout;
  }

  let _priceIndexMap = new Map();
  let _priceIndexLiveRef = null;
  let _priceIndexLiveLen = -1;
  let _priceIndexSolLen = -1;
  let _priceIndexUpdatedAt = -1;

  function rebuildPriceIndex() {
    const tokens = getTokens();
    const st = getState();
    const dexLists = tokens && tokens.DEX_CHAIN_TOKENS && typeof tokens.DEX_CHAIN_TOKENS === 'object'
      ? Object.values(tokens.DEX_CHAIN_TOKENS)
      : [];
    const domain = loadBalanceAggregate('buildPriceIndexMap');
    _priceIndexMap = domain
      ? domain.buildPriceIndexMap({
        tokenLists: [st.liveTokens || [], (tokens && tokens.UNIFIED_CORE_TOKENS) || [], st.dynamicSolTokens || [], ...dexLists]
      })
      : new Map();
    _priceIndexLiveRef = st.liveTokens || null;
    _priceIndexLiveLen = Array.isArray(st.liveTokens) ? st.liveTokens.length : 0;
    _priceIndexSolLen = Array.isArray(st.dynamicSolTokens) ? st.dynamicSolTokens.length : 0;
    _priceIndexUpdatedAt = Number(st.pricesUpdatedAt || 0);
    return _priceIndexMap;
  }

  function getSymbolPrice(symbol) {
    const st = getState();
    const curLiveLen = Array.isArray(st.liveTokens) ? st.liveTokens.length : 0;
    const curSolLen = Array.isArray(st.dynamicSolTokens) ? st.dynamicSolTokens.length : 0;
    const curUpdatedAt = Number(st.pricesUpdatedAt || 0);
    if (
      st.liveTokens !== _priceIndexLiveRef ||
      curLiveLen !== _priceIndexLiveLen ||
      curSolLen !== _priceIndexSolLen ||
      curUpdatedAt !== _priceIndexUpdatedAt
    ) {
      rebuildPriceIndex();
    }
    const domain = loadBalanceAggregate('resolveSymbolPrice');
    return domain ? domain.resolveSymbolPrice({ index: _priceIndexMap, symbol }) : null;
  }

  function getTokenUnitPrice(tok) {
    if (!tok) return null;
    if (typeof tok.price === 'number' && Number.isFinite(tok.price) && tok.price > 0) {
      return tok.price;
    }
    const tokens = getTokens();
    if (tokens && typeof tokens.findTokenByAssetId === 'function' && tok.assetId) {
      const fresh = tokens.findTokenByAssetId(tok.assetId, tok.blockchain || '');
      if (fresh && typeof fresh.price === 'number' && Number.isFinite(fresh.price) && fresh.price > 0) {
        return fresh.price;
      }
    }
    return getSymbolPrice(tok.symbol);
  }

  function getSymbolIcon(symbol) {
    const tokens = getTokens();
    const st = getState();
    const symUpper = String(symbol || '').trim().replace(/^\$/, '').toUpperCase();
    if (!symUpper) return '';
    if (tokens && tokens.TOKEN_ICON_MAP && tokens.TOKEN_ICON_MAP[symUpper]) {
      return tokens.TOKEN_ICON_MAP[symUpper];
    }
    const liveHit = Array.isArray(st.liveTokens)
      ? st.liveTokens.find((item) => item && String(item.symbol || '').trim().toUpperCase() === symUpper && item.logoURI)
      : null;
    return (liveHit && liveHit.logoURI) || '';
  }

  function getPoolIconUrl(pool) {
    if (!pool) return '';
    return pool.icon || getSymbolIcon(pool.outSymbol) || getSymbolIcon(pool.inSymbol) || '';
  }

  function formatCompactTvlNum(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return null;
    const lang = getState().lang;
    if (String(lang).toLowerCase().startsWith('en')) {
      if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
      if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
      return Math.round(n).toLocaleString('en-US');
    }
    if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`;
    if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString('en-US')}万`;
    return Math.round(n).toLocaleString('en-US');
  }

  function formatPoolTvlDisplay(pool) {
    if (!pool) return '--';
    if (typeof pool.tvlTokenAmount === 'number' && Number.isFinite(pool.tvlTokenAmount) && pool.tvlTokenAmount > 0) {
      let usdVal = (typeof pool.tvlUsd === 'number' && Number.isFinite(pool.tvlUsd) && pool.tvlUsd > 0) ? pool.tvlUsd : null;
      if (usdVal === null) {
        const symU = String(pool.inSymbol || '').toUpperCase();
        const px = (symU === 'USDC' || symU === 'USDT' || symU === 'USDE') ? 1.0 : getSymbolPrice(pool.inSymbol);
        if (typeof px === 'number' && Number.isFinite(px) && px > 0) {
          usdVal = pool.tvlTokenAmount * px;
        }
      }
      const cTok = formatCompactTvlNum(pool.tvlTokenAmount);
      if (cTok) {
        const cUsd = usdVal !== null ? formatCompactTvlNum(usdVal) : null;
        return cUsd ? `${cTok} ${pool.inSymbol} ($${cUsd})` : `${cTok} ${pool.inSymbol}`;
      }
    }
    return pool.tvlText || '--';
  }

  let _isRefreshing = false;
  let _feedbackRefreshing = false;
  let _refreshGen = 0;
  let _refreshingWalletId = null;
  let _homeRefreshBaseText = '';
  let _lastStakingPositionsSyncAt = 0;
  const _nearDiscoverCooldown = new Map();

  function ensureStakingMetricsFresh(maxAgeMs = 300_000) {
    const { pools, updatedAt, loading } = getState().staking;
    if (requireBalanceSyncDomain('stakingMetricsTtl').shouldRefreshStakingMetrics({ pools, updatedAt, loading, maxAgeMs })) refreshStakingMetrics(false);
  }

  let _pendingPostRefresh = false;

  async function refreshAllBalancesAsync(showFeedback = false) {
    const st = getState();
    const intents = getIntents();
    const contracts = getContracts();
    const tokens = getTokens();
    const wallet = st.getActiveWallet();
    const isDifferentWallet = Boolean(wallet && _refreshingWalletId && _refreshingWalletId !== wallet.id);
    if (!wallet) return;
    const gate = requireBalanceSyncDomain('refreshGate').shouldSkipConcurrentRefresh({
      isRefreshing: _isRefreshing,
      isDifferentWallet,
      showFeedback,
      feedbackRefreshing: _feedbackRefreshing
    });
    if (gate.skip) {
      if (gate.queueAfter) _pendingPostRefresh = true;
      return;
    }

    _isRefreshing = true;
    _refreshingWalletId = wallet.id;
    if (showFeedback) _feedbackRefreshing = true;
    const gen = ++_refreshGen;
    const targetWalletId = wallet.id;
    const isStaleRefresh = () => gen !== _refreshGen || st.activeWalletId !== targetWalletId;

    const refreshBtn = $('btn-home-refresh');
    const syncingTextZh = '同步中...';
    const syncingTextEn = 'Syncing...';
    if (refreshBtn && !refreshBtn.disabled) {
      const rawText = String(refreshBtn.textContent || '').trim();
      if (rawText && rawText !== syncingTextZh && rawText !== syncingTextEn) {
        _homeRefreshBaseText = rawText;
      }
    }
    if (showFeedback && refreshBtn) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = t(syncingTextZh, syncingTextEn);
    }

    const ptrInd = $('home-ptr-indicator');
    const ptrTxt = $('home-ptr-text');
    if (showFeedback && ptrInd) {
      const spinnerEl = ptrInd.querySelector ? ptrInd.querySelector('.ptr-spinner') : null;
      if (spinnerEl) spinnerEl.style.transform = '';
      ptrInd.classList.remove('pulling');
      ptrInd.classList.add('refreshing');
      if (ptrTxt) ptrTxt.textContent = t('正在同步多链资产...', 'Syncing multi-chain balances...');
    }

    try {
      const hasExistingAddresses = Boolean(
        (wallet.nearNamedAccount || wallet.nearAddress) &&
        wallet.solAddress &&
        wallet.evmAddress
      );
      if (hasExistingAddresses) {
        contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
      } else {
        await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
        if (isStaleRefresh()) return;
      }
      const nearAccountId = wallet.nearNamedAccount || wallet.nearAddress;
      const initialSolAddr = String(wallet.solAddress || '');
      const initialEvmAddr = String(wallet.evmAddress || '');

      // Non-blocking .near named-account discovery in parallel (never permanently lock when empty/failed)
      let discoveredNamedAccount = null;
      const nearCheckKey = String(wallet.id || wallet.nearPublicKey || '');
      const shouldDiscover = requireBalanceSyncDomain('nearDiscoverGate').shouldDiscoverNearAccount({
        namedAccount: wallet.nearNamedAccount,
        publicKey: wallet.nearPublicKey,
        now: Date.now(),
        lastCheckedAt: _nearDiscoverCooldown.get(nearCheckKey) || 0
      });
      if (shouldDiscover && typeof contracts.discoverNearAccountsByPublicKeyAsync === 'function') {
        _nearDiscoverCooldown.set(nearCheckKey, Date.now());
        contracts.discoverNearAccountsByPublicKeyAsync(wallet.nearPublicKey).then((discovered) => {
          if (!Array.isArray(discovered) || discovered.length === 0) {
            _nearDiscoverCooldown.set(nearCheckKey, Date.now());
            return;
          }
          _nearDiscoverCooldown.delete(nearCheckKey);
          if (isStaleRefresh()) return;
          discoveredNamedAccount = discovered[0];
          wallet.nearNamedAccount = discovered[0];
          wallet.discoveredNearAccounts = discovered;
          wallet._nearAccountChecked = true;
          contracts.ensureWalletSigningKeysAsync(wallet).then(() => {
            if (!isStaleRefresh() && (String(wallet.solAddress || '') !== initialSolAddr || String(wallet.evmAddress || '') !== initialEvmAddr)) {
              if ($('sheet-receive')?.classList?.contains('open') && typeof renderReceiveSheet === 'function') renderReceiveSheet();
              if ($('sheet-send')?.classList?.contains('open') && typeof renderSendSheet === 'function') renderSendSheet();
              if (st.activeTab === 'swap' && typeof renderSwapView === 'function') renderSwapView();
              if (_isRefreshing) {
                _pendingPostRefresh = true;
              } else {
                refreshAllBalancesAsync(false).catch(() => {});
              }
            }
          }).catch(() => {});
          if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
          renderHeaderAndHero();
          intents.fetchNearNativeBalance(wallet.nearNamedAccount).then((v) => {
            if (!isStaleRefresh() && typeof v === 'number' && Number.isFinite(v)) {
              wallet.nativeBalances.near = v;
              scheduleProgressiveWalletRender();
            }
          }).catch(() => {});
          if (typeof intents.fetchNearNep141Balances === 'function') {
            intents.fetchNearNep141Balances(wallet.nearNamedAccount).then((map) => {
              if (!isStaleRefresh() && map && typeof map === 'object') {
                wallet.nearNep141Balances = { ...map };
                scheduleProgressiveWalletRender();
              }
            }).catch(() => {});
          }
          if (typeof contracts.fetchNearAccountStakingPositionsAsync === 'function') {
            contracts.fetchNearAccountStakingPositionsAsync(wallet.nearNamedAccount).then((list) => {
              if (!isStaleRefresh() && Array.isArray(list)) {
                wallet.nearStakingPositions = list;
                if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
                if (st.activeTab === 'earn') renderEarnView();
              }
            }).catch(() => {});
          }
        }).catch(() => {
          _nearDiscoverCooldown.set(nearCheckKey, Date.now());
        });
      }

      const solTokens = (tokens.DEX_CHAIN_TOKENS && tokens.DEX_CHAIN_TOKENS.sol) || [];
      const evmAllChainKeys = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
      const balanceAggregate = requireBalanceAggregate('planChainSync');
      const solMints = balanceAggregate.buildSolanaSplMints({ tokens: solTokens });
      const evmBatchQueriesByChain = balanceAggregate.buildEvmChainTokenQueries({
        chainKeys: evmAllChainKeys,
        dexTokensByChain: (tokens && tokens.DEX_CHAIN_TOKENS) || {}
      });

      let _progRenderTimer = null;
      const scheduleProgressiveWalletRender = () => {
        if (isStaleRefresh() || _progRenderTimer || typeof setTimeout !== 'function') return;
        _progRenderTimer = setTimeout(() => {
          _progRenderTimer = null;
          if (isStaleRefresh()) return;
          st.syncWalletCompatBalances(wallet);
          if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
          if (st.activeTab === 'wallet') {
            renderHeaderAndHero();
            renderUnifiedAssetList();
          } else if (st.activeTab === 'swap') {
            const ft = resolveSwapToken(st.swap.fromAssetId, 0);
            const tt = resolveSwapToken(st.swap.toAssetId, 1);
            if ($('swap-from-balance')) $('swap-from-balance').textContent = `${formatBal(getSwapTokenAvailableBalance(ft), 6)} ${ft ? ft.symbol : ''}`;
            if ($('swap-to-balance')) $('swap-to-balance').textContent = `${formatBal(getSwapTokenAvailableBalance(tt), 6)} ${tt ? tt.symbol : ''}`;
            if (ft && tt) renderSwapGasReserveRow(wallet, ft, tt);
            updateSwapUsdEstimates();
            updateSwapPrimaryButtonState();
          }
          const ds = $('sheet-token-detail');
          if (ds && ds.classList && ds.classList.contains('open')) {
            renderTokenDetailSheet();
          }
        }, 250);
      };

      const shouldSyncPositions = requireBalanceSyncDomain('stakingTtl').shouldSyncStakingPositions({ now: Date.now(), lastSyncAt: _lastStakingPositionsSyncAt, activeTab: st.activeTab, showFeedback });
      if (shouldSyncPositions) {
        _lastStakingPositionsSyncAt = Date.now();
        if (nearAccountId && typeof contracts.fetchNearAccountStakingPositionsAsync === 'function') {
          contracts.fetchNearAccountStakingPositionsAsync(nearAccountId).then((list) => {
            if (!isStaleRefresh() && Array.isArray(list)) {
              wallet.nearStakingPositions = list;
              if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
              if (st.activeTab === 'earn') renderEarnView();
            }
          }).catch(() => {});
        }
        if (wallet.solAddress && typeof contracts.fetchSolanaAccountStakingPositionsAsync === 'function') {
          contracts.fetchSolanaAccountStakingPositionsAsync(wallet.solAddress).then((list) => {
            if (!isStaleRefresh() && Array.isArray(list)) {
              wallet.solStakingPositions = list;
              if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
              if (st.activeTab === 'earn') renderEarnView();
            }
          }).catch(() => {});
        }
        if (wallet.evmAddress && typeof contracts.fetchEvmAccountStakingPositionsAsync === 'function') {
          contracts.fetchEvmAccountStakingPositionsAsync(wallet).then((list) => {
            if (!isStaleRefresh() && Array.isArray(list)) {
              wallet.evmStakingPositions = list;
              if (typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
              if (st.activeTab === 'earn') renderEarnView();
            }
          }).catch(() => {});
        }
      }
      const softCapPromise = (promise, ms, extra = {}) => requireBalanceSyncDomain('softCap').softCapPromise(promise, ms, { enabled: showFeedback, ...extra });

      // 抓取目标清单（顺序/必需性/查询列）由 Domain 计划；这里只按 kind 绑定真实抓取句柄。
      const targets = balanceAggregate.planChainSyncTargets({
        nearAccountId,
        solAddress: wallet.solAddress,
        evmAddress: wallet.evmAddress,
        prlAddress: wallet.address,
        btcAddress: wallet.btcAddress,
        evmChainKeys: evmAllChainKeys,
        evmQueriesByChain: evmBatchQueriesByChain,
        solMints,
        canFetch: {
          nearNative: typeof intents.fetchNearNativeBalance === 'function',
          nearNep141: typeof intents.fetchNearNep141Balances === 'function',
          prl: typeof contracts.fetchPearlNativeBalance === 'function',
          btc: typeof contracts.fetchBitcoinNativeBalance === 'function'
        }
      });

      const runChainFetch = (target) => {
        switch (target.kind) {
          case 'nearNative':
            return intents.fetchNearNativeBalance(nearAccountId);
          case 'nearNep141':
            return intents.fetchNearNep141Balances(nearAccountId);
          case 'solana':
            return contracts.fetchSolanaNativeAndSplBalances(wallet.solAddress, target.mints || []);
          case 'prl':
            return contracts.fetchPearlNativeBalance(wallet.address);
          case 'btc':
            return contracts.fetchBitcoinNativeBalance(wallet.btcAddress);
          case 'evm': {
            const qList = target.queries || [];
            return typeof contracts.fetchEvmChainBalancesBatch === 'function'
              ? contracts.fetchEvmChainBalancesBatch(target.chain, wallet.evmAddress, qList)
              : contracts.fetchEvmNativeAndErc20Balance(target.chain, wallet.evmAddress, qList[0]?.contract || null, qList[0]?.decimals || 18);
          }
          default:
            return Promise.reject(Object.assign(new Error(`unsupported balance target: ${target.kind}`), { code: 'INVALID_TARGET' }));
        }
      };

      // 地址在刷新途中被重新派生（.near 发现 / 助记词自愈）时，旧地址的结果不得写回。
      const isTargetAddressCurrent = (target) => {
        if (target.kind === 'evm') return String(wallet.evmAddress || '') === initialEvmAddr;
        if (target.kind === 'solana') return String(wallet.solAddress || '') === initialSolAddr;
        return true;
      };
      const nearDiscoveryGatePassed = () => !discoveredNamedAccount || nearAccountId === discoveredNamedAccount;

      const pricesPromise = softCapPromise(intents.fetchLiveDefuseTokenPrices({
        useCache: !showFeedback,
        onFastUpdate: (partialRes) => {
          if (!isStaleRefresh() && Array.isArray(partialRes) && partialRes.length > 0) {
            st.liveTokens = partialRes;
            st.pricesUpdatedAt = Date.now();
            rebuildPriceIndex();
            if (typeof st.saveCachedLiveTokens === 'function') st.saveCachedLiveTokens(partialRes);
            scheduleProgressiveWalletRender();
          }
        }
      }).then((res) => {
        if (!isStaleRefresh() && Array.isArray(res)) {
          st.liveTokens = res;
          st.pricesUpdatedAt = Date.now();
          rebuildPriceIndex();
          if (typeof st.saveCachedLiveTokens === 'function') st.saveCachedLiveTokens(res);
          scheduleProgressiveWalletRender();
        }
        return res;
      }).catch(() => null), 2200);

      const fanout = getBalanceFanout();
      const normalizedResults = await fanout.run(targets, async (target) => {
        const settled = await softCapPromise(
          fanout.settle(runChainFetch(target)),
          CHAIN_FETCH_TIMEOUT_MS,
          { timeoutValue: { ok: false, error: { code: 'TIMEOUT', message: 'balance fetch timed out' } } }
        );
        const normalized = balanceAggregate.normalizeChainFetchResult({ target, result: settled });
        const nearChainsAllowed = target.chain !== 'near' || nearDiscoveryGatePassed();
        if (!isStaleRefresh() && nearChainsAllowed && isTargetAddressCurrent(target)) {
          const applied = balanceAggregate.applyChainBalanceResults({
            wallet,
            results: [normalized],
            setErc20: (chain, contract, value) => st.setWalletErc20Balance(wallet, chain, contract, value),
            reconcileChainBalance: (chain, value) => reconcileFetchedChainBalance(wallet, chain, value)
          });
          if (applied.appliedChains.length > 0) scheduleProgressiveWalletRender();
        }
        return normalized;
      });
      const pricesRes = await pricesPromise;

      if (_progRenderTimer) {
        clearTimeout(_progRenderTimer);
        _progRenderTimer = null;
      }
      if (isStaleRefresh()) return;

      if (Array.isArray(pricesRes)) {
        st.liveTokens = pricesRes;
        st.pricesUpdatedAt = Date.now();
        rebuildPriceIndex();
        if (typeof st.saveCachedLiveTokens === 'function') st.saveCachedLiveTokens(pricesRes);
      }

      // 失败链在 worker 内已降级为 null（不写回、不显示 0），这里只做兼容余额同步 + 落盘 + 渲染。
      st.syncWalletCompatBalances(wallet);
      st.saveWallets();
      renderAll();

      const syncSummary = requireBalanceSyncDomain('syncSummary').summarizeChainSync({
        chains: balanceAggregate.buildChainSyncEntries({ results: normalizedResults })
      });
      if (syncSummary.failedChains.length > 0) {
        console.warn('[balance-sync] chains failed:', syncSummary.failedChains.join(','));
      }
      if (showFeedback) {
        showToast(syncSummary.anyTimedOut ? t('部分链仍在后台同步中...', 'Syncing remaining chains...') : t('多链资产已同步', 'Balances synced'));
      }
    } catch (e) {
      if (showFeedback) showToast(toUserFriendlyError(e, '余额同步失败，请稍后重试', 'Sync failed, please try again'));
    } finally {
      if (gen === _refreshGen) {
        const curRefreshBtn = $('btn-home-refresh') || refreshBtn;
        if (curRefreshBtn && (showFeedback || curRefreshBtn.disabled || curRefreshBtn.textContent === syncingTextZh || curRefreshBtn.textContent === syncingTextEn)) {
          curRefreshBtn.disabled = false;
          curRefreshBtn.textContent = _homeRefreshBaseText || t('刷新', 'Refresh');
        }
        _isRefreshing = false;
        _feedbackRefreshing = false;
        _refreshingWalletId = null;
        const viewWallet = $('view-wallet');
        if (ptrInd) {
          ptrInd.classList.remove('pulling', 'refreshing');
        }
        if (viewWallet) {
          viewWallet.classList.add('ptr-spring');
          viewWallet.style.transform = 'translate3d(0, 0, 0)';
          setTimeout(() => {
            if (viewWallet.style.transform === 'translate3d(0, 0, 0)') {
              viewWallet.style.transform = '';
              viewWallet.classList.remove('ptr-spring');
            }
          }, 300).unref?.();
        }
        const spinnerEl = ptrInd && ptrInd.querySelector ? ptrInd.querySelector('.ptr-spinner') : null;
        if (spinnerEl) spinnerEl.style.transform = '';
        if (ptrTxt) ptrTxt.textContent = t('下拉刷新链上余额', 'Pull down to refresh');
        if (_pendingPostRefresh) {
          _pendingPostRefresh = false;
          refreshAllBalancesAsync(false).catch(() => {});
        }
      }
    }
  }

  function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') {
    if (!wallet || !wallet.id || !chainKey) return null;
    const st = getState();
    const contracts = getContracts();
    const ck = String(chainKey).toLowerCase();
    if (!wallet.nativeBalances || typeof wallet.nativeBalances !== 'object') wallet.nativeBalances = {};
    const optimistic = requireBalanceSyncDomain('applyOptimisticChainSpend').computeOptimisticBalance({
      prevBalance: wallet.nativeBalances[ck],
      transferAmount,
      feeAmount
    });
    if (!optimistic) return null;
    const { prevBal, spentTotal, nextBal } = optimistic;
    wallet.nativeBalances[ck] = nextBal;
    if (st && typeof st.syncWalletCompatBalances === 'function') {
      st.syncWalletCompatBalances(wallet);
    }

    getPendingSpendStore().record({ walletId: wallet.id, chain: ck, txHash, prevBal, spentTotal });

    if (st && typeof st.saveWalletsDebounced === 'function') st.saveWalletsDebounced();
    else if (st && typeof st.saveWallets === 'function') st.saveWallets();

    renderWalletView();
    if (st && st.activeTab === 'swap') renderSwapView();
    const detailSheet = $('sheet-token-detail');
    if (detailSheet && detailSheet.classList && detailSheet.classList.contains('open')) {
      renderTokenDetailSheet();
    }

    const fetcher = typeof window !== 'undefined' && typeof document !== 'undefined'
      ? (ck === 'prl'
          ? (wallet.address && contracts?.fetchPearlNativeBalance ? () => contracts.fetchPearlNativeBalance(wallet.address) : null)
          : (ck === 'btc' && wallet.btcAddress && contracts?.fetchBitcoinNativeBalance ? () => contracts.fetchBitcoinNativeBalance(wallet.btcAddress) : null))
      : null;
    if (fetcher) {
      for (const delayMs of [4000, 16000]) {
        const tm = setTimeout(async () => {
          if (typeof window === 'undefined' || typeof document === 'undefined' || st.activeWalletId !== wallet.id) return;
          const res = await fetcher().catch(() => null);
          const liveBal = res && typeof res.formatted === 'number' ? res.formatted : null;
          if (liveBal !== null && Number.isFinite(liveBal)) {
            wallet.nativeBalances[ck] = reconcileFetchedChainBalance(wallet, ck, liveBal);
            if (st && typeof st.syncWalletCompatBalances === 'function') st.syncWalletCompatBalances(wallet);
            renderWalletView();
            if (st.activeTab === 'swap') renderSwapView();
            const curDetailSheet = $('sheet-token-detail');
            if (curDetailSheet && curDetailSheet.classList && curDetailSheet.classList.contains('open')) {
              renderTokenDetailSheet();
            }
          }
        }, delayMs);
        tm?.unref?.();
      }
    }
    return { prevBal, spentTotal, nextBal };
  }

  function reconcileFetchedChainBalance(wallet, chainKey, liveBal) {
    if (!wallet || !wallet.id) return liveBal;
    return getPendingSpendStore().reconcile({ walletId: wallet.id, chain: chainKey, liveBalance: liveBal }).balance;
  }

  function computePtrPullDistance(dy, maxPull = 68) {
    const cleanDy = Number(dy);
    if (!Number.isFinite(cleanDy) || cleanDy <= 0) return 0;
    return maxPull * (1 - Math.exp(-cleanDy / 72));
  }

  let _ptrInitialized = false;
  function initHomePullToRefresh() {
    if (_ptrInitialized || typeof document === 'undefined') return;
    const viewWallet = $('view-wallet');
    const ind = $('home-ptr-indicator');
    const txt = $('home-ptr-text');
    if (!viewWallet || !ind || typeof viewWallet.addEventListener !== 'function') return;
    _ptrInitialized = true;

    const spinner = ind.querySelector ? ind.querySelector('.ptr-spinner') : null;
    let startX = null;
    let startY = null;
    let pulling = false;
    let latestDy = 0;
    let ptrRafId = 0;
    let pendingPullPx = 0;
    const MAX_PULL = 68;
    const THRESHOLD = 46;

    const cancelPtrRaf = () => {
      if (ptrRafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(ptrRafId);
      }
      ptrRafId = 0;
    };

    const getScrollTop = () => {
      if (typeof window !== 'undefined' && typeof window.scrollY === 'number' && window.scrollY > 0) {
        return window.scrollY;
      }
      return (document.documentElement && document.documentElement.scrollTop) || viewWallet.scrollTop || 0;
    };

    const setPullVisual = (pullPx, spring = false) => {
      if (spring) viewWallet.classList.add('ptr-spring');
      else viewWallet.classList.remove('ptr-spring');
      viewWallet.style.transform = pullPx > 0 ? `translate3d(0, ${pullPx.toFixed(1)}px, 0)` : (spring ? 'translate3d(0, 0, 0)' : '');
      if (spinner) {
        spinner.style.transform = pullPx > 0 ? `rotate(${Math.round((pullPx / THRESHOLD) * 260)}deg)` : '';
      }
    };

    const applyPullFrame = () => {
      if (!pulling) return;
      ind.classList.add('pulling');
      setPullVisual(pendingPullPx, false);
      if (txt) {
        txt.textContent = _isRefreshing
          ? t('正在同步多链资产...', 'Syncing multi-chain balances...')
          : (pendingPullPx >= THRESHOLD
              ? t('释放立即刷新', 'Release to refresh')
              : t('下拉刷新链上余额', 'Pull down to refresh'));
      }
    };

    viewWallet.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      if (getScrollTop() > 2) return;
      cancelPtrRaf();
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      latestDy = 0;
      pendingPullPx = 0;
      pulling = false;
      viewWallet.classList.remove('ptr-spring');
    }, { passive: true });

    viewWallet.addEventListener('touchmove', (e) => {
      if (startY === null || !e.touches || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - (startX ?? e.touches[0].clientX);
      const dy = e.touches[0].clientY - startY;
      const dist = Math.hypot(dx, dy);
      // 8px deadzone so micro-jitter on initial touch does not cancel vertical pull
      if (!pulling && dist > 8 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        startY = null;
        startX = null;
        return;
      }
      if (dy <= 2 || (!pulling && getScrollTop() > 2)) {
        if (dy < -8 && !pulling) {
          startY = null;
          startX = null;
        }
        if (pulling) {
          cancelPtrRaf();
          ind.classList.remove('pulling');
          viewWallet.classList.remove('ptr-pulling');
          setPullVisual(0, true);
          pulling = false;
        }
        return;
      }
      if (dist <= 6 && !pulling) return;
      pulling = true;
      latestDy = dy;
      viewWallet.classList.add('ptr-pulling');
      if (e.cancelable && typeof e.preventDefault === 'function') {
        e.preventDefault();
      }
      pendingPullPx = computePtrPullDistance(dy, MAX_PULL);
      if (typeof requestAnimationFrame === 'function') {
        if (!ptrRafId) {
          ptrRafId = requestAnimationFrame(() => {
            ptrRafId = 0;
            applyPullFrame();
          });
        }
      } else {
        applyPullFrame();
      }
    }, { passive: false });

    const endPull = () => {
      if (startY === null) return;
      cancelPtrRaf();
      const pullPx = computePtrPullDistance(latestDy, MAX_PULL);
      const triggered = pulling && pullPx >= THRESHOLD;
      startX = null;
      startY = null;
      pulling = false;
      latestDy = 0;
      pendingPullPx = 0;
      viewWallet.classList.remove('ptr-pulling');
      if (triggered) {
        setPullVisual(42, true);
        refreshAllBalancesAsync(true);
      } else {
        ind.classList.remove('pulling');
        setPullVisual(0, true);
        setTimeout(() => {
          if (!pulling && !_isRefreshing) {
            viewWallet.style.transform = '';
            viewWallet.classList.remove('ptr-spring');
          }
        }, 300).unref?.();
      }
    };

    viewWallet.addEventListener('touchend', endPull, { passive: true });

    viewWallet.addEventListener('touchcancel', () => {
      cancelPtrRaf();
      startX = null;
      startY = null;
      pulling = false;
      latestDy = 0;
      pendingPullPx = 0;
      viewWallet.classList.remove('ptr-pulling');
      ind.classList.remove('pulling');
      setPullVisual(0, true);
    }, { passive: true });
  }

