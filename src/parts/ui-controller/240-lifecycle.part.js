  // ==================== Root Render & Lifecycle ====================
  // 本分片只保留三件事：① NearCAUI / globalHandlers 出口面；② 启动与恢复所需的 ports（状态、动作、i18n）；
  // ③ Node 旧单测可达的薄封装。具体编排已下沉：
  //   - 事件委派路由表与执行器：src/app/lifecycle/{route-table,delegated-events}.mjs
  //   - 前台恢复与深链是浏览器副作用，按卡片要求留在本层（判定仍由 Domain 给出）
  //   - 启动步骤清单与驱动循环：src/domain/wallet/app-bootstrap.mjs（判定仍在 boot-plan.mjs）
  let _delegatedListenersBound = false;
  let _foregroundResumeBound = false;
  let _deepLinkListenersBound = false;
  let _pendingWcDeepLink = '';
  let _lastResumeWalletId = '';
  let _langRenderBound = false;
  let _capAppBackgrounded = false;
  let _warnedLifecycleBridge = false;

  // 生命周期与启动编排纯判定在 Domain（lifecycle.mjs / boot-plan.mjs / app-bootstrap.mjs）：
  // 浏览器读 NearCAExecution.*，Node 旧单测直接 require；缺桥时不做恢复/轮询/重载（fail-closed）并留痕一次。
  function requireDomainModule(specifier) {
    try { return require(specifier); } catch (_) { return null; }
  }
  let _walletLifecycleDomain = undefined;
  function domainModules() {
    if (_walletLifecycleDomain === undefined) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null;
      _walletLifecycleDomain = ['walletLifecycle', 'walletBootPlan', 'walletAppBootstrap']
        .map((name) => (bridge && bridge[name]) || null).filter(Boolean);
      if (!_walletLifecycleDomain.length && typeof require === 'function') {
        _walletLifecycleDomain = ['./domain/wallet/lifecycle.mjs', './domain/wallet/boot-plan.mjs', './domain/wallet/app-bootstrap.mjs']
          .map(requireDomainModule).filter(Boolean);
      }
      if (!_walletLifecycleDomain.length) console.warn('[lifecycle] Domain lifecycle unavailable; resume/polling disabled (fail-closed)');
    }
    return _walletLifecycleDomain;
  }
  function lifecycleFn(name) {
    const owner = domainModules().find((module) => module && typeof module[name] === 'function');
    return owner ? owner[name] : null;
  }

  // boot-plan 调用：缺桥返回 null，调用点各自按“这一步不做”处理。
  function bootPlan(name, input) { const fn = lifecycleFn(name); return fn ? fn(input) : null; }
  // UI 层生命周期模块：浏览器由 src/app/lifecycle/index.mjs 在 framework-ui 求值时发布到全局，
  // 旧分片是经典脚本无法 import ESM；Node 旧单测没有 DOM，绑定/恢复路径不会走到这里。
  function lifecycleModule(feature) {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = host && host.__NEARCA_LIFECYCLE__;
    if (mod) return mod;
    if (!_warnedLifecycleBridge) {
      _warnedLifecycleBridge = true;
      console.warn('[lifecycle] UI lifecycle module unavailable (' + feature + '); action skipped (fail-closed)');
    }
    return null;
  }
  function isVaultUnlockedNow(st) { return Boolean(st && st.vault && typeof st.vault.isUnlocked === 'function' && st.vault.isUnlocked()); }
  function isAppInBackground() { return Boolean((typeof document !== 'undefined' && document.hidden) || _capAppBackgrounded); }
  function setCapAppBackgrounded(bg) { _capAppBackgrounded = Boolean(bg); }

  // 前台恢复 / 深链：闸门与清单顺序全部来自 Domain（lifecycle / boot-plan），这里只执行动作与挂监听器。
  function dispatchWcDeepLink(rawUrl) {
    if (typeof handleIncomingWcDeepLink !== 'function') return false;
    handleIncomingWcDeepLink(rawUrl, {}).catch(() => {});
    return true;
  }
  function flushPendingWcDeepLink() {
    if (!_pendingWcDeepLink) return false;
    const plan = bootPlan('planPendingDeepLinkFlush', { hasPending: true, locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), hasActiveWallet: Boolean(getState() && getState().getActiveWallet()) });
    if (!plan || plan.flush !== true) return false;
    const rawUrl = _pendingWcDeepLink; _pendingWcDeepLink = '';
    return dispatchWcDeepLink(rawUrl);
  }
  function handleIncomingAppUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return false;
    const wcUri = typeof extractWcPairingUri === 'function' ? extractWcPairingUri(clean) : (/^wc:/i.test(clean) ? clean : '');
    if (!wcUri) return false;
    const plan = bootPlan('planIncomingAppUrl', { hasUrl: true, hasWcUri: true, locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), hasActiveWallet: Boolean(getState() && getState().getActiveWallet()) });
    // 锁屏 / 无钱包 / 判定不可用 → 排队，等解锁后再放行（fail-closed）。
    if (!plan || plan.action !== 'dispatch') { _pendingWcDeepLink = clean; return true; }
    _pendingWcDeepLink = '';
    return dispatchWcDeepLink(clean);
  }
  function initDeepLinkListeners() {
    if (typeof window === 'undefined') return;
    const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    const binding = bootPlan('planDeepLinkBinding', { bound: _deepLinkListenersBound, hasWindow: true, hasCapApp: Boolean(capApp) });
    if (!binding || binding.bind !== true) return;
    _deepLinkListenersBound = true;
    if (typeof capApp.addListener === 'function') {
      try { capApp.addListener('appUrlOpen', (data) => { if (data && data.url) handleIncomingAppUrl(data.url); }); } catch (_) {}
    }
    if (typeof capApp.getLaunchUrl === 'function') {
      Promise.resolve(capApp.getLaunchUrl()).then((res) => { if (res && res.url) handleIncomingAppUrl(res.url); }).catch(() => {});
    }
  }
  // 前台恢复动作表：键与 Domain 的 plan.steps 一一对应，顺序由 Domain 决定。
  const RESUME_ACTIONS = {
    perp_live_feed: () => { if (typeof startPerpLiveFeed === 'function') startPerpLiveFeed(); },
    perp_orderbook: () => { if (typeof refreshPerpOrderbookAndCandlesAsync === 'function') refreshPerpOrderbookAndCandlesAsync().catch(() => {}); },
    perp_account: () => { if (typeof refreshPerpDataAsync === 'function') refreshPerpDataAsync(false).catch(() => {}); },
    limit_orders: () => { if (typeof refreshLimitOrdersAsync === 'function') refreshLimitOrdersAsync(false).catch(() => {}); },
    swap_order_refresh: () => { if (typeof refreshActiveSwapOrderStatus === 'function') refreshActiveSwapOrderStatus(false).catch(() => {}); if (typeof startOrderStatusPolling === 'function') startOrderStatusPolling(false); },
    perp_oneclick_polling: () => { if (typeof resumePerpOneClickDepositPolling === 'function') resumePerpOneClickDepositPolling(); },
    wc_relay: () => { if (typeof reconnectWcRelayerIfNeeded === 'function') reconnectWcRelayerIfNeeded().catch(() => {}); },
    wc_flush_deeplink: () => flushPendingWcDeepLink(),
    balance_sync: () => { if (typeof resumeAutoPriceAndBalanceSyncOnActive === 'function') resumeAutoPriceAndBalanceSyncOnActive(); }
  };
  function handleForegroundResume({ immediateBalanceSync = true, skipPerpAccountRefresh = false } = {}) {
    const st = getState();
    const auth = (typeof _appLockState !== 'undefined' && _appLockState) || {};
    const resumeDecide = lifecycleFn('decideForegroundResume');
    const allowed = Boolean(resumeDecide) && resumeDecide({
      hidden: typeof document !== 'undefined' && Boolean(document.hidden), capBackgrounded: Boolean(_capAppBackgrounded),
      locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), authenticating: Boolean(auth.authenticating),
      hasActiveWallet: Boolean(st.getActiveWallet())
    }).resume === true;
    const switchDecide = lifecycleFn('planWalletSwitchCleanup');
    const switchPlan = switchDecide ? switchDecide({
      previousWalletId: _lastResumeWalletId, nextWalletId: String(st.activeWalletId || ''),
      hasVault: Boolean(st.vaultInitialized && st.vault), vaultUnlocked: isVaultUnlockedNow(st)
    }) : null;
    _lastResumeWalletId = String(st.activeWalletId || '');
    if (!allowed || (switchPlan && switchPlan.blockResume)) return;
    if (switchPlan && switchPlan.switched) { _pendingWcDeepLink = ''; if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); }
    const ord = st.swap && st.swap.activeOrder;
    const pollDecide = lifecycleFn('shouldPollSwapOrder');
    const poll = Boolean(ord && pollDecide) && pollDecide({
      depositAddress: ord.depositAddress, status: ord.status,
      pendingFollowUp: typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(ord),
      followUpFailed: Boolean(ord.followUpFailed)
    }).poll === true;
    const plan = bootPlan('planResumeWork', {
      activeTab: String(st.activeTab || ''), perpSubView: String((st.perp && st.perp.subView) || ''), swapPanelMode: String((st.swap && st.swap.panelMode) || ''),
      pollOrder: poll, hasWcClient: Boolean(st.wc && st.wc.client), wcSheetOpen: Boolean($('sheet-walletconnect')?.classList?.contains('open')), immediateBalanceSync, skipPerpAccountRefresh
    });
    for (const step of (plan && plan.steps) || []) { const run = RESUME_ACTIONS[step]; if (typeof run === 'function') run(); }
  }
  function initForegroundResumeSync() {
    initDeepLinkListeners();
    const binding = bootPlan('planForegroundResumeBinding', { bound: _foregroundResumeBound, lockStateBound: Boolean(typeof _appLockState !== 'undefined' && _appLockState && _appLockState.lifecycleBound), hasWindow: typeof window !== 'undefined' });
    if (!binding || binding.proceed !== true) return;
    _foregroundResumeBound = true;
    if (binding.bindListeners !== true) return;
    const onResume = () => { handleForegroundResume({ immediateBalanceSync: true }); };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) { if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); return; }
      onResume();
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', onResume);
      const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (capApp && typeof capApp.addListener === 'function') {
        try {
          capApp.addListener('appStateChange', (stateInfo) => {
            const isActive = Boolean(stateInfo && stateInfo.isActive);
            _capAppBackgrounded = !isActive;
            if (!isActive) { if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); } else { onResume(); }
          });
        } catch (_) {}
      }
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVisibilityChange);
  }

  // open-tx-detail 需要按数据源挑数组，留在旧层（路由表用 dataset 逃生口调用它）。
  function openTxDetailFromDataset(ds = {}) {
    const src = ds.txSource || 'token';
    const idx = Number(ds.txIdx);
    const arr = (src === 'mining'
      ? _lastMiningNormalizedPayouts
      : (src === 'modal'
        ? (getState().txModal?.items || [])
        : (src === 'swap' ? getSwapHistoryItems(getState().getActiveWallet()) : _lastTokenDetailMergedItems))) || [];
    const item = (Number.isInteger(idx) && arr[idx]) || (ds.txHash ? arr.find((x) => x && x.txHash === ds.txHash) : null);
    const backId = src === 'modal' ? 'sheet-tx-history' : (src === 'mining' ? 'sheet-mining-pro' : (src === 'swap' ? '' : 'sheet-token-detail'));
    if (item) openTxDetailSheet(item, backId);
  }
  const LIFECYCLE_LOCAL_HANDLERS = { openTxDetailFromDataset };
  // 路由表只写处理器名；这里按名解析（旧层在 IIFE 末尾把全部 handler 挂到 root / root.NearCAUI，事件发生时必然已就绪）。
  function resolveLifecycleHandler(name) {
    const local = LIFECYCLE_LOCAL_HANDLERS[name];
    if (typeof local === 'function') return local;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    if (host && typeof host[name] === 'function') return host[name];
    const ui = host && host.NearCAUI;
    return ui && typeof ui[name] === 'function' ? ui[name] : null;
  }
  function initDelegatedEventListeners() {
    const binding = bootPlan('planDelegatedBinding', { bound: _delegatedListenersBound, hasDocument: typeof document !== 'undefined' && typeof document.addEventListener === 'function' });
    if (!binding || binding.bind !== true) return;
    _delegatedListenersBound = true;
    const mod = lifecycleModule('delegated-events');
    if (!mod) return;
    mod.attachDelegatedEvents({
      doc: document, resolve: resolveLifecycleHandler,
      onMissing: (name) => console.warn('[lifecycle] missing handler for data-action:', name)
    });
  }
  function renderAll() {
    const st = getState();
    const isOpen = (id) => Boolean($(id)?.classList?.contains('open'));
    renderOnboardingVisibility();
    if (st.getActiveWallet()) {
      renderHeaderAndHero();
      if (st.activeTab === 'wallet') renderUnifiedAssetList();
      if (st.activeTab === 'swap') { if (st.swap.panelMode === 'limit') renderLimitOrderView(); else renderSwapView(); }
      if (st.activeTab === 'perp') renderPerpView();
      if (st.activeTab === 'earn') renderEarnView();
      if (st.activeTab === 'hub') renderHubView();
      const headSheets = [['sheet-token-detail', renderTokenDetailSheet], ['sheet-tx-history', renderTxHistorySheet], ['sheet-tx-detail', renderTxDetailSheet], ['sheet-receive', renderReceiveSheet], ['sheet-wallets', renderWalletSwitcherList], ['sheet-contacts', renderContactsList], ['sheet-token-picker', renderTokenPickerList], ['sheet-perp-markets', renderPerpMarketsSheet], ['sheet-perp-funding', renderPerpFundingSheet], ['sheet-dapp-browser', renderDAppCatalog]];
      for (const [id, render] of headSheets) if (isOpen(id)) render();
      if (isOpen('sheet-mining-pro')) { renderMiningWatchlist(); renderMiningPoolSelector(); renderMiningNetworkBar(); renderMiningTelemetry(); }
      if (isOpen('sheet-sol-rent')) renderSolRentList();
      if (isOpen('sheet-near-storage')) renderNearStorageList();
      if (isOpen('sheet-wallet-addresses')) renderHubView();
      if (isOpen('sheet-near-account')) renderNearAccountSummary(st.getActiveWallet());
      if (isOpen('sheet-walletconnect')) { renderWcCards(); renderWcSessions(); }
      if (isOpen('sheet-earn-stake') && st.activeTab !== 'earn') renderEarnView();
      if (isOpen('sheet-send')) {
        if (typeof handleSendRecipientInput === 'function' && $('send-recipient-input')?.value) handleSendRecipientInput();
        else if (typeof updateSendRoutePreview === 'function') updateSendRoutePreview(false);
      }
      if (isOpen('sheet-backup') && typeof setBackupRevealState === 'function' && typeof _backupRevealActive !== 'undefined') {
        setBackupRevealState(_backupRevealActive);
      }
      if (isOpen('sheet-dapp-approve') && typeof renderDAppApproveSheet === 'function') renderDAppApproveSheet();
      if (isOpen('sheet-confirm-dialog') && typeof renderConfirmDialogSheet === 'function') renderConfirmDialogSheet();
    }
  }
  async function ensureWalletVaultAsync(st) {
    const infra = getInfra();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    // 建/迁移 vault 的编排在 Domain（lifecycle.bootstrapWalletVault）；这里只注入 infra 与 dev 开关。
    const bootstrap = lifecycleFn('bootstrapWalletVault');
    if (!infra || !fw || typeof fw.splitWalletState !== 'function' || !bootstrap) return;
    let devEnabled = false;
    try { devEnabled = typeof localStorage !== 'undefined' && localStorage.getItem('near_ca_vault_dev') === '1'; } catch (_) {}
    const result = await bootstrap({ infra, state: st, splitWalletState: fw.splitWalletState, devEnabled });
    if (result && result.status === 'failed' && typeof showToast === 'function') {
      showToast(t('安全保险柜暂不可用，本次仍使用旧存储；请重试', 'Secure vault unavailable; using legacy storage this session.'));
    }
  }

  // 启动标志：静态（WC 会话 / SW 模式）与动态（secret / 锁 / 联网 / 在途订单）都由 Domain 判定，这里只摊平入参。
  function bootFlags(st) {
    const infra = getInfra();
    const hasWcSessions = Boolean(infra && typeof infra.hasWalletConnectSessions === 'function' && infra.hasWalletConnectSessions());
    const activeW = st.getActiveWallet(), ord = st.swap && st.swap.activeOrder;
    return bootPlan('planBootFlags', {
      hasServiceWorker: typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker),
      protocol: typeof location !== 'undefined' ? String(location.protocol || '') : '',
      hostname: typeof location !== 'undefined' ? String(location.hostname || '') : '', hasWcSessions,
      vaultInitialized: Boolean(st.vaultInitialized), vaultAvailable: Boolean(st.vault),
      vaultUnlocked: isVaultUnlockedNow(st), hasActiveWallet: Boolean(activeW),
      lockRequired: Boolean(activeW && shouldEnableAppLockForWallet(activeW)),
      activeOrder: ord && ord.depositAddress ? {
        depositAddress: ord.depositAddress, status: ord.status, followUpFailed: Boolean(ord.followUpFailed),
        pendingFollowUp: typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(ord)
      } : null
    }) || { serviceWorker: 'skip', hasWcSessions, applySecrets: false, engageLock: Boolean(activeW), clearLock: !activeW, allowNetwork: false, hasActiveOrder: false, pollOrder: false };
  }

  // 动作名与 Domain 的 BOOT_ACTION_BY_STEP 一一对应（dashboard 由 app-bootstrap.bootRegisterGaps 校验）。
  // 只有 vault 初始化是异步的；其余同步执行，避免插入额外微任务改变启动时序。
  const BOOT_ACTIONS = {
    ensureWalletVault: (st) => ensureWalletVaultAsync(st),
    initState: (st) => { st.initState(); },
    showLoadErrorNotice: (st) => {
      const notice = bootPlan('classifyLoadErrorNotice', st.walletLoadError);
      if (typeof showToast !== 'function') return;
      if (notice === 'legacy_secrets') showToast(t('旧版钱包数据含私钥，已阻止加载；请启用系统安全存储后重试', 'Legacy wallet data contains secrets and was blocked. Enable secure storage and retry.'));
      else if (notice === 'scan_incomplete') showToast(t('钱包数据安全检查未完成，已阻止加载；请重试', 'Wallet data failed the secret scan and was not loaded. Please retry.'));
    },
    loadPerpIntervalPrefs: () => { if (typeof loadPerpIntervalPrefs === 'function') loadPerpIntervalPrefs(); },
    bindDelegatedEvents: () => initDelegatedEventListeners(),
    initHomePullToRefresh: () => initHomePullToRefresh(),
    initAppSecurityLifecycle: () => initAppSecurityLifecycle(),
    initForegroundResumeSync: () => initForegroundResumeSync(),
    bindLanguageRender: (st) => { _langRenderBound = true; st.onLanguageChange(() => renderAll()); },
    renderAll: () => renderAll(),
    applyVaultSecrets: (st) => {
      const secretPayload = typeof st.applyVaultSecrets !== 'function' ? null : (typeof st.vault.getSecretPayload === 'function' ? st.vault.getSecretPayload() : null);
      if (secretPayload && st.applyVaultSecrets(secretPayload)) renderAll();
    },
    engageAppLock: (st) => { st._deferredBootSync = true; engageAppLock(true); },
    clearAppLock: () => clearAppLock(),
    refreshAllBalances: () => { refreshAllBalancesAsync(false); },
    prefetchPerpData: (st) => {
      if (typeof setTimeout !== 'function' || typeof window === 'undefined' || typeof document === 'undefined') return;
      const prefetchTm = setTimeout(() => { if (st.getActiveWallet()) refreshPerpDataAsync(false).catch(() => {}); }, 600);
      if (prefetchTm && typeof prefetchTm.unref === 'function') prefetchTm.unref();
    },
    renderSwapOrderCard: () => renderSwapOrderCard(),
    startOrderStatusPolling: () => startOrderStatusPolling(),
    startAutoPriceAndBalanceSync: () => startAutoPriceAndBalanceSync(),
    connectWalletRelay: () => { if (typeof setTimeout === 'function') setTimeout(() => { ensureWcReady().catch(() => {}); }, 2500); },
    unregisterServiceWorker: () => { const mod = lifecycleModule('service-worker'); if (mod) mod.unregisterServiceWorker({ navigatorRef: navigator }); },
    registerServiceWorker: () => {
      const mod = lifecycleModule('service-worker');
      if (!mod) return;
      mod.registerServiceWorker({
        navigatorRef: navigator, windowRef: typeof window !== 'undefined' ? window : null,
        getState, $, isAppLocked, getLockState: () => (typeof _appLockState !== 'undefined' ? _appLockState : null), lifecycleFn, showToast, t
      });
    }
  };

  // 启动编排：步骤顺序 / 是否执行 / 标志替换时机全部来自 Domain；这里只把动作名接上实现。
  async function bootstrapApp() {
    const runSequence = lifecycleFn('runBootSequence');
    if (typeof runSequence !== 'function') {
      console.warn('[boot] Domain app-bootstrap unavailable; boot aborted (fail-closed)');
      return;
    }
    const st = getState();
    // 渲染前只用 lang 绑定标志；render 跑完再换成完整启动标志（secret/锁/联网/订单）。
    await runSequence({
      plan: lifecycleFn('planBootStep'), flags: { langRenderBound: _langRenderBound },
      actions: BOOT_ACTIONS, context: st,
      flagsAfterStep: (step) => (step === 'render' ? bootFlags(st) : null)
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('DOMContentLoaded', bootstrapApp);
  }
  const NearCAUI = {
  bootstrapApp, initHomePullToRefresh, loadScriptOnce, ensureEthersLoaded, ensureQrcodeLoaded, ensureMiningProLoaded, formatTokenPrice, formatUsd, renderAll, switchTab, toggleLanguage,
  detectDeviceBiometricProfileAsync, registerOrVerifyWebAuthnPasskeyAsync, requestBiometricAuth, verifySecurityAuthAsync, APP_LOCK_TIMEOUT_MS, shouldEnableAppLockForWallet, engageAppLock, clearAppLock, isAppLocked, unlockAppLockNow, handleAppVisibilityChange,
  setBackgroundPrivacyBlur, renderHubBiometricCardAsync, testBiometricAuthNow, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, getMergedTokenHistoryItems, computePtrPullDistance, getExplorerAddressUrl, getExplorerTxUrl, startAutoPriceAndBalanceSync,
  stopAutoPriceAndBalanceSync, buildAllOnChainAssetGroups, buildAggregatedAssetGroups, partitionDustAssetGroups, toggleHomeDustAssets, renderUnifiedAssetList, openTokenDetailSheet, setTokenDetailChain, renderTokenDetailSheet, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet,
  openTxDetailSheet, navigateBackFromTxHistory, navigateBackFromTxDetail, tokenDetailAction, copyTokenDetailAddress, recordWalletActivity, openSendSheet, setSendTargetEvmChain, handleSendAmountInput, applySendMaxSpendableFix, setSendMaxAmount,
  resolveEffectiveSendGasPlan, prefetchSendLiveGasAsync, executeUnifiedSend, openReceiveSheet, renderSwapView, renderSwapOrderCard, refreshActiveSwapOrderStatus, clearActiveSwapOrder, getTargetChainGasReserveInfo, computeNetSwapOutput, toggleSwapDetails,
  toggleSwapRateOrientation, setSwapGasReserveMode, fetchLiveSwapQuoteAsync, toggleFavoriteSwapToken, renderTokenPickerList, isSwapOriginSupported, validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable,
  resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, setSwapMaxAmount, applySwapMaxSpendableFix, setLimitMaxAmount, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact, formatPoolApyText, executeActiveSwap,
  resumeActiveSwapFollowUp, setSwapPanelMode, setLimitChain, openLimitTokenPicker, renderLimitOrderView, resolveLimitPriceOrientation, toggleLimitPriceOrientation, evaluateLimitOrderState, stepLimitDclPoint, applyLimitRateOffset, applyLimitRateOffsetByIndex,
  toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitMarketContextAsync, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, renderPerpView, renderPerpOverviewPanel,
  renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime, formatPerpAxisTime, inspectPerpCandle, clearPerpCandleInspection, loadOlderPerpCandlesAsync, clearPerpOverviewSearch, clearPerpMarketSearch, renderPerpMarketsSheet,
  handlePerpMarginInput, handlePerpLimitPriceInput, evaluatePerpOrderState, evaluatePerpOrderUI, refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, openPerpMarketsSheet, selectPerpMarket, backToPerpOverview, openPerpTradeScreen, handlePerpOverviewSearch,
  setPerpOverviewCategory, togglePerpOverviewSort, togglePerpFavorite, toggleCurrentPerpFavorite, setPerpSide, setPerpMarginMode, setPerpOrderType, updatePerpTpSlEstimateTooltip, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage,
  setPerpMarginPercent, togglePerpInputUnit, syncPerpInputUnitUI, fillPerpLimitPrice, setPerpBottomTab, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, reversePerpPositionUI,
  executePerpBatchAction, cancelPerpOrderUI, setPerpChartInterval, openPerpIntervalSheet, togglePerpIntervalEditMode, handlePerpIntervalPick, loadPerpIntervalPrefs, savePerpIntervalPrefs, setPerpMarketFilter, openPerpFundingSheet, setPerpFundingTab,
  quickTransferSpotToPerpUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState, evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, schedulePerpOneClickQuote,
  startPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, stopPerpOneClickDepositPolling, executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, refreshStakingMetrics, ensureStakingMetricsFresh, refreshEarnMetricsAsync, renderEarnView,
  setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, selectStakingPool, executeSelectedStake, executeEarnPositionAction, openMiningProSheet, runMiningDeepQuery, openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri,
  pairWalletConnectUri, approveWcProposal, rejectWcProposal, approveWcRequest, rejectWcRequest, disconnectWcSession, openQrScannerSheet, closeQrScannerSheet, triggerQrScannerFileInput, handleQrScannerFileSelect, parseScannedAddressPayload,
  handleQrScanResultAsync, openContactsSheet, openSolRentReclaimSheet, openNearStorageReclaimSheet, scanNearStorageReclaimUI, toggleNearStorageItem, executeNearStorageReclaimUI, openWalletSwitcherSheet, switchActiveWallet, openBackupKeysSheet, toggleBackupKeysReveal,
  openWalletAddressesSheet, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, openNearAccountSheet, checkNearDomainAvailabilityUI, toggleNearBindDrawer, toggleWcAdvancedSettings, registerNearDomainFromHub, bindNearDomainFromHub, openNearAccessKeysSheet, refreshNearAccessKeysSheet,
  deleteNearAccessKeyFromSheet, generateRotateMnemonicInSheet, addNearMnemonicKeyOnlyFromSheet, confirmRotateNearAccountKey, toggleTokenPickerMoreChains, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins,
  confirmDAppApproval, rejectDAppApproval, setTokenPickerChain, renderNearAccountSummary, renderMiningTelemetry, isAppInBackground, openSheet, closeAllSheets, showConfirmDialogAsync, dismissConfirmDialog, extractWcPairingUri,
  handleIncomingWcDeepLink, reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata,
  };
  const globalHandlers = {
  switchTab, toggleLanguage, openCreateWalletFlow, confirmCreateWallet, openImportWalletFlow, validateOnboardImportLive, confirmImportWallet, cancelOnboardSubPanel, copyPendingMnemonic, openWalletSwitcherSheet, switchActiveWallet,
  deleteWalletById, startAdditionalWalletCreate, startAdditionalWalletImport, openBackupKeysSheet, toggleBackupKeysReveal, openWalletAddressesSheet, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, openNearAccountSheet, checkNearDomainAvailabilityUI, toggleNearBindDrawer,
  toggleWcAdvancedSettings, openNearAccessKeysSheet, refreshNearAccessKeysSheet, deleteNearAccessKeyFromSheet, generateRotateMnemonicInSheet, addNearMnemonicKeyOnlyFromSheet, confirmRotateNearAccountKey, testBiometricAuthNow, unlockAppLockNow, copyTextValue, copyActiveNearId,
  jumpToNearDomainManager, focusMpcInspector, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, getMergedTokenHistoryItems, computePtrPullDistance, getExplorerAddressUrl, getExplorerTxUrl, startAutoPriceAndBalanceSync, stopAutoPriceAndBalanceSync,
  openTokenDetailSheet, setTokenDetailChain, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet, openTxDetailSheet, navigateBackFromTxHistory, navigateBackFromTxDetail, tokenDetailAction, copyTokenDetailAddress, openTokenDetailPool, recordWalletActivity,
  quickActionSwapFromEntry, quickActionSendFromEntry, openSendSheet, setSendTargetEvmChain, handleSendAssetChange, updateSendAvailabilityUI, handleSendRecipientInput, setSendMaxAmount, handleSendAmountInput, applySendMaxSpendableFix, pasteToSendAddress,
  executeUnifiedSend, openReceiveSheet, selectReceiveNetwork, copyReceiveAddress, setSwapSlippage, toggleSwapDetails, toggleSwapRateOrientation, setSwapGasReserveMode, handleSwapRecipientInput, handleSwapAmountInput, setSwapMaxAmount,
  applySwapMaxSpendableFix, flipSwapTokens, openTokenPicker, setTokenPickerChain, toggleFavoriteSwapToken, renderTokenPickerList, selectSwapToken, executeActiveSwap, copySwapOrderDeposit, refreshActiveSwapOrderStatus, submitSwapOrderTxHash,
  resumeActiveSwapFollowUp, clearActiveSwapOrder, setSwapPanelMode, setLimitChain, openLimitTokenPicker, handleLimitInput, handleLimitRateInput, setLimitMaxAmount, flipLimitTokens, toggleLimitPriceOrientation, applyLimitRateOffset,
  applyLimitRateOffsetByIndex, stepLimitDclPoint, toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, isSwapOriginSupported,
  validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable, resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact,
  formatPoolApyText, renderLimitOrderView, resolveLimitPriceOrientation, evaluateLimitOrderState, refreshLimitMarketContextAsync, renderPerpView, renderPerpOverviewPanel, renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime,
  formatPerpAxisTime, inspectPerpCandle, clearPerpCandleInspection, loadOlderPerpCandlesAsync, clearPerpOverviewSearch, clearPerpMarketSearch, renderPerpMarketsSheet, handlePerpMarginInput, handlePerpLimitPriceInput, evaluatePerpOrderState, evaluatePerpOrderUI,
  refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, openPerpMarketsSheet, selectPerpMarket, backToPerpOverview, openPerpTradeScreen, handlePerpOverviewSearch, setPerpOverviewCategory, togglePerpOverviewSort, togglePerpFavorite, toggleCurrentPerpFavorite,
  setPerpSide, setPerpMarginMode, setPerpOrderType, updatePerpTpSlEstimateTooltip, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage, setPerpMarginPercent, togglePerpInputUnit, syncPerpInputUnitUI, fillPerpLimitPrice,
  setPerpBottomTab, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, reversePerpPositionUI, executePerpBatchAction, cancelPerpOrderUI, setPerpChartInterval, openPerpIntervalSheet,
  togglePerpIntervalEditMode, handlePerpIntervalPick, loadPerpIntervalPrefs, savePerpIntervalPrefs, setPerpMarketFilter, openPerpFundingSheet, setPerpFundingTab, quickTransferSpotToPerpUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState,
  evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, schedulePerpOneClickQuote, startPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, stopPerpOneClickDepositPolling,
  executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, refreshStakingMetrics, setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, selectStakingPool, setEarnMaxAmount, updateEarnEstimatedOut, executeSelectedStake,
  executeEarnPositionAction, registerNearDomainFromHub, bindNearDomainFromHub, openMiningProSheet, setMiningPoolKey, saveCurrentMinerAddress, selectSavedMiner, removeSavedMiner, runMiningDeepQuery, openContactsSheet, openContactsPicker,
  openSolRentReclaimSheet, scanSolRentReclaimUI, toggleSolRentItem, executeSolRentReclaimUI, openNearStorageReclaimSheet, scanNearStorageReclaimUI, toggleNearStorageItem, executeNearStorageReclaimUI, addContactFromSheet, deleteContactById, pickContactAddress,
  openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri, pairWalletConnectUri, approveWcProposal, rejectWcProposal, approveWcRequest, rejectWcRequest, disconnectWcSession, openQrScannerSheet, closeQrScannerSheet,
  triggerQrScannerFileInput, handleQrScannerFileSelect, parseScannedAddressPayload, handleQrScanResultAsync, toggleTokenPickerMoreChains, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins,
  confirmDAppApproval, rejectDAppApproval, renderNearAccountSummary, renderMiningTelemetry, isAppInBackground, openSheet, closeAllSheets, showConfirmDialogAsync, dismissConfirmDialog, extractWcPairingUri, handleIncomingWcDeepLink,
  reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata,
  };
  if (root) {
    root.NearCAUI = NearCAUI;
    root.NearCA = root.NearCA || {};
    root.NearCA.ui = NearCAUI;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.NearCAUI = NearCAUI;
    globalThis.NearCA = globalThis.NearCA || {};
    globalThis.NearCA.ui = NearCAUI;
    Object.assign(globalThis, globalHandlers);
  }
  if (typeof window !== 'undefined') {
    window.NearCAUI = NearCAUI;
    window.NearCA = window.NearCA || {};
    window.NearCA.ui = NearCAUI;
    Object.assign(window, globalHandlers);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NearCAUI;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);