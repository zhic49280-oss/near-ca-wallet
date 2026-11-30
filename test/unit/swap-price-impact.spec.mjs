import { describe, expect, it } from 'vitest';
import {
  SWAP_IMPACT_HIGH_PCT,
  SWAP_IMPACT_CRITICAL_PCT,
  computeSwapPriceImpact
} from '../../src/domain/swap/price-impact.mjs';

describe('swap price-impact', () => {
  it('returns none for invalid or non-positive input', () => {
    expect(computeSwapPriceImpact(NaN, 10).level).toBe('none');
    expect(computeSwapPriceImpact(0, 10)).toEqual({ pct: null, level: 'none', usdIn: null, usdOut: null });
    expect(computeSwapPriceImpact(-1, 10).level).toBe('none');
    expect(computeSwapPriceImpact(10, NaN).level).toBe('none');
    expect(computeSwapPriceImpact(10, -1).level).toBe('none');
  });

  it('clamps negative impact to 0 and keeps two decimals', () => {
    const result = computeSwapPriceImpact(100, 110);
    expect(result.pct).toBe(0);
    expect(result.level).toBe('none');
    expect(result.usdIn).toBe(100);
    expect(result.usdOut).toBe(110);
  });

  it('uses 5% high and 15% critical thresholds', () => {
    expect(computeSwapPriceImpact(100, 95).pct).toBe(SWAP_IMPACT_HIGH_PCT);
    expect(computeSwapPriceImpact(100, 95).level).toBe('high');
    expect(computeSwapPriceImpact(100, 95.01).level).toBe('none');
    expect(computeSwapPriceImpact(100, 85).pct).toBe(SWAP_IMPACT_CRITICAL_PCT);
    expect(computeSwapPriceImpact(100, 85).level).toBe('critical');
    expect(computeSwapPriceImpact(91.5, 81.08)).toEqual({ pct: 11.39, level: 'high', usdIn: 91.5, usdOut: 81.08 });
  });
});
