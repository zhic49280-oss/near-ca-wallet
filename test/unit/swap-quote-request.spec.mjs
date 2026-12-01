import { describe, expect, it } from 'vitest';
import {
  SWAP_QUOTE_CACHE_TTL_MS,
  planSwapQuoteCacheUse,
  planSwapQuoteRequest
} from '../../src/domain/swap/quote-select.mjs';
import {
  SWAP_IMPACT_CRITICAL_PCT,
  SWAP_IMPACT_HIGH_PCT,
  computeSwapPriceImpact,
  evaluateSwapImpactGate
} from '../../src/domain/swap/price-impact.mjs';

const nearNative = { assetId: 'near:NEAR', blockchain: 'near', symbol: 'NEAR', decimals: 24 };
const nearUsdc = { assetId: 'near:USDC', blockchain: 'near', symbol: 'USDC', contractAddress: 'usdc.near', decimals: 6 };
const solUsdc = { assetId: 'sol:USDC', blockchain: 'sol', symbol: 'USDC', contractAddress: 'Mint', decimals: 6 };
const baseUsdc = { assetId: 'base:USDC', blockchain: 'base', symbol: 'USDC', contractAddress: '0xUSDC', decimals: 6 };

// 1 NEAR = 10^24 yocto；测试用整数换算，不引入浮点误差。
const toBaseUnits = (value, decimals) => {
  const [intPart, frac = ''] = String(value).split('.');
  const digits = `${intPart}${frac.padEnd(decimals, '0').slice(0, decimals)}`.replace(/^0+(?=\d)/, '');
  return digits || '0';
};

const swapState = (over = {}) => ({
  amountIn: '2',
  fromAssetId: nearNative.assetId,
  toAssetId: nearUsdc.assetId,
  slippageBps: 250,
  recipientAddress: 'alice.near',
  gasReserveMode: 'extra',
  _quoteReqSeq: 7,
  ...over
});

describe('planSwapQuoteRequest', () => {
  it('rejects empty/zero amounts and identical pairs with stable codes', () => {
    const amountRequired = planSwapQuoteRequest({ swapState: swapState({ amountIn: '' }), fromToken: nearNative, toToken: nearUsdc });
    expect(amountRequired.ok).toBe(false);
    expect(amountRequired.code).toBe('SWAP_AMOUNT_REQUIRED');
    expect(amountRequired.amountRaw).toBeNull();

    const negative = planSwapQuoteRequest({ swapState: swapState({ amountIn: '-1' }), fromToken: nearNative, toToken: nearUsdc });
    expect(negative.code).toBe('SWAP_AMOUNT_REQUIRED');

    const samePair = planSwapQuoteRequest({
      swapState: swapState(),
      fromToken: nearNative,
      toToken: { ...nearNative }
    });
    expect(samePair.code).toBe('SWAP_PAIR_INVALID');

    const missingSide = planSwapQuoteRequest({ swapState: swapState(), fromToken: null, toToken: nearUsdc });
    expect(missingSide.code).toBe('SWAP_PAIR_INVALID');
  });

  it('rejects unsupported origins and sub-unit amounts before any network work', () => {
    const unsupported = planSwapQuoteRequest({
      swapState: swapState(), fromToken: nearNative, toToken: nearUsdc, originSupported: false
    });
    expect(unsupported.code).toBe('SWAP_ORIGIN_UNSUPPORTED');

    const tooSmall = planSwapQuoteRequest({
      swapState: swapState({ amountIn: '0.0000001' }),
      fromToken: nearUsdc,
      toToken: nearNative,
      toBaseUnits: (value, decimals) => toBaseUnits(Number(value).toFixed(decimals), decimals)
    });
    expect(tooSmall.code).toBe('SWAP_AMOUNT_TOO_SMALL');
  });

  it('returns base units, route kind, cache key and snapshot for a valid request', () => {
    const plan = planSwapQuoteRequest({
      swapState: swapState(),
      fromToken: nearNative,
      toToken: nearUsdc,
      sameChainDex: false,
      walletId: 'w1',
      toBaseUnits
    });
    expect(plan.ok).toBe(true);
    expect(plan.code).toBeNull();
    expect(plan.amt).toBe(2);
    expect(plan.amountRaw).toBe(`2${'0'.repeat(24)}`);
    expect(plan.routeKind).toBe('near_aggregator');
    expect(plan.cacheKey).toBe(`w1|near:NEAR|near:USDC|${'2'.padEnd(25, '0')}|250|alice.near|extra`);
    expect(plan.snapshot).toEqual({
      seq: 7,
      amountIn: '2',
      fromId: 'near:NEAR',
      toId: 'near:USDC',
      slippageBps: 250,
      recipientAddress: 'alice.near',
      gasReserveMode: 'extra'
    });
  });

  it('selects the quote transport from chain + same-chain DEX flag', () => {
    const kind = (fromToken, toToken, sameChainDex) => planSwapQuoteRequest({
      swapState: swapState(), fromToken, toToken, sameChainDex, toBaseUnits
    }).routeKind;
    expect(kind(solUsdc, { ...solUsdc, assetId: 'sol:USDT' }, true)).toBe('sol_dex');
    expect(kind(baseUsdc, { ...baseUsdc, assetId: 'base:USDT' }, true)).toBe('evm_dex');
    // NEAR 同链仍走聚合器（Ref/DCL/1Click 复合）
    expect(kind(nearNative, nearUsdc, true)).toBe('near_aggregator');
    // 跨链一律聚合器
    expect(kind(nearUsdc, solUsdc, false)).toBe('near_aggregator');
    expect(kind(baseUsdc, solUsdc, false)).toBe('near_aggregator');
  });
});

