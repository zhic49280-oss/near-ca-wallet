  // ==================== 永续交易页接线层 ====================
  // 渲染：Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel / 票面 meta 面板）。
  // 编排：src/domain/perps/{live-controller,trade-actions,trade-preview,trade-exec,market-data}.mjs；
  // 实时传输：src/infra/hyperliquid/perp-ws-feed.mjs。
  // 本分片只留：state 写入、全局入口函数与 Preact 刷新信号。

  const PERP_WS_URL = 'wss://api.hyperliquid.xyz/ws';

  const unrefTimer = (tm) => { if (tm && typeof tm.unref === 'function') tm.unref(); return tm; };
  const perpTimers = {
    setTimeout: (fn, ms) => unrefTimer(setTimeout(fn, ms)),
    clearTimeout: (handle) => clearTimeout(handle),
    setInterval: (fn, ms) => unrefTimer(setInterval(fn, ms)),
    clearInterval: (handle) => clearInterval(handle)
  };

  /** Domain 执行器：优先桥接出口（同 bundle 的 NearCAExecution.perps），桥缺该符号时回落直接模块（Node 单测）。 */
  function perpFlowFn(name) {
    const viaBridge = perpDomainFn(name);
    if (viaBridge) return viaBridge;
    const mod = typeof safeRequire === 'function' ? safeRequire('./domain/perps/index.mjs') : null;
    return mod && typeof mod[name] === 'function' ? mod[name] : null;
  }

  // Preact 视图的刷新信号：框架契约事件 `nexus:state-updated`（useWalletState 的订阅源）。
  // 旧层 emitStateTopic 依赖 NearCAFramework.notifyFrameworkState，而浏览器里那个全局是命名空间对象
  // （该影子挂在 default 上），所以这里直接派发同一契约事件，保证票面/弹窗由 state 重绘。
  function notifyPerpPreact(topic = 'perp') {
    if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topic, topics: [topic] } }));
    } catch (_) {}
  }

  // 语言切换后重绘 Preact 托管的票面/弹窗。
  if (typeof getState === 'function' && typeof getState().onLanguageChange === 'function') {
    getState().onLanguageChange(() => notifyPerpPreact('perp'));
  }

  function isPerpTradeViewActive() {
    const st = getState();
    if (!st || st.activeTab !== 'perp' || st.perp.subView !== 'trade') return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    return !(typeof isAppInBackground === 'function' && isAppInBackground());
  }

  /** 当前钱包的 Hyperliquid 地址（webData2 订阅与账户帧归属判定共用）。 */
  function perpEvmAddress(walletOverride) {
    const wallet = walletOverride || getState().getActiveWallet();
    const contracts = getContracts();
    return wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function'
      ? contracts.resolveWalletEvmSender(wallet)
      : '';
  }

  /** 现货→合约划转按钮忙碌态：旧层负责 DOM，动作编排只发信号。 */
  function setPerpTransferBusy(triggerEl, busy, text = '') {
    if (typeof document === 'undefined') return;
    const btns = triggerEl && typeof triggerEl.closest === 'function'
      ? [triggerEl.closest('button') || triggerEl]
      : Array.from(document.querySelectorAll('#perp-spot-banner button, #perp-wd-spot-banner button'));
    btns.forEach((b) => {
      if (busy) {
        if (b.dataset && b.dataset.perpPrevText === undefined) b.dataset.perpPrevText = b.textContent;
        b.disabled = true;
        b.textContent = text;
      } else {
        b.disabled = false;
        if (b.dataset && b.dataset.perpPrevText !== undefined) {
          b.textContent = b.dataset.perpPrevText;
          delete b.dataset.perpPrevText;
        }
      }
    });
  }

  // ---------- 实时会话 + 行情装载（Domain 编排，传输走 Infra） ----------
  const createPerpLive = perpDomainFn('createPerpLiveController');
  const perpLive = createPerpLive ? createPerpLive({
    getState,
    getHyperliquid,
    getInfra,
    domainFn: (name) => perpDomainFn(name),
    isActive: isPerpTradeViewActive,
    evmAddress: perpEvmAddress,
    formatPx: formatPerpPx,
    notify: () => notifyPerpPreact('perp'),
    renderView: () => renderPerpView(),
    getMarket: getSelectedPerpMarket,
    getChartHost: () => $('perp-chart-svg'),
    renderChart: (host, candles, market, selIdx) => {
      if (typeof renderPerpChartHost === 'function') renderPerpChartHost(host, candles, market, selIdx);
    },
    renderChartCandles: (candles) => {
      const host = $('perp-chart-svg');
      if (!host || (host.dataset && host.dataset.interacting === '1') || typeof renderPerpChartHost !== 'function') return;
      renderPerpChartHost(host, candles, getSelectedPerpMarket(), getState().perp.inspectedCandleIdx);
    },
    renderCandleDetail: (candles, selIdx) => { if (typeof renderPerpCandleDetailBar === 'function') renderPerpCandleDetailBar(candles, selIdx); },
    refresh: () => refreshPerpDataAsync(false).catch(() => {}),
    renderBottom: () => renderPerpBottomList(),
    evaluateOrder: (sync) => evaluatePerpOrderUI(sync),
    updateFunding: () => { if (typeof updatePerpFundingCountdown === 'function') updatePerpFundingCountdown(); },
    stopChartMotion: () => { if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion(); },
    saveIntervalPrefs: () => { if (typeof savePerpIntervalPrefs === 'function') savePerpIntervalPrefs(); },
    emit: (topic) => { if (typeof getState().emitStateTopic === 'function') getState().emitStateTopic(topic); },
    renderOrderbook: () => renderPerpOrderbook(),
    timers: perpTimers,
    wsUrl: PERP_WS_URL,
    WebSocketImpl: typeof WebSocket === 'function' ? WebSocket : null
  }) : null;

  const refreshPerpOrderbookAndCandlesAsync = () => (perpLive ? perpLive.refreshMarket() : Promise.resolve());
  const loadOlderPerpCandlesAsync = () => (perpLive ? perpLive.backfillOlder() : Promise.resolve());
  const startPerpLiveFeed = () => { if (perpLive) perpLive.start(); };
  const stopPerpLiveFeed = () => { if (perpLive) perpLive.stop(); };
  const pausePerpRealtime = stopPerpLiveFeed;
  const setPerpChartInterval = (interval) => { if (perpLive) perpLive.setChartInterval(interval); };

  // ---------- 交易动作（Preview → 生物识别 → 链上提交的编排在 Domain） ----------
  // 合约市场元数据：先用已缓存的 markets，缺失时拉一次 /meta 并回填 state。
  async function ensurePerpMarketForCoin(coin) {
    const st = getState();
    const hl = getHyperliquid();
    let market = (st.perp.markets || []).find((m) => m.name === coin);
    if (!market && hl && typeof hl.fetchHlMarkets === 'function') {
      const mkts = await hl.fetchHlMarkets();
      st.perp.markets = mkts;
      market = mkts.find((m) => m.name === coin) || null;
    }
    return market;
  }

  const createPerpTradeActions = perpDomainFn('createPerpTradeActions');
  const perpTrade = createPerpTradeActions ? createPerpTradeActions({
    getState,
    flowFn: perpFlowFn,
    getMarket: getSelectedPerpMarket,
    getHyperliquid,
    t,
    toast: showToast,
    renderView: () => renderPerpView(),
    renderBottom: () => renderPerpBottomList(),
    notify: () => notifyPerpPreact('perp'),
    openSheet,
    closeSheets: () => closeAllSheets(),
    resetForm: () => { resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true }); renderPerpView(); },
    openTxPreview: typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null,
    verifyAuth: (wallet, label) => verifySecurityAuthAsync(wallet, label),
    closeTxModal: () => { if (typeof closeTxFlowModal === 'function') closeTxFlowModal(); },
    createStepper: typeof createTxStepperController === 'function' ? createTxStepperController : null,
    ensureEthersLoaded,
    confirm: typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync : null,
    domainFn: (name) => perpDomainFn(name),
    ensureMarket: (coin) => ensurePerpMarketForCoin(coin),
    refresh: () => refreshPerpDataAsync(false).catch(() => {}),
    friendlyError: (err, zh, en) => {
      const contracts = getContracts();
      return contracts && typeof contracts.toUserFriendlyError === 'function'
        ? contracts.toUserFriendlyError(err, zh, en)
        : t(zh, en);
    },
    evaluateOrder: (sync) => evaluatePerpOrderUI(sync),
    setTransferBusy: setPerpTransferBusy
  }) : null;

  const {
    executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, reversePerpPositionUI,
    cancelPerpOrderUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, executePerpBatchAction,
    quickTransferSpotToPerpUI, formatPerpError, tpslToastText
  } = perpTrade || {};

  // ---------- 市场弹窗 / 切币 ----------
  // 合约 sheet 的行渲染由 Preact（PerpMarketsSheetPanel）单源完成；这里只同步搜索/筛选状态。
  function renderPerpMarketsSheet() {
    const st = getState();
    const listEl = $('perp-market-list');
    if (!listEl) return;
    const q = String($('perp-market-search')?.value || st.perp.marketSearch || '').trim().toUpperCase();
    st.perp.marketSearch = q;
    if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.toggle('hidden', q.length === 0);
    const activeFilter = st.perp.marketFilter || 'hot';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#perp-market-filters [data-mkt-filter]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-mkt-filter') === activeFilter);
      });
    }
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountPerpMarketsSheetPanel === 'function') fw.mountPerpMarketsSheetPanel(listEl, {});
    else if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
  }

  function openPerpMarketsSheet() {
    const st = getState();
    st.perp.marketSearch = '';
    if ($('perp-market-search')) $('perp-market-search').value = '';
    if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.add('hidden');
    renderPerpMarketsSheet();
    openSheet('sheet-perp-markets');
    if (!st.perp.markets.length) refreshPerpDataAsync(false).then(() => renderPerpMarketsSheet()).catch(() => {});
  }

  function selectPerpMarket(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') _perpOverviewScrollY = readPerpViewportScrollY();
    const nextCoin = String(coin || 'BTC');
    const changedCoin = nextCoin !== st.perp.selectedCoin;
    st.perp.selectedCoin = nextCoin;
    st.perp.subView = 'trade';
    resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true });
    Object.assign(st.perp, { inspectedCandleIdx: null, chartOffsetFromEnd: 0, chartVisibleCount: 48, marketSearch: '' });
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    if ($('perp-market-search')) $('perp-market-search').value = '';
    if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.add('hidden');
    if (changedCoin) st.perp.orderbook = null;
    if (typeof st.getCachedPerpCandles === 'function') st.perp.candles = st.getCachedPerpCandles(nextCoin, st.perp.chartInterval || '15m') || [];
    else if (changedCoin) st.perp.candles = [];
    if (typeof st.loadCachedPerpSnapshot === 'function') st.loadCachedPerpSnapshot();
    const prefsOf = perpDomainFn('resolvePerpPositionLeveragePrefs');
    const position = st.perp.account && Array.isArray(st.perp.account.positions)
      ? st.perp.account.positions.find((p) => p.coin === nextCoin)
      : null;
    const prefs = prefsOf && position ? prefsOf(position) : null;
    if (prefs && prefs.marginMode) st.perp.marginMode = prefs.marginMode;
    if (prefs && prefs.leverage) st.perp.leverage = prefs.leverage;
    closeAllSheets();
    renderPerpView();
    scrollPerpViewportTo(0);
    startPerpLiveFeed();
    notifyPerpPreact('perp');
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
  }

  // 启动时通知一次：框架 bundle 先于旧层加载，Preact 的票面 meta 需要这次 state 信号补齐数值。
  notifyPerpPreact('perp');
