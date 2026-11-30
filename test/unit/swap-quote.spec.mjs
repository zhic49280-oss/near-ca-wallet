import { describe, expect, it } from 'vitest';
import {
  SWAP_QUOTE_CACHE_TTL_MS,
  SWAP_QUOTE_MAX_AGE_MS,
  buildSwapQuoteCacheKey,
  createSwapQuoteRequestSnapshot,
  describeUnsupportedSwapOrigin,
  isOneClickBestQuote,
  isSwapPairValid,
  isSwapQuoteCacheFresh,
  isSwapQuoteExpired,
  isSwapQuoteRequestStale,
  normalizeSwapSlippageBps,
  resolveCompositeRouteLabel,
  resolveSwapRouteBadgeText,
  validateSwapQuoteInput
} from '../../src/domain/swap/quote-select.mjs';
import { buildSwapQuoteView, formatSwapFeePercent } from '../../src/domain/swap/quote-view.mjs';

const zhT = (zh) => zh;
const SOL_MINT = 'So11111111111111111111111111111111111111112';

const nearNative = { assetId: 'near:NEAR', blockchain: 'near', symbol: 'NEAR', decimals: 24 };
const solUsdc = { assetId: 'sol:USDC', blockchain: 'sol', symbol: 'USDC', contractAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 };
const baseEth = { assetId: 'base:ETH', blockchain: 'base', symbol: 'ETH', contractAddress: '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', decimals: 18 };
const xstock = { assetId: 'sol:NVDAX', blockchain: 'sol', symbol: 'NVDAx', category: 'xstock', contractAddress: 'Mint111', decimals: 6 };
const prlNear = { assetId: 'near:PRL', blockchain: 'near', symbol: 'PRL', contractAddress: 'prl.near', decimals: 8 };

const fmtBal = (n, d) => Number(n).toFixed(d);
const fmtUsd = (n) => `$${Number(n).toFixed(2)}`;

describe('validateSwapQuoteInput', () => {
  it('accepts only positive finite amounts and reports a stable code otherwise', () => {
    expect(validateSwapQuoteInput({ amountIn: '2.5' })).toEqual({ ok: true, code: null, amt: 2.5 });
    expect(validateSwapQuoteInput({ amountIn: 0 })).toEqual({ ok: false, code: 'SWAP_AMOUNT_REQUIRED', amt: 0 });
    expect(validateSwapQuoteInput({ amountIn: '-3' }).ok).toBe(false);
    expect(validateSwapQuoteInput({ amountIn: 'abc' }).ok).toBe(false);
    expect(validateSwapQuoteInput({}).ok).toBe(false);
  });
});

describe('normalizeSwapSlippageBps', () => {
  it('falls back to 100bps for zero/negative/NaN and keeps valid bps', () => {
    expect(normalizeSwapSlippageBps(0)).toBe(100);
    expect(normalizeSwapSlippageBps(undefined)).toBe(100);
    expect(normalizeSwapSlippageBps('abc')).toBe(100);
    expect(normalizeSwapSlippageBps(-5)).toBe(100);
    expect(normalizeSwapSlippageBps('250')).toBe(250);
  });
});

describe('isSwapPairValid', () => {
  it('rejects missing sides and identical assets', () => {
    expect(isSwapPairValid(nearNative, solUsdc)).toBe(true);
    expect(isSwapPairValid(nearNative, { ...solUsdc, assetId: 'near:NEAR' })).toBe(false);
    expect(isSwapPairValid(null, solUsdc)).toBe(false);
    expect(isSwapPairValid({ blockchain: 'near' }, solUsdc)).toBe(false);
  });
});

describe('describeUnsupportedSwapOrigin', () => {
  it('upper-cases the chain and keeps the legacy wording', () => {
    expect(describeUnsupportedSwapOrigin({ chain: 'doge' }, zhT)).toBe('暂不支持从 DOGE 发起闪兑');
    expect(describeUnsupportedSwapOrigin({ chain: 'doge' }, (zh, en) => en))
      .toBe('Swaps from DOGE are not supported yet');
  });
});

