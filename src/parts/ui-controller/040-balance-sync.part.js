  // ==================== Multi-Chain Balance & Price Sync ====================
  // 余额同步纯逻辑的唯一实现在 src/domain/wallet/balance-sync.mjs：
  // 并发闸门、质押/发现 TTL、乐观扣款与回填对账、软超时、失败链降级显示（-- 而非 0）。
  // 旧分片只保留请求编排、DOM 与 renderAll；缺桥时 console.warn 一次并明确失败。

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

  let _priceIndexMap = new Map();
  let _priceIndexLiveRef = null;
  let _priceIndexLiveLen = -1;
  let _priceIndexSolLen = -1;
  let _priceIndexUpdatedAt = -1;

  function rebuildPriceIndex() {
    const tokens = getTokens();
    const st = getState();
    const map = new Map();
    const dexLists = tokens && tokens.DEX_CHAIN_TOKENS && typeof tokens.DEX_CHAIN_TOKENS === 'object'
      ? Object.values(tokens.DEX_CHAIN_TOKENS)
      : [];
    const lists = [st.liveTokens || [], (tokens && tokens.UNIFIED_CORE_TOKENS) || [], st.dynamicSolTokens || [], ...dexLists];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item) continue;
        const symU = String(item.symbol || '').toUpperCase();
        if (!symU || map.has(symU)) continue;
        if (typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0) {
          map.set(symU, item.price);
        }
      }
    }
    if (!map.has('WNEAR') && map.has('NEAR')) map.set('WNEAR', map.get('NEAR'));
    if (!map.has('WETH') && map.has('ETH')) map.set('WETH', map.get('ETH'));
    _priceIndexMap = map;
    _priceIndexLiveRef = st.liveTokens || null;
    _priceIndexLiveLen = Array.isArray(st.liveTokens) ? st.liveTokens.length : 0;
    _priceIndexSolLen = Array.isArray(st.dynamicSolTokens) ? st.dynamicSolTokens.length : 0;
    _priceIndexUpdatedAt = Number(st.pricesUpdatedAt || 0);
    return map;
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
    const symUpper = String(symbol || '').toUpperCase();
    const hit = _priceIndexMap.get(symUpper);
    if (typeof hit === 'number' && hit > 0) return hit;
    if (symUpper === 'WNEAR') return _priceIndexMap.get('NEAR') ?? null;
    if (symUpper === 'WETH') return _priceIndexMap.get('ETH') ?? null;
    return null;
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
      const solMints = solTokens.map((x) => x.contractAddress).filter((m) => m && m !== 'So11111111111111111111111111111111111111112');

      const evmAllChainKeys = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
      const extraEvmVaultTokens = {
        eth: [
          { contract: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', decimals: 18 },
          { contract: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', decimals: 18 },
          { contract: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', decimals: 6 },
          { contract: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', decimals: 18 }
        ],
        base: [{ contract: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', decimals: 6 }],
        arb: [{ contract: '0x724dc807b04555b71ed48a6896b6F41593b8C637', decimals: 6 }],
        hype: [{ contract: '0xfD739d4e423301CE9385c1fb8850539D657C296D', decimals: 18 }],
        arc: [{ contract: '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', decimals: 18 }]
      };
      const evmBatchQueriesByChain = {};
      for (const ck of evmAllChainKeys) {
        const seen = new Set();
        const queries = [];
        const addQ = (addr, decimals) => {
          const clean = addr ? String(addr).trim() : '';
          if (!clean || !/^0x[0-9a-fA-F]{40}$/.test(clean)) return;
          const lower = clean.toLowerCase();
          if (lower === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' || seen.has(lower)) return;
          seen.add(lower);
          queries.push({ contract: clean, decimals: typeof decimals === 'number' ? decimals : 18 });
        };
        const dexList = (tokens.DEX_CHAIN_TOKENS && tokens.DEX_CHAIN_TOKENS[ck]) || [];
        for (const tk of dexList) {
          if (tk) addQ(tk.contractAddress, tk.decimals);
        }
        for (const ex of (extraEvmVaultTokens[ck] || [])) {
          addQ(ex.contract, ex.decimals);
        }
        evmBatchQueriesByChain[ck] = queries;
      }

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
      const softCapPromise = (promise, ms) => requireBalanceSyncDomain('softCap').softCapPromise(promise, ms, { enabled: showFeedback });

      const [
        pricesRes,
        nearBalRes,
        nep141BalRes,
        solBalRes,
        prlBalRes,
        btcBalRes,
        ...evmBatchResults
      ] = await Promise.all([
        softCapPromise(intents.fetchLiveDefuseTokenPrices({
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
        }).catch(() => null), 2200),
        nearAccountId ? softCapPromise(intents.fetchNearNativeBalance(nearAccountId).then((v) => {
          if (!isStaleRefresh() && (!discoveredNamedAccount || nearAccountId === discoveredNamedAccount) && typeof v === 'number' && Number.isFinite(v)) {
            wallet.nativeBalances.near = v;
            scheduleProgressiveWalletRender();
          }
          return v;
        }).catch(() => null), 3000) : Promise.resolve(null),
        (nearAccountId && typeof intents.fetchNearNep141Balances === 'function')
          ? softCapPromise(intents.fetchNearNep141Balances(nearAccountId).then((map) => {
              if (!isStaleRefresh() && (!discoveredNamedAccount || nearAccountId === discoveredNamedAccount) && map && typeof map === 'object') {
                wallet.nearNep141Balances = { ...map };
                scheduleProgressiveWalletRender();
              }
              return map;
            }).catch(() => null), 3000)
          : Promise.resolve(null),
        wallet.solAddress ? softCapPromise(contracts.fetchSolanaNativeAndSplBalances(wallet.solAddress, solMints).then((res) => {
          if (!isStaleRefresh() && String(wallet.solAddress || '') === initialSolAddr && res && typeof res === 'object') {
            if (typeof res.nativeSol === 'number') wallet.nativeBalances.sol = res.nativeSol;
            if (!res.splFetchFailed) {
              const nextAtaMints = {};
              if (res.ataMints && typeof res.ataMints === 'object') {
                for (const [m, exists] of Object.entries(res.ataMints)) {
                  if (exists) nextAtaMints[m] = true;
                }
              }
              const nextSpl = {};
              if (res.tokens && typeof res.tokens === 'object') {
                for (const [mint, info] of Object.entries(res.tokens)) {
                  if (info && typeof info.formatted === 'number' && Number.isFinite(info.formatted)) {
                    nextSpl[mint] = info.formatted;
                    if (info.hasAta === true || (info.hasAta !== false && info.formatted > 0)) {
                      nextAtaMints[mint] = true;
                    }
                  }
                }
              }
              wallet.splBalances = nextSpl;
              wallet.solAtaMints = nextAtaMints;
            }
            scheduleProgressiveWalletRender();
          }
          return res;
        }).catch(() => null), 3000) : Promise.resolve(null),
        (wallet.address && typeof contracts.fetchPearlNativeBalance === 'function')
          ? softCapPromise(contracts.fetchPearlNativeBalance(wallet.address).then((res) => {
              const live = requireBalanceSyncDomain('prlBalance').normalizeFetchedChainBalance({ chain: 'prl', value: res && res.formatted });
              if (isStaleRefresh() || live.status !== 'live') return null;
              wallet.nativeBalances.prl = reconcileFetchedChainBalance(wallet, 'prl', live.value);
              scheduleProgressiveWalletRender();
              return wallet.nativeBalances.prl;
            }).catch(() => null), 3000)
          : Promise.resolve(null),
        (wallet.btcAddress && typeof contracts.fetchBitcoinNativeBalance === 'function')
          ? softCapPromise(contracts.fetchBitcoinNativeBalance(wallet.btcAddress).then((res) => {
              const live = requireBalanceSyncDomain('btcBalance').normalizeFetchedChainBalance({ chain: 'btc', value: res && typeof res === 'number' ? res : res && res.formatted });
              if (isStaleRefresh() || live.status !== 'live') return null;
              wallet.nativeBalances.btc = reconcileFetchedChainBalance(wallet, 'btc', live.value);
              scheduleProgressiveWalletRender();
              return wallet.nativeBalances.btc;
            }).catch(() => null), 3000)
          : Promise.resolve(null),
        ...evmAllChainKeys.map((ck) => {
          if (!wallet.evmAddress) return Promise.resolve(null);
          const qList = evmBatchQueriesByChain[ck] || [];
          const p = typeof contracts.fetchEvmChainBalancesBatch === 'function'
            ? contracts.fetchEvmChainBalancesBatch(ck, wallet.evmAddress, qList)
            : contracts.fetchEvmNativeAndErc20Balance(ck, wallet.evmAddress, qList[0]?.contract || null, qList[0]?.decimals || 18);
          return softCapPromise(p.then((res) => {
            if (!isStaleRefresh() && String(wallet.evmAddress || '') === initialEvmAddr && res) {
              if (typeof res.nativeFormatted === 'number' && Number.isFinite(res.nativeFormatted)) {
                wallet.nativeBalances[ck] = res.nativeFormatted;
              }
              if (res.tokens && typeof res.tokens === 'object') {
                for (const info of Object.values(res.tokens)) {
                  if (info && info.contract && typeof info.formatted === 'number' && Number.isFinite(info.formatted)) {
                    st.setWalletErc20Balance(wallet, ck, info.contract, info.formatted);
                  }
                }
              } else if (typeof res.tokenFormatted === 'number' && Number.isFinite(res.tokenFormatted) && qList[0]) {
                st.setWalletErc20Balance(wallet, ck, qList[0].contract, res.tokenFormatted);
              }
              scheduleProgressiveWalletRender();
            }
            return res;
          }).catch(() => null), 3000);
        })
      ]);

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

      if ((!discoveredNamedAccount || nearAccountId === discoveredNamedAccount) && typeof nearBalRes === 'number' && Number.isFinite(nearBalRes)) {
        wallet.nativeBalances.near = nearBalRes;
      }

      if ((!discoveredNamedAccount || nearAccountId === discoveredNamedAccount) && nep141BalRes && typeof nep141BalRes === 'object') {
        wallet.nearNep141Balances = { ...nep141BalRes };
      }

      if (String(wallet.solAddress || '') === initialSolAddr && solBalRes && typeof solBalRes === 'object') {
        if (typeof solBalRes.nativeSol === 'number') {
          wallet.nativeBalances.sol = solBalRes.nativeSol;
        }
        if (!solBalRes.splFetchFailed) {
          const nextAtaMints = {};
          if (solBalRes.ataMints && typeof solBalRes.ataMints === 'object') {
            for (const [m, exists] of Object.entries(solBalRes.ataMints)) {
              if (exists) nextAtaMints[m] = true;
            }
          }
          const nextSpl = {};
          if (solBalRes.tokens && typeof solBalRes.tokens === 'object') {
            for (const [mint, info] of Object.entries(solBalRes.tokens)) {
              if (info && typeof info.formatted === 'number' && Number.isFinite(info.formatted)) {
                nextSpl[mint] = info.formatted;
                if (info.hasAta === true || (info.hasAta !== false && info.formatted > 0)) {
                  nextAtaMints[mint] = true;
                }
              }
            }
          }
          wallet.splBalances = nextSpl;
          wallet.solAtaMints = nextAtaMints;
        }
      }

      if (String(wallet.evmAddress || '') === initialEvmAddr) {
        evmAllChainKeys.forEach((ck, i) => {
          const res = evmBatchResults[i];
          if (!res) return;
          if (typeof res.nativeFormatted === 'number' && Number.isFinite(res.nativeFormatted)) {
            wallet.nativeBalances[ck] = res.nativeFormatted;
          }
          if (res.tokens && typeof res.tokens === 'object') {
            for (const info of Object.values(res.tokens)) {
              if (info && info.contract && typeof info.formatted === 'number' && Number.isFinite(info.formatted)) {
                st.setWalletErc20Balance(wallet, ck, info.contract, info.formatted);
              }
            }
          }
        });
      }

      st.syncWalletCompatBalances(wallet);
      st.saveWallets();
      renderAll();

      const syncChains = [
        { chain: 'near', required: Boolean(nearAccountId), status: nearBalRes === null ? 'failed' : 'live' },
        { chain: 'sol', required: Boolean(wallet.solAddress), status: solBalRes === null ? 'failed' : 'live' },
        { chain: 'prl', required: Boolean(wallet.address && typeof contracts.fetchPearlNativeBalance === 'function'), status: prlBalRes === null ? 'failed' : 'live' },
        { chain: 'btc', required: Boolean(wallet.btcAddress && typeof contracts.fetchBitcoinNativeBalance === 'function'), status: btcBalRes === null ? 'failed' : 'live' },
        ...evmAllChainKeys.map((ck, i) => ({ chain: ck, required: Boolean(wallet.evmAddress), status: evmBatchResults[i] === null ? 'failed' : 'live' }))
      ];
      const anyTimedOut = requireBalanceSyncDomain('syncSummary').summarizeChainSync({ chains: syncChains }).anyTimedOut;
      if (showFeedback) {
        showToast(anyTimedOut ? t('部分链仍在后台同步中...', 'Syncing remaining chains...') : t('多链资产已同步', 'Balances synced'));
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

