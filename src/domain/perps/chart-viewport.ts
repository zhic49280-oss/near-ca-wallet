// Domain 层 · Perps 图表视口状态机（浮点偏移/惯性滑行/rAF 节流重绘/ResizeObserver 同步）
// 依赖规则：不依赖 UI / State / Chains / Infra；宿主 DOM、计时器与渲染端口全部由调用方注入。
//
// 类型口径：state.perp 切片按「本模块实际读写」的字段描述（candles / 可视根数 / 偏移 / 十字线下标），
// 浮点偏移与渲染整数偏移的换算、节流窗口与惯性衰减公式与旧实现逐字一致。
import {
  CANDLE_GEOMETRY,
  CANDLE_WINDOW_LIMITS,
  resolvePerpChartWindow,
  clampPerpVisibleCountRounded,
  clampPerpOffset
} from './chart.ts';
import type { PerpCandle } from './chart.ts';
import {
  PERP_PAN_OVERSCAN_CANDLES,
  PERP_PAN_REDRAW_THROTTLE_MS,
  computePerpPlotMetrics,
  computePerpPanOffset,
  computePerpPinchVisible,
  shouldApplyPerpPinchStep,
  computePerpWheelVisibleCount,
  resolvePerpCandleIndexAtClientX,
  clampPerpInertiaVelocity,
  computePerpInertiaDelta,
  decayPerpInertiaVelocity,
  clampPerpFrameDelta,
  resolvePerpReleaseVelocity,
  shouldStartPerpInertia,
  shouldStopPerpInertia,
  shouldBackfillPerpOlderCandles
} from './chart-interaction.ts';

/** state.perp 切片（本模块读写的字段）。 */
export interface PerpChartViewportPerp {
  candles?: PerpCandle[] | null;
  chartVisibleCount?: number | string | null;
  chartOffsetFromEnd?: number | string | null;
  inspectedCandleIdx?: number | null;
  chartInterval?: string | null;
}

/** 宿主 state（只要求 perp 存在）。 */
export interface PerpChartViewportState {
  perp: PerpChartViewportPerp;
}

/** 市场切片。 */
export interface PerpChartViewportMarket {
  markPx?: number | string | null;
}

/** 宿主矩形缓存。 */
export interface PerpChartCachedRect {
  width: number;
  height: number;
  left: number;
}

/** SVG 渲染选项（平移交互 / 两侧缓冲）。 */
export interface PerpChartSvgRenderOpts {
  interactive?: boolean;
  overscan?: number;
}

/** 视口运行时端口（DOM、计时器与渲染动作全部注入）。 */
export interface PerpChartViewportRuntime {
  getState: () => PerpChartViewportState;
  getMarket: () => PerpChartViewportMarket | null;
  renderDetailBar: (candles: PerpCandle[] | null | undefined, idx: number | null | undefined) => void;
  updateCrosshairOverlay: (host: HTMLElement, candles: PerpCandle[] | null | undefined, idx: number | null | undefined) => boolean;
  canUseCanvas: () => boolean;
  drawCanvas: (
    host: HTMLElement,
    candles: PerpCandle[] | null | undefined,
    market: PerpChartViewportMarket | null,
    idx: number | null | undefined,
    opts: Record<string, unknown>
  ) => boolean;
  renderSvg: (
    candles: PerpCandle[] | null | undefined,
    market: PerpChartViewportMarket | null,
    idx: number | null | undefined,
    opts?: PerpChartSvgRenderOpts | null
  ) => string;
  backfillOlderCandles: () => unknown;
  getResizeObserver: () => typeof ResizeObserver | null;
  getRaf: () => ((fn: FrameRequestCallback) => number) | null;
  getCaf: () => ((id: number) => void) | null;
  nowMs: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
}

/** 平移结果（hitBound 用于惯性撞边判定）。 */
export interface PerpPanApplyResult {
  clamped: number;
  hitBound: boolean;
  maxOff: number;
}

/** 视口控制器对外接口。 */
export interface PerpChartViewport {
  beginGesture: () => void;
  getFloatOffset: () => number;
  getFloatVisibleCount: () => number;
  setFloatVisibleCount: (v: number) => void;
  isOverscan: () => boolean;
  resetVelocity: (clientX: number) => void;
  recordVelocity: (clientX: number) => void;
  applyPanDelta: (dx: number, baseOffset: number, isPanActive?: () => boolean) => PerpPanApplyResult;
  finishPanRelease: () => void;
  applyPinch: (startVisibleCount: number, startDist: number, dist: number) => void;
  settlePinch: () => void;
  applyWheel: (deltaY: number) => boolean;
  scheduleChartRedraw: (interactive?: boolean) => void;
  scheduleCrosshairUpdate: () => void;
  clientXToCandleIdx: (clientX: number) => number | null;
  settlePanToInteger: () => void;
  stopAll: () => void;
}