describe('buildSwapQuoteCacheKey', () => {
  it('builds the known-answer key and normalizes slippage', () => {
    expect(buildSwapQuoteCacheKey({
      walletId: 'w1',
      fromToken: nearNative,
      toToken: solUsdc,
      amountRaw: '1000000',
      slippageBps: 250,
      recipientAddress: 'alice.near',
      gasReserveMode: 'extra'
    })).toBe('w1|near:NEAR|sol:USDC|1000000|250|alice.near|extra');
    expect(buildSwapQuoteCacheKey({
      walletId: 'w1', fromToken: nearNative, toToken: solUsdc, amountRaw: '1', slippageBps: 0
    })).toBe('w1|near:NEAR|sol:USDC|1|100||auto');
  });

  it('isolates entries by slippage, recipient and gas mode (no cross-contamination)', () => {
    const base = { walletId: 'w', fromToken: nearNative, toToken: solUsdc, amountRaw: '5' };
    const a = buildSwapQuoteCacheKey({ ...base, slippageBps: 100 });
    const b = buildSwapQuoteCacheKey({ ...base, slippageBps: 300 });
    const c = buildSwapQuoteCacheKey({ ...base, recipientAddress: 'bob.near' });
    const d = buildSwapQuoteCacheKey({ ...base, gasReserveMode: 'extra' });
    expect(new Set([a, b, c, d]).size).toBe(4);
  });
});

describe('swap quote request snapshot / staleness', () => {
  const swapState = () => ({
    _quoteReqSeq: 7,
    amountIn: '10',
    fromAssetId: 'near:NEAR',
    toAssetId: 'sol:USDC',
    slippageBps: 250,
    recipientAddress: 'alice.near',
    gasReserveMode: 'extra'
  });

  it('round-trips an unchanged state', () => {
    const st = swapState();
    const snap = createSwapQuoteRequestSnapshot(st);
    expect(snap).toEqual({
      seq: 7, amountIn: '10', fromId: 'near:NEAR', toId: 'sol:USDC',
      slippageBps: 250, recipientAddress: 'alice.near', gasReserveMode: 'extra'
    });
    expect(isSwapQuoteRequestStale(snap, st)).toBe(false);
  });

  it('detects every user-visible change and missing snapshots', () => {
    const st = swapState();
    const snap = createSwapQuoteRequestSnapshot(st);
    for (const mutate of [
      (s) => { s._quoteReqSeq = 8; },
      (s) => { s.amountIn = '11'; },
      (s) => { s.fromAssetId = 'sol:USDC'; },
      (s) => { s.toAssetId = 'base:ETH'; },
      (s) => { s.slippageBps = 300; },
      (s) => { s.recipientAddress = 'bob.near'; },
      (s) => { s.gasReserveMode = 'auto'; }
    ]) {
      const next = swapState();
      mutate(next);
      expect(isSwapQuoteRequestStale(snap, next)).toBe(true);
    }
    expect(isSwapQuoteRequestStale(null, st)).toBe(true);
  });

  it('treats an invalid slippage as the default (no false staleness)', () => {
    const st = swapState();
    st.slippageBps = 0;
    const snap = createSwapQuoteRequestSnapshot(st);
    expect(snap.slippageBps).toBe(100);
    expect(isSwapQuoteRequestStale(snap, st)).toBe(false);
  });
});

describe('quote cache TTL and quote age boundaries', () => {
  it('expires exactly at the TTL and the 30s execution window (strict greater-than)', () => {
    expect(SWAP_QUOTE_CACHE_TTL_MS).toBe(15000);
    expect(SWAP_QUOTE_MAX_AGE_MS).toBe(30000);
    expect(isSwapQuoteCacheFresh({ ts: 0 }, 14999)).toBe(true);
    expect(isSwapQuoteCacheFresh({ ts: 0 }, 15000)).toBe(false);
    expect(isSwapQuoteCacheFresh({ ts: 0 }, 15000, 20000)).toBe(true);
    expect(isSwapQuoteCacheFresh(null, 0)).toBe(false);
    expect(isSwapQuoteExpired({ quotedAt: 1000 }, 31000)).toBe(false);
    expect(isSwapQuoteExpired({ quotedAt: 1000 }, 31001)).toBe(true);
    expect(isSwapQuoteExpired({ quotedAt: 1 }, 1e12)).toBe(true);
    expect(isSwapQuoteExpired({ quotedAt: 0 }, 1e12)).toBe(false);
    expect(isSwapQuoteExpired({}, 1e12)).toBe(false);
  });
});

