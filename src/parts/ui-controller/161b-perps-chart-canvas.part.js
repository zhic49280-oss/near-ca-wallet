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
