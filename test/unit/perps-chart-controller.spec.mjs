import { describe, expect, it } from 'vitest';
import {
  createPerpChartController,
  canUsePerpChartCanvas,
  ensurePerpChartCanvasState,
  drawPerpCandleCanvas,
  renderPerpChartHost,
  buildPerpCandleHudFallbackHtml
} from '../../src/domain/perps/index.mjs';

function makeCandles(count = 80, startTs = 1_795_400_000_000, stepMs = 900_000) {
  return Array.from({ length: count }, (_, i) => {
    const base = 95000 + Math.sin(i / 4) * 200 + i * 5;
    return { t: startTs + i * stepMs, o: base, h: base + 120, l: base - 90, c: base + 45, v: 100 + i * 3 };
  });
}

function makeMockCtx(counters = null) {
  const c = counters || { fillText: 0, drawImage: 0, fillRect: 0 };
  return {
    setTransform: () => {},
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    rect: () => {},
    clip: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    quadraticCurveTo: () => {},
    closePath: () => {},
    stroke: () => {},
    fill: () => {},
    fillRect: () => { c.fillRect += 1; },
    setLineDash: () => {},
    measureText: (txt) => ({ width: String(txt).length * 5 }),
    fillText: () => { c.fillText += 1; },
    drawImage: () => { c.drawImage += 1; }
  };
}

function createHostHarness(options = {}) {
  const hostEv = {};
  const winEv = {};
  const docEv = {};
  const children = [];
  const createdCanvases = [];
  const counters = { fillText: 0, drawImage: 0, fillRect: 0 };
  const rafQueue = new Map();
  const timers = new Map();
  let nextRaf = 1;
  let nextTimer = 1;
  let now = 1000;
  let dateNow = 1_795_400_000_000;

  const host = {
    dataset: {},
    style: {},
    innerHTML: '',
    children,
    firstElementChild: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 216 }),
    addEventListener: (ev, fn) => { hostEv[ev] = fn; },
    appendChild: (ch) => {
      ch.parentNode = host;
      children.push(ch);
      if (!host.firstElementChild) host.firstElementChild = ch;
    },
    contains: (t) => t === host || children.includes(t),
    querySelector: (sel) => {
      if (sel === 'canvas.perp-chart-canvas') return children.find((c) => c.className === 'perp-chart-canvas') || null;
      return options.querySelector ? options.querySelector(sel) : null;
    }
  };

  const doc = {
    addEventListener: (ev, fn) => { docEv[ev] = fn; },
    createElement: (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        className: '',
        style: {},
        width: 0,
        height: 0,
        parentNode: null,
        getContext: (kind) => (tag === 'canvas' && kind === '2d' ? makeMockCtx(counters) : null)
      };
      if (tag === 'canvas') createdCanvases.push(node);
      return node;
    }
  };

  const win = {
    devicePixelRatio: options.dpr || 2,
    addEventListener: (ev, fn) => { winEv[ev] = fn; }
  };

  let roCb = null;
  const ResizeObserverImpl = function (cb) {
    roCb = cb;
    return { observe: () => {}, disconnect: () => {} };
  };

  const st = {
    perp: {
      selectedCoin: 'BTC',
      chartInterval: '15m',
      chartVisibleCount: options.visibleCount ?? 40,
      chartOffsetFromEnd: options.offsetFromEnd ?? 0,
      inspectedCandleIdx: null,
      candles: options.candles || makeCandles(80)
    }
  };

  const detailCalls = [];
  let backfillCalls = 0;

  const ctrl = createPerpChartController({
    getState: () => st,
    getMarket: () => ({ name: 'BTC', markPx: '95500' }),
    getHost: () => host,
    renderDetailBar: (candles, selIdx) => { detailCalls.push({ len: candles.length, selIdx }); },
    canUseCanvas: () => (options.canvasMode !== undefined ? options.canvasMode : canUsePerpChartCanvas(doc)),
    drawCanvas: (h, candles, mkt, selIdx, opts) =>
      drawPerpCandleCanvas(h, candles, mkt, selIdx, { ...(opts || {}), perp: st.perp, doc, win }),
    renderSvg: options.renderSvg || ((candles, _mkt, selIdx, renderOpts) => `<svg data-sel="${selIdx ?? ''}" data-ov="${renderOpts && renderOpts.overscan ? renderOpts.overscan : 0}"></svg>`),
    backfillOlderCandles: () => { backfillCalls += 1; return Promise.resolve(); },
    getDocument: () => doc,
    getWindow: () => win,
    getResizeObserver: () => ResizeObserverImpl,
    getRaf: () => (fn) => { const id = nextRaf++; rafQueue.set(id, fn); return id; },
    getCaf: () => (id) => { rafQueue.delete(id); },
    nowMs: () => now,
    nowDateMs: () => dateNow,
    setTimer: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
    clearTimer: (id) => { timers.delete(id); }
  });

  return {
    ctrl,
    st,
    host,
    doc,
    win,
    hostEv,
    winEv,
    docEv,
    counters,
    createdCanvases,
    rafQueue,
    timers,
    detailCalls,
    getBackfillCalls: () => backfillCalls,
    triggerRo: () => roCb && roCb(),
    advanceMs: (delta) => { now += delta; dateNow += delta; },
    flushRaf: () => {
      const fns = Array.from(rafQueue.values());
      rafQueue.clear();
      fns.forEach((fn) => fn());
    }
  };
}