describe('isOneClickBestQuote', () => {
  it('only treats composite-free 1Click routes as direct best quotes', () => {
    expect(isOneClickBestQuote({ routeSource: 'NEAR_INTENTS_1CLICK' })).toBe(true);
    expect(isOneClickBestQuote({ bestSource: '1Click Solver' })).toBe(true);
    expect(isOneClickBestQuote({ bestSource: '1Click Solver', compositeType: 'SMART_HUB_ROUTE' })).toBe(false);
    expect(isOneClickBestQuote({ routeSource: 'OTHER' })).toBe(false);
    expect(isOneClickBestQuote(null)).toBe(false);
  });
});

describe('resolveCompositeRouteLabel', () => {
  it('maps composite types to the legacy bilingual labels', () => {
    expect(resolveCompositeRouteLabel({ compositeType: 'PRL_TO_NEAR_DCL' }, zhT)).toBe('链上流动性池');
    expect(resolveCompositeRouteLabel({ compositeType: 'PRL_TO_NEAR_REF', bridgeQuote: { ok: true } }, zhT))
      .toBe('跨链聚合 + 链上流动性池');
    expect(resolveCompositeRouteLabel({ compositeType: 'NEAR_TO_PRL_REF' }, zhT)).toBe('链上流动性池');
    expect(resolveCompositeRouteLabel({ compositeType: 'PRL_TO_EXTERNAL' }, zhT)).toBe('链上流动性 + 跨链聚合路由');
    expect(resolveCompositeRouteLabel({ compositeType: 'EXTERNAL_TO_PRL' }, zhT)).toBe('链上流动性 + 跨链聚合路由');
    expect(resolveCompositeRouteLabel({ compositeType: 'SMART_HUB_ROUTE' }, zhT)).toBe('跨链聚合路由');
    expect(resolveCompositeRouteLabel({ routeLabel: 'KyberSwap' }, zhT)).toBe('KyberSwap');
  });
});

describe('resolveSwapRouteBadgeText', () => {
  const deps = {
    shortNameOf: (bc) => ({ near: 'NEAR', sol: 'SOL', base: 'Base', arc: 'Arc' }[String(bc).toLowerCase()] || bc)
  };

  it('uses chain-specific labels for same-chain DEX routes', () => {
    expect(resolveSwapRouteBadgeText({ fromToken: nearNative, toToken: { ...nearNative, assetId: 'near:USDC' }, sameChainDex: true }, { ...deps, t: zhT }))
      .toBe('NEAR 最优路由');
    expect(resolveSwapRouteBadgeText({ fromToken: solUsdc, toToken: { ...solUsdc, assetId: 'sol:BONK' }, sameChainDex: true }, { ...deps, t: zhT }))
      .toBe('Solana 最优路由');
    expect(resolveSwapRouteBadgeText({ fromToken: { ...baseEth, blockchain: 'arc' }, toToken: solUsdc, sameChainDex: true }, { ...deps, t: zhT }))
      .toBe('Arc 最优路由');
    expect(resolveSwapRouteBadgeText({ fromToken: baseEth, toToken: { ...baseEth, assetId: 'base:USDC' }, sameChainDex: true }, { ...deps, t: zhT }))
      .toBe('Base 多池聚合');
  });

  it('ranks xStocks, PRL mixed routes and generic cross-chain routes', () => {
    expect(resolveSwapRouteBadgeText({ fromToken: nearNative, toToken: xstock, sameChainDex: false }, { ...deps, t: zhT }))
      .toBe('NEAR ➔ SOL · xStocks 跨链聚合');
    expect(resolveSwapRouteBadgeText({ fromToken: solUsdc, toToken: prlNear, sameChainDex: false }, { ...deps, t: zhT }))
      .toBe('多池跨链聚合');
    expect(resolveSwapRouteBadgeText({ fromToken: nearNative, toToken: solUsdc, sameChainDex: false }, { ...deps, t: zhT }))
      .toBe('NEAR ➔ SOL · 跨链最优聚合');
    expect(resolveSwapRouteBadgeText({ fromToken: null, toToken: solUsdc, sameChainDex: false }, { ...deps, t: zhT })).toBe('');
  });
});

