// Domain 层 · Perps 图表交互与手势状态机（触摸/鼠标/滚轮/长按十字线/点击详情）
// 依赖规则：不依赖 UI / State / Chains / Infra；宿主 DOM、计时器与渲染端口全部由调用方注入。
//
// 类型口径：手势阈值（死区/长按/点按）取 chart-interaction 的常量，事件回调按 DOM 事件类型收窄；
// 视口状态机 createPerpChartViewport 仍是唯一的重绘/惯性实现，本模块只做手势 → 视口调用的编排。
import { resolvePerpChartWindow } from './chart.ts';
import type { PerpCandle } from './chart.ts';
import { buildPerpCrosshairLayout } from './chart-svg-scene.ts';
import { buildPerpCrosshairOverlayAttrs } from './chart-svg-markup.ts';
import type { PerpCrosshairOverlayPart } from './chart-svg-markup.ts';
import { PERP_GESTURE } from './chart-interaction.ts';
import { createPerpChartViewport, normVisibleCount } from './chart-viewport.ts';
import type { PerpChartSvgRenderOpts, PerpChartViewport, PerpChartViewportMarket } from './chart-viewport.ts';

/** state.perp 切片（手势状态机读写的字段）。 */
export interface PerpChartControllerPerp {
  candles?: PerpCandle[] | null;
  chartVisibleCount?: number | string | null;
  chartOffsetFromEnd?: number | string | null;
  inspectedCandleIdx?: number | null;
  chartInterval?: string | null;
}

/** 宿主 state（只要求 perp 存在）。 */
export interface PerpChartControllerState {
  perp: PerpChartControllerPerp;
}

/** 手势宿主（额外挂 `_stopPerpMotion` 供外部打断惯性）。 */
export interface PerpChartGestureHost extends HTMLElement {
  _stopPerpMotion?: () => void;
}

/** 带私有标记的文档（防重复绑定全局 dismiss）。 */
export type PerpChartDocument = Document & { __perpOutsideDismissBound?: boolean };

