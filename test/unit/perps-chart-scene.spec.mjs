import { describe, expect, it } from 'vitest';
import { CANDLE_GEOMETRY, createCandleScale, computePerpMaCached, clampPerpOffset } from '../../src/domain/perps/chart.mjs';
import {
  buildPerpSvgScene,
  buildPerpCrosshairLayout,
  resolvePerpTimePillWidth
} from '../../src/domain/perps/chart-svg-scene.mjs';
import {
  buildPerpCanvasScene,
  computePerpCanvasBitmap,
  computePerpCanvasPillLayout,
  buildPerpChartSignature
} from '../../src/domain/perps/chart-canvas-scene.mjs';
import {
  computePerpPlotMetrics,
  computePerpPanOffset,
  computePerpPinchVisible,
  shouldApplyPerpPinchStep,
  computePerpWheelVisibleCount,
  resolvePerpCandleIndexAtClientX,
  computePerpInertiaDelta,
  decayPerpInertiaVelocity,
  clampPerpFrameDelta,
  resolvePerpReleaseVelocity,
  shouldStartPerpInertia,
  shouldStopPerpInertia,
  shouldBackfillPerpOlderCandles
} from '../../src/domain/perps/chart-interaction.mjs';

const candle = (i, base = 100, opts = {}) => ({
  t: 1_700_000_000_000 + i * 900_000,
  o: base + i,
  h: opts.flat ? base + i : base + i + 5,
  l: opts.flat ? base + i : base + i - 5,
  c: base + i + (opts.flat ? 0 : 1),
  v: opts.zeroVol ? 0 : 10 + i
});

describe('perps chart price → pixel mapping (known answer)', () => {
  it('maps price 150 in a 100..200 range onto a 300px plot at y=150', () => {
    const geometry = { width: 360, height: 300, plotLeft: 0, plotRight: 360, candleTop: 0, candleBottom: 300, volTop: 0, volBottom: 0 };
    const scale = createCandleScale({ candles: [{ h: 200, l: 100, v: 1 }], step: 10, geometry });
    expect(scale.minLow).toBe(100);
    expect(scale.maxHigh).toBe(200);
    expect(scale.yOf(150)).toBe(150);
    expect(scale.yOf(200)).toBe(0);
    expect(scale.yOf(100)).toBe(300);
    expect(scale.yOf(500)).toBe(0, 'prices above the range clamp to the top');
  });

  it('keeps a zero-volatility range drawable and reports the flat extremes', () => {
    const flat = [
      { t: 1, o: 100, h: 100, l: 100, c: 100, v: 0 },
      { t: 2, o: 100, h: 100, l: 100, c: 100, v: 0 }
    ];
    const scale = createCandleScale({ candles: flat });
    expect(scale.span).toBe(1);
    expect(scale.maxVol).toBe(0);
    expect(scale.minLow).toBe(100);
    expect(scale.maxHigh).toBe(100);
    expect(Number.isFinite(scale.yOf(100))).toBe(true);
  });
});

