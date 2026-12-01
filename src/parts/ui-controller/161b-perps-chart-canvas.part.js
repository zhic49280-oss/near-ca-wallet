  // Canvas 2D 渲染编排已下沉 Domain（chart-canvas-renderer.mjs），本分片仅作 IIFE 薄适配。
  function canUsePerpChartCanvas() {
    const fn = perpDomainFn('canUsePerpChartCanvas');
    const doc = typeof document !== 'undefined' ? document : null;
    return fn ? fn(doc) : false;
  }

  function ensurePerpChartCanvasState(host, cachedRect = null, skipResize = false) {
    const fn = perpDomainFn('ensurePerpChartCanvasState');
    if (!fn) return null;
    return fn(host, {
      cachedRect,
      skipResize,
      doc: typeof document !== 'undefined' ? document : null,
      win: typeof window !== 'undefined' ? window : null,
      hasPreactStage: typeof canUsePreactChartStage === 'function' && canUsePreactChartStage()
    });
  }

  function drawPerpCandleCanvas(host, candles, market = null, selectedIdx = null, opts = null) {
    const fn = perpDomainFn('drawPerpCandleCanvas');
    if (!fn) return false;
    const st = getState();
    return fn(host, candles, market, selectedIdx, Object.assign({}, opts || {}, {
      perp: (st && st.perp) || {},
      doc: typeof document !== 'undefined' ? document : null,
      win: typeof window !== 'undefined' ? window : null,
      hasPreactStage: typeof canUsePreactChartStage === 'function' && canUsePreactChartStage()
    }));
  }

  function renderPerpChartHost(host, candles, market = null, selectedIdx = null, forceRedraw = false) {
    const fn = perpDomainFn('renderPerpChartHost');
    if (!fn) return;
    const st = getState();
    fn(host, candles, market, selectedIdx, forceRedraw, {
      perp: (st && st.perp) || {},
      lang: st && st.lang,
      doc: typeof document !== 'undefined' ? document : null,
      win: typeof window !== 'undefined' ? window : null,
      hasPreactStage: typeof canUsePreactChartStage === 'function' && canUsePreactChartStage(),
      renderSvg: renderPerpCandleSvg,
      visibleLength: (list) => getVisiblePerpCandles(list).length
    });
  }
