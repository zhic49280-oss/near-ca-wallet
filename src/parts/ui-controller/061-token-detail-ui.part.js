  // ==================== Token Detail Sheet：薄接线（渲染由 Preact TokenDetailPanel 独占） ====================
  // 视图模型 / 赚币池匹配 / 历史抓取 / 自动同步控制器在 src/domain/wallet/token-detail-{flow,history}.mjs。

  let _tokenDetailRenderWarned = false;
  const _blockscoutBlockedUntil = {};
  let _autoSyncCtrl = null;
  let _autoSyncBoundDoc = null;
  let _autoSyncBoundCapApp = null;

  function getTokenDetailSheetBridge() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g.__NEARCA_TOKEN_DETAIL_SHEET__ : null;
    return bridge && typeof bridge.apply === 'function' ? bridge : null;
  }

  function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
    const tokens = getTokens();
    const res = tdDomain().buildTokenDetailHistoryProps({
      detailState: _tokenDetailState,
      wallet,
      symKey,
      chainFilter,
      isEn,
      getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null),
      resolveDisplayParts: resolveTxDisplayParts,
      formatRelTime: formatRelativeActivityTime,
      formatTime: formatActivityTime,
      formatConfirmBadge: formatTxConfirmBadgeText
    });
    _lastTokenDetailMergedItems = res.mergedItems;
    return res.props;
  }

  function buildTokenDetailViewModel() {
    const st = getState();
    const tokens = getTokens();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !_tokenDetailState.symbolKey) return null;
    const group = resolveTokenDetailGroup(wallet, _tokenDetailState.symbolKey);
    if (!group) return null;

    const res = tdDomain().buildTokenDetailViewModel({
      detailState: _tokenDetailState,
      wallet,
      group,
      lang: st.lang,
      pools: (st.staking && st.staking.pools) || (contracts && contracts.STAKING_POOLS) || [],
      deps: {
        formatBal,
        formatUsd,
        formatTokenPrice,
        getChainMeta: (bc) => tokens.getChainMeta(bc),
        getRecipient: getWalletDefaultRecipientForChain,
        isValidHttpsUrl,
        getPoolCategoryMeta,
        getPoolIconUrl,
        formatPoolApyText,
        resolveTxDisplayParts,
        formatRelativeActivityTime,
        formatActivityTime,
        formatTxConfirmBadgeText,
        onSelectChain: (ch) => setTokenDetailChain(ch),
        onOpenPool: (pid) => openTokenDetailPool(pid)
      }
    });
    if (!res) return null;
    _lastTokenDetailMergedItems = res.mergedItems;
    return res.viewModel;
  }

  function renderTokenDetailSheet() {
    const view = buildTokenDetailViewModel();
    if (!view) return false;
    const bridge = getTokenDetailSheetBridge();
    if (!bridge) {
      if (!_tokenDetailRenderWarned) {
        _tokenDetailRenderWarned = true;
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[token-detail] Preact 面板未加载，代币详情页保持空态');
        }
      }
      return false;
    }
    return bridge.apply(view);
  }

  function tokenDetailAction(actionType) {
    const st = getState();
    const wallet = st.getActiveWallet();
    const group = wallet && _tokenDetailState.symbolKey ? resolveTokenDetailGroup(wallet, _tokenDetailState.symbolKey) : null;
    const plan = tdDomain().planTokenDetailAction({
      wallet,
      detailState: _tokenDetailState,
      actionType,
      group,
      swapCatalog: actionType && String(actionType).toLowerCase() === 'bridge' ? getSwapTokenCatalog() : []
    });
    if (!plan || plan.kind === 'none') return;
    if (plan.kind === 'send') {
      quickActionSendFromEntry(plan.symbol, plan.blockchain, plan.assetId, plan.contractAddress);
      return;
    }
    if (plan.kind === 'receive') {
      closeAllSheets();
      openReceiveSheet(plan.receiveNet);
      return;
    }
    if (plan.kind === 'swap' || plan.kind === 'bridge') {
      closeAllSheets();
      quickActionSwapFromEntry(plan.assetId, plan.blockchain, plan.contractAddress);
      if (plan.kind === 'bridge' && plan.bridgeToAssetId) {
        st.swap.toAssetId = plan.bridgeToAssetId;
        st.swap.recipientAddress = '';
        renderSwapView();
      }
    }
  }

  function copyTokenDetailAddress() {
    const st = getState();
    const tokens = getTokens();
    const wallet = st.getActiveWallet();
    const group = wallet && _tokenDetailState.symbolKey ? resolveTokenDetailGroup(wallet, _tokenDetailState.symbolKey) : null;
    const resolved = tdDomain().resolveTokenDetailCopyAddress({
      wallet,
      detailState: _tokenDetailState,
      group,
      getRecipient: getWalletDefaultRecipientForChain,
      getChainMeta: (bc) => tokens.getChainMeta(bc),
      t
    });
    if (resolved) copyText(resolved.addr, resolved.label);
  }

  async function fetchExplorerJsonWithStatus(url, options = {}, timeoutMs = 6000) {
    const infra = getInfra();
    if (!infra) return { ok: false, status: 0, data: null };
    try {
      const res = await infra.requestJson(url, options, timeoutMs);
      if (!res || !res.ok) return { ok: false, status: (res && res.status) || 0, data: null };
      if (!res.data) return { ok: false, status: 403, data: null };
      return { ok: true, status: res.status || 200, data: res.data };
    } catch (_) {
      return { ok: false, status: 0, data: null };
    }
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
    const res = await fetchExplorerJsonWithStatus(url, options, timeoutMs);
    return res.ok ? res.data : null;
  }

  async function fetchTokenDetailHistoryAsync() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const symKey = _tokenDetailState.symbolKey;
    const group = wallet && symKey ? resolveTokenDetailGroup(wallet, symKey) : null;
    if (!wallet || !group) return;
    return tdDomain().runTokenDetailHistoryFetch({
      detailState: _tokenDetailState,
      wallet,
      group,
      getActiveWalletId: () => st.activeWalletId,
      onRender: renderTokenDetailSheet,
      fetchOnChainHistory: (args) => tdDomain().fetchTokenDetailOnChainHistory({
        ...args,
        requestJson: fetchExplorerJsonWithStatus,
        blockscoutBlockedUntil: _blockscoutBlockedUntil,
        t,
        shortenAddr
      })
    });
  }

  function autoSyncController() {
    const bridged = typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenDetail;
    if (_autoSyncCtrl && (!bridged || _autoSyncCtrl._domain === bridged)) return _autoSyncCtrl;
    const ctrl = tdDomain().createAutoPriceAndBalanceSyncController({
      isBackground: () => (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)),
      hasOpenBottomSheet: () => Boolean(typeof document !== 'undefined' && typeof document.querySelector === 'function' && document.querySelector('.bottom-sheet.open')),
      isLocked: () => Boolean(typeof isAppLocked === 'function' && isAppLocked()),
      getActiveWallet: () => { const st = getState(); return st ? st.getActiveWallet() : null; },
      isRefreshing: () => Boolean(_isRefreshing),
      getActiveTab: () => { const st = getState(); return st ? st.activeTab : ''; },
      getPerpSubView: () => { const st = getState(); return st && st.perp ? st.perp.subView : ''; },
      refreshAllBalancesAsync: (fb) => refreshAllBalancesAsync(fb),
      bindLifecycle: ({ onBackground, onForeground }) => {
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _autoSyncBoundDoc !== document) {
          _autoSyncBoundDoc = document;
          document.addEventListener('visibilitychange', () => {
            const bg = (typeof isAppInBackground === 'function' && isAppInBackground()) || Boolean(document.hidden);
            if (bg) onBackground(); else onForeground();
          });
        }
        const win = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis.window : null);
        const capApp = win && win.Capacitor && win.Capacitor.Plugins && win.Capacitor.Plugins.App ? win.Capacitor.Plugins.App : null;
        if (capApp && typeof capApp.addListener === 'function' && _autoSyncBoundCapApp !== capApp) {
          _autoSyncBoundCapApp = capApp;
          try {
            capApp.addListener('appStateChange', (stateInfo) => {
              const isActive = Boolean(stateInfo && stateInfo.isActive);
              if (typeof setCapAppBackgrounded === 'function') setCapAppBackgrounded(!isActive);
              if (!isActive) onBackground(); else onForeground();
            });
          } catch (_) {}
        }
      }
    });
    ctrl._domain = bridged || null;
    return (_autoSyncCtrl = ctrl);
  }

  function runAutoPriceAndBalanceSyncTick() { return autoSyncController().runTick(); }
  function stopAutoPriceAndBalanceSync(opts = {}) { return autoSyncController().stop(opts); }
  function resumeAutoPriceAndBalanceSyncOnActive() { return autoSyncController().resumeOnActive(); }
  function startAutoPriceAndBalanceSync(opts = {}) { return autoSyncController().start(opts); }