describe('formatSwapFeePercent', () => {
  it('renders basis points as percent and never guesses a fee', () => {
    expect(formatSwapFeePercent(25)).toBe('0.25%');
    expect(formatSwapFeePercent(100)).toBe('1%');
    expect(formatSwapFeePercent(0)).toBe('0%');
    expect(formatSwapFeePercent(undefined)).toBe('0%');
    expect(formatSwapFeePercent('abc')).toBe('0%');
  });
});

describe('buildSwapQuoteView', () => {
  const deps = { formatBal: fmtBal, formatUsd: fmtUsd, fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** dec) };

  it('deducts the target-chain gas reserve from the gross output (known answer)', () => {
    const gasInfo = { showSelector: true, chainKey: 'sol', selectedReserve: 0.01 };
    const quote = { amountOutFormatted: '100', intermediaryRaw: '1000000000', serviceFeeBps: 25 };
    const view = buildSwapQuoteView({
      quote, toToken: solUsdc, gasReserveInfo: gasInfo, amountIn: 50, grossOutNum: 100,
      fromPrice: 2, toPrice: null, fromSymbol: 'NEAR'
    }, deps);
    expect(view.ratio).toBeCloseTo(0.99, 12);
    expect(view.netOutNum).toBeCloseTo(99, 12);
    expect(view.amountOutText).toBe('99.000000');
    expect(view.rateOutPerIn).toBe(2);
    expect(view.feeBps).toBe(25);
    expect(view.feeText).toBe('0.25%');
    expect(view.usdIn).toBe(100);
    expect(view.usdInText).toBe('$100.00');
    expect(view.usdOut).toBe(null);
    expect(view.usdOutText).toBe('--');
  });

  it('scales the quote-provided USD out value by the net ratio and prefers the cached rate', () => {
    const gasInfo = { showSelector: true, chainKey: 'sol', selectedReserve: 0.5 };
    const quote = { amountOutFormatted: '100', intermediaryRaw: '1000000000' };
    const view = buildSwapQuoteView({
      quote, toToken: solUsdc, gasReserveInfo: gasInfo, amountIn: 40, grossOutNum: 100,
      usdInRaw: '400', usdOutRaw: '390', preferredRate: 2.4, toPrice: 3, fromSymbol: 'NEAR'
    }, deps);
    expect(view.ratio).toBeCloseTo(0.5, 12);
    expect(view.usdIn).toBe(400);
    expect(view.usdOut).toBeCloseTo(195, 12);
    expect(view.usdOutText).toBe('$195.00');
    expect(view.rateOutPerIn).toBe(2.4);
    expect(view.rateText).toBe('1 NEAR ≈ 2.40000 USDC');
  });

  it('never fabricates net output or USD when the quote is missing', () => {
    const view = buildSwapQuoteView({ quote: null, toToken: solUsdc, gasReserveInfo: null, amountIn: 10 }, deps);
    expect(view.netOutNum).toBe(0);
    expect(view.ratio).toBe(1);
    expect(view.amountOutText).toBe('0.000000');
    expect(view.rateOutPerIn).toBe(null);
    expect(view.usdIn).toBe(null);
    expect(view.usdInText).toBe('--');
    expect(view.usdOutText).toBe('--');
    expect(view.feeText).toBe('0%');
  });

  it('falls back to the cached fee bps and to unit price when needed', () => {
    const view = buildSwapQuoteView({
      quote: { amountOutFormatted: '2' },
      toToken: solUsdc,
      gasReserveInfo: null,
      amountIn: 2,
      fromPrice: 5,
      toPrice: 1.5,
      feeBpsFallback: 50
    }, deps);
    expect(view.feeBps).toBe(50);
    expect(view.feeText).toBe('0.5%');
    expect(view.usdIn).toBe(10);
    expect(view.usdOut).toBe(3);
    expect(view.usdOutText).toBe('$3.00');
  });
});