describe('perps SVG scene geometry', () => {
  const candles = [
    { t: 1, o: 100, h: 110, l: 95, c: 105, v: 10 },
    { t: 2, o: 105, h: 120, l: 100, c: 100, v: 20 }
  ];

  it('lays out 2 candles on the 360x216 viewBox with known x/width', () => {
    const scene = buildPerpSvgScene({ candles, market: { markPx: 118 }, selectedIdx: null });
    expect(scene.empty).toBe(false);
    expect(scene.viewBoxWidth).toBe(360);
    expect(scene.bars).toHaveLength(2);
    // step = (354-6)/2 = 174, bw = 174*0.62 = 107.88
    expect(scene.bars[0].xCenter).toBe(93);
    expect(scene.bars[1].xCenter).toBe(267);
    expect(scene.bars[0].width).toBeCloseTo(107.88, 10);
    // yOf(110) = 152 - (15/25)*134 = 71.6 ; bodyTop = yOf(105) = 98.4
    expect(scene.bars[0].yHigh).toBeCloseTo(71.6, 10);
    expect(scene.bars[0].bodyTop).toBeCloseTo(98.4, 10);
    expect(scene.bars[0].color).toBe('#00ec97');
    expect(scene.bars[1].color).toBe('#fb7185');
  });

  it('places the high/low callouts and the live mark line', () => {
    const scene = buildPerpSvgScene({ candles, market: { markPx: 118 } });
    expect(scene.highPin).toMatchObject({ x: 271, y: 26, align: 'start', text: '← 120.00' });
    expect(scene.lowPin).toMatchObject({ x: 97, y: 150, align: 'start', text: '← 95.0000' });
    expect(scene.markLine.y).toBeCloseTo(28.72, 10);
    expect(scene.zoneSeparator.y).toBe(156);
  });

  it('draws one hit target per visible candle and hides the crosshair when nothing is selected', () => {
    const scene = buildPerpSvgScene({ candles });
    expect(scene.hitTargets).toEqual([
      { x: 6, width: 174, height: 216, idx: 0 },
      { x: 180, width: 174, height: 216, idx: 1 }
    ]);
    expect(scene.crosshair.visible).toBe(false);
    expect(resolvePerpTimePillWidth('2026/11/28')).toBe(58);
    expect(resolvePerpTimePillWidth('2026/11/28 15:05')).toBe(86);
  });

  it('uses the mean of the visible window for the MA legend', () => {
    const scene = buildPerpSvgScene({ candles });
    expect(scene.legend.map((item) => item.text)).toEqual(['MA5:102.50', 'MA10:102.50', 'MA20:102.50']);
    expect(scene.legend.map((item) => item.color)).toEqual(['#f59e0b', '#38bdf8', '#c084fc']);
  });

  it('returns the empty scene for 0 or 1 candles', () => {
    expect(buildPerpSvgScene({ candles: [] }).empty).toBe(true);
    expect(buildPerpSvgScene({ candles: [candles[0]] }).empty).toBe(true);
  });

  it('marks the pan overscan frame (wider viewBox + negative left margin)', () => {
    const many = Array.from({ length: 90 }, (_, i) => candle(i));
    const scene = buildPerpSvgScene({ candles: many, visibleCount: 40, offsetFromEnd: 20, renderOpts: { interactive: true, overscan: 24 } });
    // 视窗 [30,70) + 上侧 24（下侧到历史末尾只剩 20）= 84 根，step = 348/40 = 8.7
    expect(scene.bars).toHaveLength(84);
    expect(scene.viewBoxWidth).toBeCloseTo(360 + 44 * 8.7, 10);
    expect(scene.overscanStyle.marginLeftPct).toBeCloseTo((24 * 8.7 / 360) * 100, 10);
    expect(scene.legend).toEqual([]);
    expect(scene.hitTargets).toEqual([]);
  });
});

describe('perps SVG crosshair layout', () => {
  it('anchors the crosshair on the selected candle and clamps the time pill', () => {
    const candles = Array.from({ length: 30 }, (_, i) => candle(i));
    const layout = buildPerpCrosshairLayout({ candles, visibleCount: 48, offsetFromEnd: 0, selectedIdx: 7 });
    expect(layout.visible).toBe(true);
    expect(layout.vLine).toEqual({ x1: 93, x2: 93, y1: 18, y2: 196 });
    expect(layout.y.toFixed(3)).toBe('107.333');
    expect(layout.xPillBg).toMatchObject({ x: 50, width: 86 });
    expect(layout.xPillText.y).toBe(208);
  });

  it('reports invisible for out-of-range or non-integer selection', () => {
    const candles = Array.from({ length: 30 }, (_, i) => candle(i));
    expect(buildPerpCrosshairLayout({ candles, selectedIdx: 30 }).visible).toBe(false);
    expect(buildPerpCrosshairLayout({ candles, selectedIdx: null }).visible).toBe(false);
    expect(buildPerpCrosshairLayout({ candles: [], selectedIdx: 0 }).visible).toBe(false);
  });
});