describe('perps chart canvas renderer', () => {
  it('reuses Preact stage canvas, skips redraw on matching signature, and caches offscreen base layer', () => {
    const h = createHostHarness();
    // Missing Preact canvas when hasPreactStage=true must defer creation (only probe canvas was created)
    expect(ensurePerpChartCanvasState(h.host, { doc: h.doc, win: h.win, hasPreactStage: true })).toBeNull();
    expect(h.host.children.length).toBe(0);
    expect(h.createdCanvases.length).toBe(1);

    // Pre-attach Preact canvas and render via renderPerpChartHost
    const preactCanvas = h.doc.createElement('canvas');
    preactCanvas.className = 'perp-chart-canvas';
    h.host.appendChild(preactCanvas);

    renderPerpChartHost(h.host, h.st.perp.candles, { markPx: 95500 }, null, false, {
      perp: h.st.perp,
      lang: 'zh',
      doc: h.doc,
      win: h.win,
      hasPreactStage: true
    });
    expect(h.host.children.length).toBe(1);
    expect(h.host.dataset.candleCount).toBe('40');
    const firstTexts = h.counters.fillText;
    expect(firstTexts).toBeGreaterThan(0);

    // Identical state -> signature short-circuits
    renderPerpChartHost(h.host, h.st.perp.candles, { markPx: 95500 }, null, false, {
      perp: h.st.perp,
      lang: 'zh',
      doc: h.doc,
      win: h.win,
      hasPreactStage: true
    });
    expect(h.counters.fillText).toBe(firstTexts);

    // Inspecting a candle blits cached base layer and only draws 2 crosshair pill texts
    const prevDrawImage = h.counters.drawImage;
    drawPerpCandleCanvas(h.host, h.st.perp.candles, { markPx: 95500 }, 4, {
      perp: h.st.perp,
      doc: h.doc,
      win: h.win,
      skipResize: true
    });
    expect(h.counters.drawImage).toBe(prevDrawImage + 1);
    expect(h.counters.fillText - firstTexts).toBe(2);
    expect(h.host.dataset.selectedIdx).toBe('4');
  });

  it('draws empty state "--" for <2 candles and builds HUD fallback HTML accurately', () => {
    const h = createHostHarness({ candles: [] });
    expect(drawPerpCandleCanvas(h.host, [], null, null, { perp: h.st.perp, doc: h.doc, win: h.win })).toBe(true);
    expect(h.host.dataset.candleCount).toBe('0');

    const html = buildPerpCandleHudFallbackHtml({
      candle: { t: 1795400000000, o: 100, h: 112, l: 98, c: 110, v: 25 },
      selectedIdx: 0,
      dockSide: 'right',
      interval: '15m',
      t: (_zh, en) => en
    });
    expect(html).toContain('is-dock-right');
    expect(html).toContain('112');
    expect(html).toContain('+10.00%');
  });
});

