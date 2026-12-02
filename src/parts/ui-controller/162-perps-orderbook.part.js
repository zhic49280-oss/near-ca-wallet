  // ==================== Perps Orderbook / Trade Screen（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/perps-orderbook.mjs（模块求值发布 globalThis.NearCAPerpsOrderbook）。
  // 本分片只保留三件旧层专属的事：渲染顺序（含票面「不回读 DOM」策略）、交易页进出的滚动位置、同名转发。

  let _perpOverviewScrollY = 0;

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
    if (st.perp.subView !== 'trade') _perpOverviewScrollY = readPerpViewportScrollY();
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
    scrollPerpViewportTo(_perpOverviewScrollY);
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