describe('perps Canvas scene', () => {
  const candles = Array.from({ length: 100 }, (_, i) => ({ t: i, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: i + 1 }));

  it('windows 40 candles with 10 hidden at the right edge', () => {
    const scene = buildPerpCanvasScene({ candles, visibleCount: 40, offsetFromEnd: 10, bitmapWidth: 720, bitmapHeight: 432 });
    expect(scene.empty).toBe(false);
    expect(scene.sx).toBe(2);
    expect(scene.sy).toBe(2);
    expect(scene.visibleCount).toBe(40);
    // 可见区 [50,90)，左右各多画 1 根做缓冲
    expect(scene.bars).toHaveLength(42);
    expect(scene.bars[0].xCenter).toBeCloseTo(6 + (49 - 50) * 8.7 + 4.35, 10);
    expect(scene.baseKey.startsWith('100|0|99|199|200|198|199.5|100|50.000|40')).toBe(true);
  });

  it('maps the selected candle to its own slot and reports the pill geometry', () => {
    const scene = buildPerpCanvasScene({ candles, visibleCount: 40, offsetFromEnd: 0, selectedIdx: 3, bitmapWidth: 720, bitmapHeight: 432 });
    const slot = 348 / 40;
    expect(scene.crosshair.x).toBeCloseTo(6 + 3 * slot + slot / 2, 10);
    expect(scene.crosshair.y).toBeCloseTo(137.2927, 3);
    expect(scene.selectedIndex).toBe(3);
    const pill = computePerpCanvasPillLayout({ cx: 100, measuredWidth: 60 });
    expect(pill.width).toBe(70);
    expect(pill.x).toBe(65);
    expect(pill.textX).toBe(100);
  });

  it('handles empty / single-candle input and zero volume', () => {
    expect(buildPerpCanvasScene({ candles: [] }).empty).toBe(true);
    expect(buildPerpCanvasScene({ candles: [{ t: 1, o: 1, h: 1, l: 1, c: 1, v: 1 }] }).empty).toBe(true);
    const flat = buildPerpCanvasScene({
      candles: Array.from({ length: 20 }, (_, i) => candle(i, 100, { flat: true, zeroVol: true })),
      visibleCount: 48,
      bitmapWidth: 720,
      bitmapHeight: 432
    });
    expect(flat.bars.every((bar) => bar.volume === null)).toBe(true);
    expect(flat.bars.every((bar) => bar.bodyHeight === 1.5)).toBe(true);
  });

  it('adapts the bitmap to DPR with hard floors', () => {
    expect(computePerpCanvasBitmap({ cssWidth: 0, cssHeight: 0, devicePixelRatio: 3 })).toMatchObject({ width: 720, height: 432, dpr: 2 });
    expect(computePerpCanvasBitmap({ cssWidth: 100, cssHeight: 50, devicePixelRatio: 1 })).toMatchObject({ width: 240, height: 120 });
    expect(computePerpCanvasBitmap({ cssWidth: 360, cssHeight: 0, devicePixelRatio: 1 })).toMatchObject({ width: 360, height: 216 });
  });
});

