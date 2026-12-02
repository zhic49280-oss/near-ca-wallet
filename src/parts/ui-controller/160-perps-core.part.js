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
