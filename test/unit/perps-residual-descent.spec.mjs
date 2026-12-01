import { describe, expect, it } from 'vitest';
import {
  buildOrderbookSideView,
  selectPerpBboPrice
} from '../../src/domain/perps/orderbook.mjs';
import {
  normalizePerpPosition,
  summarizePerpPositions,
  resolvePerpPositionRisk,
  resolvePerpLeverageBounds,
  clampPerpLeverage
} from '../../src/domain/perps/positions.mjs';
import {
  selectPerpMarket,
  parsePerpCoinName,
  getPerpBaseSymbol,
  computePerpOpenInterestUsd,
  resolvePerpContractParams,
  resolvePerpTradeEntry
} from '../../src/domain/perps/markets.mjs';
import { aggregatePerpFills } from '../../src/domain/perps/fills.mjs';
import { formatPerpChangePct } from '../../src/domain/perps/format.mjs';
import { computePerpPercentCoinSize } from '../../src/domain/perps/orders.mjs';

const hlSize = (value, dec) => {
  const factor = Math.pow(10, dec);
  const floored = Math.floor(value * factor + 1e-12) / factor;
  const fixed = floored.toFixed(dec);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
};

describe('perps residual · orderbook side view', () => {
  it('merges 0.5 tick levels and accumulates [3, 6] from the best bid', () => {
    const view = buildOrderbookSideView({
      orderbook: {
        bids: [{ px: '100.4', sz: '1' }, { px: '100.2', sz: '2' }, { px: '99.9', sz: '3' }],
        asks: []
      },
      side: 'bid',
      tickSize: 0.5,
      szDecimals: 2
    });
    expect(view.hasLevels).toBe(true);
    expect(view.maxSz).toBe(3);
    expect(view.rows.map((r) => r.px)).toEqual([100, 99.5]);
    expect(view.rows.map((r) => r.sz)).toEqual([3, 3]);
    expect(view.rows.map((r) => r.cumSz)).toEqual([3, 6]);
    expect(view.rows.map((r) => r.szText)).toEqual(['3.00', '3.00']);
    expect(view.rows.map((r) => r.depthPct)).toEqual([100, 100]);
  });

  it('reverses ask display order and keeps the best ask at the bottom', () => {
    const view = buildOrderbookSideView({
      orderbook: {
        bids: [],
        asks: [{ px: '100.1', sz: '2' }, { px: '100.3', sz: '1' }, { px: '100.6', sz: '4' }]
      },
      side: 'ask',
      tickSize: 0.5,
      szDecimals: 4
    });
    expect(view.rows.map((r) => r.px)).toEqual([101, 100.5]);
    expect(view.rows.map((r) => r.cumSz)).toEqual([7, 3]);
    expect(view.rows.map((r) => r.depthPct)).toEqual([100, 75]);
  });

  it('returns an empty side instead of inventing zero levels', () => {
    const view = buildOrderbookSideView({ orderbook: { bids: [], asks: [] }, side: 'bid' });
    expect(view).toEqual({ hasLevels: false, maxSz: 0, rows: [] });
  });

  it('picks BBO from the requested side and falls back to mark price', () => {
    const ob = { bids: [{ px: 100.5, sz: 1 }, { px: 100, sz: 2 }], asks: [{ px: 101, sz: 1 }] };
    expect(selectPerpBboPrice({ orderbook: ob, side: 'long', markPx: 99 })).toBe(100.5);
    expect(selectPerpBboPrice({ orderbook: ob, side: 'short', markPx: 99 })).toBe(101);
    expect(selectPerpBboPrice({ orderbook: { bids: [], asks: [] }, side: 'long', markPx: '95000' })).toBe(95000);
    expect(selectPerpBboPrice({ orderbook: null, side: 'long', markPx: null })).toBeNull();
  });
});

