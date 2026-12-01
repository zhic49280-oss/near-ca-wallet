import { describe, expect, it } from 'vitest';
import {
  CANDLE_GEOMETRY,
  PERP_DATE_ONLY_INTERVALS,
  CANDLE_WINDOW_LIMITS,
  resolvePerpChartWindow,
  resolveCandleBuffer,
  createCandleScale,
  computeMaSeries,
  computeMaSeriesSet,
  computeCandleDetailMetrics,
  shouldShowAxisYear,
  formatPerpCandleTime,
  formatPerpAxisTime
} from '../../src/domain/perps/chart.mjs';

const makeCandles = (n, base = 100) => Array.from({ length: n }, (_, i) => ({
  t: 1_700_000_000_000 + i * 900_000,
  o: base + i,
  h: base + i + 5,
  l: base + i - 5,
  c: base + i + 1,
  v: 10 + i
}));

describe('perps chart window', () => {
  it('clamps visible count to 20..140 and offset to the available history', () => {
    const candles = makeCandles(100);
    const w = resolvePerpChartWindow({ candles, visibleCount: 40, offsetFromEnd: 10 });
    expect(w.maxVisible).toBe(40);
    expect(w.offsetFromEnd).toBe(10);
    expect(w.end).toBe(90);
    expect(w.start).toBe(50);
    expect(w.list).toHaveLength(40);
    expect(w.list[0]).toBe(candles[50]);
    expect(w.list[39]).toBe(candles[89]);

    const tooSmall = resolvePerpChartWindow({ candles, visibleCount: 3 });
    expect(tooSmall.maxVisible).toBe(CANDLE_WINDOW_LIMITS.minVisible);
    const tooBig = resolvePerpChartWindow({ candles, visibleCount: 500 });
    expect(tooBig.maxVisible).toBe(CANDLE_WINDOW_LIMITS.maxVisible);
    const defaulted = resolvePerpChartWindow({ candles });
    expect(defaulted.maxVisible).toBe(48);
    const clampedOffset = resolvePerpChartWindow({ candles, visibleCount: 40, offsetFromEnd: 999 });
    expect(clampedOffset.offsetFromEnd).toBe(60);
    expect(clampedOffset.end).toBe(40);
  });

  it('adds overscan buffer around the visible window', () => {
    const candles = makeCandles(100);
    const w = resolvePerpChartWindow({ candles, visibleCount: 40, offsetFromEnd: 10 });
    const b = resolveCandleBuffer({ fullList: w.fullList, start: w.start, end: w.end, overscan: 5 });
    expect(b.bufStart).toBe(45);
    expect(b.bufEnd).toBe(95);
    expect(b.leftPad).toBe(5);
    expect(b.bufList).toHaveLength(50);
    const capped = resolveCandleBuffer({ fullList: w.fullList, start: w.start, end: w.end, overscan: 999 });
    expect(capped.overscan).toBe(32);
  });
});

describe('perps candle scale', () => {
  it('maps price to y with top/bottom clamping (known geometry)', () => {
    const candles = [{ h: 110, l: 90, v: 1 }, { h: 120, l: 80, v: 3 }, { h: 100, l: 95, v: 2 }];
    const s = createCandleScale({ candles, step: 116 });
    expect(s.minLow).toBe(80);
    expect(s.maxHigh).toBe(120);
    expect(s.minLowIdx).toBe(1);
    expect(s.maxHighIdx).toBe(1);
    expect(s.maxVol).toBe(3);
    expect(s.span).toBe(40);
    expect(s.step).toBe(116);
    expect(s.bw).toBeCloseTo(71.92, 6);
    expect(s.yOf(120)).toBe(CANDLE_GEOMETRY.candleTop);
    expect(s.yOf(80)).toBe(CANDLE_GEOMETRY.candleBottom);
    expect(s.yOf(100)).toBeCloseTo((CANDLE_GEOMETRY.candleTop + CANDLE_GEOMETRY.candleBottom) / 2, 6);
    expect(s.yOf(1000)).toBe(CANDLE_GEOMETRY.candleTop);
  });

  it('derives step from plot width and keeps a flat range drawable', () => {
    const flat = createCandleScale({ candles: [{ h: 100, l: 100, v: 0 }, { h: 100, l: 100, v: 0 }] });
    expect(flat.step).toBeCloseTo((CANDLE_GEOMETRY.plotRight - CANDLE_GEOMETRY.plotLeft) / 2, 10);
    expect(flat.span).toBe(1);
    expect(Number.isFinite(flat.yOf(100))).toBe(true);
    const empty = createCandleScale({ candles: [] });
    expect(empty.minLow).toBe(0);
    expect(empty.maxHigh).toBe(1);
  });

  it('offsets extremes by indexOffset for windowed canvas drawing', () => {
    const candles = [{ h: 105, l: 95, v: 1 }, { h: 130, l: 90, v: 5 }];
    const s = createCandleScale({ candles, step: 10, indexOffset: 40 });
    expect(s.maxHighIdx).toBe(41);
    expect(s.minLowIdx).toBe(41);
  });
});