/** 控制器运行时端口（全部可注入，未注入时按默认实现兜底）。 */
export interface PerpChartControllerRuntime {
  getState?: () => PerpChartControllerState;
  getMarket?: () => PerpChartViewportMarket | null;
  getHost?: () => PerpChartGestureHost | null;
  renderDetailBar?: (candles: PerpCandle[] | null | undefined, idx: number | null | undefined) => void;
  canUseCanvas?: () => boolean;
  drawCanvas?: (
    host: HTMLElement | null,
    candles: PerpCandle[] | null | undefined,
    market: PerpChartViewportMarket | null,
    idx: number | null | undefined,
    opts: Record<string, unknown>
  ) => boolean;
  renderSvg?: (
    candles: PerpCandle[] | null | undefined,
    market: PerpChartViewportMarket | null,
    idx: number | null | undefined,
    opts?: PerpChartSvgRenderOpts | null
  ) => string;
  backfillOlderCandles?: () => unknown;
  getDocument?: () => PerpChartDocument | null;
  getWindow?: () => Window | null;
  getResizeObserver?: () => typeof ResizeObserver | null;
  getRaf?: () => ((fn: FrameRequestCallback) => number) | null;
  getCaf?: () => ((id: number) => void) | null;
  nowMs?: () => number;
  nowDateMs?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

/** 控制器对外接口。 */
export interface PerpChartController {
  updateCrosshairOverlay: (host: HTMLElement | null, candles: PerpCandle[] | null | undefined, selectedIdx: number | null | undefined) => boolean;
  inspectCandle: (idx: number, fromTouch?: boolean) => void;
  clearInspection: () => boolean;
  bindOutsideDismiss: () => void;
  stopMotion: () => void;
  bindGestures: () => void;
}

/** 手势模式（null = 未判定/空闲）。 */
type PerpGestureMode = 'pan' | 'scrub' | 'pinch' | 'pinch-end' | 'scroll' | null;

function isInsideHost(host: Element | null, target: EventTarget | null): boolean {
  if (!host || !target) return false;
  if (target === host) return true;
  if (typeof host.contains === 'function') {
    try { if (host.contains(target as Node)) return true; } catch (_) {}
  }
  let cur = (target as Node).parentNode;
  while (cur) {
    if (cur === host) return true;
    cur = cur.parentNode;
  }
  return false;
}

function setSvgAttrs(el: Element | null, attrs: Record<string, unknown>): void {
  if (!el || typeof el.setAttribute !== 'function') return;
  for (const k in attrs) el.setAttribute(k, String(attrs[k]));
}

/** 创建 Perps 图表交互控制器（纯编排状态机，不含全局单例或硬编码 DOM 查询）。 */
export function createPerpChartController(runtime: PerpChartControllerRuntime = {}): PerpChartController {
  const {
    getState = () => ({} as PerpChartControllerState),
    getMarket = () => null,
    getHost = () => null,
    renderDetailBar = () => {},
    canUseCanvas = () => false,
    drawCanvas = () => false,
    renderSvg = () => '',
    backfillOlderCandles = () => Promise.resolve(),
    getDocument = () => (typeof document !== 'undefined' ? document as PerpChartDocument : null),
    getWindow = () => (typeof window !== 'undefined' ? window : null),
    getResizeObserver = () => (typeof ResizeObserver === 'function' ? ResizeObserver : null),
    getRaf = () => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null),
    getCaf = () => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null),
    nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()),
    nowDateMs = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id as ReturnType<typeof setTimeout>)
  } = runtime;

  let lastLongPressAt = 0;
  let lastTapHandledAt = 0;

  function updateCrosshairOverlay(host: HTMLElement | null, candles: PerpCandle[] | null | undefined, selectedIdx: number | null | undefined): boolean {
    if (!host || typeof host.querySelector !== 'function') return false;
    const chGroup = host.querySelector('#perp-chart-crosshair') as (Element & { style?: CSSStyleDeclaration }) | null;
    if (!chGroup) return false;
    const hideGroup = (): boolean => {
      if (chGroup.style) chGroup.style.display = 'none';
      if (typeof chGroup.setAttribute === 'function') chGroup.setAttribute('display', 'none');
      return true;
    };
    const st = getState();
    const layout = buildPerpCrosshairLayout({
      candles,
      visibleCount: st && st.perp && st.perp.chartVisibleCount,
      offsetFromEnd: st && st.perp && st.perp.chartOffsetFromEnd,
      selectedIdx: selectedIdx ?? null,
      interval: (st && st.perp && st.perp.chartInterval) || '15m'
    });
    if (!layout.visible) return hideGroup();

    const overlay = buildPerpCrosshairOverlayAttrs(layout);
    if (!overlay.visible) return hideGroup();

    const nodes: Array<[Element, PerpCrosshairOverlayPart]> = [];
    for (const part of overlay.parts) {
      const el = chGroup.querySelector(`[data-ch="${part.key}"]`);
      if (!el) return false;
      nodes.push([el, part]);
    }
    for (const [el, part] of nodes) {
      setSvgAttrs(el, part.attrs);
      if (part.text !== undefined) el.textContent = part.text;
    }
    if (chGroup.style) chGroup.style.display = '';
    if (typeof chGroup.setAttribute === 'function') chGroup.setAttribute('display', overlay.display || 'inline');
    return true;
  }

  function redrawHostForSelection(host: HTMLElement | null, candles: PerpCandle[] | null | undefined, market: PerpChartViewportMarket | null, selIdx: number | null | undefined): void {
    if (!host) return;
    if (canUseCanvas()) {
      drawCanvas(host, candles, market, selIdx, { skipResize: true });
    } else {
      host.innerHTML = renderSvg(candles, market, selIdx);
    }
    if (host.dataset) host.dataset.chartSig = '';
  }

  function inspectCandle(idx: number, fromTouch = false): void {
    const now = nowDateMs();
    if (!fromTouch && lastLongPressAt && (now - lastLongPressAt) < 350) return;
    if (!fromTouch && lastTapHandledAt && (now - lastTapHandledAt) < 450) return;
    if (fromTouch) lastTapHandledAt = now;

    const st = getState();
    if (!st || !st.perp) return;
    const list = resolvePerpChartWindow({
      candles: st.perp.candles,
      visibleCount: st.perp.chartVisibleCount,
      offsetFromEnd: st.perp.chartOffsetFromEnd
    }).list;
    const n = Number(idx);
    if (!Number.isInteger(n) || n < 0 || n >= list.length) {
      st.perp.inspectedCandleIdx = null;
    } else {
      st.perp.inspectedCandleIdx = st.perp.inspectedCandleIdx === n ? null : n;
    }
    redrawHostForSelection(getHost(), st.perp.candles, getMarket(), st.perp.inspectedCandleIdx);
    renderDetailBar(st.perp.candles, st.perp.inspectedCandleIdx);
  }

  function clearInspection(): boolean {
    const st = getState();
    if (!st || !st.perp || st.perp.inspectedCandleIdx === null || st.perp.inspectedCandleIdx === undefined) {
      return false;
    }
    st.perp.inspectedCandleIdx = null;
    redrawHostForSelection(getHost(), st.perp.candles, getMarket(), null);
    renderDetailBar(st.perp.candles, null);
    return true;
  }

  function bindOutsideDismiss(): void {
    const doc = getDocument();
    if (!doc || typeof doc.addEventListener !== 'function' || doc.__perpOutsideDismissBound) return;
    doc.__perpOutsideDismissBound = true;
    const dismissIfOutside = (e: Event): void => {
      const st = getState();
      if (!st || !st.perp || st.perp.inspectedCandleIdx === null || st.perp.inspectedCandleIdx === undefined) return;
      if (isInsideHost(getHost(), e && e.target)) return;
      clearInspection();
    };
    doc.addEventListener('touchstart', dismissIfOutside, { capture: true, passive: true });
    doc.addEventListener('mousedown', dismissIfOutside, { capture: true });
    doc.addEventListener('click', dismissIfOutside, { capture: true });
  }

  function stopMotion(): void {
    const host = getHost();
    if (host && typeof host._stopPerpMotion === 'function') host._stopPerpMotion();
  }

  function bindGestures(): void {
    const doc = getDocument();
    if (!doc) return;
    bindOutsideDismiss();
    const host = getHost();
    if (!host || (host.dataset && host.dataset.gesturesBound === '1') || typeof host.addEventListener !== 'function') return;
    if (host.dataset) host.dataset.gesturesBound = '1';
    if (host.style) {
      host.style.cursor = 'grab';
      if (!host.style.overflow) host.style.overflow = 'hidden';
      if (!host.style.touchAction) host.style.touchAction = 'pan-y';
    }

    const vp: PerpChartViewport = createPerpChartViewport(host, {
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
    });

    let mode: PerpGestureMode = null; // 'pan' | 'scrub' | 'pinch' | 'pinch-end' | 'scroll'
    let startX = 0;
    let startY = 0;
    let panOriginX = 0;
    let startOffset = 0;
    let startPinchDist = 0;
    let startVisibleCount = 48;
    let activeTouchId: number | null = null;
    let touchStartTime = 0;
    let maxTouchMoveDist = 0;
    let longPressTimer: unknown = null;
    let mouseDown = false;
    let mouseDragged = false;
    let mouseStartX = 0;
    let mouseStartOffset = 0;

    const clearLongPress = (): void => { if (longPressTimer) { clearTimer(longPressTimer); longPressTimer = null; } };
    const isPanActive = (): boolean => mode === 'pan' || mouseDragged;

    host._stopPerpMotion = () => {
      clearLongPress();
      mode = null;
      mouseDown = false;
      mouseDragged = false;
      activeTouchId = null;
      vp.stopAll();
    };

    const findActiveTouch = (touches: TouchList | null): Touch | null => {
      if (!touches || !touches.length) return null;
      if (activeTouchId !== null && activeTouchId !== undefined) {
        for (let i = 0; i < touches.length; i++) {
          if (touches[i].identifier === activeTouchId) return touches[i];
        }
      }
      activeTouchId = touches[0].identifier;
      return touches[0];
    };

    const preventWebKitZoom = (e: Event): void => { if (e && e.cancelable && typeof e.preventDefault === 'function') e.preventDefault(); };
    host.addEventListener('gesturestart', preventWebKitZoom, { passive: false });
    host.addEventListener('gesturechange', preventWebKitZoom, { passive: false });

    host.addEventListener('touchstart', (e) => {
      if (!e || !e.touches) return;
      clearLongPress();
      vp.beginGesture();
      const st = getState();
      if (e.touches.length === 2) {
        mode = 'pinch';
        activeTouchId = null;
        startPinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        startVisibleCount = normVisibleCount(st.perp.chartVisibleCount);
        vp.setFloatVisibleCount(startVisibleCount);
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
        startOffset = vp.getFloatOffset();
        vp.resetVelocity(startX);
        const touchX = touch.clientX;
        longPressTimer = setTimer(() => {
          mode = 'scrub';
          lastLongPressAt = nowDateMs();
          const idx = vp.clientXToCandleIdx(touchX);
          if (idx !== null) {
            st.perp.inspectedCandleIdx = idx;
            vp.scheduleCrosshairUpdate();
          }
        }, PERP_GESTURE.longPressMs);
      }
    }, { passive: true });

    host.addEventListener('touchmove', (e) => {
      if (!e || !e.touches) return;
      const st = getState();
      if (mode === 'pinch' && e.touches.length === 2 && startPinchDist > 0) {
        if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
        const dist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        vp.applyPinch(startVisibleCount, startPinchDist, dist);
        return;
      }
      if (mode === 'pinch-end' || e.touches.length !== 1) return;
      const touch = findActiveTouch(e.touches);
      if (!touch) return;
      const curX = touch.clientX;
      const dx = curX - startX;
      const dy = touch.clientY - startY;
      const moveDist = Math.hypot(dx, dy);
      if (moveDist > maxTouchMoveDist) maxTouchMoveDist = moveDist;
      if (!mode && moveDist >= PERP_GESTURE.deadzonePx) {
        clearLongPress();
        if (Math.abs(dx) >= Math.abs(dy)) {
          mode = 'pan';
          panOriginX = curX;
          startOffset = vp.getFloatOffset();
          vp.resetVelocity(curX);
          if (!canUseCanvas() && !vp.isOverscan()) vp.scheduleChartRedraw(true);
        } else if (Math.abs(dy) > Math.abs(dx)) {
          mode = 'scroll';
          return;
        }
      }
      if (mode === 'scroll') return;
      if (mode === 'scrub') {
        if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
        const idx = vp.clientXToCandleIdx(curX);
        if (idx !== null && idx !== st.perp.inspectedCandleIdx) {
          st.perp.inspectedCandleIdx = idx;
          vp.scheduleCrosshairUpdate();
        }
      } else if (mode === 'pan') {
        if (e.cancelable && typeof e.preventDefault === 'function') e.preventDefault();
        vp.recordVelocity(curX);
        vp.applyPanDelta(curX - panOriginX, startOffset, isPanActive);
      }
    }, { passive: false });

    host.addEventListener('touchend', (e) => {
      clearLongPress();
      if (e && e.touches && e.touches.length > 0) {
        if (mode === 'pinch') mode = 'pinch-end';
        return;
      }
      activeTouchId = null;
      if (mode === 'pinch' || mode === 'pinch-end') {
        mode = null;
        vp.settlePinch();
        return;
      }
      if (mode === 'scrub') {
        if (host.dataset) host.dataset.interacting = '';
        lastLongPressAt = nowDateMs();
        mode = null;
        return;
      }
      if (mode === 'pan') {
        mode = null;
        vp.finishPanRelease();
        return;
      }
      if (host.dataset) host.dataset.interacting = '';
      if (mode === null && maxTouchMoveDist <= PERP_GESTURE.tapMaxMovePx && (nowMs() - touchStartTime) < PERP_GESTURE.tapMaxMs) {
        const tapTouch = (e && e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
        const idx = vp.clientXToCandleIdx(tapTouch ? tapTouch.clientX : startX);
        if (idx !== null) inspectCandle(idx, true);
      }
      mode = null;
    }, { passive: true });

    host.addEventListener('touchcancel', () => {
      clearLongPress();
      activeTouchId = null;
      const wasPan = mode === 'pan';
      mode = null;
      if (wasPan) vp.settlePanToInteger();
      else if (host.dataset) host.dataset.interacting = '';
    }, { passive: true });

    host.addEventListener('mousedown', (e) => {
      if (!e || (e.button !== undefined && e.button !== 0)) return;
      vp.beginGesture();
      mouseDown = true;
      mouseDragged = false;
      mouseStartX = e.clientX;
      mouseStartOffset = vp.getFloatOffset();
      vp.resetVelocity(e.clientX);
      if (host.style) host.style.cursor = 'grabbing';
    });

    const win = getWindow();
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('mousemove', (e) => {
        if (!mouseDown || !e) return;
        const dx = e.clientX - mouseStartX;
        if (!mouseDragged && Math.abs(dx) >= PERP_GESTURE.mouseDragPx) {
          mouseDragged = true;
          mouseStartX = e.clientX;
          mouseStartOffset = vp.getFloatOffset();
          vp.resetVelocity(e.clientX);
        }
        if (mouseDragged) {
          vp.recordVelocity(e.clientX);
          vp.applyPanDelta(e.clientX - mouseStartX, mouseStartOffset, isPanActive);
        }
      });
      win.addEventListener('mouseup', () => {
        if (!mouseDown) return;
        mouseDown = false;
        if (host.style) host.style.cursor = 'grab';
        if (mouseDragged) {
          lastLongPressAt = nowDateMs();
          mouseDragged = false;
          vp.finishPanRelease();
        } else if (host.dataset) {
          host.dataset.interacting = '';
        }
      });
    }

    host.addEventListener('click', (e) => {
      if (!e) return;
      const target = e.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest('[data-action="inspect-perp-candle"]')) return;
      const idx = vp.clientXToCandleIdx(e.clientX);
      if (idx !== null) inspectCandle(idx, false);
    });

    host.addEventListener('wheel', (e) => {
      if (!e || typeof e.deltaY !== 'number') return;
      if (vp.applyWheel(e.deltaY) && typeof e.preventDefault === 'function') e.preventDefault();
    }, { passive: false });
  }

  return {
    updateCrosshairOverlay,
    inspectCandle,
    clearInspection,
    bindOutsideDismiss,
    stopMotion,
    bindGestures
  };
}
