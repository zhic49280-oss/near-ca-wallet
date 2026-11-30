import { describe, expect, it } from 'vitest';
import { resolveLimitPriceOrientation, toLimitDisplayPrice } from '../../src/domain/limit/price.mjs';

const stablecoins = new Set(['USDC', 'USDT']);
const isStablecoin = (symbol) => stablecoins.has(String(symbol || '').toUpperCase());

describe('limit price orientation', () => {
  it('auto-inverts when selling stablecoin for a volatile token', () => {
    expect(resolveLimitPriceOrientation({
      sellSymbol: 'USDC',
      buySymbol: 'NEAR',
      priceInverted: undefined,
      isStablecoin
    })).toEqual({ inverted: true, baseSymbol: 'NEAR', quoteSymbol: 'USDC' });
  });

  it('keeps user choice when manually set and never inverts stable/stable', () => {
    expect(resolveLimitPriceOrientation({
      sellSymbol: 'USDC', buySymbol: 'NEAR', priceInverted: false, isStablecoin
    }).inverted).toBe(false);
    expect(resolveLimitPriceOrientation({
      sellSymbol: 'USDC', buySymbol: 'USDT', priceInverted: undefined, isStablecoin
    }).inverted).toBe(false);
  });

  it('returns placeholders for missing tokens', () => {
    expect(resolveLimitPriceOrientation({ sellSymbol: '', buySymbol: 'NEAR', isStablecoin }))
      .toEqual({ inverted: false, baseSymbol: '--', quoteSymbol: 'NEAR' });
  });

  it('formats canonical rate with optional inversion and rejects invalid rates', () => {
    expect(toLimitDisplayPrice(2, false)).toBe('2');
    expect(toLimitDisplayPrice(2, true)).toBe('0.5');
    expect(toLimitDisplayPrice(3, true)).toBe('0.333333');
    expect(toLimitDisplayPrice(0, false)).toBe('');
    expect(toLimitDisplayPrice('bad', true)).toBe('');
  });
});