describe('planSwapQuoteCacheUse', () => {
  it('reuses fresh cache entries and stamps quotedAt with the cache write time', () => {
    const cached = { ts: 1_000_000, quoteData: { amountOut: '1.9' }, quoteSource: '1Click' };
    const use = planSwapQuoteCacheUse({ cached, nowMs: 1_000_000 + SWAP_QUOTE_CACHE_TTL_MS - 1 });
    expect(use.use).toBe(true);
    expect(use.expired).toBe(false);
    expect(use.quoteData).toEqual({ amountOut: '1.9', quotedAt: 1_000_000 });
  });

  it('expires entries at the TTL boundary and treats missing data as a miss', () => {
    const cached = { ts: 1_000_000, quoteData: { amountOut: '1.9' } };
    const expired = planSwapQuoteCacheUse({ cached, nowMs: 1_000_000 + SWAP_QUOTE_CACHE_TTL_MS });
    expect(expired).toEqual({ use: false, quoteData: null, expired: true });
    expect(planSwapQuoteCacheUse({ cached: null })).toEqual({ use: false, quoteData: null, expired: false });
    expect(planSwapQuoteCacheUse({ cached: { quoteData: {} } })).toEqual({ use: false, quoteData: null, expired: false });
  });
});

describe('price impact gate thresholds (5% / 15%)', () => {
  it('keeps the documented thresholds and boundary behaviour', () => {
    expect(SWAP_IMPACT_HIGH_PCT).toBe(5);
    expect(SWAP_IMPACT_CRITICAL_PCT).toBe(15);
    // 4.99% 不提醒
    expect(computeSwapPriceImpact(100, 95.01)).toMatchObject({ level: 'none' });
    // 5.00% 起提醒
    expect(computeSwapPriceImpact(100, 95)).toMatchObject({ pct: 5, level: 'high' });
    // 14.99% 仍是 high
    expect(computeSwapPriceImpact(100, 85.01)).toMatchObject({ pct: 14.99, level: 'high' });
    // 15.00% 起强制二次确认
    expect(computeSwapPriceImpact(100, 85)).toMatchObject({ pct: 15, level: 'critical' });
  });

  it('maps levels to warn/requiresConfirm for the UI gate', () => {
    expect(evaluateSwapImpactGate(computeSwapPriceImpact(100, 98))).toMatchObject({ warn: false, requiresConfirm: false, level: 'none' });
    expect(evaluateSwapImpactGate(computeSwapPriceImpact(100, 95))).toMatchObject({ warn: true, requiresConfirm: false, level: 'high', pct: 5 });
    expect(evaluateSwapImpactGate(computeSwapPriceImpact(100, 85))).toMatchObject({ warn: true, requiresConfirm: true, level: 'critical', pct: 15 });
    expect(evaluateSwapImpactGate({ level: 'none', pct: null })).toMatchObject({ warn: false, requiresConfirm: false, pct: null });
    expect(evaluateSwapImpactGate(null)).toMatchObject({ warn: false, level: 'none' });
  });
});