describe('perps moving averages and candle metrics', () => {
  it('computes partial then full moving averages', () => {
    expect(computeMaSeries([{ c: 1 }, { c: 2 }, { c: 3 }], 2)).toEqual([1, 1.5, 2.5]);
    expect(computeMaSeries([{ c: 10 }, { c: 20 }, { c: 30 }, { c: 40 }], 3)).toEqual([10, 15, 20, 30]);
    const set = computeMaSeriesSet([{ c: 1 }, { c: 2 }]);
    expect(set.ma5).toEqual([1, 1.5]);
    expect(set.ma20).toEqual([1, 1.5]);
  });

  it('derives change/percent/amplitude/turnover from a single candle', () => {
    const m = computeCandleDetailMetrics({ t: 1, o: 100, h: 108, l: 98, c: 105, v: 42 });
    expect(m.diff).toBe(5);
    expect(m.pctChange).toBeCloseTo(5, 10);
    expect(m.amplitudePct).toBeCloseTo(10, 10);
    expect(m.turnover).toBeCloseTo(4410, 10);
    expect(m.isUp).toBe(true);
    const down = computeCandleDetailMetrics({ o: 105, h: 106, l: 99, c: 100, v: 0 });
    expect(down.diff).toBe(-5);
    expect(down.isUp).toBe(false);
    expect(down.turnover).toBeNull();
    expect(down.volume).toBeNull();
    const junk = computeCandleDetailMetrics({ o: null, c: undefined });
    expect(junk.diff).toBeNull();
    expect(junk.pctChange).toBeNull();
  });

  it('shows the year axis for daily+ intervals, cross-year and historical windows', () => {
    const cur = new Date(2026, 5, 1).getTime();
    expect(shouldShowAxisYear({ firstT: cur, lastT: cur + 1000, nowYear: 2026, interval: '15m' })).toBe(false);
    expect(shouldShowAxisYear({ firstT: cur, lastT: cur + 1000, nowYear: 2026, interval: '1d' })).toBe(true);
    expect(PERP_DATE_ONLY_INTERVALS).toContain('1M');
    expect(shouldShowAxisYear({ firstT: new Date(2025, 11, 31).getTime(), lastT: cur, nowYear: 2026, interval: '15m' })).toBe(true);
  });

  it('formats candle and axis time in local time', () => {
    const ts = new Date(2026, 10, 28, 15, 5, 0).getTime();
    expect(formatPerpCandleTime(ts, '15m')).toBe('2026/11/28 15:05');
    expect(formatPerpCandleTime(ts, '1d')).toBe('2026/11/28');
    expect(formatPerpAxisTime(ts, '15m', false)).toBe('11/28 15:05');
    expect(formatPerpAxisTime(ts, '15m', true)).toBe('2026/11/28 15:05');
    expect(formatPerpAxisTime(ts, '1w', false)).toBe('2026/11/28');
    expect(formatPerpCandleTime(0, '15m')).toBe('');
    expect(formatPerpAxisTime(null, '15m')).toBe('');
  });
});