describe('perps chart controller gestures & state machine', () => {
  it('enforces 6px touch dead-zone: horizontal pan shifts offset and backfills near left edge, vertical locks scroll', () => {
    const h = createHostHarness({ candles: makeCandles(80), visibleCount: 40, offsetFromEnd: 0 });
    h.ctrl.bindGestures();

    // 1. Horizontal pan >= 6px (first move unlocks deadzone at panOriginX=108, second moves +87px -> +10 candles)
    h.hostEv.touchstart({ touches: [{ identifier: 1, clientX: 100, clientY: 100 }] });
    h.advanceMs(16);
    h.hostEv.touchmove({ touches: [{ identifier: 1, clientX: 108, clientY: 101 }], cancelable: true, preventDefault: () => {} });
    expect(h.st.perp.chartOffsetFromEnd).toBe(0);
    h.advanceMs(16);
    h.hostEv.touchmove({ touches: [{ identifier: 1, clientX: 195, clientY: 102 }], cancelable: true, preventDefault: () => {} });
    expect(h.st.perp.chartOffsetFromEnd).toBe(10);
    h.flushRaf();
    expect(h.host.dataset.candleCount).toBe('40');

    // Release without velocity -> settles cleanly
    h.advanceMs(200);
    h.hostEv.touchend({ touches: [], changedTouches: [{ identifier: 1, clientX: 187, clientY: 102 }] });
    expect(h.host.dataset.interacting).toBe('');

    // 2. Vertical gesture locks scroll and ignores later horizontal drift
    const prevOff = h.st.perp.chartOffsetFromEnd;
    let prevented = 0;
    h.hostEv.touchstart({ touches: [{ identifier: 2, clientX: 100, clientY: 100 }] });
    h.hostEv.touchmove({ touches: [{ identifier: 2, clientX: 102, clientY: 118 }], cancelable: true, preventDefault: () => { prevented += 1; } });
    h.hostEv.touchmove({ touches: [{ identifier: 2, clientX: 250, clientY: 120 }], cancelable: true, preventDefault: () => { prevented += 1; } });
    expect(prevented).toBe(0);
    expect(h.st.perp.chartOffsetFromEnd).toBe(prevOff);
    h.hostEv.touchend({ touches: [], changedTouches: [{ identifier: 2, clientX: 250, clientY: 120 }] });

    // 3. Panning near left edge (total=80, vis=40, winStart <= 12 -> offset >= 28) triggers older candle backfill
    h.hostEv.touchstart({ touches: [{ identifier: 3, clientX: 50, clientY: 100 }] });
    h.advanceMs(16);
    h.hostEv.touchmove({ touches: [{ identifier: 3, clientX: 60, clientY: 100 }], cancelable: true, preventDefault: () => {} });
    h.advanceMs(16);
    h.hostEv.touchmove({ touches: [{ identifier: 3, clientX: 300, clientY: 100 }], cancelable: true, preventDefault: () => {} });
    expect(h.getBackfillCalls()).toBeGreaterThan(0);
  });

  it('handles tap-to-inspect, synthetic click suppression, outside dismiss, and long-press scrub', () => {
    const h = createHostHarness();
    h.ctrl.bindGestures();

    // Tap at plotL (6) -> index 0
    h.hostEv.touchstart({ touches: [{ identifier: 1, clientX: 6, clientY: 100 }] });
    h.advanceMs(40);
    h.hostEv.touchend({ touches: [], changedTouches: [{ identifier: 1, clientX: 6, clientY: 100 }] });
    expect(h.st.perp.inspectedCandleIdx).toBe(0);
    expect(h.detailCalls.at(-1).selIdx).toBe(0);

    // Synthetic browser click right after touch must be swallowed
    h.hostEv.click({ clientX: 6 });
    expect(h.st.perp.inspectedCandleIdx).toBe(0);

    // Outside touchstart dismisses inspection immediately
    h.docEv.touchstart({ target: { parentNode: null } });
    expect(h.st.perp.inspectedCandleIdx).toBeNull();
    expect(h.detailCalls.at(-1).selIdx).toBeNull();

    // Long press starts scrub mode and moves crosshair along touchmove
    h.hostEv.touchstart({ touches: [{ identifier: 2, clientX: 100, clientY: 100 }] });
    expect(h.timers.size).toBe(1);
    const timerFn = Array.from(h.timers.values())[0];
    h.timers.clear();
    timerFn();
    expect(h.st.perp.inspectedCandleIdx).toBe(10);
    h.hostEv.touchmove({ touches: [{ identifier: 2, clientX: 180, clientY: 100 }], cancelable: true, preventDefault: () => {} });
    h.flushRaf();
    expect(h.st.perp.inspectedCandleIdx).toBe(20);
    h.hostEv.touchend({ touches: [], changedTouches: [{ identifier: 2, clientX: 180, clientY: 100 }] });
    expect(h.host.dataset.interacting).toBe('');
  });

  it('supports two-finger pinch zoom, wheel zoom, inertia coasting, and stopMotion cancellation', () => {
    const h = createHostHarness({ visibleCount: 40 });
    h.ctrl.bindGestures();

    // Two-finger pinch out (wider distance -> fewer visible candles)
    h.hostEv.touchstart({
      touches: [
        { identifier: 1, clientX: 100, clientY: 100 },
        { identifier: 2, clientX: 200, clientY: 100 }
      ]
    });
    h.hostEv.touchmove({
      touches: [
        { identifier: 1, clientX: 50, clientY: 100 },
        { identifier: 2, clientX: 250, clientY: 100 }
      ],
      cancelable: true,
      preventDefault: () => {}
    });
    expect(h.st.perp.chartVisibleCount).toBe(20);
    h.hostEv.touchend({ touches: [], changedTouches: [] });
    h.flushRaf();
    expect(h.host.dataset.candleCount).toBe('20');

    // Wheel zoom out (+6 candles)
    let wheelPrevented = false;
    h.hostEv.wheel({ deltaY: 100, preventDefault: () => { wheelPrevented = true; } });
    expect(wheelPrevented).toBe(true);
    expect(h.st.perp.chartVisibleCount).toBe(26);
    h.flushRaf();

    // Fast flick triggers inertia rAF, and stopMotion cancels it immediately
    h.hostEv.touchstart({ touches: [{ identifier: 5, clientX: 100, clientY: 100 }] });
    h.advanceMs(16);
    h.hostEv.touchmove({ touches: [{ identifier: 5, clientX: 110, clientY: 100 }], cancelable: true, preventDefault: () => {} });
    h.advanceMs(16);
    h.hostEv.touchmove({ touches: [{ identifier: 5, clientX: 220, clientY: 100 }], cancelable: true, preventDefault: () => {} });
    h.advanceMs(10);
    h.hostEv.touchend({ touches: [], changedTouches: [{ identifier: 5, clientX: 220, clientY: 100 }] });
    expect(h.rafQueue.size).toBeGreaterThan(0);

    h.ctrl.stopMotion();
    expect(h.rafQueue.size).toBe(0);
    expect(h.host.dataset.interacting).toBe('');

    // ResizeObserver syncs from state when idle
    h.st.perp.chartVisibleCount = 48;
    h.st.perp.chartOffsetFromEnd = 0;
    h.triggerRo();
    expect(h.host.dataset.candleCount).toBe('48');
  });
});
