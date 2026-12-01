  let _canvasCheckDoc = null;
  let _canvasSupported = false;
  const _perpCanvasStateMap = typeof WeakMap === 'function' ? new WeakMap() : null;

  function canUsePerpChartCanvas() {
    if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return false;
    if (_canvasCheckDoc === document) return _canvasSupported;
    _canvasCheckDoc = document;
    try {
      const probe = document.createElement('canvas');
      const ctx = probe && typeof probe.getContext === 'function' ? probe.getContext('2d') : null;
      _canvasSupported = Boolean(ctx && typeof ctx.fillRect === 'function' && typeof ctx.stroke === 'function');
    } catch (_) {
      _canvasSupported = false;
    }
    return _canvasSupported;
  }

  function ensurePerpChartCanvasState(host, cachedRect = null, skipResize = false) {
    if (!host || !canUsePerpChartCanvas()) return null;
    let cState = _perpCanvasStateMap ? _perpCanvasStateMap.get(host) : host._perpCanvasState;
    let canvas = cState && cState.canvas && cState.canvas.parentNode === host ? cState.canvas : null;
    if (!canvas) {
      // 画布容器归 Preact（PerpChartPanel.jsx）：复用 Preact 渲染的唯一 <canvas class="perp-chart-canvas">；
      // 缺桥（Node 单测 / 未加载 bundle）时才自建，绝不插入第二份图表容器。
      canvas = (typeof host.querySelector === 'function' && host.querySelector('canvas.perp-chart-canvas')) || null;
      if (!canvas && typeof canUsePreactChartStage === 'function' && canUsePreactChartStage()) return null;
      if (!canvas) {
        host.innerHTML = '';
        canvas = document.createElement('canvas');
        canvas.className = 'perp-chart-canvas';
        if (canvas.style) canvas.style.cssText = 'width:100%;height:100%;display:block';
        host.appendChild(canvas);
      }
      const baseCanvas = document.createElement('canvas');
      cState = { canvas, ctx: canvas.getContext('2d'), baseCanvas, baseCtx: baseCanvas.getContext('2d'), baseKey: '', bmpW: 0, bmpH: 0 };
      if (_perpCanvasStateMap) _perpCanvasStateMap.set(host, cState);
      else host._perpCanvasState = cState;
    }
    if (!cState || !cState.ctx || !cState.baseCtx) return null;

    if (!skipResize || !cState.bmpW || !cState.bmpH) {
      let cssW = cachedRect && cachedRect.width > 0 ? cachedRect.width : 0;
      let cssH = cachedRect && cachedRect.height > 0 ? cachedRect.height : 0;
      if ((!cssW || !cssH) && typeof host.getBoundingClientRect === 'function') {
        const r = host.getBoundingClientRect();
        if (r && r.width > 0) cssW = r.width;
        if (r && r.height > 0) cssH = r.height;
      }
      // DPR / 位图尺寸由 Domain 计算（DPR 上限 2，位图下限 240x120）；这里只写回 canvas 像素尺寸。
      const dpr = (typeof window !== 'undefined' && Number(window.devicePixelRatio)) || 1;
      const computeBitmap = perpDomainFn('computePerpCanvasBitmap');
      const bitmap = computeBitmap
        ? computeBitmap({ cssWidth: cssW, cssHeight: cssH, devicePixelRatio: dpr })
        : legacyPerpCanvasBitmap(cssW, cssH, dpr);
      if (cState.bmpW !== bitmap.width || cState.bmpH !== bitmap.height) {
        cState.bmpW = bitmap.width;
        cState.bmpH = bitmap.height;
        cState.canvas.width = bitmap.width;
        cState.canvas.height = bitmap.height;
        cState.baseCanvas.width = bitmap.width;
        cState.baseCanvas.height = bitmap.height;
        cState.baseKey = '';
      }
    }
    return cState;
  }

  // 位图尺寸兜底（Domain 缺桥时与旧实现一致）。
  function legacyPerpCanvasBitmap(cssWidth, cssHeight, dpr) {
    const { W, H } = PERP_CHART_GEOM;
    let w = Number(cssWidth) > 0 ? Number(cssWidth) : 0;
    let h = Number(cssHeight) > 0 ? Number(cssHeight) : 0;
    if (!w) w = W;
    if (!h) h = Math.round(w * (H / W));
    const ratio = Math.min(Number(dpr) || 1, 2);
    return { width: Math.max(240, Math.round(w * ratio)), height: Math.max(120, Math.round(h * ratio)), dpr: ratio };
  }

  function drawCanvasRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  /**
   * Canvas 落笔：视窗切片/网格/轴标签/K 线/均线/图例/极值/分隔线/现价线/十字线的全部坐标与配色
   * 由 Domain buildPerpCanvasScene 计算；本函数只按固定顺序调用 2D 上下文，保证像素零变化。
   */
  function drawPerpCandleCanvas(host, candles, market = null, selectedIdx = null, opts = null) {
    const cState = ensurePerpChartCanvasState(host, opts && opts.cachedRect, Boolean(opts && opts.skipResize));
    if (!cState) return false;
    const { ctx, baseCtx, baseCanvas, bmpW, bmpH } = cState;
    const st = getState();
    const perp = (st && st.perp) || {};
    const { W, H, plotL, plotR, candleTop, candleBottom, volTop, volBottom } = PERP_CHART_GEOM;
    const plotW = plotR - plotL;
    const sx = bmpW / W;
    const sy = bmpH / H;

    const buildScene = perpDomainFn('buildPerpCanvasScene');
    const scene = buildScene
      ? buildScene({
        candles,
        market,
        selectedIdx,
        visibleCount: (opts && Number.isFinite(Number(opts.floatVisibleCount)))
          ? Number(opts.floatVisibleCount)
          : Number(perp.chartVisibleCount || 48),
        offsetFromEnd: (opts && Number.isFinite(Number(opts.floatOffset)))
          ? Number(opts.floatOffset)
          : Number(perp.chartOffsetFromEnd || 0),
        interval: perp.chartInterval || '15m',
        nowYear: new Date().getFullYear(),
        bitmapWidth: bmpW,
        bitmapHeight: bmpH
      })
      : null;
    if (!scene) return false;

    if (scene.empty) {
      ctx.setTransform(sx, 0, 0, sy, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(148,163,184,0.8)';
      ctx.font = '600 11.5px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('--', W / 2, H / 2);
      cState.baseKey = '';
      if (host.dataset) {
        host.dataset.candleCount = '0';
        host.dataset.selectedIdx = '';
      }
      return true;
    }

    if (cState.baseKey !== scene.baseKey) {
      cState.baseKey = scene.baseKey;
      baseCtx.setTransform(sx, 0, 0, sy, 0, 0);
      baseCtx.clearRect(0, 0, W, H);

      // 4 horizontal dashed price grid lines
      baseCtx.save();
      baseCtx.strokeStyle = 'rgba(255,255,255,0.06)';
      baseCtx.lineWidth = 0.7;
      baseCtx.setLineDash([2, 3]);
      for (const line of scene.gridLines) {
        baseCtx.beginPath();
        baseCtx.moveTo(line.x1, line.y);
        baseCtx.lineTo(line.x2, line.y);
        baseCtx.stroke();
      }

      // Vertical dashed time grid lines + bottom time labels
      baseCtx.font = '500 8px ui-monospace, monospace';
      baseCtx.textBaseline = 'alphabetic';
      for (const tick of scene.axisTicks) {
        baseCtx.strokeStyle = 'rgba(255,255,255,0.05)';
        baseCtx.beginPath();
        baseCtx.moveTo(tick.x, candleTop);
        baseCtx.lineTo(tick.x, volBottom);
        baseCtx.stroke();
        if (tick.label) {
          baseCtx.fillStyle = 'rgba(148,163,184,0.75)';
          baseCtx.textAlign = tick.align;
          baseCtx.fillText(tick.label, tick.x, 209);
        }
      }
      baseCtx.restore();

      // Clip plot area for smooth fractional horizontal panning
      baseCtx.save();
      baseCtx.beginPath();
      baseCtx.rect(plotL, candleTop - 2, plotW, volBottom - candleTop + 4);
      baseCtx.clip();

      // Candlesticks & volume bars
      for (const bar of scene.bars) {
        baseCtx.strokeStyle = bar.color;
        baseCtx.lineWidth = 1;
        baseCtx.beginPath();
        baseCtx.moveTo(bar.xCenter, bar.yHigh);
        baseCtx.lineTo(bar.xCenter, bar.yLow);
        baseCtx.stroke();

        baseCtx.fillStyle = bar.color;
        baseCtx.fillRect(bar.xLeft, bar.bodyTop, bar.width, bar.bodyHeight);

        if (bar.volume) {
          baseCtx.save();
          baseCtx.globalAlpha = 0.45;
          baseCtx.fillRect(bar.xLeft, bar.volume.y, bar.width, bar.volume.height);
          baseCtx.restore();
        }
      }

      // MA5 / MA10 / MA20 polylines
      for (const line of scene.maLines) {
        if (line.points.length < 2) continue;
        baseCtx.strokeStyle = line.color;
        baseCtx.lineWidth = 1.15;
        baseCtx.lineJoin = 'round';
        baseCtx.lineCap = 'round';
        baseCtx.beginPath();
        line.points.forEach((point, idx) => {
          if (idx === 0) baseCtx.moveTo(point.x, point.y);
          else baseCtx.lineTo(point.x, point.y);
        });
        baseCtx.stroke();
      }
      baseCtx.restore();

      // MA legend header (pinned at top)
      baseCtx.font = '600 8.2px ui-monospace, monospace';
      baseCtx.textAlign = 'left';
      baseCtx.textBaseline = 'alphabetic';
      for (const item of scene.legend) {
        baseCtx.fillStyle = item.color;
        baseCtx.fillText(item.text, item.x, item.y);
      }

      // In-chart High / Low callout pins
      baseCtx.font = '600 8.5px ui-monospace, monospace';
      baseCtx.fillStyle = '#e2e8f0';
      baseCtx.textAlign = scene.highPin.align;
      baseCtx.fillText(scene.highPin.text, scene.highPin.x, scene.highPin.y);
      baseCtx.textAlign = scene.lowPin.align;
      baseCtx.fillText(scene.lowPin.text, scene.lowPin.x, scene.lowPin.y);

      // Zone separator + lightweight live mark price dashed line (no obscuring right-side box)
      baseCtx.strokeStyle = 'rgba(255,255,255,0.06)';
      baseCtx.lineWidth = 0.8;
      baseCtx.beginPath();
      baseCtx.moveTo(scene.zoneSeparator.x1, scene.zoneSeparator.y);
      baseCtx.lineTo(scene.zoneSeparator.x2, scene.zoneSeparator.y);
      baseCtx.stroke();

      if (scene.markLine) {
        baseCtx.save();
        baseCtx.strokeStyle = 'rgba(0,236,151,0.85)';
        baseCtx.lineWidth = 0.95;
        baseCtx.setLineDash([3, 2]);
        baseCtx.beginPath();
        baseCtx.moveTo(scene.markLine.x1, scene.markLine.y);
        baseCtx.lineTo(scene.markLine.x2, scene.markLine.y);
        baseCtx.stroke();
        baseCtx.restore();
      }
    }

    // Blit cached base layer in <0.2ms, then draw dynamic crosshair overlay if selected
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bmpW, bmpH);
    ctx.drawImage(baseCanvas, 0, 0);

    const ch = scene.crosshair;
    if (ch) {
      ctx.setTransform(sx, 0, 0, sy, 0, 0);
      ctx.save();
      ctx.strokeStyle = 'rgba(56,189,248,0.88)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2.5, 2.5]);
      ctx.beginPath();
      ctx.moveTo(ch.x, ch.yTop);
      ctx.lineTo(ch.x, ch.yBottom);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(56,189,248,0.75)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(ch.xLeft, ch.y);
      ctx.lineTo(ch.xRight, ch.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#06080f';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(ch.x, ch.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '600 7.8px ui-monospace, monospace';
      const measuredTimeW = typeof ctx.measureText === 'function' ? Math.ceil(ctx.measureText(ch.timeText).width) : ch.timeText.length * 4.9;
      const buildPill = perpDomainFn('computePerpCanvasPillLayout');
      const pill = buildPill
        ? buildPill({ cx: ch.x, measuredWidth: measuredTimeW })
        : { width: Math.max(58, measuredTimeW + 10), x: Math.max(plotL, Math.min(plotR - Math.max(58, measuredTimeW + 10), ch.x - Math.max(58, measuredTimeW + 10) / 2)) };
      drawCanvasRoundedRect(ctx, pill.x, volBottom + 2, pill.width, 14, 3);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 0.75;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(ch.timeText, pill.x + pill.width / 2, volBottom + 12);

      drawCanvasRoundedRect(ctx, ch.yPill.x, ch.yPill.y, ch.yPill.width, ch.yPill.height, 3);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 0.75;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 8px ui-monospace, monospace';
      ctx.fillText(ch.priceText, ch.yPill.textX, ch.yPill.textY);
      ctx.restore();
    }

    if (host.dataset) {
      host.dataset.candleCount = String(scene.visibleCount);
      host.dataset.selectedIdx = scene.selectedIndex === null ? '' : String(scene.selectedIndex);
    }
    return true;
  }

  function renderPerpChartHost(host, candles, market = null, selectedIdx = null, forceRedraw = false) {
    if (!host) return;
    const st = getState();
    const perp = (st && st.perp) || {};
    const list = Array.isArray(candles) ? candles : [];
    const useCanvas = canUsePerpChartCanvas();
    const buildSig = perpDomainFn('buildPerpChartSignature');
    const sig = buildSig
      ? buildSig({
        candles: list,
        market,
        selectedIdx,
        selectedCoin: perp.selectedCoin,
        interval: perp.chartInterval,
        offsetFromEnd: perp.chartOffsetFromEnd,
        visibleCount: perp.chartVisibleCount,
        lang: st && st.lang,
        mode: useCanvas ? 'c' : 's'
      })
      : null;

    if (useCanvas) {
      const hasCanvas = typeof host.querySelector === 'function' && Boolean(host.querySelector('canvas.perp-chart-canvas'));
      if (sig && !forceRedraw && hasCanvas && host.dataset && host.dataset.chartSig === sig) return;
      // 画布容器由 Preact 提供；容器还没挂上时不要记签名，下一次渲染会重试（onStageReady 也会补一次强制重绘）。
      const drawn = drawPerpCandleCanvas(host, list, market, selectedIdx);
      if (drawn && host.dataset && sig) host.dataset.chartSig = sig;
      return;
    }

    if (sig && !forceRedraw && host.innerHTML && host.dataset && host.dataset.chartSig === sig) return;
    host.innerHTML = renderPerpCandleSvg(list, market, selectedIdx);
    if (host.dataset) {
      if (sig) host.dataset.chartSig = sig;
      host.dataset.candleCount = String(getVisiblePerpCandles(list).length);
      host.dataset.selectedIdx = Number.isInteger(selectedIdx) ? String(selectedIdx) : '';
    }
  }
