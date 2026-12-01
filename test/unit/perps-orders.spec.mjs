import { describe, expect, it } from 'vitest';
import {
  PERP_FEE_DEFAULTS,
  resolvePerpFeeRate,
  computePerpOrderQuote,
  validatePerpOrder,
  computePerpPercentMargin
} from '../../src/domain/perps/orders.mjs';
import { parsePerpTpSlPrice, validatePerpTpSlPrices } from '../../src/domain/perps/tpsl.mjs';

// 与 Hyperliquid 精度一致的尺寸格式化器（向下取整 + 去掉尾随 0），供 Domain 注入对照。
const hlSize = (value, dec) => {
  const factor = Math.pow(10, dec);
  const floored = Math.floor(value * factor + 1e-12) / factor;
  const fixed = floored.toFixed(dec);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
};

describe('perps order quote', () => {
  it('converts margin input into size/notional/fee at 10x with taker fee from account', () => {
    const quote = computePerpOrderQuote({
      side: 'long',
      orderType: 'market',
      leverage: 10,
      inputUnit: 'margin',
      amount: 100,
      markPx: 60000,
      szDecimals: 5,
      maxLeverage: 50,
      takerFeeRate: 0.00045,
      makerFeeRate: 0.00015,
      formatSize: hlSize
    });
    expect(quote.notional).toBe(1000);
    expect(quote.sizeNum).toBe(0.01666); // 1000 / 60000 向下取整到 5 位
    expect(quote.marginNeeded).toBe(100);
    expect(quote.estFeeUsd).toBeCloseTo(0.45, 10);
    expect(quote.feeRate).toBe(0.00045);
    expect(quote.estLiqPx).toBeCloseTo(54600, 6); // 60000 * (1 - 0.1 + 1/(2*50))
    expect(quote.isLimitLike).toBe(false);
  });

  it('treats coin input as size and reserves maker fee for limit-like orders', () => {
    const quote = computePerpOrderQuote({
      side: 'short',
      orderType: 'post_only',
      leverage: 5,
      inputUnit: 'coin',
      amount: 0.01,
      limitPrice: 60000,
      szDecimals: 5,
      maxLeverage: 50,
      makerFeeRate: 0.00015,
      takerFeeRate: 0.00045,
      formatSize: hlSize
    });
    expect(quote.isLimitLike).toBe(true);
    expect(quote.sizeStr).toBe('0.01');
    expect(quote.notional).toBe(600);
    expect(quote.marginNeeded).toBe(120);
    expect(quote.estFeeUsd).toBeCloseTo(0.09, 10);
    expect(quote.estLiqPx).toBeCloseTo(60000 * (1 + 0.2 - 0.01), 6);
  });

  it('falls back to default fee table when account rates are missing', () => {
    expect(resolvePerpFeeRate({ isLimitLike: false })).toBe(PERP_FEE_DEFAULTS.takerFeeRate);
    expect(resolvePerpFeeRate({ isLimitLike: true, makerFeeRate: 'x' })).toBe(PERP_FEE_DEFAULTS.makerFeeRate);
    expect(resolvePerpFeeRate({ isLimitLike: false, takerFeeRate: 0 })).toBe(0);
  });

  it('marks empty or non-positive input without inventing numbers', () => {
    const empty = computePerpOrderQuote({ amount: '', markPx: 60000, leverage: 10, szDecimals: 4 });
    expect(empty.hasInput).toBe(false);
    expect(empty.sizeNum).toBeNull();
    expect(empty.notional).toBeNull();
    expect(empty.marginNeeded).toBeNull();
    expect(empty.estLiqPx).toBeNull();
  });

  it('percent buttons reserve taker fee at 100% and keep plain ratio otherwise', () => {
    expect(computePerpPercentMargin({ percent: 0.5, availableMargin: 200, leverage: 5 })).toMatchObject({
      safeRatio: 0.5,
      marginUsd: 100,
      coinSize: 500
    });
    const full = computePerpPercentMargin({ percent: 1, availableMargin: 1000, leverage: 10, takerFeeRate: 0.00045 });
    // 1/(1+10*0.00045)-0.005 = 0.990... - 0.005
    expect(full.safeRatio).toBeCloseTo(1 / (1 + 10 * 0.00045) - 0.005, 10);
    expect(full.marginUsd).toBeCloseTo(1000 * full.safeRatio, 10);
    expect(computePerpPercentMargin({ percent: 0.5, availableMargin: 0 })).toBeNull();
  });
});

