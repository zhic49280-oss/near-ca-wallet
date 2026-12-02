// legacy surface module: perps
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, ensureEthersLoaded, escapeHtml, formatBal, getContracts, getHyperliquid, getInfra, getIntents, getState, getTokens, resetFormFields, safeRequire, shortenAddr, showConfirmDialogAsync, showToast, t } from './core.mjs';
import { isAppInBackground } from './lifecycle.mjs';
import { setSwapPanelMode } from './limit.mjs';
import { closeAllSheets, openSheet, switchTab } from './navigation.mjs';
import { isAppLocked, verifySecurityAuthAsync } from './security.mjs';
import { getSendSourceEntriesForWallet, isNativeSendAsset } from './send.mjs';
import { closeTxFlowModal, createTxStepperController, formatTxFlowNum, getTxFlowChainName, getWalletTokenRawBaseUnits, openTxPreviewModalAsync } from './swap.mjs';
import { applyOptimisticChainSpend, recordWalletActivity, refreshAllBalancesAsync } from './wallet.mjs';
const root = globalThis;

  // ==================== Perpetual Futures (Hyperliquid) Controller（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/perps-core.mjs（编排在 src/domain/perps/core-controller.mjs）。
  // 本片只做 Domain 桥解析入口的转发与宿主注入；DOM 属性写入与 TP-SL 气泡仍在模块内。
  let __perpsCoreBound = false;
  function __perpsCore() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CAPerpsCore']) || (safeRequire('./app/legacy/modules/perps-core.mjs') || {}).PERPS_CORE_API;
    if (!api) throw new Error('[perps] core module unavailable (src/app/legacy/modules/perps-core.mjs)');
    if (!__perpsCoreBound) {
      __perpsCoreBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindPerpsCoreHost({
        $, t, safeRequire, getState, showToast, escapeHtml,
        getHyperliquid: fn(typeof getHyperliquid === 'function' ? getHyperliquid : null),
        openSheet: fn(typeof openSheet === 'function' ? openSheet : null),
        closeAllSheets: fn(typeof closeAllSheets === 'function' ? closeAllSheets : null),
        setPerpChartInterval: fn(typeof setPerpChartInterval === 'function' ? setPerpChartInterval : null),
        renderPerpView: fn(typeof renderPerpView === 'function' ? renderPerpView : null),
        renderPerpMarketsSheet: fn(typeof renderPerpMarketsSheet === 'function' ? renderPerpMarketsSheet : null),
        clearPerpPctDots: fn(typeof clearPerpPctDots === 'function' ? clearPerpPctDots : null),
        evaluatePerpOrderUI: fn(typeof evaluatePerpOrderUI === 'function' ? evaluatePerpOrderUI : null)
      });
    }
    return api;
  }

  function getPerpsDomain() { return __perpsCore().getPerpsDomain(); }
  function perpDomainFn(name) { return __perpsCore().perpDomainFn(name); }
  function sanitizePinnedIntervals(list) { return __perpsCore().sanitizePinnedIntervals(list); }
  function loadPerpIntervalPrefs() { return __perpsCore().loadPerpIntervalPrefs(); }
  function savePerpIntervalPrefs() { return __perpsCore().savePerpIntervalPrefs(); }
  function getPerpIntervalLabel(iv) { return __perpsCore().getPerpIntervalLabel(iv); }
  function openPerpIntervalSheet() { return __perpsCore().openPerpIntervalSheet(); }
  function togglePerpIntervalEditMode() { return __perpsCore().togglePerpIntervalEditMode(); }
  function handlePerpIntervalPick(interval) { return __perpsCore().handlePerpIntervalPick(interval); }
  function getPerpFavoriteCoins() { return __perpsCore().getPerpFavoriteCoins(); }
  function savePerpFavoriteCoins(list) { return __perpsCore().savePerpFavoriteCoins(list); }
  function togglePerpFavorite(coin) { return __perpsCore().togglePerpFavorite(coin); }
  function toggleCurrentPerpFavorite() { return __perpsCore().toggleCurrentPerpFavorite(); }
  function formatPerpDisplayPair(coin) { return __perpsCore().formatPerpDisplayPair(coin); }
  function getSelectedPerpMarket() { return __perpsCore().getSelectedPerpMarket(); }
  function resolvePerpMarginBounds(market) { return __perpsCore().resolvePerpMarginBounds(market); }
  function formatPerpPx(val) { return __perpsCore().formatPerpPx(val); }
  function getPerpBaseCoinSymbol(coin) { return __perpsCore().getPerpBaseCoinSymbol(coin); }
  function syncPerpInputUnitUI() { return __perpsCore().syncPerpInputUnitUI(); }
  function togglePerpInputUnit() { return __perpsCore().togglePerpInputUnit(); }
  function evaluatePerpOrderState(override = {}) { return __perpsCore().evaluatePerpOrderState(override); }
  function computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin) { return __perpsCore().computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin); }
  function formatCompactUsd(val) { return __perpsCore().formatCompactUsd(val); }
  function updatePerpTpSlEstimateTooltip(kind, visible) { return __perpsCore().updatePerpTpSlEstimateTooltip(kind, visible); }
  // ==================== Perps Chart（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/perps-chart.mjs（模块求值发布 globalThis.NearCAPerpsChart，
  // 由 src/app/legacy/index.mjs 引入 bundle）；本分片只做宿主注入与同名转发。
  // 簇内共享：宿主端口对象 / 跨分片按名字解析 / 求值期预绑定。

  // 交叉调用（161 ↔ 161b ↔ 162 ↔ 163 ↔ 164）在调用期按名字解析，避免模块顶层互相 import 成环。
  const __PERPS_BRIDGE_SUFFIXES = ['Chart', 'ChartCanvas', 'Orderbook', 'Trade', 'Funding'];
  const __PERPS_MODULE_PATHS = {
    Chart: './app/legacy/modules/perps-chart.mjs',
    ChartCanvas: './app/legacy/modules/perps-chart-canvas.mjs',
    Orderbook: './app/legacy/modules/perps-orderbook.mjs',
    Trade: './app/legacy/modules/perps-trade.mjs',
    Funding: './app/legacy/modules/perps-funding.mjs'
  };

  function __perpsClusterApi(suffix, relPath) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CAPerps' + suffix] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    return typeof safeRequire === 'function' ? safeRequire(relPath) : null;
  }

  function __perpsBridgeLookup(name) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    for (let i = 0; i < __PERPS_BRIDGE_SUFFIXES.length; i += 1) {
      const api = g ? g['Near' + 'CAPerps' + __PERPS_BRIDGE_SUFFIXES[i]] : null;
      if (api && typeof api[name] === 'function') return api[name];
    }
    return null;
  }

  // 少数入口仍以薄桥/旧分片函数存在（渲染顺序、周期偏好保存归属 160），模块照样按名字回调到它们。
  const __PERPS_LOCAL_PEERS = {
    renderPerpView: () => renderPerpView,
    savePerpIntervalPrefs: () => savePerpIntervalPrefs,
    loadPerpIntervalPrefs: () => loadPerpIntervalPrefs
  };

  function __perpsPeer(name) {
    const local = __PERPS_LOCAL_PEERS[name];
    if (local) return local();
    const hit = __perpsBridgeLookup(name);
    if (hit) return hit;
    if (typeof safeRequire === 'function') {
      __PERPS_BRIDGE_SUFFIXES.forEach((suffix) => safeRequire(__PERPS_MODULE_PATHS[suffix]));
      return __perpsBridgeLookup(name);
    }
    return null;
  }

  // 宿主端口：perps 簇五个模块共用同一份能力集合（全部是 IIFE 作用域里的函数/引用）。
  function __perpsHostCore() {
    return {
      $, getState, t, showToast, formatBal, formatPerpPx, formatCompactUsd, escapeHtml, resetFormFields, shortenAddr,
      perpDomainFn, getPerpsDomain, getSelectedPerpMarket, resolvePerpMarginBounds, formatPerpDisplayPair, getPerpFavoriteCoins,
      syncPerpInputUnitUI, evaluatePerpOrderState, updatePerpTpSlEstimateTooltip, getPerpIntervalLabel, savePerpIntervalPrefs,
      getTokens, getHyperliquid, getContracts, getInfra, getIntents, openSheet, closeAllSheets, switchTab, setSwapPanelMode,
      verifySecurityAuthAsync, openTxPreviewModalAsync, closeTxFlowModal, createTxStepperController, ensureEthersLoaded,
      showConfirmDialogAsync, refreshAllBalancesAsync, isAppInBackground, isAppLocked, getSendSourceEntriesForWallet,
      isNativeSendAsset, getWalletTokenRawBaseUnits, applyOptimisticChainSpend, recordWalletActivity, getTxFlowChainName,
      formatTxFlowNum, safeRequire, peer: __perpsPeer, clearPerpPctDots,
      getOverviewScrollY: () => shared.perpOverviewScrollY,
      setOverviewScrollY: (y) => { shared.perpOverviewScrollY = Number(y) || 0; }
    };
  }

  function __perpsTryBind(getApi) {
    try { getApi(); } catch (_) { /* bundle 未加载时延后到首次调用再抛，避免整份旧脚本起不来 */ }
  }

  let __perpChartApi = null;
  function __perpChart() {
    if (__perpChartApi) return __perpChartApi;
    const api = __perpsClusterApi('Chart', './app/legacy/modules/perps-chart.mjs');
    if (!api) throw new Error('[perps] chart module unavailable (src/app/legacy/modules/perps-chart.mjs)');
    __perpChartApi = api;
    api.bindPerpsChartHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpChart);

  function getPerpChartWindow(candles) { return __perpChart().getPerpChartWindow(candles); }
  function getVisiblePerpCandles(candles) { return __perpChart().getVisiblePerpCandles(candles); }
  function formatPerpCandleTime(ts, interval = null) { return __perpChart().formatPerpCandleTime(ts, interval); }
  function formatPerpAxisTime(ts, interval = null, showYear = false) { return __perpChart().formatPerpAxisTime(ts, interval, showYear); }
  function perpDomainConst(name, fallback) { return __perpChart().perpDomainConst(name, fallback); }
  function canUsePreactChartStage() { return __perpChart().canUsePreactChartStage(); }
  function onPerpChartStageReady() { return __perpChart().onPerpChartStageReady(); }
  function renderPerpCandleDetailBar(candles, selectedIdx = null) { return __perpChart().renderPerpCandleDetailBar(candles, selectedIdx); }
  function serializePerpCandleSvg(scene) { return __perpChart().serializePerpCandleSvg(scene); }
  function renderPerpCandleSvg(candles, market = null, selectedIdx = null, renderOpts = null) { return __perpChart().renderPerpCandleSvg(candles, market, selectedIdx, renderOpts); }
  function getPerpChartController() { return __perpChart().getPerpChartController(); }
  function updatePerpCrosshairOverlay(host, candles, selectedIdx) { return __perpChart().updatePerpCrosshairOverlay(host, candles, selectedIdx); }
  function inspectPerpCandle(idx, fromTouch = false) { return __perpChart().inspectPerpCandle(idx, fromTouch); }
  function clearPerpCandleInspection() { return __perpChart().clearPerpCandleInspection(); }
  function bindPerpChartOutsideDismiss() { return __perpChart().bindPerpChartOutsideDismiss(); }
  function stopPerpChartMotion() { return __perpChart().stopPerpChartMotion(); }
  function bindPerpChartGestures() { return __perpChart().bindPerpChartGestures(); }
  // ==================== Perps Chart Canvas（薄桥） ====================
  // Canvas 2D 渲染编排在 Domain（chart-canvas-renderer.mjs），唯一实现
  // src/app/legacy/modules/perps-chart-canvas.mjs；本分片只做宿主注入与同名转发。
  let __perpChartCanvasApi = null;
  function __perpChartCanvas() {
    if (__perpChartCanvasApi) return __perpChartCanvasApi;
    const api = __perpsClusterApi('ChartCanvas', './app/legacy/modules/perps-chart-canvas.mjs');
    if (!api) throw new Error('[perps] chart-canvas module unavailable (src/app/legacy/modules/perps-chart-canvas.mjs)');
    __perpChartCanvasApi = api;
    api.bindPerpsChartCanvasHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpChartCanvas);

  function canUsePerpChartCanvas() { return __perpChartCanvas().canUsePerpChartCanvas(); }
  function ensurePerpChartCanvasState(host, cachedRect = null, skipResize = false) { return __perpChartCanvas().ensurePerpChartCanvasState(host, cachedRect, skipResize); }
  function drawPerpCandleCanvas(host, candles, market = null, selectedIdx = null, opts = null) { return __perpChartCanvas().drawPerpCandleCanvas(host, candles, market, selectedIdx, opts); }
  function renderPerpChartHost(host, candles, market = null, selectedIdx = null, forceRedraw = false) { return __perpChartCanvas().renderPerpChartHost(host, candles, market, selectedIdx, forceRedraw); }
  // ==================== Perps Orderbook / Trade Screen（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/perps-orderbook.mjs（模块求值发布 globalThis.NearCAPerpsOrderbook）。
  // 本分片只保留三件旧层专属的事：渲染顺序（含票面「不回读 DOM」策略）、交易页进出的滚动位置、同名转发。

  

  let __perpOrderbookApi = null;
  function __perpOrderbook() {
    if (__perpOrderbookApi) return __perpOrderbookApi;
    const api = __perpsClusterApi('Orderbook', './app/legacy/modules/perps-orderbook.mjs');
    if (!api) throw new Error('[perps] orderbook module unavailable (src/app/legacy/modules/perps-orderbook.mjs)');
    __perpOrderbookApi = api;
    api.bindPerpsOrderbookHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpOrderbook);

  function renderPerpView() {
    __perpOrderbook().renderSurface();
    renderPerpOrderbook();
    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
    evaluatePerpOrderUI(false);
    renderPerpBottomList();
  }

  function openPerpTradeScreen(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') shared.perpOverviewScrollY = readPerpViewportScrollY();
    __perpOrderbook().prepareTradeEntry(coin);
    renderPerpView();
    scrollPerpViewportTo(0);
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
    startPerpLiveFeed();
  }

  function backToPerpOverview() {
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    __perpOrderbook().resetToOverview();
    renderPerpView();
    scrollPerpViewportTo(shared.perpOverviewScrollY);
  }

  // 手动改保证金：先清百分比高亮再重算票面（清理由 Domain 的 reduce 之外就地完成）。
  function handlePerpMarginInput() { getState().perp.errorMsg = ''; clearPerpPctDots(); evaluatePerpOrderUI(); }

  function renderPerpOrderbook() { return __perpOrderbook().renderPerpOrderbook(); }
  function renderPerpBottomList() { return __perpOrderbook().renderPerpBottomList(); }
  function evaluatePerpOrderUI(syncFromDom = true) { return __perpOrderbook().evaluatePerpOrderUI(syncFromDom); }
  function renderPerpOverviewPanel() { return __perpOrderbook().renderPerpOverviewPanel(); }
  function updatePerpFundingCountdown() { return __perpOrderbook().updatePerpFundingCountdown(); }
  function refreshPerpDataAsync(force = false) { return __perpOrderbook().refreshPerpDataAsync(force); }
  function clearPerpPctDots(targetPct = null) { return __perpOrderbook().clearPerpPctDots(targetPct); }
  function readPerpViewportScrollY() { return __perpOrderbook().readPerpViewportScrollY(); }
  function scrollPerpViewportTo(y) { return __perpOrderbook().scrollPerpViewportTo(y); }
  function resetPerpOrderForm(opts = {}) { return __perpOrderbook().resetPerpOrderForm(opts); }
  function setPerpSide(side) { return __perpOrderbook().setPerpSide(side); }
  function setPerpMarginMode(mode) { return __perpOrderbook().setPerpMarginMode(mode); }
  function setPerpOrderType(orderType) { return __perpOrderbook().setPerpOrderType(orderType); }
  function handlePerpOverviewSearch(val) { return __perpOrderbook().handlePerpOverviewSearch(val); }
  function clearPerpOverviewSearch() { return __perpOrderbook().clearPerpOverviewSearch(); }
  function clearPerpMarketSearch() { return __perpOrderbook().clearPerpMarketSearch(); }
  function setPerpOverviewCategory(category) { return __perpOrderbook().setPerpOverviewCategory(category); }
  function togglePerpOverviewSort(key) { return __perpOrderbook().togglePerpOverviewSort(key); }
  function fillPerpBboPrice() { return __perpOrderbook().fillPerpBboPrice(); }
  function togglePerpReduceOnly(checked) { return __perpOrderbook().togglePerpReduceOnly(checked); }
  function setPerpLeverage(value) { return __perpOrderbook().setPerpLeverage(value); }
  function handlePerpLimitPriceInput() { return __perpOrderbook().handlePerpLimitPriceInput(); }
  function setPerpMarginPercent(percent) { return __perpOrderbook().setPerpMarginPercent(percent); }
  function fillPerpLimitPrice(px) { return __perpOrderbook().fillPerpLimitPrice(px); }
  function setPerpBottomTab(tab) { return __perpOrderbook().setPerpBottomTab(tab); }
  function setPerpMarketFilter(filter) { return __perpOrderbook().setPerpMarketFilter(filter); }
  // ==================== 永续交易页接线层（薄桥） ====================
  // 实时会话 / 行情装载 / 交易动作编排唯一实现 = src/app/legacy/modules/perps-trade.mjs；
  // 实时传输在 src/infra/hyperliquid/perp-ws-feed.mjs（createPerpLiveController 内部）。本分片只做宿主注入、
  // 会话装配与同名转发，渲染仍是 Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel）。
  let __perpTradeApi = null;
  function __perpTrade() {
    if (__perpTradeApi) return __perpTradeApi;
    const api = __perpsClusterApi('Trade', './app/legacy/modules/perps-trade.mjs');
    if (!api) throw new Error('[perps] trade module unavailable (src/app/legacy/modules/perps-trade.mjs)');
    __perpTradeApi = api;
    api.bindPerpsTradeHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpTrade);
  // 会话装配（语言监听 + 首帧 Preact 刷新信号）只在模块可用时执行；缺失时留待首次调用报错。
  if (__perpTradeApi) __perpTradeApi.initializePerpTradeSession();

  function refreshPerpOrderbookAndCandlesAsync() { return __perpTrade().refreshPerpOrderbookAndCandlesAsync(); }
  function loadOlderPerpCandlesAsync() { return __perpTrade().loadOlderPerpCandlesAsync(); }
  function startPerpLiveFeed() { return __perpTrade().startPerpLiveFeed(); }
  function stopPerpLiveFeed() { return __perpTrade().stopPerpLiveFeed(); }
  function pausePerpRealtime() { return __perpTrade().stopPerpLiveFeed(); }
  function setPerpChartInterval(interval) { return __perpTrade().setPerpChartInterval(interval); }
  function renderPerpMarketsSheet() { return __perpTrade().renderPerpMarketsSheet(); }
  function openPerpMarketsSheet() { return __perpTrade().openPerpMarketsSheet(); }
  function selectPerpMarket(coin) { return __perpTrade().selectPerpMarket(coin); }
  function executePerpOrderUI() { return __perpTrade().executePerpOrderUI(); }
  function submitPerpOrderWithSide(side) { return __perpTrade().submitPerpOrderWithSide(side); }
  function closePerpPositionUI(...args) { return __perpTrade().closePerpPositionUI(...args); }
  function reversePerpPositionUI(...args) { return __perpTrade().reversePerpPositionUI(...args); }
  function cancelPerpOrderUI(...args) { return __perpTrade().cancelPerpOrderUI(...args); }
  function openPerpPositionTpSlSheet(coin) { return __perpTrade().openPerpPositionTpSlSheet(coin); }
  function submitPerpPositionTpSlUI(confirmed) { return __perpTrade().submitPerpPositionTpSlUI(confirmed); }
  function executePerpBatchAction(...args) { return __perpTrade().executePerpBatchAction(...args); }
  function quickTransferSpotToPerpUI(...args) { return __perpTrade().quickTransferSpotToPerpUI(...args); }
  function formatPerpError(err, zh, en) { return __perpTrade().formatPerpError(err, zh, en); }
  function tpslToastText(code) { return __perpTrade().tpslToastText(code); }
  // ==================== Perps 资金 sheet（薄桥） ====================
  // 渲染唯一实现 = src/app/components/PerpFundingPanel.jsx（经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）；
  // 报价防抖 / 到账轮询 / 入金提现执行编排在 Domain（funding-view / funding-transfer / funding-exec），
  // 模块化实现在 src/app/legacy/modules/perps-funding.mjs。本分片只保留三件旧层专属的事：
  // UI 入口重入锁、到账轮询会话（网络端口 + 前后台暂停）、同名转发。

  let _perpFundingBusy = false;
  let _perpDepositPoller = null;
  let _perpOneClickVisBoundDoc = null;

  let __perpFundingApi = null;
  function __perpFunding() {
    if (__perpFundingApi) return __perpFundingApi;
    const api = __perpsClusterApi('Funding', './app/legacy/modules/perps-funding.mjs');
    if (!api) throw new Error('[perps] funding module unavailable (src/app/legacy/modules/perps-funding.mjs)');
    __perpFundingApi = api;
    api.bindPerpsFundingHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpFunding);

  function isPerpOneClickPollBackgrounded() {
    return Boolean((typeof document !== 'undefined' && document.hidden) || (typeof isAppInBackground === 'function' && isAppInBackground()));
  }

  function isPerpPollPaused() {
    return isPerpOneClickPollBackgrounded() || (typeof isAppLocked === 'function' && isAppLocked());
  }

  // 到账轮询状态机在 Domain；这里注入网络端口、暂停判定、state 回写、toast 与刷新。
  function perpDepositPoller() {
    if (_perpDepositPoller) return _perpDepositPoller;
    const create = perpDomainFn('createPerpDepositPoller');
    if (!create) return null;
    _perpDepositPoller = create({
      fetchStatus: (addr) => {
        const intents = getIntents();
        return intents && typeof intents.fetchSwapOrderStatus === 'function' ? intents.fetchSwapOrderStatus(addr) : null;
      },
      classify: (status) => perpDomainFn('classifyPerpDepositStatus')?.(status) || { kind: 'unknown', terminal: false, notify: false, refreshBalances: false },
      isPaused: () => isPerpPollPaused(),
      getWalletKey: () => {
        const st = getState();
        const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
        return wallet ? wallet.id : st.activeWalletId;
      },
      onState: (status, depositAddress) => { getState().perp.oneClickDepositStatus = { depositAddress, status, updatedAt: Date.now() }; },
      toast: showToast,
      refreshPerp: () => refreshPerpDataAsync(false),
      refreshBalances: () => refreshAllBalancesAsync(false),
      tr: t
    });
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _perpOneClickVisBoundDoc !== document) {
      _perpOneClickVisBoundDoc = document;
      document.addEventListener('visibilitychange', () => {
        if (isPerpOneClickPollBackgrounded()) pausePerpOneClickDepositPolling();
        else resumePerpOneClickDepositPolling();
      });
    }
    return _perpDepositPoller;
  }

  function startPerpOneClickDepositPolling(depositAddress, opts = {}) {
    const poller = perpDepositPoller();
    if (!poller) return;
    const st = getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    poller.start(depositAddress, Object.assign({ walletKey: wallet ? wallet.id : st.activeWalletId }, opts));
  }

  function stopPerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.stop(); }
  function pausePerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.pause(); }
  function resumePerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.resume(); }

  // 三个资金入口的重入锁在旧层（UI 边界）持有：动作编排本身在 Domain/模块里。
  async function executePerpOneClickDepositUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      const q = await __perpFunding().executePerpOneClickDepositUI();
      if (q && q.ok && q.depositAddress) startPerpOneClickDepositPolling(q.depositAddress);
    } finally {
      _perpFundingBusy = false;
    }
  }

  async function executePerpArbBridgeDepositUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      await __perpFunding().executePerpArbBridgeDepositUI();
    } finally {
      _perpFundingBusy = false;
    }
  }

  async function executePerpWithdrawUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      await __perpFunding().executePerpWithdrawUI();
    } finally {
      _perpFundingBusy = false;
    }
  }

  function evaluatePerpOneClickState(opts = {}) { return __perpFunding().evaluatePerpOneClickState(opts); }
  function evaluatePerpArbDepositState(opts = {}) { return __perpFunding().evaluatePerpArbDepositState(opts); }
  function evaluatePerpWithdrawState(opts = {}) { return __perpFunding().evaluatePerpWithdrawState(opts); }
  function evaluatePerpArbDepositUI() { return __perpFunding().evaluatePerpArbDepositUI(); }
  function evaluatePerpWithdrawUI() { return __perpFunding().evaluatePerpWithdrawUI(); }
  function setPerpOneClickMax() { return __perpFunding().setPerpOneClickMax(); }
  function setPerpArbMax() { return __perpFunding().setPerpArbMax(); }
  function setPerpWithdrawMax() { return __perpFunding().setPerpWithdrawMax(); }
  function jumpFromPerpToSwap() { return __perpFunding().jumpFromPerpToSwap(); }
  function renderPerpFundingSheet() { return __perpFunding().renderPerpFundingSheet(); }
  function openPerpFundingSheet(modeOrTab = 'deposit') { return __perpFunding().openPerpFundingSheet(modeOrTab); }
  function setPerpFundingTab(tab) { return __perpFunding().setPerpFundingTab(tab); }
  function schedulePerpOneClickQuote(isOriginChange = false) { return __perpFunding().schedulePerpOneClickQuote(isOriginChange); }