export function normVisibleCount(value: unknown): number {
  return clampPerpVisibleCountRounded(Number(value) || CANDLE_WINDOW_LIMITS.defaultVisible);
}

/** 创建 K 线视口与惯性/重绘调度器，供 chart-controller 驱动。 */
export function createPerpChartViewport(host: HTMLElement, runtime: PerpChartViewportRuntime): PerpChartViewport {
  const {
    getState,
    getMarket,
    renderDetailBar,
    updateCrosshairOverlay,
    canUseCanvas,
    drawCanvas,
    renderSvg,
    backfillOlderCandles,
    getResizeObserver,
    getRaf,
    getCaf,
    nowMs,
    setTimer,
    clearTimer
  } = runtime;

  let cachedRect: PerpChartCachedRect = { width: 0, height: 0, left: 0 };
  const refreshHostRect = (): PerpChartCachedRect => {
    if (typeof host.getBoundingClientRect !== 'function') return cachedRect;
    const r = host.getBoundingClientRect();
    if (r && r.width > 0) {
      cachedRect = {
        width: r.width,
        height: Number(r.height) || Math.round(r.width * (CANDLE_GEOMETRY.height / CANDLE_GEOMETRY.width)),
        left: Number(r.left) || 0
      };
    }
    return cachedRect;
  };
  refreshHostRect();

  const initPerp: PerpChartViewportPerp = (getState() && getState().perp) || {};
  let floatVisibleCount = Number(initPerp.chartVisibleCount || CANDLE_WINDOW_LIMITS.defaultVisible);
  let renderedOffset = Number(initPerp.chartOffsetFromEnd || 0);
  let floatOffset = renderedOffset;
  let renderedOverscanLeft = 0;
  let renderedOverscanRight = 0;
  let renderedIsOverscan = false;
  let lastRedrawAt = 0;
  let lastDetailIdx: number | null | undefined = initPerp.inspectedCandleIdx ?? null;

  let rafId = 0;
  let pendingRedrawInteractive = false;
  let redrawThrottleTimer: unknown = null;
  let scrubRafId = 0;
  let panTransformRafId = 0;
  let inertiaRafId = 0;
  let pendingPanPx = 0;

  let lastMoveX = 0;
  let lastMoveAt = 0;
  let panVelocityPxPerMs = 0;

  const raf = (fn: FrameRequestCallback): number | null => { const r = getRaf(); return typeof r === 'function' ? r(fn) : null; };
  const caf = (id: number | null): void => { const c = getCaf(); if (id && typeof c === 'function') c(id); };
  const clearRedrawThrottle = (): void => { if (redrawThrottleTimer) { clearTimer(redrawThrottleTimer); redrawThrottleTimer = null; } };
  const getPxPerCandle = (): number => computePerpPlotMetrics({
    hostWidth: cachedRect.width,
    visibleCount: floatVisibleCount || (getState().perp && getState().perp.chartVisibleCount) || CANDLE_WINDOW_LIMITS.defaultVisible
  }).pxPerCandle;

  const RO = getResizeObserver();
  if (typeof RO === 'function') {
    try {
      const ro = new RO(() => {
        refreshHostRect();
        if (!canUseCanvas() || typeof host.querySelector !== 'function' || !host.querySelector('canvas.perp-chart-canvas')) return;
        const stR = getState();
        if (!stR || !stR.perp) return;
        const isInteracting = Boolean(host.dataset && host.dataset.interacting === '1');
        if (!isInteracting) {
          const syncOff = Number(stR.perp.chartOffsetFromEnd || 0);
          renderedOffset = syncOff;
          floatOffset = syncOff;
          floatVisibleCount = normVisibleCount(stR.perp.chartVisibleCount);
        }
        drawCanvas(host, stR.perp.candles, getMarket(), stR.perp.inspectedCandleIdx, { floatOffset, floatVisibleCount, cachedRect });
        if (!isInteracting && host.dataset) host.dataset.chartSig = '';
      });
      ro.observe(host);
    } catch (_) {}
  }

  const setChartPanTransform = (px: number): void => {
    if (canUseCanvas()) return;
    const firstEl = host.firstElementChild as HTMLElement | null;
    const target: HTMLElement | null = (firstEl && firstEl.style) ? firstEl : host;
    if (!target || !target.style) return;
    if (!px || Math.abs(px) < 0.05) {
      target.style.transform = '';
      target.style.willChange = '';
    } else {
      target.style.willChange = 'transform';
      target.style.transform = `translate3d(${px.toFixed(1)}px, 0, 0)`;
    }
  };

  const schedulePanTransform = (px: number): void => {
    if (canUseCanvas()) return;
    pendingPanPx = px;
    if (typeof getRaf() !== 'function') { setChartPanTransform(pendingPanPx); return; }
    if (panTransformRafId) return;
    panTransformRafId = raf(() => { panTransformRafId = 0; setChartPanTransform(pendingPanPx); }) ?? 0;
  };

  const resetPanTransform = (): void => {
    caf(panTransformRafId);
    panTransformRafId = 0;
    pendingPanPx = 0;
    setChartPanTransform(0);
  };

  const stopPanInertia = (): void => {
    caf(inertiaRafId);
    inertiaRafId = 0;
  };

  const commitChartRedraw = (interactive = false): void => {
    clearRedrawThrottle();
    const st = getState();
    if (!st || !st.perp) return;
    const market = getMarket();
    const selIdx = st.perp.inspectedCandleIdx;

    if (canUseCanvas()) {
      drawCanvas(host, st.perp.candles, market, selIdx, {
        floatOffset,
        floatVisibleCount,
        cachedRect,
        skipResize: true
      });
      if (host.dataset) host.dataset.chartSig = '';
      renderedOffset = interactive ? floatOffset : Number(st.perp.chartOffsetFromEnd || 0);
      if (!interactive) {
        floatOffset = renderedOffset;
        floatVisibleCount = Number(st.perp.chartVisibleCount || CANDLE_WINDOW_LIMITS.defaultVisible);
      }
      lastRedrawAt = nowMs();
      if (lastDetailIdx !== selIdx) {
        lastDetailIdx = selIdx;
        renderDetailBar(st.perp.candles, selIdx);
      }
      return;
    }

    const win = resolvePerpChartWindow({
      candles: st.perp.candles,
      visibleCount: st.perp.chartVisibleCount,
      offsetFromEnd: st.perp.chartOffsetFromEnd
    });
    const useOverscan = interactive && win.fullList.length > win.list.length;
    host.innerHTML = renderSvg(
      st.perp.candles,
      market,
      selIdx,
      useOverscan ? { interactive: true, overscan: PERP_PAN_OVERSCAN_CANDLES } : (interactive ? { interactive: true } : null)
    );
    if (host.dataset) host.dataset.chartSig = '';
    renderedOffset = Number(st.perp.chartOffsetFromEnd || 0);
    renderedIsOverscan = Boolean(useOverscan);
    if (useOverscan) {
      const bufStart = Math.max(0, win.start - PERP_PAN_OVERSCAN_CANDLES);
      const bufEnd = Math.min(win.fullList.length, win.end + PERP_PAN_OVERSCAN_CANDLES);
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
      renderDetailBar(st.perp.candles, selIdx);
    }
  };

  const scheduleChartRedraw = (interactive = false): void => {
    if (!interactive) pendingRedrawInteractive = false;
    else if (!rafId) pendingRedrawInteractive = true;

    if (typeof getRaf() !== 'function') { commitChartRedraw(interactive); return; }
    if (rafId) return;
    rafId = raf(() => {
      rafId = 0;
      const useInteractive = pendingRedrawInteractive;
      pendingRedrawInteractive = false;
      commitChartRedraw(useInteractive);
    }) ?? 0;
  };

  const maybeBackfill = (total: number, visCount: number, offsetVal: number): void => {
    if (shouldBackfillPerpOlderCandles({ total, visibleCount: visCount, offset: offsetVal })) {
      Promise.resolve(backfillOlderCandles()).catch(() => {});
    }
  };

  const applyContinuousOffset = (
    nextFloatOffset: number,
    interactive = true,
    isPanActive: () => boolean = () => Boolean(inertiaRafId)
  ): PerpPanApplyResult => {
    const st = getState();
    const total = Array.isArray(st.perp && st.perp.candles) ? (st.perp.candles as PerpCandle[]).length : 0;
    const visCount = normVisibleCount(st.perp && st.perp.chartVisibleCount);
    const bounded = clampPerpOffset({ total, visibleCount: visCount, offset: nextFloatOffset });
    const clamped = bounded.offset;
    floatOffset = clamped;
    const targetInt = Math.round(clamped);

    if (st.perp.inspectedCandleIdx !== null && st.perp.inspectedCandleIdx !== undefined) {
      st.perp.inspectedCandleIdx = null;
      lastDetailIdx = null;
      renderDetailBar(st.perp.candles, null);
    }
    if (targetInt !== st.perp.chartOffsetFromEnd) st.perp.chartOffsetFromEnd = targetInt;
    maybeBackfill(total, visCount, clamped);

    if (canUseCanvas()) {
      scheduleChartRedraw(interactive);
      return { clamped, hitBound: clamped !== nextFloatOffset, maxOff: bounded.maxOff };
    }

    schedulePanTransform((floatOffset - renderedOffset) * getPxPerCandle());
    if (targetInt !== renderedOffset) {
      const deltaFromRendered = floatOffset - renderedOffset;
      const needLeft = deltaFromRendered > Math.max(0, renderedOverscanLeft - 2);
      const needRight = -deltaFromRendered > Math.max(0, renderedOverscanRight - 2);
      if (!interactive || !renderedIsOverscan || needLeft || needRight) {
        const elapsed = nowMs() - lastRedrawAt;
        if (!interactive || !renderedIsOverscan || elapsed >= PERP_PAN_REDRAW_THROTTLE_MS) {
          scheduleChartRedraw(interactive);
        } else if (!redrawThrottleTimer) {
          redrawThrottleTimer = setTimer(() => {
            redrawThrottleTimer = null;
            if (isPanActive() || inertiaRafId) scheduleChartRedraw(true);
          }, Math.max(16, PERP_PAN_REDRAW_THROTTLE_MS - elapsed));
        }
      }
    }
    return { clamped, hitBound: clamped !== nextFloatOffset, maxOff: bounded.maxOff };
  };

  const settlePanToInteger = (): void => {
    stopPanInertia();
    clearRedrawThrottle();
    if (host.dataset) host.dataset.interacting = '';
    const st = getState();
    const total = Array.isArray(st.perp && st.perp.candles) ? (st.perp.candles as PerpCandle[]).length : 0;
    const visCount = normVisibleCount(st.perp && st.perp.chartVisibleCount);
    const finalOff = clampPerpOffset({ total, visibleCount: visCount, offset: floatOffset, round: true }).offset;
    st.perp.chartOffsetFromEnd = finalOff;
    floatOffset = finalOff;
    floatVisibleCount = visCount;
    maybeBackfill(total, visCount, finalOff);
    scheduleChartRedraw(false);
  };

  const startPanInertia = (initialV: number): void => {
    stopPanInertia();
    if (typeof getRaf() !== 'function') { settlePanToInteger(); return; }
    if (host.dataset) host.dataset.interacting = '1';
    let vx = clampPerpInertiaVelocity(initialV);
    let prevTs = nowMs();
    const step = (): void => {
      inertiaRafId = 0;
      const tNow = nowMs();
      const dt = clampPerpFrameDelta(tNow - prevTs);
      prevTs = tNow;
      const delta = computePerpInertiaDelta({ velocity: vx, dtMs: dt, pxPerCandle: getPxPerCandle() });
      const { hitBound } = applyContinuousOffset(floatOffset + delta, true);
      vx = decayPerpInertiaVelocity(vx, dt);
      if (shouldStopPerpInertia({ velocity: vx, hitBound })) { settlePanToInteger(); return; }
      inertiaRafId = raf(step) ?? 0;
    };
    inertiaRafId = raf(step) ?? 0;
  };

  return {
    beginGesture() {
      if (host.dataset) host.dataset.interacting = '1';
      const wasCoasting = Boolean(inertiaRafId);
      stopPanInertia();
      clearRedrawThrottle();
      caf(rafId);
      rafId = 0;
      pendingRedrawInteractive = false;
      if (!cachedRect.width) refreshHostRect();
      const st = getState();
      const curStateOff = Number((st.perp && st.perp.chartOffsetFromEnd) || 0);
      floatVisibleCount = normVisibleCount(st.perp && st.perp.chartVisibleCount);
      if (!wasCoasting || Math.abs(Math.round(floatOffset) - curStateOff) > 1) {
        renderedOffset = curStateOff;
        floatOffset = curStateOff;
      }
    },
    getFloatOffset: () => floatOffset,
    getFloatVisibleCount: () => floatVisibleCount,
    setFloatVisibleCount: (v) => { floatVisibleCount = v; },
    isOverscan: () => renderedIsOverscan,
    resetVelocity(clientX) {
      lastMoveX = clientX;
      lastMoveAt = nowMs();
      panVelocityPxPerMs = 0;
    },
    recordVelocity(clientX) {
      const tNow = nowMs();
      if (lastMoveAt > 0) {
        const dt = tNow - lastMoveAt;
        if (dt >= 4 && dt <= 120) panVelocityPxPerMs = panVelocityPxPerMs * 0.45 + ((clientX - lastMoveX) / dt) * 0.55;
        else if (dt > 120) panVelocityPxPerMs = 0;
      }
      lastMoveX = clientX;
      lastMoveAt = tNow;
    },
    applyPanDelta(dx, baseOffset, isPanActive) {
      const st = getState();
      const total = Array.isArray(st.perp && st.perp.candles) ? (st.perp.candles as PerpCandle[]).length : 0;
      const visCount = normVisibleCount(st.perp && st.perp.chartVisibleCount);
      const next = computePerpPanOffset({ total, visibleCount: visCount, baseOffset, deltaPx: dx, pxPerCandle: getPxPerCandle() }).offset;
      return applyContinuousOffset(next, true, isPanActive);
    },
    finishPanRelease() {
      const releaseV = resolvePerpReleaseVelocity({ idleMs: nowMs() - lastMoveAt, velocity: panVelocityPxPerMs });
      if (shouldStartPerpInertia(releaseV)) startPanInertia(releaseV);
      else settlePanToInteger();
    },
    applyPinch(startVisibleCount, startDist, dist) {
      const st = getState();
      const canvasMode = canUseCanvas();
      const prevVis = canvasMode ? floatVisibleCount : normVisibleCount(st.perp.chartVisibleCount);
      const nextVis = computePerpPinchVisible({ startVisibleCount, startDistance: startDist, distance: dist, fractional: canvasMode });
      if (!shouldApplyPerpPinchStep({ previous: prevVis, next: nextVis, fractional: canvasMode })) return;
      floatVisibleCount = nextVis;
      st.perp.chartVisibleCount = canvasMode ? Math.round(nextVis) : nextVis;
      scheduleChartRedraw(canvasMode);
    },
    settlePinch() {
      const st = getState();
      const roundedVis = normVisibleCount(floatVisibleCount || (st.perp && st.perp.chartVisibleCount));
      if (st && st.perp) st.perp.chartVisibleCount = roundedVis;
      floatVisibleCount = roundedVis;
      settlePanToInteger();
    },
    applyWheel(deltaY) {
      stopPanInertia();
      clearRedrawThrottle();
      const st = getState();
      const wheel = computePerpWheelVisibleCount({ current: st.perp.chartVisibleCount, deltaY });
      if (!wheel.changed) return false;
      st.perp.chartVisibleCount = wheel.next;
      floatVisibleCount = wheel.next;
      scheduleChartRedraw(false);
      return true;
    },
    scheduleChartRedraw,
    scheduleCrosshairUpdate() {
      const applyOverlay = (): void => {
        const st = getState();
        const selIdx = st.perp.inspectedCandleIdx;
        if (canUseCanvas()) {
          drawCanvas(host, st.perp.candles, getMarket(), selIdx, { floatOffset, floatVisibleCount, cachedRect, skipResize: true });
        } else if (!updateCrosshairOverlay(host, st.perp.candles, selIdx)) {
          host.innerHTML = renderSvg(st.perp.candles, getMarket(), selIdx);
          renderedOffset = Number(st.perp.chartOffsetFromEnd || 0);
          floatOffset = renderedOffset;
        }
        lastDetailIdx = selIdx;
        renderDetailBar(st.perp.candles, selIdx);
      };
      if (typeof getRaf() !== 'function') { applyOverlay(); return; }
      if (scrubRafId) return;
      scrubRafId = raf(() => { scrubRafId = 0; applyOverlay(); }) ?? 0;
    },
    clientXToCandleIdx(clientX) {
      const rect = cachedRect.width > 0 ? cachedRect : refreshHostRect();
      const st = getState();
      const list = resolvePerpChartWindow({ candles: st.perp && st.perp.candles, visibleCount: st.perp && st.perp.chartVisibleCount, offsetFromEnd: st.perp && st.perp.chartOffsetFromEnd }).list;
      return resolvePerpCandleIndexAtClientX({ clientX, rect, listLength: list.length });
    },
    settlePanToInteger,
    stopAll() {
      stopPanInertia();
      clearRedrawThrottle();
      caf(rafId);
      rafId = 0;
      pendingRedrawInteractive = false;
      caf(scrubRafId);
      scrubRafId = 0;
      if (host.dataset) host.dataset.interacting = '';
      if (host.style) host.style.cursor = 'grab';
      const stSync = getState();
      const curOff = Number((stSync && stSync.perp && stSync.perp.chartOffsetFromEnd) || 0);
      renderedOffset = curOff;
      floatOffset = curOff;
      floatVisibleCount = normVisibleCount(stSync && stSync.perp && stSync.perp.chartVisibleCount);
      resetPanTransform();
    }
  };
}
