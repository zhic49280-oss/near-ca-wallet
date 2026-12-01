  // Perps K 线控制层已下沉 Domain（chart-controller.mjs / chart-*.mjs），本分片仅作 IIFE 薄适配。
  function getPerpChartWindow(candles) {
    const st = getState();
    const resolveWindow = perpDomainFn('resolvePerpChartWindow');
    if (resolveWindow) {
      return resolveWindow({
        candles,
        visibleCount: st.perp && st.perp.chartVisibleCount,
        offsetFromEnd: st.perp && st.perp.chartOffsetFromEnd
      });
    }
    const fullList = Array.isArray(candles) ? candles : [];
    const maxVisible = 48;
    const rawOffset = Math.max(0, Math.min(Number(st.perp && st.perp.chartOffsetFromEnd) || 0, Math.max(0, fullList.length - maxVisible)));
    const end = Math.max(0, fullList.length - rawOffset);
    const start = Math.max(0, end - maxVisible);
    return { fullList, start, end, maxVisible, offsetFromEnd: rawOffset, list: fullList.slice(start, end) };
  }

  function getVisiblePerpCandles(candles) {
    return getPerpChartWindow(candles).list;
  }

  function formatPerpCandleTime(ts, interval = null) {
    const fn = perpDomainFn('formatPerpCandleTime');
    if (fn) return fn(ts, interval);
    return Number.isFinite(ts) && ts > 1e9 ? new Date(ts).toLocaleString() : '';
  }

  function formatPerpAxisTime(ts, interval = null, showYear = false) {
    const fn = perpDomainFn('formatPerpAxisTime');
    if (fn) return fn(ts, interval, showYear);
    return Number.isFinite(ts) && ts > 1e9 ? new Date(ts).toLocaleString() : '';
  }

  function perpDomainConst(name, fallback) {
    const domain = typeof getPerpsDomain === 'function' ? getPerpsDomain() : null;
    const value = domain ? domain[name] : undefined;
    return value === undefined ? fallback : value;
  }

  function perpFramework() {
    return (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }

  function canUsePreactChartStage() {
    const fw = perpFramework();
    return Boolean(fw && typeof fw.mountPerpChartHudPanel === 'function');
  }

  function onPerpChartStageReady() {
    const host = $('perp-chart-svg');
    const st = getState();
    if (!host || !st || !st.perp) return;
    const selIdx = Number.isInteger(st.perp.inspectedCandleIdx) ? st.perp.inspectedCandleIdx : null;
    if (typeof renderPerpChartHost === 'function') renderPerpChartHost(host, st.perp.candles, getSelectedPerpMarket(), selIdx, true);
    if (typeof bindPerpChartGestures === 'function') bindPerpChartGestures();
  }

  function renderPerpCandleDetailBar(candles, selectedIdx = null) {
    const el = $('perp-candle-detail');
    if (!el) return;
    const st = getState();
    const curIv = (st && st.perp && st.perp.chartInterval) || '15m';
    const list = getVisiblePerpCandles(candles);
    const isInspecting = Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < list.length;
    const dockSide = isInspecting && selectedIdx < list.length / 2 ? 'right' : 'left';
    el.classList.toggle('hidden', !isInspecting);
    el.classList.toggle('is-inspecting', isInspecting);
    const fw = perpFramework();
    if (fw && typeof fw.mountPerpChartHudPanel === 'function') {
      fw.mountPerpChartHudPanel(el, {
        candles: list,
        selectedIdx: isInspecting ? selectedIdx : null,
        dockSide,
        isEn: st.lang === 'en',
        interval: curIv,
        formatPerpPx,
        formatBal,
        formatCompactUsd,
        formatPerpCandleTime,
        onStageReady: onPerpChartStageReady
      });
      return;
    }
    if (!isInspecting) {
      el.innerHTML = '';
      return;
    }
    const buildHud = perpDomainFn('buildPerpCandleHudFallbackHtml');
    el.innerHTML = buildHud
      ? buildHud({
        candle: list[selectedIdx],
        selectedIdx,
        dockSide,
        interval: curIv,
        t,
        formatPerpPx,
        formatBal,
        formatCompactUsd
      })
      : '';
  }

  function serializePerpCandleSvg(scene) {
    const build = perpDomainFn('buildPerpSvgFragments');
    if (!build) return '';
    const { openTag, parts, closeTag } = build(scene);
    return openTag + parts.join('') + closeTag;
  }

  function renderPerpCandleSvg(candles, market = null, selectedIdx = null, renderOpts = null) {
    const st = getState();
    const buildScene = perpDomainFn('buildPerpSvgScene');
    const scene = buildScene
      ? buildScene({
        candles,
        market,
        selectedIdx,
        renderOpts,
        visibleCount: st && st.perp && st.perp.chartVisibleCount,
        offsetFromEnd: st && st.perp && st.perp.chartOffsetFromEnd,
        interval: (st && st.perp && st.perp.chartInterval) || '15m',
        nowYear: new Date().getFullYear()
      })
      : null;
    if (!scene || scene.empty) {
      return perpDomainConst('PERP_CHART_EMPTY_HTML', '<div style="text-align:center; padding: 64px 0; font-size: 11.5px; color: var(--text-muted);">--</div>');
    }
    return serializePerpCandleSvg(scene);
  }

  let _perpChartController = null;
  function getPerpChartController() {
    if (_perpChartController) return _perpChartController;
    const createCtrl = perpDomainFn('createPerpChartController');
    if (!createCtrl) return null;
    _perpChartController = createCtrl({
      getState,
      getMarket: getSelectedPerpMarket,
      getHost: () => $('perp-chart-svg'),
      renderDetailBar: renderPerpCandleDetailBar,
      canUseCanvas: () => typeof canUsePerpChartCanvas === 'function' && canUsePerpChartCanvas(),
      drawCanvas: (host, candles, market, selIdx, opts) => (
        typeof drawPerpCandleCanvas === 'function' ? drawPerpCandleCanvas(host, candles, market, selIdx, opts) : false
      ),
      renderSvg: renderPerpCandleSvg,
      backfillOlderCandles: () => (typeof loadOlderPerpCandlesAsync === 'function' ? loadOlderPerpCandlesAsync() : Promise.resolve())
    });
    return _perpChartController;
  }

  function updatePerpCrosshairOverlay(host, candles, selectedIdx) {
    const ctrl = getPerpChartController();
    return ctrl ? ctrl.updateCrosshairOverlay(host, candles, selectedIdx) : false;
  }

  function inspectPerpCandle(idx, fromTouch = false) {
    const ctrl = getPerpChartController();
    if (ctrl) ctrl.inspectCandle(idx, fromTouch);
  }

  function clearPerpCandleInspection() {
    const ctrl = getPerpChartController();
    return ctrl ? ctrl.clearInspection() : false;
  }

  function bindPerpChartOutsideDismiss() {
    const ctrl = getPerpChartController();
    if (ctrl) ctrl.bindOutsideDismiss();
  }

  function stopPerpChartMotion() {
    const ctrl = getPerpChartController();
    if (ctrl) ctrl.stopMotion();
  }

  function bindPerpChartGestures() {
    const ctrl = getPerpChartController();
    if (ctrl) ctrl.bindGestures();
  }