describe('perps chart interaction math', () => {
  it('converts a touch X into a visible candle index', () => {
    const rect = { left: 0, width: 360 };
    expect(resolvePerpCandleIndexAtClientX({ clientX: 6, rect, listLength: 40 })).toBe(0);
    expect(resolvePerpCandleIndexAtClientX({ clientX: 353, rect, listLength: 40 })).toBe(39);
    expect(resolvePerpCandleIndexAtClientX({ clientX: 180, rect, listLength: 40 })).toBe(20);
    // 非整数落点必须向下取整：rel = (100-6)/348 = 0.2701 → 10.8 根 → 第 10 根
    expect(resolvePerpCandleIndexAtClientX({ clientX: 100, rect, listLength: 40 })).toBe(10);
    // 宿主左偏移 60px：绘图区从 66px 开始，160px 处仍是第 10 根
    expect(resolvePerpCandleIndexAtClientX({ clientX: 160, rect: { left: 60, width: 360 }, listLength: 40 })).toBe(10);
    expect(resolvePerpCandleIndexAtClientX({ clientX: 180, rect: { left: 0, width: 0 }, listLength: 40 })).toBeNull();
    expect(resolvePerpCandleIndexAtClientX({ clientX: 180, rect, listLength: 0 })).toBeNull();
  });

  it('derives px-per-candle from the host width', () => {
    expect(computePerpPlotMetrics({ hostWidth: 360, visibleCount: 48 }).pxPerCandle).toBeCloseTo(348 / 48, 10);
    expect(computePerpPlotMetrics({ hostWidth: 0, visibleCount: 48 }).pxPerCandle).toBeCloseTo(Math.max(60, 320 * (348 / 360)) / 48, 10);
    expect(computePerpPlotMetrics({ hostWidth: 360, visibleCount: 999 }).visibleCount).toBe(140);
  });

  it('clamps pan offsets to the available history', () => {
    expect(computePerpPanOffset({ total: 100, visibleCount: 40, baseOffset: 0, deltaPx: 87, pxPerCandle: 8.7 }).offset).toBeCloseTo(10, 10);
    const far = computePerpPanOffset({ total: 100, visibleCount: 40, baseOffset: 0, deltaPx: 870, pxPerCandle: 8.7 });
    expect(far.offset).toBe(60);
    expect(far.hitBound).toBe(true);
    expect(far.maxOff).toBe(60);
  });

  it('scales pinch zoom with a 0.08 candle dead-zone for canvas and integer steps for SVG', () => {
    expect(computePerpPinchVisible({ startVisibleCount: 48, startDistance: 200, distance: 100 })).toBe(96);
    expect(computePerpPinchVisible({ startVisibleCount: 48, startDistance: 200, distance: 400 })).toBe(24);
    expect(computePerpPinchVisible({ startVisibleCount: 48, startDistance: 200, distance: 198, fractional: true })).toBeCloseTo(48.4848, 3);
    expect(shouldApplyPerpPinchStep({ previous: 48, next: 48.05, fractional: true })).toBe(false);
    expect(shouldApplyPerpPinchStep({ previous: 48, next: 48.09, fractional: true })).toBe(true);
    expect(shouldApplyPerpPinchStep({ previous: 48, next: 48.4, fractional: false })).toBe(false);
  });

  it('steps wheel zoom by 6 candles inside [20,140]', () => {
    expect(computePerpWheelVisibleCount({ current: 48, deltaY: 1 })).toMatchObject({ next: 54, changed: true });
    expect(computePerpWheelVisibleCount({ current: 48, deltaY: -1 })).toMatchObject({ next: 42, changed: true });
    expect(computePerpWheelVisibleCount({ current: 140, deltaY: 1 })).toMatchObject({ next: 140, changed: false });
    expect(computePerpWheelVisibleCount({ current: 20, deltaY: -1 })).toMatchObject({ next: 20, changed: false });
  });

  it('integrates inertia with friction and stop thresholds', () => {
    expect(computePerpInertiaDelta({ velocity: 1, dtMs: 16.67, pxPerCandle: 8.7 })).toBeCloseTo(16.67 / 8.7, 10);
    expect(decayPerpInertiaVelocity(1, 16.67)).toBeCloseTo(0.935, 10);
    expect(clampPerpFrameDelta(1)).toBe(4);
    expect(clampPerpFrameDelta(99)).toBe(34);
    expect(resolvePerpReleaseVelocity({ idleMs: 40, velocity: 0.5 })).toBe(0.5);
    expect(resolvePerpReleaseVelocity({ idleMs: 400, velocity: 0.5 })).toBe(0);
    expect(shouldStartPerpInertia(0.12)).toBe(true);
    expect(shouldStartPerpInertia(0.11)).toBe(false);
    expect(shouldStopPerpInertia({ velocity: 0.5, hitBound: true })).toBe(true);
    expect(shouldStopPerpInertia({ velocity: 0.01 })).toBe(true);
    expect(shouldStopPerpInertia({ velocity: 0.5 })).toBe(false);
  });

  it('triggers older-history backfill only near the left edge', () => {
    expect(shouldBackfillPerpOlderCandles({ total: 100, visibleCount: 40, offset: 45 })).toBe(false);
    expect(shouldBackfillPerpOlderCandles({ total: 100, visibleCount: 40, offset: 55 })).toBe(true);
    expect(shouldBackfillPerpOlderCandles({ total: 10, visibleCount: 40, offset: 0 })).toBe(false);
  });

  it('rounds settled offsets and reuses the MA cache object', () => {
    expect(clampPerpOffset({ total: 100, visibleCount: 40, offset: 12.6, round: true })).toMatchObject({ offset: 13, maxOff: 60, hitBound: true });
    const rows = [candle(0), candle(1)];
    const first = computePerpMaCached(rows);
    expect(computePerpMaCached(rows)).toBe(first);
    expect(first.ma5).toEqual([101, 101.5]);
  });

  it('changes the redraw signature when a pixel-affecting input changes', () => {
    const base = { candles: [candle(0)], market: { markPx: 100 }, selectedIdx: 0, selectedCoin: 'BTC', interval: '15m', offsetFromEnd: 0, visibleCount: 48, lang: 'zh', mode: 'c' };
    const sig = buildPerpChartSignature(base);
    expect(buildPerpChartSignature({ ...base })).toBe(sig);
    expect(buildPerpChartSignature({ ...base, selectedIdx: 1 })).not.toBe(sig);
    expect(buildPerpChartSignature({ ...base, mode: 's' })).not.toBe(sig);
    expect(buildPerpChartSignature({ ...base, candles: [{ ...candle(0), c: 999 }] })).not.toBe(sig);
    expect(sig.endsWith('|c')).toBe(true);
    expect(CANDLE_GEOMETRY.plotLeft).toBe(6);
  });
});