describe('perps residual · position summary', () => {
  const markets = [
    { name: 'BTC', markPx: 60000, maxLeverage: 50 },
    { name: 'ETH', markPx: 3100, maxLeverage: 25 },
    { name: 'SOL', markPx: 140, maxLeverage: 20 }
  ];
  const positions = [
    { coin: 'BTC', szi: '0.1', entryPx: '60000', leverage: { value: 10, type: 'isolated' }, marginUsed: '600' },
    { coin: 'ETH', szi: '-2', entryPx: '3000', leverageValue: 5, marginUsed: '1000' },
    { coin: 'SOL', szi: '10', entryPx: '150', liquidationPx: '136', marginUsed: '100', unrealizedPnl: '-100' }
  ];

  it('estimates the isolated liquidation price at 10x on a 50x market (54600)', () => {
    const pos = normalizePerpPosition(positions[0], markets[0]);
    expect(pos.isLong).toBe(true);
    expect(pos.absSize).toBeCloseTo(0.1, 12);
    expect(pos.liqPx).toBeCloseTo(54600, 6);
    expect(pos.notional).toBeCloseTo(6000, 6);
    expect(pos.riskLevel).toBe('medium'); // |60000-54600| / 60000 = 9%
    expect(pos.liqDistancePct).toBeCloseTo(9, 6);
  });

  it('flags a position 2.86% away from liquidation as high risk', () => {
    const pos = normalizePerpPosition(positions[2], markets[2]);
    expect(pos.riskLevel).toBe('high');
    expect(pos.liqDistancePct).toBeCloseTo((4 / 140) * 100, 6);
    expect(pos.pnl).toBe(-100); // exchange value wins over recomputed 0
  });

  it('sorts by notional, groups by coin and only totals fully known fields', () => {
    const summary = summarizePerpPositions({ positions, markets });
    expect(summary.positions.map((p) => p.coin)).toEqual(['ETH', 'BTC', 'SOL']);
    expect(summary.groups.map((g) => g.coin)).toEqual(['ETH', 'BTC', 'SOL']);
    expect(summary.totals).toMatchObject({ count: 3, longCount: 2, shortCount: 1, worstRisk: 'high' });
    expect(summary.totals.totalNotional).toBeCloseTo(6200 + 6000 + 1400, 6);
    expect(summary.totals.totalPnl).toBeCloseTo(-300, 6);
    expect(summary.groups[0]).toMatchObject({ coin: 'ETH', count: 1 });
    expect(summary.groups[0].totalPnl).toBeCloseTo(-200, 6);
  });

  it('drops junk positions and keeps unknown totals null', () => {
    const summary = summarizePerpPositions({
      positions: [null, { coin: 'BTC', szi: '0' }, { coin: 'ETH', size: 2 }]
    });
    expect(summary.totals.count).toBe(1);
    expect(summary.totals.totalNotional).toBeNull();
    expect(summary.totals.totalPnl).toBeNull();
    expect(summary.totals.worstRisk).toBe('unknown');
  });

  it('treats an empty account as zero PnL instead of unknown', () => {
    const summary = summarizePerpPositions({ positions: [] });
    expect(summary.positions).toEqual([]);
    expect(summary.totals).toMatchObject({ count: 0, totalNotional: 0, totalPnl: 0, worstRisk: 'unknown' });
  });

  it('maps liquidation distance to risk tiers and leverage bounds to known answers', () => {
    expect(resolvePerpPositionRisk({ markPx: 100, liqPx: 96 })).toEqual({ liqDistancePct: 4, riskLevel: 'high' });
    expect(resolvePerpPositionRisk({ markPx: 100, liqPx: 90 }).riskLevel).toBe('medium');
    expect(resolvePerpPositionRisk({ markPx: 100, liqPx: 80 }).riskLevel).toBe('low');
    expect(resolvePerpPositionRisk({})).toEqual({ liqDistancePct: null, riskLevel: 'unknown' });
    expect(resolvePerpLeverageBounds({ maxLeverage: 50, onlyIsolated: true })).toEqual({ maxLev: 50, onlyIsolated: true });
    expect(resolvePerpLeverageBounds({ maxLeverage: 'x', fallbackMaxLeverage: 20 })).toEqual({ maxLev: 20, onlyIsolated: false });
    expect(clampPerpLeverage(-5, 50)).toBe(1);
    expect(clampPerpLeverage(120.6, 50)).toBe(50);
    expect(clampPerpLeverage(7.4, 50)).toBe(7);
  });
});

