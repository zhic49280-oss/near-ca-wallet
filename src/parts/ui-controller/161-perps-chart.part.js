  // 可视窗口（缩放/平移）在 Domain（resolvePerpChartWindow）；缺桥时退化为最近 48 根。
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

  // 绘图区几何：viewBox 360x216，价格区 18~152，量区 160~196（与 Domain CANDLE_GEOMETRY 同源）。
  const PERP_CHART_GEOM = { W: 360, H: 216, plotL: 6, plotR: 354, candleTop: 18, candleBottom: 152, volTop: 160, volBottom: 196 };

  // 时间轴文案在 Domain（formatPerpCandleTime / formatPerpAxisTime）；缺桥时退化为可读本地时间。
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

  // 常量与手势数学全部在 Domain；常量不是函数，直接读 Domain 命名空间（缺桥时用旧值）。
  function perpDomainConst(name, fallback) {
    const domain = typeof getPerpsDomain === 'function' ? getPerpsDomain() : null;
    const value = domain ? domain[name] : undefined;
    return value === undefined ? fallback : value;
  }

  // 可见根数写回状态前的统一收敛（Domain 缺桥时退化为旧表达式）。
  function normalizePerpVisibleCount(value) {
    const raw = Number(value) || 48;
    const fn = perpDomainFn('clampPerpVisibleCountRounded');
    return fn ? fn(raw) : Math.max(20, Math.min(140, Math.round(raw)));
  }

  // 单根 K 线像素（平移/惯性位移换算的基准）。
  function perpPxPerCandle(hostWidth, visibleCount) {
    const fn = perpDomainFn('computePerpPlotMetrics');
    if (fn) return fn({ hostWidth, visibleCount }).pxPerCandle;
    const width = Number(hostWidth) > 0 ? Number(hostWidth) : 320;
    return Math.max(60, width * (348 / 360)) / normalizePerpVisibleCount(visibleCount);
  }

  // 抬手速度与惯性启动阈值（Domain PERP_INERTIA / PERP_GESTURE）。
  function perpReleaseVelocity(idleMs, velocity) {
    const fn = perpDomainFn('resolvePerpReleaseVelocity');
    const gesture = perpDomainConst('PERP_GESTURE', { releaseVelocityMaxAgeMs: 90 });
    return fn ? fn({ idleMs, velocity }) : (idleMs <= (gesture.releaseVelocityMaxAgeMs || 90) ? velocity : 0);
  }

  function perpShouldStartInertia(velocity) {
    const fn = perpDomainFn('shouldStartPerpInertia');
    const inertia = perpDomainConst('PERP_INERTIA', { minStartV: 0.12 });
    return fn ? fn(velocity) : Math.abs(velocity) >= (inertia.minStartV || 0.12);
  }

  // Preact 桥：K 线画布容器（<canvas class="perp-chart-canvas">）由 Preact 独家渲染（PerpChartPanel.jsx），
  // 旧分片只负责命令式落笔；缺桥（Node 单测 / 未加载 bundle）时退回旧的自建画布路径。
  function perpFramework() {
    return (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
  }

  function canUsePreactChartStage() {
    const fw = perpFramework();
    return Boolean(fw && typeof fw.mountPerpChartHudPanel === 'function');
  }

  /** 绘图载体唯一：Preact 接管画布容器时绝不再自建第二份 canvas / SVG。 */
  function perpChartRenderMode(host) {
    if (typeof canUsePerpChartCanvas !== 'function' || !canUsePerpChartCanvas()) return 'svg';
    if (canUsePreactChartStage()) return 'canvas';
    return host && typeof host.querySelector === 'function' && host.querySelector('canvas.perp-chart-canvas') ? 'canvas' : 'svg';
  }

  /** Preact 画布容器挂载完成后补一次真实重绘（首帧绘制早于 Preact 首次渲染）。 */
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
      // 十字线信息栏内容 / class / data-* 与画布容器全部由 Preact 渲染，这里只递数据，不再插入 HTML 副本。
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
    const c = list[selectedIdx];
    const metricsOf = perpDomainFn('computeCandleDetailMetrics');
    const m = metricsOf ? metricsOf(c) : { diff: null, pctChange: null, amplitudePct: null, volume: null, turnover: null };
    const diff = m.diff;
    const cls = diff !== null ? (diff >= 0 ? 'text-emerald' : 'text-rose') : '';
    const diffStr = diff === null ? '--' : (diff === 0 ? '0.00' : `${diff > 0 ? '+' : '-'}${formatPerpPx(Math.abs(diff))}`);
    const pctStr = m.pctChange === null ? '--' : `${m.pctChange >= 0 ? '+' : ''}${m.pctChange.toFixed(2)}%`;
    const ampStr = m.amplitudePct === null ? '--' : `${m.amplitudePct.toFixed(2)}%`;
    const volQty = m.volume ? formatBal(m.volume, 2) : '--';
    const turnover = m.turnover ? formatCompactUsd(m.turnover) : '--';
    const rows = [
      [t('时间', 'Time'), formatPerpCandleTime(c.t, curIv) || `#${selectedIdx + 1}`, ''],
      [t('开盘', 'Open'), formatPerpPx(c.o), ''],
      [t('最高', 'High'), formatPerpPx(c.h), ''],
      [t('最低', 'Low'), formatPerpPx(c.l), ''],
      [t('收盘', 'Close'), formatPerpPx(c.c), ''],
      [t('涨跌额', 'Change'), diffStr, cls],
      [t('涨跌幅', 'Change %'), pctStr, cls],
      [t('振幅', 'Amplitude'), ampStr, ''],
      [t('成交量', 'Volume'), volQty, ''],
      [t('成交额', 'Turnover'), turnover, '']
    ];
    el.innerHTML = `<div class="perp-okx-hud-float is-dock-${dockSide}">` +
      rows.map(([lbl, val, rCls]) =>
        `<div class="perp-okx-hud-row" style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><span class="perp-okx-hud-lbl">${escapeHtml(lbl)}</span><span class="perp-okx-hud-val tabular-nums ${rCls}" style="font-variant-numeric:tabular-nums;text-align:right;">${escapeHtml(val)}</span></div>`
      ).join('') + `</div>`;
  }

  function setSvgAttrs(el, attrs) {
    if (!el || typeof el.setAttribute !== 'function') return;
    for (const k in attrs) el.setAttribute(k, String(attrs[k]));
  }

  // 坐标统一保留 1 位小数，保证与旧版 SVG 字符串逐字节一致。
  function fix1(v) {
    return Number(v).toFixed(1);
  }

  // SVG 兜底模式下的十字线增量更新（Canvas 模式改由 drawPerpCandleCanvas 落笔）。
  // 十字线/气泡几何由 Domain buildPerpCrosshairLayout 计算，这里只写 SVG 属性。
  function updatePerpCrosshairOverlay(host, candles, selectedIdx) {
    if (!host || typeof host.querySelector !== 'function') return false;
    const chGroup = host.querySelector('#perp-chart-crosshair');
    if (!chGroup) return false;
    const hideGroup = () => {
      if (chGroup.style) chGroup.style.display = 'none';
      if (typeof chGroup.setAttribute === 'function') chGroup.setAttribute('display', 'none');
      return true;
    };
    const stCh = getState();
    const chIv = (stCh && stCh.perp && stCh.perp.chartInterval) || '15m';
    const buildLayout = perpDomainFn('buildPerpCrosshairLayout');
    const layout = buildLayout
      ? buildLayout({
        candles,
        visibleCount: stCh && stCh.perp && stCh.perp.chartVisibleCount,
        offsetFromEnd: stCh && stCh.perp && stCh.perp.chartOffsetFromEnd,
        selectedIdx,
        interval: chIv
      })
      : { visible: false };
    if (!layout.visible) return hideGroup();

    const vLine = chGroup.querySelector('[data-ch="v"]');
    const hLine = chGroup.querySelector('[data-ch="h"]');
    const dot = chGroup.querySelector('[data-ch="dot"]');
    const xPillBg = chGroup.querySelector('[data-ch="xpill-bg"]');
    const xPillTxt = chGroup.querySelector('[data-ch="xpill-txt"]');
    const yPillBg = chGroup.querySelector('[data-ch="ypill-bg"]');
    const yPillTxt = chGroup.querySelector('[data-ch="ypill-txt"]');
    if (!vLine || !hLine || !dot || !xPillBg || !xPillTxt || !yPillBg || !yPillTxt) return false;

    setSvgAttrs(vLine, { x1: fix1(layout.vLine.x1), x2: fix1(layout.vLine.x2), y1: layout.vLine.y1, y2: layout.vLine.y2 });
    setSvgAttrs(hLine, { x1: layout.hLine.x1, x2: layout.hLine.x2, y1: fix1(layout.hLine.y1), y2: fix1(layout.hLine.y2) });
    setSvgAttrs(dot, { cx: fix1(layout.dot.cx), cy: fix1(layout.dot.cy) });
    setSvgAttrs(xPillBg, { x: fix1(layout.xPillBg.x), y: layout.xPillBg.y, width: layout.xPillBg.width });
    setSvgAttrs(xPillTxt, { x: fix1(layout.xPillText.x), y: layout.xPillText.y });
    xPillTxt.textContent = layout.timeText;
    setSvgAttrs(yPillBg, { y: fix1(layout.yPillBg.y) });
    setSvgAttrs(yPillTxt, { y: fix1(layout.yPillText.y) });
    yPillTxt.textContent = layout.priceText;

    if (chGroup.style) chGroup.style.display = '';
    if (typeof chGroup.setAttribute === 'function') chGroup.setAttribute('display', 'inline');
    return true;
  }

  let _lastLongPressAt = 0;
  let _lastTapHandledAt = 0;

  function inspectPerpCandle(idx, fromTouch = false) {
    // Long-press / drag guards only swallow the browser's synthetic click, never a fresh touch tap
    if (!fromTouch && _lastLongPressAt && (Date.now() - _lastLongPressAt) < 350) {
      return;
    }
    if (!fromTouch && _lastTapHandledAt && (Date.now() - _lastTapHandledAt) < 450) {
      return;
    }
    if (fromTouch) {
      _lastTapHandledAt = Date.now();
    }
    const st = getState();
    const list = getVisiblePerpCandles(st.perp && st.perp.candles);
    const n = Number(idx);
    if (!Number.isInteger(n) || n < 0 || n >= list.length) {
      st.perp.inspectedCandleIdx = null;
    } else {
      st.perp.inspectedCandleIdx = st.perp.inspectedCandleIdx === n ? null : n;
    }
    const market = getSelectedPerpMarket();
    const chartSvgEl = $('perp-chart-svg');
    if (chartSvgEl) {
      // 画布容器唯一（Preact 渲染）：跨到 canvas 模式后绝不再写 SVG 字符串，避免和 Preact 抢同一容器。
      if (perpChartRenderMode(chartSvgEl) === 'canvas') {
        drawPerpCandleCanvas(chartSvgEl, st.perp.candles, market, st.perp.inspectedCandleIdx, { skipResize: true });
        if (chartSvgEl.dataset) chartSvgEl.dataset.chartSig = '';
      } else {
        chartSvgEl.innerHTML = renderPerpCandleSvg(st.perp.candles, market, st.perp.inspectedCandleIdx);
        if (chartSvgEl.dataset) chartSvgEl.dataset.chartSig = '';
      }
    }
    renderPerpCandleDetailBar(st.perp.candles, st.perp.inspectedCandleIdx);
  }

  function isInsidePerpChartHost(host, target) {
    if (!host || !target) return false;
    if (target === host) return true;
    if (typeof host.contains === 'function') {
      try { if (host.contains(target)) return true; } catch (_) {}
    }
    let cur = target.parentNode;
    while (cur) {
      if (cur === host) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function clearPerpCandleInspection() {
    const st = getState();
    if (!st || !st.perp || st.perp.inspectedCandleIdx === null || st.perp.inspectedCandleIdx === undefined) {
      return false;
    }
    st.perp.inspectedCandleIdx = null;
    const chartSvgEl = $('perp-chart-svg');
    if (chartSvgEl) {
      if (perpChartRenderMode(chartSvgEl) === 'canvas') {
        drawPerpCandleCanvas(chartSvgEl, st.perp.candles, getSelectedPerpMarket(), null, { skipResize: true });
        if (chartSvgEl.dataset) chartSvgEl.dataset.chartSig = '';
      } else {
        chartSvgEl.innerHTML = renderPerpCandleSvg(st.perp.candles, getSelectedPerpMarket(), null);
        if (chartSvgEl.dataset) chartSvgEl.dataset.chartSig = '';
      }
    }
    renderPerpCandleDetailBar(st.perp.candles, null);
    return true;
  }

  function bindPerpChartOutsideDismiss() {
    if (typeof document === 'undefined' || !document || typeof document.addEventListener !== 'function') return;
    if (document.__perpOutsideDismissBound) return;
    document.__perpOutsideDismissBound = true;
    const dismissIfOutside = (e) => {
      const st = getState();
      if (!st || !st.perp || st.perp.inspectedCandleIdx === null || st.perp.inspectedCandleIdx === undefined) return;
      const host = $('perp-chart-svg');
      if (isInsidePerpChartHost(host, e && e.target)) return;
      clearPerpCandleInspection();
    };
    document.addEventListener('touchstart', dismissIfOutside, { capture: true, passive: true });
    document.addEventListener('mousedown', dismissIfOutside, { capture: true });
    document.addEventListener('click', dismissIfOutside, { capture: true });
  }

  /**
   * SVG 序列化：K 线/均线/网格/轴标签/极值/现价/十字线/命中区的几何与配色全部由
   * Domain buildPerpSvgScene 计算，本函数只按固定模板拼字符串，像素与旧版逐字节一致。
   */
  function serializePerpCandleSvg(scene) {
    const { plotL, plotR, candleTop, volTop, volBottom } = PERP_CHART_GEOM;

    const legendSvg = scene.legend.map((item) =>
      `<text x="${item.x}" y="${item.y}" fill="${item.color}" font-size="8.2" font-weight="600" font-family="ui-monospace, monospace">${escapeHtml(item.text)}</text>`
    ).join('');

    const gridSvg = scene.grid.map((g) =>
      `<line x1="${g.x1}" y1="${fix1(g.y)}" x2="${fix1(g.x2)}" y2="${fix1(g.y)}" stroke="rgba(255,255,255,0.06)" stroke-dasharray="2 3" stroke-width="0.7" />`
    ).join('');

    const timeGridSvg = scene.axisTicks.map((tick) => {
      const line = `<line x1="${fix1(tick.x)}" y1="${candleTop}" x2="${fix1(tick.x)}" y2="${volBottom}" stroke="rgba(255,255,255,0.05)" stroke-dasharray="2 3" stroke-width="0.7" />`;
      const label = tick.label
        ? `<text x="${fix1(tick.x)}" y="209" text-anchor="${tick.align}" fill="rgba(148,163,184,0.75)" font-size="8.0" font-family="ui-monospace, monospace">${escapeHtml(tick.label)}</text>`
        : '';
      return line + label;
    }).join('');

    const candleSvg = scene.bars.map((bar) => {
      const volRect = bar.volume
        ? `<rect x="${fix1(bar.xLeft)}" y="${fix1(bar.volume.y)}" width="${fix1(bar.width)}" height="${fix1(bar.volume.height)}" fill="${bar.color}" fill-opacity="0.45" rx="0.6" />`
        : '';
      return `<line x1="${fix1(bar.xCenter)}" y1="${fix1(bar.yHigh)}" x2="${fix1(bar.xCenter)}" y2="${fix1(bar.yLow)}" stroke="${bar.color}" stroke-width="1" />` +
        `<rect x="${fix1(bar.xLeft)}" y="${fix1(bar.bodyTop)}" width="${fix1(bar.width)}" height="${fix1(bar.bodyHeight)}" fill="${bar.color}" rx="0.8" />` +
        volRect;
    }).join('');

    const maSvg = scene.maLines.map((line) =>
      `<polyline fill="none" stroke="${line.color}" stroke-width="1.15" stroke-linejoin="round" stroke-linecap="round" points="${line.points.map((p) => `${fix1(p.x)},${fix1(p.y)}`).join(' ')}" />`
    ).join('');

    const hiPin = `<text x="${fix1(scene.highPin.x)}" y="${fix1(scene.highPin.y)}" text-anchor="${scene.highPin.align}" fill="#e2e8f0" font-size="8.5" font-weight="600" font-family="ui-monospace, monospace">${escapeHtml(scene.highPin.text)}</text>`;
    const loPin = `<text x="${fix1(scene.lowPin.x)}" y="${fix1(scene.lowPin.y)}" text-anchor="${scene.lowPin.align}" fill="#e2e8f0" font-size="8.5" font-weight="600" font-family="ui-monospace, monospace">${escapeHtml(scene.lowPin.text)}</text>`;

    // Separator between candle and volume zones + lightweight live mark price dashed line
    // (no right-side price/countdown pill: it covered the newest candles; price is already shown in header & orderbook)
    let markSvg = `<line x1="${plotL}" y1="${volTop - 4}" x2="${fix1(scene.zoneSeparator.x2)}" y2="${volTop - 4}" stroke="rgba(255,255,255,0.06)" stroke-width="0.8" />`;
    if (scene.markLine) {
      markSvg += `<line x1="${plotL}" y1="${fix1(scene.markLine.y)}" x2="${fix1(scene.markLine.x2)}" y2="${fix1(scene.markLine.y)}" stroke="#00ec97" stroke-dasharray="3 2" stroke-width="0.95" stroke-opacity="0.85" />`;
    }

    // Active Crosshair Overlay (always present so scrub updates coordinates without rebuilding SVG)
    let crosshairSvg = '';
    if (!scene.overscanStyle) {
      const ch = scene.crosshair;
      const chDisplay = ch.visible ? 'inline' : 'none';
      crosshairSvg = `<g id="perp-chart-crosshair" class="perp-chart-crosshair" display="${chDisplay}" style="display:${chDisplay};">` +
        `<line data-ch="v" x1="${fix1(ch.x)}" y1="${ch.yTop}" x2="${fix1(ch.x)}" y2="${ch.yBottom}" stroke="#38bdf8" stroke-dasharray="2.5 2.5" stroke-width="1" stroke-opacity="0.9" />` +
        `<line data-ch="h" x1="${plotL}" y1="${fix1(ch.y)}" x2="${plotR}" y2="${fix1(ch.y)}" stroke="#38bdf8" stroke-dasharray="2.5 2.5" stroke-width="0.85" stroke-opacity="0.75" />` +
        `<circle data-ch="dot" cx="${fix1(ch.x)}" cy="${fix1(ch.y)}" r="3" fill="#38bdf8" stroke="#06080f" stroke-width="1" />` +
        `<rect data-ch="xpill-bg" x="${fix1(ch.xPill.x)}" y="${ch.xPill.y}" width="${ch.xPill.width}" height="${ch.xPill.height}" rx="3" fill="#0f172a" stroke="#38bdf8" stroke-width="0.75" />` +
        `<text data-ch="xpill-txt" x="${fix1(ch.xPill.textX)}" y="${ch.xPill.textY}" text-anchor="middle" fill="#f8fafc" font-size="7.8" font-weight="600" font-family="ui-monospace, monospace">${escapeHtml(ch.timeText)}</text>` +
        `<rect data-ch="ypill-bg" x="${ch.yPill.x}" y="${fix1(ch.yPill.y)}" width="${ch.yPill.width}" height="${ch.yPill.height}" rx="3" fill="#0f172a" stroke="#38bdf8" stroke-width="0.75" />` +
        `<text data-ch="ypill-txt" x="${ch.yPill.textX}" y="${fix1(ch.yPill.textY)}" text-anchor="middle" fill="#f8fafc" font-size="8.0" font-weight="700" font-family="ui-monospace, monospace">${escapeHtml(ch.priceText)}</text>` +
        `</g>`;
    }

    // Transparent Interactive Hit Targets per Candle (omitted during active pan/inertia to reduce SVG DOM parse cost)
    const hitSvg = scene.hitTargets.map((hit) =>
      `<rect x="${fix1(hit.x)}" y="0" width="${fix1(hit.width)}" height="${hit.height}" fill="transparent" pointer-events="all" class="perp-candle-hit" data-action="inspect-perp-candle" data-candle-idx="${hit.idx}" />`
    ).join('');

    const svgStyleAttr = scene.overscanStyle
      ? ` style="width:${scene.overscanStyle.widthPct.toFixed(4)}%;max-width:none;height:100%;margin-left:-${scene.overscanStyle.marginLeftPct.toFixed(4)}%;"`
      : '';
    const vbW = scene.overscanStyle ? fix1(scene.viewBoxWidth) : scene.width;
    return `<svg viewBox="0 0 ${vbW} ${scene.height}" preserveAspectRatio="xMidYMin meet" class="perp-chart-svg"${svgStyleAttr}>${legendSvg}${gridSvg}${timeGridSvg}${candleSvg}${maSvg}${hiPin}${loPin}${markSvg}${crosshairSvg}${hitSvg}</svg>`;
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
      return `<div style="text-align:center; padding: 64px 0; font-size: 11.5px; color: var(--text-muted);">--</div>`;
    }
    return serializePerpCandleSvg(scene);
  }

  function stopPerpChartMotion() {
    const host = $('perp-chart-svg');
    if (host && typeof host._stopPerpMotion === 'function') {
      host._stopPerpMotion();
    }
  }

  function bindPerpChartGestures() {
    if (typeof document === 'undefined') return;
    bindPerpChartOutsideDismiss();
    const host = $('perp-chart-svg');
    if (!host || (host.dataset && host.dataset.gesturesBound === '1') || typeof host.addEventListener !== 'function') return;
    if (host.dataset) host.dataset.gesturesBound = '1';
    if (host.style) {
      host.style.cursor = 'grab';
      if (!host.style.overflow) host.style.overflow = 'hidden';
      if (!host.style.touchAction) host.style.touchAction = 'pan-y';
    }

    const nowMs = () => (
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now()
    );

    let cachedRect = { width: 0, height: 0, left: 0 };
    const refreshHostRect = () => {
      if (typeof host.getBoundingClientRect !== 'function') return cachedRect;
      const r = host.getBoundingClientRect();
      if (r && r.width > 0) {
        cachedRect = {
          width: r.width,
          height: Number(r.height) || Math.round(r.width * (216 / 360)),
          left: Number(r.left) || 0
        };
      }
      return cachedRect;
    };
    refreshHostRect();

    const PAN_OVERSCAN_CANDLES = perpDomainConst('PERP_PAN_OVERSCAN_CANDLES', 24);
    const PAN_REDRAW_THROTTLE_MS = perpDomainConst('PERP_PAN_REDRAW_THROTTLE_MS', 90);
    const INERTIA = perpDomainConst('PERP_INERTIA', { minStartV: 0.12, stopV: 0.02, maxV: 3.2, friction: 0.935 });
    const GESTURE = perpDomainConst('PERP_GESTURE', { deadzonePx: 6, mouseDragPx: 5, tapMaxMovePx: 8, tapMaxMs: 260, longPressMs: 260 });

    let mode = null; // 'pan' | 'scrub' | 'pinch' | 'pinch-end' | 'scroll'
    let startX = 0;
    let startY = 0;
    let panOriginX = 0;
    let startOffset = 0;
    let startPinchDist = 0;
    let startVisibleCount = 48;
    let floatVisibleCount = Number((getState().perp && getState().perp.chartVisibleCount) || 48);
    let activeTouchId = null;
    let touchStartTime = 0;
    let maxTouchMoveDist = 0;
    let longPressTimer = null;
    let rafId = 0;
    let pendingRedrawInteractive = false;
    let redrawThrottleTimer = null;
    let scrubRafId = 0;
    let panTransformRafId = 0;
    let inertiaRafId = 0;
    let pendingPanPx = 0;
    let renderedOffset = Number((getState().perp && getState().perp.chartOffsetFromEnd) || 0);
    let floatOffset = renderedOffset;
    let renderedOverscanLeft = 0;
    let renderedOverscanRight = 0;
    let renderedIsOverscan = false;
    let lastRedrawAt = 0;
    let lastDetailIdx = (getState().perp && getState().perp.inspectedCandleIdx) ?? null;

    // Velocity tracker for flick momentum
    let lastMoveX = 0;
    let lastMoveAt = 0;
    let panVelocityPxPerMs = 0;

    let mouseDown = false;
    let mouseDragged = false;
    let mouseStartX = 0;
    let mouseStartOffset = 0;

    const useCanvasMode = () => (
      typeof canUsePerpChartCanvas === 'function'
      && canUsePerpChartCanvas()
      && typeof drawPerpCandleCanvas === 'function'
    );

    if (typeof ResizeObserver === 'function') {
      try {
        const ro = new ResizeObserver(() => {
          refreshHostRect();
          if (useCanvasMode() && host.querySelector('canvas.perp-chart-canvas')) {
            const stR = getState();
            if (stR && stR.perp) {
              const isInteracting = Boolean(host.dataset && host.dataset.interacting === '1');
              if (!isInteracting) {
                const syncOff = Number(stR.perp.chartOffsetFromEnd || 0);
                const syncVis = normalizePerpVisibleCount(stR.perp.chartVisibleCount);
                renderedOffset = syncOff;
                floatOffset = syncOff;
                floatVisibleCount = syncVis;
              }
              drawPerpCandleCanvas(host, stR.perp.candles, getSelectedPerpMarket(), stR.perp.inspectedCandleIdx, {
                floatOffset,
                floatVisibleCount,
                cachedRect
              });
              if (!isInteracting && host.dataset) host.dataset.chartSig = '';
            }
          }
        });
        ro.observe(host);
      } catch (_) {}
    }

    const getPxPerCandle = () => perpPxPerCandle(
      cachedRect.width,
      floatVisibleCount || (getState().perp && getState().perp.chartVisibleCount) || 48
    );

    const setChartPanTransform = (px) => {
      if (useCanvasMode()) return;
      const target = (host.firstElementChild && host.firstElementChild.style) ? host.firstElementChild : host;
      if (!target || !target.style) return;
      if (!px || Math.abs(px) < 0.05) {
        target.style.transform = '';
        target.style.willChange = '';
      } else {
        target.style.willChange = 'transform';
        target.style.transform = `translate3d(${px.toFixed(1)}px, 0, 0)`;
      }
    };

    const schedulePanTransform = (px) => {
      if (useCanvasMode()) return;
      pendingPanPx = px;
      if (typeof requestAnimationFrame !== 'function') {
        setChartPanTransform(pendingPanPx);
        return;
      }
      if (panTransformRafId) return;
      panTransformRafId = requestAnimationFrame(() => {
        panTransformRafId = 0;
        setChartPanTransform(pendingPanPx);
      });
    };

    const resetPanTransform = () => {
      if (panTransformRafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(panTransformRafId);
        panTransformRafId = 0;
      }
      pendingPanPx = 0;
      setChartPanTransform(0);
    };

    const clearRedrawThrottle = () => {
      if (redrawThrottleTimer) {
        clearTimeout(redrawThrottleTimer);
        redrawThrottleTimer = null;
      }
    };

    const stopPanInertia = () => {
      if (inertiaRafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(inertiaRafId);
      }
      inertiaRafId = 0;
    };

    const commitChartRedraw = (interactive = false) => {
      clearRedrawThrottle();
      const st = getState();
      if (!st || !st.perp) return;
      const market = getSelectedPerpMarket();
      const selIdx = st.perp.inspectedCandleIdx;

      if (useCanvasMode()) {
        drawPerpCandleCanvas(host, st.perp.candles, market, selIdx, {
          floatOffset,
          floatVisibleCount,
          cachedRect,
          skipResize: true
        });
        if (host.dataset) host.dataset.chartSig = '';
        renderedOffset = interactive ? floatOffset : Number(st.perp.chartOffsetFromEnd || 0);
        if (!interactive) {
          floatOffset = renderedOffset;
          floatVisibleCount = Number(st.perp.chartVisibleCount || 48);
        }
        lastRedrawAt = nowMs();
        if (lastDetailIdx !== selIdx) {
          lastDetailIdx = selIdx;
          renderPerpCandleDetailBar(st.perp.candles, selIdx);
        }
        return;
      }

      const win = getPerpChartWindow(st.perp.candles);
      const useOverscan = interactive && win.fullList.length > win.list.length;
      host.innerHTML = renderPerpCandleSvg(
        st.perp.candles,
        market,
        selIdx,
        useOverscan ? { interactive: true, overscan: PAN_OVERSCAN_CANDLES } : (interactive ? { interactive: true } : null)
      );
      if (host.dataset) host.dataset.chartSig = '';
      renderedOffset = Number(st.perp.chartOffsetFromEnd || 0);
      renderedIsOverscan = Boolean(useOverscan);
      if (useOverscan) {
        const bufStart = Math.max(0, win.start - PAN_OVERSCAN_CANDLES);
        const bufEnd = Math.min(win.fullList.length, win.end + PAN_OVERSCAN_CANDLES);
        renderedOverscanLeft = win.start - bufStart;
        renderedOverscanRight = bufEnd - win.end;
      } else {
        renderedOverscanLeft = 0;
        renderedOverscanRight = 0;
      }
      lastRedrawAt = nowMs();
      if (interactive) {
        const residualPx = (floatOffset - renderedOffset) * getPxPerCandle();
        pendingPanPx = residualPx;
        setChartPanTransform(residualPx);
      } else {
        floatOffset = renderedOffset;
        resetPanTransform();
      }
      if (lastDetailIdx !== selIdx) {
        lastDetailIdx = selIdx;
        renderPerpCandleDetailBar(st.perp.candles, selIdx);
      }
    };

    const scheduleChartRedraw = (interactive = false) => {
      if (!interactive) pendingRedrawInteractive = false;
      else if (!rafId) pendingRedrawInteractive = true;

      if (typeof requestAnimationFrame !== 'function') {
        commitChartRedraw(interactive);
        return;
      }
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const useInteractive = pendingRedrawInteractive;
        pendingRedrawInteractive = false;
        commitChartRedraw(useInteractive);
      });
    };

    const maybeBackfillOlderCandles = (total, visCount, offsetVal) => {
      const shouldBackfill = perpDomainFn('shouldBackfillPerpOlderCandles');
      const trigger = shouldBackfill
        ? shouldBackfill({ total, visibleCount: visCount, offset: offsetVal })
        : (total >= visCount && (total - Math.round(offsetVal) - Math.round(visCount)) <= 12);
      if (trigger && typeof loadOlderPerpCandlesAsync === 'function') {
        loadOlderPerpCandlesAsync().catch(() => {});
      }
    };

    const applyContinuousOffset = (nextFloatOffset, interactive = true) => {
      const st = getState();
      const total = Array.isArray(st.perp && st.perp.candles) ? st.perp.candles.length : 0;
      const visCount = normalizePerpVisibleCount(st.perp && st.perp.chartVisibleCount);
      const clampOff = perpDomainFn('clampPerpOffset');
      const bounded = clampOff
        ? clampOff({ total, visibleCount: visCount, offset: nextFloatOffset })
        : { offset: Math.max(0, Math.min(Math.max(0, total - Math.min(total, visCount)), nextFloatOffset)), maxOff: 0 };
      const clamped = bounded.offset;
      floatOffset = clamped;
      const targetInt = Math.round(clamped);

      if (st.perp.inspectedCandleIdx !== null && st.perp.inspectedCandleIdx !== undefined) {
        st.perp.inspectedCandleIdx = null;
        lastDetailIdx = null;
        renderPerpCandleDetailBar(st.perp.candles, null);
      }

      if (targetInt !== st.perp.chartOffsetFromEnd) st.perp.chartOffsetFromEnd = targetInt;
      maybeBackfillOlderCandles(total, visCount, clamped);

      if (useCanvasMode()) {
        scheduleChartRedraw(interactive);
        return { clamped, hitBound: clamped !== nextFloatOffset, maxOff: bounded.maxOff };
      }

      const pxPerCandle = getPxPerCandle();
      const visualShiftPx = (floatOffset - renderedOffset) * pxPerCandle;
      schedulePanTransform(visualShiftPx);

      if (targetInt !== renderedOffset) {
        const deltaFromRendered = floatOffset - renderedOffset;
        const needLeftRedraw = deltaFromRendered > Math.max(0, renderedOverscanLeft - 2);
        const needRightRedraw = -deltaFromRendered > Math.max(0, renderedOverscanRight - 2);
        const needsBufferRedraw = !interactive || !renderedIsOverscan || needLeftRedraw || needRightRedraw;
        if (needsBufferRedraw) {
          const elapsed = nowMs() - lastRedrawAt;
          if (!interactive || !renderedIsOverscan || elapsed >= PAN_REDRAW_THROTTLE_MS) {
            scheduleChartRedraw(interactive);
          } else if (!redrawThrottleTimer) {
            redrawThrottleTimer = setTimeout(() => {
              redrawThrottleTimer = null;
              if (mode === 'pan' || mouseDragged || inertiaRafId) {
                scheduleChartRedraw(true);
              }
            }, Math.max(16, PAN_REDRAW_THROTTLE_MS - elapsed));
          }
        }
      }
      return { clamped, hitBound: clamped !== nextFloatOffset, maxOff: bounded.maxOff };
    };

    const applyPanDelta = (dx, baseOffset) => {
      const st = getState();
      const total = Array.isArray(st.perp && st.perp.candles) ? st.perp.candles.length : 0;
      const visCount = normalizePerpVisibleCount(st.perp && st.perp.chartVisibleCount);
      const pxPerCandle = getPxPerCandle();
      const computePan = perpDomainFn('computePerpPanOffset');
      const next = computePan
        ? computePan({ total, visibleCount: visCount, baseOffset, deltaPx: dx, pxPerCandle }).offset
        : baseOffset + dx / pxPerCandle;
      return applyContinuousOffset(next, true);
    };

    const recordPanVelocity = (clientX) => {
      const tNow = nowMs();
      if (lastMoveAt > 0) {
        const dt = tNow - lastMoveAt;
        if (dt >= 4 && dt <= 120) {
          const instV = (clientX - lastMoveX) / dt;
          panVelocityPxPerMs = panVelocityPxPerMs * 0.45 + instV * 0.55;
        } else if (dt > 120) {
          panVelocityPxPerMs = 0;
        }
      }
      lastMoveX = clientX;
      lastMoveAt = tNow;
    };

    const settlePanToInteger = () => {
      stopPanInertia();
      clearRedrawThrottle();
      if (host.dataset) host.dataset.interacting = '';
      const st = getState();
      const total = Array.isArray(st.perp && st.perp.candles) ? st.perp.candles.length : 0;
      const visCount = normalizePerpVisibleCount(st.perp && st.perp.chartVisibleCount);
      const clampOff = perpDomainFn('clampPerpOffset');
      const finalOff = clampOff
        ? clampOff({ total, visibleCount: visCount, offset: floatOffset, round: true }).offset
        : Math.max(0, Math.min(Math.max(0, total - Math.min(total, visCount)), Math.round(floatOffset)));
      st.perp.chartOffsetFromEnd = finalOff;
      floatOffset = finalOff;
      floatVisibleCount = visCount;
      maybeBackfillOlderCandles(total, visCount, finalOff);
      scheduleChartRedraw(false);
    };

    const startPanInertia = (initialV) => {
      stopPanInertia();
      if (typeof requestAnimationFrame !== 'function') {
        settlePanToInteger();
        return;
      }
      const clampV = perpDomainFn('clampPerpInertiaVelocity');
      const frameDelta = perpDomainFn('clampPerpFrameDelta');
      const inertiaDelta = perpDomainFn('computePerpInertiaDelta');
      const decayV = perpDomainFn('decayPerpInertiaVelocity');
      const shouldStop = perpDomainFn('shouldStopPerpInertia');
      if (host.dataset) host.dataset.interacting = '1';
      let vx = clampV ? clampV(initialV) : Math.max(-INERTIA.maxV, Math.min(INERTIA.maxV, initialV));
      let prevTs = nowMs();
      const step = () => {
        inertiaRafId = 0;
        const tNow = nowMs();
        const dt = frameDelta ? frameDelta(tNow - prevTs) : Math.min(34, Math.max(4, tNow - prevTs));
        prevTs = tNow;
        const pxPerCandle = getPxPerCandle();
        const delta = inertiaDelta ? inertiaDelta({ velocity: vx, dtMs: dt, pxPerCandle }) : (vx * dt) / pxPerCandle;
        const { hitBound } = applyContinuousOffset(floatOffset + delta, true);
        vx = decayV ? decayV(vx, dt) : vx * Math.pow(INERTIA.friction, dt / 16.67);
        const stop = shouldStop ? shouldStop({ velocity: vx, hitBound }) : (hitBound || Math.abs(vx) < INERTIA.stopV);
        if (stop) {
          settlePanToInteger();
          return;
        }
        inertiaRafId = requestAnimationFrame(step);
      };
      inertiaRafId = requestAnimationFrame(step);
    };

    const clientXToCandleIdx = (clientX) => {
      const rect = cachedRect.width > 0 ? cachedRect : refreshHostRect();
      const list = getVisiblePerpCandles(getState().perp && getState().perp.candles);
      if (!rect || !rect.width || list.length === 0) return null;
      const resolveIdx = perpDomainFn('resolvePerpCandleIndexAtClientX');
      if (resolveIdx) return resolveIdx({ clientX, rect, listLength: list.length });
      const plotLeftPx = rect.left + rect.width * (6 / 360);
      const plotWidthPx = Math.max(1, rect.width * (348 / 360));
      const rel = Math.max(0, Math.min(0.9999, (clientX - plotLeftPx) / plotWidthPx));
      return Math.max(0, Math.min(list.length - 1, Math.floor(rel * list.length)));
    };

    const scheduleCrosshairUpdate = () => {
      const applyOverlay = () => {
        const st = getState();
        if (useCanvasMode()) {
          drawPerpCandleCanvas(host, st.perp.candles, getSelectedPerpMarket(), st.perp.inspectedCandleIdx, {
            floatOffset,
            floatVisibleCount,
            cachedRect,
            skipResize: true
          });
        } else if (!updatePerpCrosshairOverlay(host, st.perp.candles, st.perp.inspectedCandleIdx)) {
          const market = getSelectedPerpMarket();
          host.innerHTML = renderPerpCandleSvg(st.perp.candles, market, st.perp.inspectedCandleIdx);
          renderedOffset = Number(st.perp.chartOffsetFromEnd || 0);
          floatOffset = renderedOffset;
        }
        lastDetailIdx = st.perp.inspectedCandleIdx;
        renderPerpCandleDetailBar(st.perp.candles, st.perp.inspectedCandleIdx);
      };
      if (typeof requestAnimationFrame !== 'function') {
        applyOverlay();
        return;
      }
      if (scrubRafId) return;
      scrubRafId = requestAnimationFrame(() => {
        scrubRafId = 0;
        applyOverlay();
      });
    };

    const cancelScheduledRedraw = () => {
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      rafId = 0;
      pendingRedrawInteractive = false;
    };

    const stopAndSyncFromState = () => {
      stopPanInertia();
      clearRedrawThrottle();
      cancelScheduledRedraw();
      if (scrubRafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(scrubRafId);
        scrubRafId = 0;
      }
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      mode = null;
      mouseDown = false;
      mouseDragged = false;
      activeTouchId = null;
      if (host.dataset) host.dataset.interacting = '';
      if (host.style) host.style.cursor = 'grab';
      const stSync = getState();
      const curOff = Number((stSync && stSync.perp && stSync.perp.chartOffsetFromEnd) || 0);
      const curVis = normalizePerpVisibleCount(stSync && stSync.perp && stSync.perp.chartVisibleCount);
      renderedOffset = curOff;
      floatOffset = curOff;
      floatVisibleCount = curVis;
      resetPanTransform();
    };
    host._stopPerpMotion = stopAndSyncFromState;

    const syncOffsetFromState = (wasCoasting) => {
      const st = getState();
      const curStateOff = Number((st.perp && st.perp.chartOffsetFromEnd) || 0);
      const curVis = normalizePerpVisibleCount(st.perp && st.perp.chartVisibleCount);
      floatVisibleCount = curVis;
      if (!wasCoasting || Math.abs(Math.round(floatOffset) - curStateOff) > 1) {
        renderedOffset = curStateOff;
        floatOffset = curStateOff;
      }
    };

    const findActiveTouch = (touches) => {
      if (!touches || !touches.length) return null;
      if (activeTouchId !== null && activeTouchId !== undefined) {
        for (let i = 0; i < touches.length; i++) {
          if (touches[i].identifier === activeTouchId) return touches[i];
        }
      }
      activeTouchId = touches[0].identifier;
      return touches[0];
    };

    const preventWebKitZoom = (e) => {
      if (e && e.cancelable) e.preventDefault();
    };
    host.addEventListener('gesturestart', preventWebKitZoom, { passive: false });
    host.addEventListener('gesturechange', preventWebKitZoom, { passive: false });

    host.addEventListener('touchstart', (e) => {
      if (!e.touches) return;
      if (host.dataset) host.dataset.interacting = '1';
      const wasCoasting = Boolean(inertiaRafId);
      stopPanInertia();
      clearRedrawThrottle();
      cancelScheduledRedraw();
      if (!cachedRect.width) refreshHostRect();
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      const st = getState();
      syncOffsetFromState(wasCoasting);
      if (e.touches.length === 2) {
        mode = 'pinch';
        activeTouchId = null;
        startPinchDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        startVisibleCount = normalizePerpVisibleCount(st.perp.chartVisibleCount);
        floatVisibleCount = startVisibleCount;
        return;
      }
      if (e.touches.length === 1) {
        mode = null;
        const touch = e.touches[0];
        activeTouchId = touch.identifier;
        touchStartTime = nowMs();
        maxTouchMoveDist = 0;
        startX = touch.clientX;
        startY = touch.clientY;
        panOriginX = startX;
        startOffset = floatOffset;
        lastMoveX = startX;
        lastMoveAt = touchStartTime;
        panVelocityPxPerMs = 0;
        const touchX = touch.clientX;
        longPressTimer = setTimeout(() => {
          mode = 'scrub';
          _lastLongPressAt = Date.now();
          const idx = clientXToCandleIdx(touchX);
          if (idx !== null) {
            st.perp.inspectedCandleIdx = idx;
            scheduleCrosshairUpdate();
          }
        }, GESTURE.longPressMs);
      }
    }, { passive: true });

    host.addEventListener('touchmove', (e) => {
      if (!e.touches) return;
      const st = getState();
      if (mode === 'pinch' && e.touches.length === 2 && startPinchDist > 0) {
        if (e.cancelable) e.preventDefault();
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        // 缩放根数完全由 Domain 计算：Canvas 保留小数做连续过渡，SVG 按整数根重绘。
        const pinchVisible = perpDomainFn('computePerpPinchVisible');
        const shouldApplyPinch = perpDomainFn('shouldApplyPerpPinchStep');
        if (useCanvasMode()) {
          const nextFloatVis = pinchVisible
            ? pinchVisible({ startVisibleCount, startDistance: startPinchDist, distance: dist, fractional: true })
            : Math.max(20, Math.min(140, startVisibleCount * (startPinchDist / Math.max(10, dist))));
          const changed = shouldApplyPinch
            ? shouldApplyPinch({ previous: floatVisibleCount, next: nextFloatVis, fractional: true })
            : Math.abs(nextFloatVis - floatVisibleCount) >= 0.08;
          if (changed) {
            floatVisibleCount = nextFloatVis;
            st.perp.chartVisibleCount = Math.round(nextFloatVis);
            scheduleChartRedraw(true);
          }
        } else {
          const prevVisibleCount = normalizePerpVisibleCount(st.perp.chartVisibleCount);
          const nextVisibleCount = pinchVisible
            ? pinchVisible({ startVisibleCount, startDistance: startPinchDist, distance: dist, fractional: false })
            : Math.max(20, Math.min(140, Math.round(startVisibleCount * (startPinchDist / Math.max(10, dist)))));
          const changed = shouldApplyPinch
            ? shouldApplyPinch({ previous: prevVisibleCount, next: nextVisibleCount, fractional: false })
            : nextVisibleCount !== prevVisibleCount;
          if (changed) {
            st.perp.chartVisibleCount = nextVisibleCount;
            floatVisibleCount = nextVisibleCount;
            scheduleChartRedraw(false);
          }
        }
        return;
      }
      if (mode === 'pinch-end') return;
      if (e.touches.length === 1) {
        const touch = findActiveTouch(e.touches);
        if (!touch) return;
        const curX = touch.clientX;
        const curY = touch.clientY;
        const dx = curX - startX;
        const dy = curY - startY;
        const moveDist = Math.hypot(dx, dy);
        if (moveDist > maxTouchMoveDist) maxTouchMoveDist = moveDist;
        // Unified 6px gesture deadzone: immediately lock pan or yield to native vertical scroll
        if (!mode && moveDist >= GESTURE.deadzonePx) {
          if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
          if (Math.abs(dx) >= Math.abs(dy)) {
            mode = 'pan';
            panOriginX = curX;
            startOffset = floatOffset;
            lastMoveX = curX;
            lastMoveAt = nowMs();
            panVelocityPxPerMs = 0;
            if (!useCanvasMode() && !renderedIsOverscan) {
              scheduleChartRedraw(true);
            }
          } else if (Math.abs(dy) > Math.abs(dx)) {
            mode = 'scroll';
            return;
          }
        }
        if (mode === 'scroll') return;
        if (mode === 'scrub') {
          if (e.cancelable) e.preventDefault();
          const idx = clientXToCandleIdx(curX);
          if (idx !== null && idx !== st.perp.inspectedCandleIdx) {
            st.perp.inspectedCandleIdx = idx;
            scheduleCrosshairUpdate();
          }
        } else if (mode === 'pan') {
          if (e.cancelable) e.preventDefault();
          recordPanVelocity(curX);
          applyPanDelta(curX - panOriginX, startOffset);
        }
      }
    }, { passive: false });

    const onTouchEnd = (e) => {
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      if (e && e.touches && e.touches.length > 0) {
        if (mode === 'pinch') mode = 'pinch-end';
        return;
      }
      activeTouchId = null;
      if (mode === 'pinch' || mode === 'pinch-end') {
        const stP = getState();
        const roundedVis = normalizePerpVisibleCount(floatVisibleCount || (stP.perp && stP.perp.chartVisibleCount));
        if (stP && stP.perp) stP.perp.chartVisibleCount = roundedVis;
        floatVisibleCount = roundedVis;
        mode = null;
        settlePanToInteger();
        return;
      }
      if (mode === 'scrub') {
        if (host.dataset) host.dataset.interacting = '';
        _lastLongPressAt = Date.now();
        mode = null;
        return;
      }
      if (mode === 'pan') {
        const releaseV = perpReleaseVelocity(nowMs() - lastMoveAt, panVelocityPxPerMs);
        mode = null;
        if (perpShouldStartInertia(releaseV)) {
          startPanInertia(releaseV);
        } else {
          settlePanToInteger();
        }
        return;
      }
      if (host.dataset) host.dataset.interacting = '';
      if (mode === null && maxTouchMoveDist <= GESTURE.tapMaxMovePx && (nowMs() - touchStartTime) < GESTURE.tapMaxMs) {
        const tapTouch = (e && e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
        const tapX = tapTouch ? tapTouch.clientX : startX;
        const idx = clientXToCandleIdx(tapX);
        if (idx !== null) {
          inspectPerpCandle(idx, true);
        }
      }
      mode = null;
    };

    const onTouchCancel = () => {
      if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      activeTouchId = null;
      const wasPan = mode === 'pan';
      mode = null;
      if (wasPan) {
        settlePanToInteger();
      } else if (host.dataset) {
        host.dataset.interacting = '';
      }
    };

    host.addEventListener('touchend', onTouchEnd, { passive: true });
    host.addEventListener('touchcancel', onTouchCancel, { passive: true });

    host.addEventListener('mousedown', (e) => {
      if (!e || (e.button !== undefined && e.button !== 0)) return;
      if (host.dataset) host.dataset.interacting = '1';
      const wasCoasting = Boolean(inertiaRafId);
      stopPanInertia();
      clearRedrawThrottle();
      cancelScheduledRedraw();
      if (!cachedRect.width) refreshHostRect();
      syncOffsetFromState(wasCoasting);
      mouseDown = true;
      mouseDragged = false;
      mouseStartX = e.clientX;
      mouseStartOffset = floatOffset;
      lastMoveX = e.clientX;
      lastMoveAt = nowMs();
      panVelocityPxPerMs = 0;
      if (host.style) host.style.cursor = 'grabbing';
    });

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('mousemove', (e) => {
        if (!mouseDown || !e) return;
        const dx = e.clientX - mouseStartX;
        if (!mouseDragged && Math.abs(dx) >= GESTURE.mouseDragPx) {
          mouseDragged = true;
          mouseStartX = e.clientX;
          mouseStartOffset = floatOffset;
          lastMoveX = e.clientX;
          lastMoveAt = nowMs();
          panVelocityPxPerMs = 0;
        }
        if (mouseDragged) {
          recordPanVelocity(e.clientX);
          applyPanDelta(e.clientX - mouseStartX, mouseStartOffset);
        }
      });
      window.addEventListener('mouseup', () => {
        if (!mouseDown) return;
        mouseDown = false;
        if (host.style) host.style.cursor = 'grab';
        if (mouseDragged) {
          _lastLongPressAt = Date.now();
          const releaseV = perpReleaseVelocity(nowMs() - lastMoveAt, panVelocityPxPerMs);
          mouseDragged = false;
          if (perpShouldStartInertia(releaseV)) {
            startPanInertia(releaseV);
          } else {
            settlePanToInteger();
          }
        } else if (host.dataset) {
          host.dataset.interacting = '';
        }
      });
    }

    host.addEventListener('click', (e) => {
      if (!e) return;
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('[data-action="inspect-perp-candle"]')) {
        return;
      }
      const idx = clientXToCandleIdx(e.clientX);
      if (idx !== null) {
        inspectPerpCandle(idx, false);
      }
    });

    host.addEventListener('wheel', (e) => {
      if (!e || typeof e.deltaY !== 'number') return;
      stopPanInertia();
      clearRedrawThrottle();
      const st = getState();
      const computeWheel = perpDomainFn('computePerpWheelVisibleCount');
      const wheel = computeWheel
        ? computeWheel({ current: st.perp.chartVisibleCount, deltaY: e.deltaY })
        : legacyPerpWheelVisible(st.perp.chartVisibleCount, e.deltaY);
      if (wheel.changed) {
        e.preventDefault();
        st.perp.chartVisibleCount = wheel.next;
        floatVisibleCount = wheel.next;
        scheduleChartRedraw(false);
      }
    }, { passive: false });
  }

  // 滚轮缩放的旧表达式（Domain 缺桥时兜底，行为与原实现一致）。
  function legacyPerpWheelVisible(current, deltaY) {
    const cur = Number(current || 48);
    const next = Math.max(20, Math.min(140, cur + (deltaY > 0 ? 6 : -6)));
    return { current: cur, next, changed: next !== cur };
  }
