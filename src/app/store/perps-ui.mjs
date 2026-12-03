// legacy surface module: perps
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）；L3-F3 再上提为 store 层装配：不再静态 import 仍是
// legacy surface 的模块（lifecycle / navigation / security / send / wallet），改为经 legacy-peers 按名取用，
// 静态依赖保持单向（store → store/domain），swap / limit 两簇同样已上提到 store，直接静态 import。
// 跨模块可变状态集中在 ./legacy-shared-state.mjs。

import { shared } from './legacy-shared-state.mjs';
import { $, ensureEthersLoaded, escapeHtml, formatBal, getContracts, getHyperliquid, getInfra, getIntents, getState, getTokens, resetFormFields, shortenAddr, showConfirmDialogAsync, showToast, t } from './legacy-core.mjs';
import { legacyPeerFn } from './legacy-peers.mjs';
import { setSwapPanelMode } from './limit-ui.mjs';
import { closeTxFlowModal, createTxStepperController, formatTxFlowNum, getTxFlowChainName, getWalletTokenRawBaseUnits, openTxPreviewModalAsync } from './swap-ui.mjs';
import { createPerpsCoreFeature } from './perps-core.mjs';
import { createPerpsChartFeature } from './perps-chart.mjs';
import { createPerpsChartCanvasFeature } from './perps-canvas.mjs';
import { createPerpsOrderbookFeature } from './perps-orderbook.mjs';
import { createPerpsTradeFeature } from './perps-trade.mjs';
import { createPerpsFundingFeature } from './perps-funding.mjs';
import { mountPanel } from './mount-panel.mjs';
import { hasRealDocument } from '../components/realDom.js';
import { PerpChartHudPanel } from '../components/PerpDetailPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';
const root = globalThis;

  // 迁移期端口：由组合根（legacy/ui-surface.mjs）从仍是 surface 的模块登记；按名转发、调用期解析，
  // 保证模块求值期把函数塞进工厂端口时也能拿到实现（与迁移前静态 import 的可见性一致）。
  const isAppInBackground = legacyPeerFn('isAppInBackground');
  const openSheet = legacyPeerFn('openSheet');
  const closeAllSheets = legacyPeerFn('closeAllSheets');
  const switchTab = legacyPeerFn('switchTab');
  const isAppLocked = legacyPeerFn('isAppLocked');
  const verifySecurityAuthAsync = legacyPeerFn('verifySecurityAuthAsync');
  const getSendSourceEntriesForWallet = legacyPeerFn('getSendSourceEntriesForWallet');
  const isNativeSendAsset = legacyPeerFn('isNativeSendAsset');
  const recordWalletActivity = legacyPeerFn('recordWalletActivity');
  const applyOptimisticChainSpend = legacyPeerFn('applyOptimisticChainSpend');
  const refreshAllBalancesAsync = legacyPeerFn('refreshAllBalancesAsync');


  // ==================== Perpetual Futures (Hyperliquid) Controller（UI 装配） ====================
  // 纯编排（周期偏好/自选/杠杆边界/单位切换/下单校验/TP-SL 预估）在 src/domain/perps/core-controller.mjs，
  // 装配壳在 src/app/store/perps-core.mjs；本分片只做旧 IIFE 端口注入与同名转发。
  // 过渡期 Domain 覆盖口：旧层测试/调试通过替换 NearCAExecution.perps（或挂到框架命名空间的同名函数）
  // 注入 Domain 门面；解析顺序与迁移前 getPerpsDomain 完全一致：命中覆盖对象即整体使用，
  // 符号缺失时 fail-closed 并告警一次。生产环境两条分支都指向同一份 Domain 模块。
  let _perpsDomainPort = null;
  function setPerpsDomainPort(override) {
    _perpsDomainPort = override && typeof override === 'object' ? override : null;
  }

  function __perpsLegacyDomainOverride() {
    const fw = legacyHostPort('testHooks.perpFramework') || legacyHostPort('testHooks.framework');
    if (fw && typeof fw.computePerpOrderQuote === 'function') return fw;
    const bridge = _perpsDomainPort || legacyHostPort('testHooks.perpsDomain') || legacyHostPort('domain.perps');
    return bridge && typeof bridge.computePerpOrderQuote === 'function' ? bridge : null;
  }

  const __PERPS_DOMAIN_WARNED = {};
  function __perpsResolveDomainFn(name) {
    const override = __perpsLegacyDomainOverride();
    if (override) {
      if (typeof override[name] === 'function') return override[name];
      if (!__PERPS_DOMAIN_WARNED[name]) {
        __PERPS_DOMAIN_WARNED[name] = true;
        console.warn(`[perps] Domain ${name} unavailable`);
      }
      return null;
    }
    return __perpsCoreFeature.perpDomainFn(name);
  }

  const __perpsCoreFeature = createPerpsCoreFeature({
    $, t, escapeHtml, getState, showToast,
    getHyperliquid,
    resolveDomainFn: __perpsResolveDomainFn,
    openIntervalModal: () => openSheet('sheet-perp-intervals'),
    closeSheets: () => closeAllSheets(),
    setChartInterval: (iv) => { if (typeof setPerpChartInterval === 'function') setPerpChartInterval(iv); },
    renderPerpView: () => { if (typeof renderPerpView === 'function') renderPerpView(); },
    renderMarketsIfOpen: () => { if ($('sheet-perp-markets')?.classList?.contains('open') && typeof renderPerpMarketsSheet === 'function') renderPerpMarketsSheet(); },
    clearPerpPctDots: (targetPct) => { if (typeof clearPerpPctDots === 'function') clearPerpPctDots(targetPct); },
    evaluatePerpOrderUi: (syncFromDom) => { if (typeof evaluatePerpOrderUI === 'function') evaluatePerpOrderUI(syncFromDom); }
  });

  function getPerpsDomain() { return __perpsLegacyDomainOverride() || __perpsCoreFeature.getPerpsDomain(); }
  function perpDomainFn(name) { return __perpsResolveDomainFn(name); }
  function sanitizePinnedIntervals(list) { return __perpsCoreFeature.sanitizePinnedIntervals(list); }
  function loadPerpIntervalPrefs() { return __perpsCoreFeature.loadPerpIntervalPrefs(); }
  function savePerpIntervalPrefs() { return __perpsCoreFeature.savePerpIntervalPrefs(); }
  function getPerpIntervalLabel(iv) { return __perpsCoreFeature.getPerpIntervalLabel(iv); }
  function openPerpIntervalSheet() { return __perpsCoreFeature.openPerpIntervalSheet(); }
  function togglePerpIntervalEditMode() { return __perpsCoreFeature.togglePerpIntervalEditMode(); }
  function handlePerpIntervalPick(interval) { return __perpsCoreFeature.handlePerpIntervalPick(interval); }
  function getPerpFavoriteCoins() { return __perpsCoreFeature.getPerpFavoriteCoins(); }
  function savePerpFavoriteCoins(list) { return __perpsCoreFeature.savePerpFavoriteCoins(list); }
  function togglePerpFavorite(coin) { return __perpsCoreFeature.togglePerpFavorite(coin); }
  function toggleCurrentPerpFavorite() { return __perpsCoreFeature.toggleCurrentPerpFavorite(); }
  function formatPerpDisplayPair(coin) { return __perpsCoreFeature.formatPerpDisplayPair(coin); }
  function getSelectedPerpMarket() { return __perpsCoreFeature.getSelectedPerpMarket(); }
  function resolvePerpMarginBounds(market) { return __perpsCoreFeature.resolvePerpMarginBounds(market); }
  function formatPerpPx(val) { return __perpsCoreFeature.formatPerpPx(val); }
  function getPerpBaseCoinSymbol(coin) { return __perpsCoreFeature.getPerpBaseCoinSymbol(coin); }
  function syncPerpInputUnitUI() { return __perpsCoreFeature.syncPerpInputUnitUI(); }
  function togglePerpInputUnit() { return __perpsCoreFeature.togglePerpInputUnit(); }
  function evaluatePerpOrderState(override = {}) { return __perpsCoreFeature.evaluatePerpOrderState(override); }
  function computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin) { return __perpsCoreFeature.computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin); }
  function formatCompactUsd(val) { return __perpsCoreFeature.formatCompactUsd(val); }
  function updatePerpTpSlEstimateTooltip(kind, visible) { return __perpsCoreFeature.updatePerpTpSlEstimateTooltip(kind, visible); }
  // ==================== Perps Chart（UI 装配） ====================
  // 几何/窗口/降采样/SVG 序列化在 src/domain/perps/chart*.mjs，装配壳在
  // src/app/store/perps-chart.mjs；本分片只做宿主端口注入与同名转发。
  // 交叉调用（161 ↔ 161b ↔ 162 ↔ 163 ↔ 164）在调用期按名字解析，避免模块顶层互相 import 成环。
  // 盘口/交易/资金三个模块已下沉 src/app/store，与图表同层，由本分片静态 import 装配。
  const __PERPS_LOCAL_PEERS = {
    renderPerpView: () => renderPerpView,
    savePerpIntervalPrefs: () => savePerpIntervalPrefs,
    loadPerpIntervalPrefs: () => loadPerpIntervalPrefs,
    getPerpChartWindow: () => getPerpChartWindow,
    getVisiblePerpCandles: () => getVisiblePerpCandles,
    formatPerpCandleTime: () => formatPerpCandleTime,
    formatPerpAxisTime: () => formatPerpAxisTime,
    canUsePreactChartStage: () => canUsePreactChartStage,
    renderPerpCandleDetailBar: () => renderPerpCandleDetailBar,
    renderPerpCandleSvg: () => renderPerpCandleSvg,
    canUsePerpChartCanvas: () => canUsePerpChartCanvas,
    ensurePerpChartCanvasState: () => ensurePerpChartCanvasState,
    drawPerpCandleCanvas: () => drawPerpCandleCanvas,
    renderPerpChartHost: () => renderPerpChartHost,
    bindPerpChartGestures: () => bindPerpChartGestures,
    stopPerpChartMotion: () => stopPerpChartMotion,
    inspectPerpCandle: () => inspectPerpCandle,
    clearPerpCandleInspection: () => clearPerpCandleInspection,
    updatePerpCrosshairOverlay: () => updatePerpCrosshairOverlay
  };

  let __perpOrderbookFeature = null;
  let __perpTradeFeature = null;
  let __perpFundingFeature = null;

  function __perpsPeer(name) {
    const local = __PERPS_LOCAL_PEERS[name];
    if (local) return local();
    const features = [__perpOrderbookFeature, __perpTradeFeature, __perpFundingFeature];
    for (let i = 0; i < features.length; i += 1) {
      const api = features[i];
      if (api && typeof api[name] === 'function') return api[name];
    }
    return null;
  }

  // Preact 图表 HUD 挂载函数直接经 mountPanel 装配（testHooks 可覆盖）。
  const __defaultChartHudMounter = (containerEl, props = {}) => mountPanel(containerEl, PerpChartHudPanel, props);
  function __perpChartHudMounter() {
    const custom = legacyHostPort('testHooks.perpFramework')?.mountPerpChartHudPanel
      || legacyHostPort('testHooks.framework')?.mountPerpChartHudPanel;
    if (typeof custom === 'function') return custom;
    return hasRealDocument() ? __defaultChartHudMounter : null;
  }

  const __perpsChartFeature = createPerpsChartFeature({
    $, getState, t, getSelectedPerpMarket,
    formatPerpPx, formatBal, formatCompactUsd,
    peer: __perpsPeer,
    getChartHudMounter: __perpChartHudMounter
  });

  function getPerpChartWindow(candles) { return __perpsChartFeature.getPerpChartWindow(candles); }
  function getVisiblePerpCandles(candles) { return __perpsChartFeature.getVisiblePerpCandles(candles); }
  function formatPerpCandleTime(ts, interval = null) { return __perpsChartFeature.formatPerpCandleTime(ts, interval); }
  function formatPerpAxisTime(ts, interval = null, showYear = false) { return __perpsChartFeature.formatPerpAxisTime(ts, interval, showYear); }
  function perpDomainConst(name, fallback) { return __perpsChartFeature.perpDomainConst(name, fallback); }
  function canUsePreactChartStage() { return __perpsChartFeature.canUsePreactChartStage(); }
  function onPerpChartStageReady() { return __perpsChartFeature.onPerpChartStageReady(); }
  function renderPerpCandleDetailBar(candles, selectedIdx = null) { return __perpsChartFeature.renderPerpCandleDetailBar(candles, selectedIdx); }
  function serializePerpCandleSvg(scene) { return __perpsChartFeature.serializePerpCandleSvg(scene); }
  function renderPerpCandleSvg(candles, market = null, selectedIdx = null, renderOpts = null) { return __perpsChartFeature.renderPerpCandleSvg(candles, market, selectedIdx, renderOpts); }
  function getPerpChartController() { return __perpsChartFeature.getPerpChartController(); }
  function updatePerpCrosshairOverlay(host, candles, selectedIdx) { return __perpsChartFeature.updatePerpCrosshairOverlay(host, candles, selectedIdx); }
  function inspectPerpCandle(idx, fromTouch = false) { return __perpsChartFeature.inspectPerpCandle(idx, fromTouch); }
  function clearPerpCandleInspection() { return __perpsChartFeature.clearPerpCandleInspection(); }
  function bindPerpChartOutsideDismiss() { return __perpsChartFeature.bindPerpChartOutsideDismiss(); }
  function stopPerpChartMotion() { return __perpsChartFeature.stopPerpChartMotion(); }
  function bindPerpChartGestures() { return __perpsChartFeature.bindPerpChartGestures(); }
  // ==================== Perps Chart Canvas（UI 装配） ====================
  // Canvas 2D 绘制编排在 src/domain/perps/chart-canvas-renderer.mjs，装配壳在
  // src/app/store/perps-canvas.mjs；本分片只做宿主 DOM/状态端口注入与同名转发。
  const __perpsChartCanvasFeature = createPerpsChartCanvasFeature({ getState, peer: __perpsPeer });

  function canUsePerpChartCanvas() { return __perpsChartCanvasFeature.canUsePerpChartCanvas(); }
  function ensurePerpChartCanvasState(host, cachedRect = null, skipResize = false) { return __perpsChartCanvasFeature.ensurePerpChartCanvasState(host, cachedRect, skipResize); }
  function drawPerpCandleCanvas(host, candles, market = null, selectedIdx = null, opts = null) { return __perpsChartCanvasFeature.drawPerpCandleCanvas(host, candles, market, selectedIdx, opts); }
  function renderPerpChartHost(host, candles, market = null, selectedIdx = null, forceRedraw = false) { return __perpsChartCanvasFeature.renderPerpChartHost(host, candles, market, selectedIdx, forceRedraw); }
  // ==================== Perps Orderbook / Trade Screen（UI 装配） ====================
  // 盘口聚合/概览/票面在 src/domain/perps/{orderbook,view-model,ui-state}.mjs，装配壳在
  // src/app/store/perps-orderbook.mjs；本分片只保留三件旧层专属的事：渲染顺序（含票面「不回读 DOM」策略）、
  // 交易页进出的滚动位置、同名转发。

  __perpOrderbookFeature = createPerpsOrderbookFeature({
    $, getState, t, showToast, escapeHtml, formatPerpPx, formatCompactUsd, resetFormFields,
    getTokens, getHyperliquid, getContracts, getInfra, getSelectedPerpMarket, resolvePerpMarginBounds,
    getPerpFavoriteCoins, getPerpIntervalLabel, formatPerpDisplayPair, evaluatePerpOrderState, updatePerpTpSlEstimateTooltip,
    syncPerpInputUnitUI, clearPerpPctDots, resolveDomainFn: __perpsResolveDomainFn, peer: __perpsPeer
  });
  const __perpOrderbook = () => __perpOrderbookFeature;

  function renderPerpView() {
    __perpOrderbookFeature.renderSurface();
    renderPerpOrderbook();
    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
    evaluatePerpOrderUI(false);
    renderPerpBottomList();
  }

  function openPerpTradeScreen(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') shared.perpOverviewScrollY = readPerpViewportScrollY();
    __perpOrderbookFeature.prepareTradeEntry(coin);
    renderPerpView();
    scrollPerpViewportTo(0);
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
    startPerpLiveFeed();
  }

  function backToPerpOverview() {
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    __perpOrderbookFeature.resetToOverview();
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
  // ==================== 永续交易页接线层（UI 装配） ====================
  // 实时会话 / 行情装载 / 交易动作编排在 ../../domain/perps/{live-controller,trade-actions}.mjs，
  // 装配壳在 src/app/store/perps-trade.mjs；实时传输在 src/infra/hyperliquid/perp-ws-feed.mjs。
  // 本分片只做端口注入、会话装配与同名转发，渲染仍是 Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel）。
  __perpTradeFeature = createPerpsTradeFeature({
    $, getState, t, showToast, formatPerpPx, getHyperliquid, getContracts, getInfra, getSelectedPerpMarket,
    isAppInBackground, openSheet, closeAllSheets, openTxPreviewModalAsync, verifySecurityAuthAsync,
    closeTxFlowModal, createTxStepperController, ensureEthersLoaded, showConfirmDialogAsync,
    setOverviewScrollY: (y) => { shared.perpOverviewScrollY = Number(y) || 0; },
    resolveDomainFn: __perpsResolveDomainFn, peer: __perpsPeer
  });
  const __perpTrade = () => __perpTradeFeature;
  // 会话装配（语言监听 + 首帧 Preact 刷新信号）。
  __perpTradeFeature.initializePerpTradeSession();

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
  // ==================== Perps 资金 sheet（UI 装配） ====================
  // 渲染唯一实现 = src/app/components/PerpFundingPanel.jsx（经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）；
  // 报价防抖 / 到账轮询 / 入金提现执行编排在 Domain（funding-view / funding-transfer / funding-exec），
  // 装配壳在 src/app/store/perps-funding.mjs。本分片只保留三件旧层专属的事：
  // UI 入口重入锁、到账轮询会话（网络端口 + 前后台暂停）、同名转发。

  let _perpFundingBusy = false;
  let _perpDepositPoller = null;
  let _perpOneClickVisBoundDoc = null;

  __perpFundingFeature = createPerpsFundingFeature({
    $, getState, t, showToast, formatBal, shortenAddr, resetFormFields, getHyperliquid, getContracts, getIntents,
    getSendSourceEntriesForWallet, isNativeSendAsset, getWalletTokenRawBaseUnits, openTxPreviewModalAsync,
    verifySecurityAuthAsync, closeTxFlowModal, createTxStepperController, ensureEthersLoaded,
    applyOptimisticChainSpend, recordWalletActivity, refreshAllBalancesAsync, getTxFlowChainName, formatTxFlowNum,
    closeAllSheets, switchTab, setSwapPanelMode, openSheet, resolveDomainFn: __perpsResolveDomainFn, peer: __perpsPeer
  });
  const __perpFunding = () => __perpFundingFeature;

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

export { setPerpsDomainPort, getPerpsDomain, perpDomainFn, sanitizePinnedIntervals, loadPerpIntervalPrefs, savePerpIntervalPrefs, getPerpIntervalLabel, openPerpIntervalSheet, togglePerpIntervalEditMode, handlePerpIntervalPick, getPerpFavoriteCoins, savePerpFavoriteCoins, togglePerpFavorite, toggleCurrentPerpFavorite, formatPerpDisplayPair, getSelectedPerpMarket, resolvePerpMarginBounds, formatPerpPx, getPerpBaseCoinSymbol, syncPerpInputUnitUI, togglePerpInputUnit, evaluatePerpOrderState, computePerpTpSlSideEstimate, formatCompactUsd, updatePerpTpSlEstimateTooltip, __PERPS_LOCAL_PEERS, __perpsPeer, getPerpChartWindow, getVisiblePerpCandles, formatPerpCandleTime, formatPerpAxisTime, perpDomainConst, canUsePreactChartStage, onPerpChartStageReady, renderPerpCandleDetailBar, serializePerpCandleSvg, renderPerpCandleSvg, getPerpChartController, updatePerpCrosshairOverlay, inspectPerpCandle, clearPerpCandleInspection, bindPerpChartOutsideDismiss, stopPerpChartMotion, bindPerpChartGestures, canUsePerpChartCanvas, ensurePerpChartCanvasState, drawPerpCandleCanvas, renderPerpChartHost, __perpOrderbook, renderPerpView, openPerpTradeScreen, backToPerpOverview, handlePerpMarginInput, renderPerpOrderbook, renderPerpBottomList, evaluatePerpOrderUI, renderPerpOverviewPanel, updatePerpFundingCountdown, refreshPerpDataAsync, clearPerpPctDots, readPerpViewportScrollY, scrollPerpViewportTo, resetPerpOrderForm, setPerpSide, setPerpMarginMode, setPerpOrderType, handlePerpOverviewSearch, clearPerpOverviewSearch, clearPerpMarketSearch, setPerpOverviewCategory, togglePerpOverviewSort, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage, handlePerpLimitPriceInput, setPerpMarginPercent, fillPerpLimitPrice, setPerpBottomTab, setPerpMarketFilter, __perpTrade, refreshPerpOrderbookAndCandlesAsync, loadOlderPerpCandlesAsync, startPerpLiveFeed, stopPerpLiveFeed, pausePerpRealtime, setPerpChartInterval, renderPerpMarketsSheet, openPerpMarketsSheet, selectPerpMarket, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, reversePerpPositionUI, cancelPerpOrderUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, executePerpBatchAction, quickTransferSpotToPerpUI, formatPerpError, tpslToastText, _perpFundingBusy, _perpDepositPoller, _perpOneClickVisBoundDoc, __perpFunding, isPerpOneClickPollBackgrounded, isPerpPollPaused, perpDepositPoller, startPerpOneClickDepositPolling, stopPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState, evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, renderPerpFundingSheet, openPerpFundingSheet, setPerpFundingTab, schedulePerpOneClickQuote };