describe('perps residual · market metadata and contract params', () => {
  const markets = [{ name: 'BTC' }, { name: 'ETH' }, { name: 'xyz:CRCL', onlyIsolated: true }];

  it('selects by exact name, falls back to the first market, and null on empty', () => {
    expect(selectPerpMarket({ markets, coin: 'ETH' }).name).toBe('ETH');
    expect(selectPerpMarket({ markets, coin: 'NOPE' }).name).toBe('BTC');
    expect(selectPerpMarket({ markets: [], coin: 'BTC' })).toBeNull();
  });

  it('parses HIP-3 dex-prefixed names and base symbols', () => {
    expect(parsePerpCoinName('xyz:CRCL')).toEqual({ dexTag: 'xyz', baseSymbol: 'CRCL', pairLabel: 'CRCL-USDC' });
    expect(parsePerpCoinName('BTC')).toEqual({ dexTag: '', baseSymbol: 'BTC', pairLabel: 'BTC-USDC' });
    expect(parsePerpCoinName('')).toEqual({ dexTag: '', baseSymbol: '', pairLabel: '--' });
    expect(getPerpBaseSymbol('xyz:CRCL')).toBe('CRCL');
    expect(getPerpBaseSymbol('')).toBe('BTC');
  });

  it('computes open interest in USD only when both inputs are positive', () => {
    expect(computePerpOpenInterestUsd({ openInterest: '1000', markPx: '60000' })).toBe(60_000_000);
    expect(computePerpOpenInterestUsd({ markPx: 60000 })).toBeNull();
    expect(computePerpOpenInterestUsd({ openInterest: -1, markPx: 10 })).toBeNull();
  });

  it('normalizes contract precision/leverage without faking missing values', () => {
    expect(resolvePerpContractParams({ szDecimals: '5', maxLeverage: '50', onlyIsolated: 1 }))
      .toEqual({ szDecimals: 5, maxLeverage: 50, onlyIsolated: true });
    expect(resolvePerpContractParams({ szDecimals: 9.7, maxLeverage: '0' }))
      .toEqual({ szDecimals: 8, maxLeverage: null, onlyIsolated: false });
    expect(resolvePerpContractParams(null)).toEqual({ szDecimals: null, maxLeverage: null, onlyIsolated: false });
  });

  it('derives trade-page leverage/margin mode from an existing position', () => {
    const account = { positions: [{ coin: 'BTC', leverageValue: '12.4', leverageType: 'cross' }] };
    expect(resolvePerpTradeEntry({ account, markets, coin: 'BTC' }))
      .toMatchObject({ leverage: 12, marginMode: 'cross' });
    expect(resolvePerpTradeEntry({ account, markets: [{ name: 'BTC', onlyIsolated: true }], coin: 'BTC' }))
      .toMatchObject({ marginMode: 'isolated' });
    expect(resolvePerpTradeEntry({ account: { positions: [] }, markets, coin: 'BTC' }))
      .toMatchObject({ position: null, leverage: null, marginMode: null });
    expect(resolvePerpTradeEntry({ account: { positions: [] }, markets: [{ name: 'BTC', onlyIsolated: true }], coin: 'BTC' }))
      .toMatchObject({ marginMode: 'isolated' });
  });
});

describe('perps residual · fills aggregation and display helpers', () => {
  const fills = [
    { coin: 'BTC', side: 'B', sz: '0.5', px: '60000', fee: '0.0135', closedPnl: '12.5', time: 3, tid: 1 },
    { coin: 'ETH', side: 's', sz: '2', px: '3000', fee: '0.003', closedPnl: '-5', time: 2, tid: 2 },
    { coin: 'BTC', side: 'S', sz: '0.25', px: '61000', fee: null, closedPnl: '0', time: 1, tid: 3 },
    { coin: 'BAD', sz: '0', px: '1' }
  ];

  it('keeps exchange order, slices the page and totals known fees/PnL', () => {
    const agg = aggregatePerpFills({ fills, limit: 2 });
    expect(agg.items.map((f) => f.tid)).toEqual([1, 2]);
    expect(agg.count).toBe(3);
    expect(agg.totals.size).toBeCloseTo(2.75, 10);
    expect(agg.totals.notionalUsd).toBeCloseTo(30000 + 6000 + 15250, 6);
    expect(agg.totals.feeUsd).toBeNull(); // one fill has no fee → unknown, not 0
    expect(agg.totals.realizedPnl).toBeCloseTo(7.5, 10);
    expect(agg.byCoin.map((g) => g.coin)).toEqual(['BTC', 'ETH']);
    expect(agg.byCoin[0]).toMatchObject({ count: 2 });
    expect(agg.byCoin[0].notionalUsd).toBeCloseTo(45250, 6);
    expect(agg.byCoin[0].feeUsd).toBeNull();
  });

  it('normalizes side/price/size and rejects non-positive fills', () => {
    const agg = aggregatePerpFills({ fills, limit: 20 });
    expect(agg.items).toHaveLength(3);
    expect(agg.items[1]).toMatchObject({ coin: 'ETH', side: 'S', sz: 2, px: 3000, notionalUsd: 6000 });
  });

  it('formats 24h change with sign and muted fallback', () => {
    expect(formatPerpChangePct(1.234)).toEqual({ text: '+1.23%', tone: 'up' });
    expect(formatPerpChangePct(-0.5)).toEqual({ text: '-0.50%', tone: 'down' });
    expect(formatPerpChangePct(0)).toEqual({ text: '+0.00%', tone: 'up' });
    expect(formatPerpChangePct(null)).toEqual({ text: '--', tone: 'muted' });
  });

  it('converts percent-margin notional into a floored coin size', () => {
    const plan = computePerpPercentCoinSize({ coinSize: 1200, refPx: 60000, szDecimals: 5, formatSize: hlSize });
    expect(plan.raw).toBeCloseTo(0.02, 12);
    expect(plan.text).toBe('0.02');
    expect(plan.amount).toBe(0.02);
    expect(computePerpPercentCoinSize({ coinSize: 0.1, refPx: 60000, szDecimals: 5, formatSize: hlSize })).toBeNull();
    expect(computePerpPercentCoinSize({ coinSize: 1200, refPx: 0 })).toBeNull();
  });
});