describe('perps order validation', () => {
  const baseQuote = computePerpOrderQuote({
    side: 'long', orderType: 'market', leverage: 10, inputUnit: 'margin', amount: 100,
    markPx: 60000, szDecimals: 5, maxLeverage: 50, takerFeeRate: 0.00045, formatSize: hlSize
  });

  it('blocks insufficient margin before any network call', () => {
    const res = validatePerpOrder({ quote: baseQuote, marketReady: true, availableMargin: 90 });
    expect(res.disabled).toBe(true);
    expect(res.code).toBe('margin_insufficient');
    expect(res.params.availableMargin).toBe(90);
  });

  it('allows reduce-only orders to exceed available margin', () => {
    const res = validatePerpOrder({ quote: baseQuote, marketReady: true, availableMargin: 1, reduceOnly: true });
    expect(res.code).toBe('ready');
    expect(res.disabled).toBe(false);
  });

  it('enforces the $10 minimum notional after size rounding', () => {
    const tiny = computePerpOrderQuote({
      side: 'long', orderType: 'market', leverage: 10, inputUnit: 'margin', amount: 0.05,
      markPx: 60000, szDecimals: 5, maxLeverage: 50, formatSize: hlSize
    });
    const res = validatePerpOrder({ quote: tiny, marketReady: true, availableMargin: 1000 });
    expect(res.code).toBe('notional_below_min');
    expect(res.params.flooredNotional).toBe(0); // 0.00000833 按 5 位向下取整为 0，名义归零
    expect(res.params.minNotionalUsd).toBe(10);
  });

  it('reports market/limit/input gates in the legacy order', () => {
    expect(validatePerpOrder({ quote: baseQuote, submitting: true, marketReady: true }).code).toBe('submitting');
    expect(validatePerpOrder({ quote: baseQuote, marketReady: false }).code).toBe('loading_market');
    expect(validatePerpOrder({ quote: baseQuote, marketReady: true, limitPriceReady: false }).code).toBe('limit_price_required');
    const empty = computePerpOrderQuote({ amount: 0, markPx: 60000, szDecimals: 4 });
    expect(validatePerpOrder({ quote: empty, marketReady: true }).code).toBe('empty_input');
  });

  it('rejects sizes that round below the tick step', () => {
    const dust = computePerpOrderQuote({
      side: 'long', orderType: 'market', leverage: 10, inputUnit: 'coin', amount: 0.000001,
      markPx: 60000, szDecimals: 2, maxLeverage: 50, formatSize: hlSize
    });
    const res = validatePerpOrder({ quote: dust, marketReady: true, availableMargin: 1000, reduceOnly: true });
    expect(res.code).toBe('size_below_step');
  });
});

describe('perps TP/SL validation', () => {
  it('parses blank vs invalid input distinctly', () => {
    expect(parsePerpTpSlPrice('')).toEqual({ value: null, invalid: false });
    expect(parsePerpTpSlPrice('  ')).toEqual({ value: null, invalid: false });
    expect(parsePerpTpSlPrice('0')).toEqual({ value: null, invalid: true });
    expect(parsePerpTpSlPrice('-3')).toEqual({ value: null, invalid: true });
    expect(parsePerpTpSlPrice('abc')).toEqual({ value: null, invalid: true });
    expect(parsePerpTpSlPrice('61234.5')).toEqual({ value: 61234.5, invalid: false });
  });

  it('enforces TP above / SL below entry for longs', () => {
    expect(validatePerpTpSlPrices({ tp: '59000', sl: '58000', refPx: 60000, isLong: true }).code).toBe('tp_direction');
    expect(validatePerpTpSlPrices({ tp: '62000', sl: '61000', refPx: 60000, isLong: true }).code).toBe('sl_direction');
    const ok = validatePerpTpSlPrices({ tp: '62000', sl: '58000', refPx: 60000, isLong: true });
    expect(ok).toMatchObject({ ok: true, code: 'ready', tpPrice: 62000, slPrice: 58000 });
  });

  it('mirrors the rules for shorts and skips direction when ref price is missing', () => {
    expect(validatePerpTpSlPrices({ tp: '62000', refPx: 60000, isLong: false }).code).toBe('tp_direction');
    expect(validatePerpTpSlPrices({ sl: '58000', refPx: 60000, isLong: false }).code).toBe('sl_direction');
    expect(validatePerpTpSlPrices({ tp: '62000', refPx: 0, isLong: false })).toMatchObject({ ok: true, code: 'ready' });
    expect(validatePerpTpSlPrices({ tp: null, sl: null, refPx: 60000 }).code).toBe('ready');
  });

  it('flags invalid numbers before direction checks', () => {
    expect(validatePerpTpSlPrices({ tp: '0', refPx: 60000, isLong: true }).code).toBe('tp_invalid');
    expect(validatePerpTpSlPrices({ sl: 'x', refPx: 60000, isLong: true }).code).toBe('sl_invalid');
  });
});
