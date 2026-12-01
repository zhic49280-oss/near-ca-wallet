// Domain 层 · Perps 图表交互与手势状态机（触摸/鼠标/滚轮/长按十字线/点击详情）
// 依赖规则：不依赖 UI / State / Chains / Infra；宿主 DOM、计时器与渲染端口全部由调用方注入。
import { resolvePerpChartWindow } from './chart.mjs';
import { buildPerpCrosshairLayout } from './chart-svg-scene.mjs';
import { buildPerpCrosshairOverlayAttrs } from './chart-svg-markup.mjs';
import { PERP_GESTURE } from './chart-interaction.mjs';
import { createPerpChartViewport, normVisibleCount } from './chart-viewport.mjs';

function isInsideHost(host, target) {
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

function setSvgAttrs(el, attrs) {
  if (!el || typeof el.setAttribute !== 'function') return;
  for (const k in attrs) el.setAttribute(k, String(attrs[k]));
}

/** 创建 Perps 图表交互控制器（纯编排状态机，不含全局单例或硬编码 DOM 查询）。 */
export function createPerpChartController(runtime = {}) {
  const {
    getState = () => ({}),
    getMarket = () => null,
    getHost = () => null,
    renderDetailBar = () => {},
    canUseCanvas = () => false,
    drawCanvas = () => false,
    renderSvg = () => '',
    backfillOlderCandles = () => Promise.resolve(),
    getDocument = () => (typeof document !== 'undefined' ? document : null),
    getWindow = () => (typeof window !== 'undefined' ? window : null),
    getResizeObserver = () => (typeof ResizeObserver === 'function' ? ResizeObserver : null),
    getRaf = () => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null),
    getCaf = () => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null),
    nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()),
    nowDateMs = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id)
  } = runtime;

  let lastLongPressAt = 0;
  let lastTapHandledAt = 0;

  function updateCrosshairOverlay(host, candles, selectedIdx) {
    if (!host || typeof host.querySelector !== 'function') return false;
    const chGroup = host.querySelector('#perp-chart-crosshair');
    if (!chGroup) return false;
    const hideGroup = () => {
      if (chGroup.style) chGroup.style.display = 'none';
      if (typeof chGroup.setAttribute === 'function') chGroup.setAttribute('display', 'none');
      return true;
    };
    const st = getState();
    const layout = buildPerpCrosshairLayout({
      candles,
      visibleCount: st && st.perp && st.perp.chartVisibleCount,
      offsetFromEnd: st && st.perp && st.perp.chartOffsetFromEnd,
      selectedIdx,
      interval: (st && st.perp && st.perp.chartInterval) || '15m'
    });
    if (!layout.visible) return hideGroup();

    const overlay = buildPerpCrosshairOverlayAttrs(layout);
    if (!overlay.visible) return hideGroup();

    const nodes = [];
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

  function redrawHostForSelection(host, candles, market, selIdx) {
    if (!host) return;
    if (canUseCanvas()) {
      drawCanvas(host, candles, market, selIdx, { skipResize: true });
    } else {
      host.innerHTML = renderSvg(candles, market, selIdx);
    }
    if (host.dataset) host.dataset.chartSig = '';
  }

  function inspectCandle(idx, fromTouch = false) {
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

  function clearInspection() {
    const st = getState();
    if (!st || !st.perp || st.perp.inspectedCandleIdx === null || st.perp.inspectedCandleIdx === undefined) {
      return false;
    }
    st.perp.inspectedCandleIdx = null;
    redrawHostForSelection(getHost(), st.perp.candles, getMarket(), null);
    renderDetailBar(st.perp.candles, null);
    return true;
  }

  function bindOutsideDismiss() {
    const doc = getDocument();
    if (!doc || typeof doc.addEventListener !== 'function' || doc.__perpOutsideDismissBound) return;
    doc.__perpOutsideDismissBound = true;
    const dismissIfOutside = (e) => {
      const st = getState();
      if (!st || !st.perp || st.perp.inspectedCandleIdx === null || st.perp.inspectedCandleIdx === undefined) return;
      if (isInsideHost(getHost(), e && e.target)) return;
      clearInspection();
    };
    doc.addEventListener('touchstart', dismissIfOutside, { capture: true, passive: true });
    doc.addEventListener('mousedown', dismissIfOutside, { capture: true });
    doc.addEventListener('click', dismissIfOutside, { capture: true });
  }

  function stopMotion() {
    const host = getHost();
    if (host && typeof host._stopPerpMotion === 'function') host._stopPerpMotion();
  }

  function bindGestures() {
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

    const vp = createPerpChartViewport(host, {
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

    let mode = null; // 'pan' | 'scrub' | 'pinch' | 'pinch-end' | 'scroll'
    let startX = 0;
    let startY = 0;
    let panOriginX = 0;
    let startOffset = 0;
    let startPinchDist = 0;
    let startVisibleCount = 48;
    let activeTouchId = null;
    let touchStartTime = 0;
    let maxTouchMoveDist = 0;
    let longPressTimer = null;
    let mouseDown = false;
    let mouseDragged = false;
    let mouseStartX = 0;
    let mouseStartOffset = 0;

    const clearLongPress = () => { if (longPressTimer) { clearTimer(longPressTimer); longPressTimer = null; } };
    const isPanActive = () => mode === 'pan' || mouseDragged;

    host._stopPerpMotion = () => {
      clearLongPress();
      mode = null;
      mouseDown = false;
      mouseDragged = false;
      activeTouchId = null;
      vp.stopAll();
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

    const preventWebKitZoom = (e) => { if (e && e.cancelable && typeof e.preventDefault === 'function') e.preventDefault(); };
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
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('[data-action="inspect-perp-candle"]')) return;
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