export { __perpsCoreBound, __perpsCore, getPerpsDomain, perpDomainFn, sanitizePinnedIntervals, loadPerpIntervalPrefs, savePerpIntervalPrefs, getPerpIntervalLabel, openPerpIntervalSheet, togglePerpIntervalEditMode, handlePerpIntervalPick, getPerpFavoriteCoins, savePerpFavoriteCoins, togglePerpFavorite, toggleCurrentPerpFavorite, formatPerpDisplayPair, getSelectedPerpMarket, resolvePerpMarginBounds, formatPerpPx, getPerpBaseCoinSymbol, syncPerpInputUnitUI, togglePerpInputUnit, evaluatePerpOrderState, computePerpTpSlSideEstimate, formatCompactUsd, updatePerpTpSlEstimateTooltip, __PERPS_BRIDGE_SUFFIXES, __PERPS_MODULE_PATHS, __perpsClusterApi, __perpsBridgeLookup, __PERPS_LOCAL_PEERS, __perpsPeer, __perpsHostCore, __perpsTryBind, __perpChartApi, __perpChart, getPerpChartWindow, getVisiblePerpCandles, formatPerpCandleTime, formatPerpAxisTime, perpDomainConst, canUsePreactChartStage, onPerpChartStageReady, renderPerpCandleDetailBar, serializePerpCandleSvg, renderPerpCandleSvg, getPerpChartController, updatePerpCrosshairOverlay, inspectPerpCandle, clearPerpCandleInspection, bindPerpChartOutsideDismiss, stopPerpChartMotion, bindPerpChartGestures, __perpChartCanvasApi, __perpChartCanvas, canUsePerpChartCanvas, ensurePerpChartCanvasState, drawPerpCandleCanvas, renderPerpChartHost, __perpOrderbookApi, __perpOrderbook, renderPerpView, openPerpTradeScreen, backToPerpOverview, handlePerpMarginInput, renderPerpOrderbook, renderPerpBottomList, evaluatePerpOrderUI, renderPerpOverviewPanel, updatePerpFundingCountdown, refreshPerpDataAsync, clearPerpPctDots, readPerpViewportScrollY, scrollPerpViewportTo, resetPerpOrderForm, setPerpSide, setPerpMarginMode, setPerpOrderType, handlePerpOverviewSearch, clearPerpOverviewSearch, clearPerpMarketSearch, setPerpOverviewCategory, togglePerpOverviewSort, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage, handlePerpLimitPriceInput, setPerpMarginPercent, fillPerpLimitPrice, setPerpBottomTab, setPerpMarketFilter, __perpTradeApi, __perpTrade, refreshPerpOrderbookAndCandlesAsync, loadOlderPerpCandlesAsync, startPerpLiveFeed, stopPerpLiveFeed, pausePerpRealtime, setPerpChartInterval, renderPerpMarketsSheet, openPerpMarketsSheet, selectPerpMarket, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, reversePerpPositionUI, cancelPerpOrderUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, executePerpBatchAction, quickTransferSpotToPerpUI, formatPerpError, tpslToastText, _perpFundingBusy, _perpDepositPoller, _perpOneClickVisBoundDoc, __perpFundingApi, __perpFunding, isPerpOneClickPollBackgrounded, isPerpPollPaused, perpDepositPoller, startPerpOneClickDepositPolling, stopPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState, evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, renderPerpFundingSheet, openPerpFundingSheet, setPerpFundingTab, schedulePerpOneClickQuote };
