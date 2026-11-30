import { describe, expect, it } from 'vitest';
import {
  HL_VALID_INTERVALS,
  DEFAULT_PINNED_INTERVALS,
  sanitizePinnedIntervals,
  formatPerpPx,
  formatCompactUsd,
  computePerpTpSlSideEstimate
} from '../../src/domain/perps/format.mjs';

describe('perps format', () => {
  it('sanitizes pinned intervals, dedupes, caps at five and falls back to defaults', () => {
    expect(sanitizePinnedIntervals(['5m', '5m', 'bad', '1h'])).toEqual(['5m', '1h']);
    expect(sanitizePinnedIntervals(['1m', '3m', '5m', '15m', '30m', '1h'])).toEqual(['1m', '3m', '5m', '15m', '30m']);
    expect(sanitizePinnedIntervals([])).toEqual([...DEFAULT_PINNED_INTERVALS]);
    expect(sanitizePinnedIntervals(null)).toEqual([...DEFAULT_PINNED_INTERVALS]);
    expect(HL_VALID_INTERVALS).toContain('1M');
  });

  it('formats perp prices by magnitude and rejects invalid values', () => {
    expect(formatPerpPx(12345.678)).toBe('12,345.7');
    expect(formatPerpPx(123.456)).toBe('123.46');
    expect(formatPerpPx(1.23456)).toBe('1.2346');
    expect(formatPerpPx(0.123456)).toBe('0.1235');
    expect(formatPerpPx(0)).toBe('--');
    expect(formatPerpPx('bad')).toBe('--');
  });

  it('formats compact USD with B/M/K suffixes', () => {
    expect(formatCompactUsd(2_500_000_000)).toBe('$2.50B');
    expect(formatCompactUsd(2_500_000)).toBe('$2.50M');
    expect(formatCompactUsd(2_500)).toBe('$2.5K');
    expect(formatCompactUsd(999)).toBe('$999');
    expect(formatCompactUsd(-1)).toBe('--');
  });

  it('computes TP/SL estimates only for valid directions', () => {
    expect(computePerpTpSlSideEstimate('tp', 'long', 110, 100, 2, 100)).toEqual({ valid: true, pnl: 20, roe: 20 });
    expect(computePerpTpSlSideEstimate('tp', 'long', 90, 100, 2, 100)).toEqual({ valid: false, pnl: null, roe: null });
    expect(computePerpTpSlSideEstimate('sl', 'long', 90, 100, 2, 100)).toEqual({ valid: true, pnl: -20, roe: -20 });
    expect(computePerpTpSlSideEstimate('tp', 'short', 90, 100, 2, 100)).toEqual({ valid: true, pnl: 20, roe: 20 });
    expect(computePerpTpSlSideEstimate('tp', 'long', 0, 100, 2, 100)).toBeNull();
    expect(computePerpTpSlSideEstimate('tp', 'long', 110, 100, 0, 100)).toBeNull();
    expect(computePerpTpSlSideEstimate('tp', 'long', 110, 100, 2, 0).roe).toBeNull();
  });
});
