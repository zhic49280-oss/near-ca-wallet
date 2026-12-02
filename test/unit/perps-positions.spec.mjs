import { describe, expect, it } from 'vitest';
import {
  perpMaintenanceMarginRate,
  estimatePerpLiqPrice,
  computePerpPositionMetrics,
  sumPerpUnrealizedPnl,
  resolvePerpLeverageBounds,
  clampPerpLeverage,
  resolvePerpPositionsPanelVisibility
} from '../../src/domain/perps/positions.mjs';

describe('perps position metrics', () => {
  it('uses 1/(2*maxLeverage) maintenance margin and matches the 10x isolated case', () => {
    expect(perpMaintenanceMarginRate(50)).toBe(0.01);
    // 10x 逐仓多单，开仓价 60000，市场最高 50x → 强平价 = 60000 * (1 - 0.1 + 0.01)
    expect(estimatePerpLiqPrice({ markPx: 60000, leverage: 10, isLong: true, maxLeverage: 50 })).toBe(54600);
    // 空单镜像
    expect(estimatePerpLiqPrice({ markPx: 60000, leverage: 10, isLong: false, maxLeverage: 50 })).toBeCloseTo(65400, 6);
    expect(estimatePerpLiqPrice({ markPx: 0, leverage: 10, isLong: true })).toBeNull();
    expect(estimatePerpLiqPrice({ markPx: 100, leverage: 0, isLong: true })).toBeNull();
  });

  it('computes PnL/ROE/notional/margin ratio for a long from entry, mark and size', () => {
    const m = computePerpPositionMetrics({
      entryPx: 100,
      markPx: 110,
      size: 2,
      isLong: true,
      leverage: 10,
      marginUsed: 20,
      maxLeverage: 50
    });
    expect(m.pnl).toBeCloseTo(20, 10);        // (110-100)*2
    expect(m.roePct).toBeCloseTo(100, 10);    // 20 / 20
    expect(m.notional).toBeCloseTo(220, 10);  // 110*2
    expect(m.maintenanceMargin).toBeCloseTo(2.2, 10); // 220 * 1%
    expect(m.marginRatioPct).toBeCloseTo(5.5, 10);    // 2.2 / (20+20)
    expect(m.liqPx).toBeCloseTo(91, 10);      // 100 * (1 - 0.1 + 0.01)
  });

  it('mirrors the sign for shorts and returns null instead of guessing without prices', () => {
    const short = computePerpPositionMetrics({ entryPx: 100, markPx: 90, size: 1.5, isLong: false, leverage: 5, marginUsed: 30, maxLeverage: 20 });
    expect(short.pnl).toBeCloseTo(15, 10);
    expect(short.roePct).toBeCloseTo(50, 10);
    const missing = computePerpPositionMetrics({ entryPx: null, markPx: 110, size: 2, isLong: true });
    expect(missing.pnl).toBeNull();
    expect(missing.roePct).toBeNull();
    expect(missing.marginRatioPct).toBeNull();
    expect(missing.liqPx).toBeNull();
  });

  it('sums unrealized PnL across positions and ignores junk values', () => {
    expect(sumPerpUnrealizedPnl([
      { unrealizedPnl: 3.5 },
      { unrealizedPnl: '-1.25' },
      { unrealizedPnl: null },
      null,
      { unrealizedPnl: 'NaN' }
    ])).toBeCloseTo(2.25, 10);
    expect(sumPerpUnrealizedPnl(null)).toBe(0);
  });

  it('clamps leverage to the market bounds', () => {
    expect(resolvePerpLeverageBounds({ maxLeverage: 40 })).toEqual({ maxLev: 40, onlyIsolated: false });
    expect(resolvePerpLeverageBounds({ maxLeverage: null, fallbackMaxLeverage: 50 })).toEqual({ maxLev: 50, onlyIsolated: false });
    expect(resolvePerpLeverageBounds({ maxLeverage: 10, onlyIsolated: true })).toEqual({ maxLev: 10, onlyIsolated: true });
    expect(clampPerpLeverage(99, 20)).toBe(20);
    expect(clampPerpLeverage(0, 20)).toBe(1);
    expect(clampPerpLeverage(7.6, 20)).toBe(8);
    expect(clampPerpLeverage('bad', 20)).toBe(1);
  });

  it('hides the overview positions panel only when there is no position at all', () => {
    expect(resolvePerpPositionsPanelVisibility(null)).toEqual({ hidden: true, count: 0, empty: true });
    expect(resolvePerpPositionsPanelVisibility([])).toEqual({ hidden: true, count: 0, empty: true });
    expect(resolvePerpPositionsPanelVisibility([{ coin: 'BTC' }])).toEqual({ hidden: false, count: 1, empty: false });
    // 账户未加载时 acct.positions 不是数组 → 隐藏，不渲染空行
    expect(resolvePerpPositionsPanelVisibility(undefined).hidden).toBe(true);
  });
});
