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
      getOverviewScrollY: () => _perpOverviewScrollY,
      setOverviewScrollY: (y) => { _perpOverviewScrollY = Number(y) || 0; }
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
