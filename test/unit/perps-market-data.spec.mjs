import { describe, expect, it } from 'vitest';
import {
  normalizeOrderbookLevels,
  groupOrderbookLevels,
  computeOrderbookBidRatio,
  computeOrderbookMidPrice,
  buildOrderbookView,
  buildOrderbookSideMarkup,
  orderbookDepthPercent,
  formatOrderbookSize
} from '../../src/domain/perps/orderbook.mjs';
import { filterAndSortPerpOverview, filterAndSortPerpMarketSheet } from '../../src/domain/perps/markets.mjs';
import { formatPerpVolumeUsd } from '../../src/domain/perps/format.mjs';

describe('perps orderbook aggregation', () => {
  it('merges levels into 0.5 tick buckets and accumulates size from the best price', () => {
    const bids = [{ px: '100.4', sz: '1' }, { px: '100.2', sz: '2' }, { px: '99.9', sz: '3' }];
    const grouped = groupOrderbookLevels({ levels: bids, tickSize: 0.5, side: 'bid' });
    expect(grouped.map((r) => r.px)).toEqual([100, 99.5]);
    expect(grouped.map((r) => r.sz)).toEqual([3, 3]);
    expect(grouped.map((r) => r.cumSz)).toEqual([3, 6]);
    expect(grouped.map((r) => r.count)).toEqual([2, 1]);
  });

  it('ceils asks onto the tick grid so the best ask is never undercut', () => {
    const asks = [{ px: '100.1', sz: '2' }, { px: '100.3', sz: '1' }, { px: '100.6', sz: '4' }];
    const grouped = groupOrderbookLevels({ levels: asks, tickSize: 0.5, side: 'ask' });
    expect(grouped.map((r) => r.px)).toEqual([100.5, 101]);
    expect(grouped.map((r) => r.sz)).toEqual([3, 4]);
    expect(grouped.map((r) => r.cumSz)).toEqual([3, 7]);
  });

  it('keeps raw levels untouched when tickSize is 0 and drops junk levels', () => {
    const rows = groupOrderbookLevels({ levels: [{ px: 10.123, sz: 1 }, { px: 0, sz: 3 }, { px: 9, sz: 0 }, null], tickSize: 0 });
    expect(rows).toEqual([{ px: 10.123, sz: 1, count: 1, cumSz: 1 }]);
    expect(normalizeOrderbookLevels(null)).toEqual([]);
  });

  it('derives mid price, spread and bid share from the book', () => {
    const mid = computeOrderbookMidPrice({ bids: [{ px: 100, sz: 1 }], asks: [{ px: 100.5, sz: 2 }] });
    expect(mid).toMatchObject({ midPx: 100.25, bestBid: 100, bestAsk: 100.5 });
    expect(mid.spreadPx).toBeCloseTo(0.5, 10);
    expect(computeOrderbookMidPrice({ bids: [{ px: 100, sz: 1 }], asks: [], markPx: 101 })).toMatchObject({ midPx: 101, spreadPx: null });
    expect(computeOrderbookMidPrice({})).toMatchObject({ midPx: null });
    expect(computeOrderbookBidRatio({ bidTotalSz: 3, askTotalSz: 1 })).toBeCloseTo(75, 10);
    expect(computeOrderbookBidRatio({})).toBe(50);
  });

  it('builds an 8-row view with display-ordered asks and depth fractions', () => {
    const bids = Array.from({ length: 10 }, (_, i) => ({ px: 100 - i * 0.1, sz: i + 1 }));
    const asks = Array.from({ length: 10 }, (_, i) => ({ px: 101 + i * 0.1, sz: (i + 1) * 2 }));
    const view = buildOrderbookView({ bids, asks, rows: 8, szDecimals: 3 });
    expect(view.bidRows).toHaveLength(8);
    expect(view.askRows).toHaveLength(8);
    // 卖盘展示：最差档在上、最优档在下
    expect(view.askRows[view.askRows.length - 1].px).toBeCloseTo(101, 10);
    expect(view.askRows[0].px).toBeGreaterThan(view.askRows[1].px);
    expect(view.maxBidSz).toBe(8);
    expect(view.maxAskSz).toBe(16); // 展示 8 档：2..16
    expect(view.bidTotalSz).toBeCloseTo(55, 10);
    expect(view.askTotalSz).toBeCloseTo(110, 10);
    expect(view.bidPct).toBe(33); // 55 / 165 = 33.3% → 四舍五入
    expect(view.askPct).toBe(67);
    expect(view.bidFrac).toBeCloseTo(1 / 3, 10);
    expect(view.askFrac).toBeCloseTo(2 / 3, 10);
    expect(view.midPx).toBeCloseTo(100.5, 10);
  });

  it('honours an exchange-provided bid ratio and clamps the depth bar', () => {
    const view = buildOrderbookView({
      bids: [{ px: 100, sz: 1 }],
      asks: [{ px: 101, sz: 1 }],
      bidRatioPct: 99
    });
    expect(view.bidPct).toBe(99);
    expect(view.askPct).toBe(1);
    expect(view.bidFrac).toBe(0.95);
    expect(view.askFrac).toBeCloseTo(0.05, 10);
  });

  it('formats depth bars and sizes with the caller-supplied precision', () => {
    expect(orderbookDepthPercent(5, 10)).toBe(50);
    expect(orderbookDepthPercent(0.1, 100)).toBe(6);
    expect(orderbookDepthPercent(1, 0)).toBe(0);
    expect(formatOrderbookSize(1234.5678, 4)).toBe('1234.57');
    expect(formatOrderbookSize(1.2345, 4)).toBe('1.2345');
    expect(formatOrderbookSize(1.2346, null)).toBe('1.235');
  });

  it('renders the legacy single-side markup from the same row model (Node fallback path)', () => {
    const orderbook = {
      bids: [{ px: '100.4', sz: '1' }, { px: '100.2', sz: '2' }, { px: '99.9', sz: '3' }],
      asks: [{ px: '101.1', sz: '2' }]
    };
    const escapeText = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = buildOrderbookSideMarkup({ orderbook, side: 'bid', rows: 8, szDecimals: 2, formatPx: (v) => Number(v).toFixed(1), escapeText });
    expect((html.match(/class="perp-ob-row bid"/g) || []).length).toBe(3);
    expect(html).toContain('data-action="fill-perp-ob-px" data-px="100.4"');
    // 最优档在上，深度条按该侧最大档归一（首档 1/3 → 33.3%）
    expect(html.indexOf('data-px="100.4"')).toBeLessThan(html.indexOf('data-px="99.9"'));
    expect(html).toContain('transform:scaleX(1.000)');
    expect(html).toContain('transform:scaleX(0.333)');
    expect(html).toContain('<span class="perp-ob-px">100.4</span>');

    // 空盘口：单行 -- 占位，绝不补 0 档
    expect(buildOrderbookSideMarkup({ orderbook: null, side: 'ask' }))
      .toBe('<div class="perp-ob-row"><span>--</span><span>--</span></div>');
  });

  it('escapes orderbook markup values supplied by the exchange feed', () => {
    const html = buildOrderbookSideMarkup({
      orderbook: { bids: [{ px: 100, sz: 1 }] },
      side: 'bid',
      formatPx: () => '<script>',
      escapeText: (value) => String(value).replace(/</g, '&lt;').replace(/>/g, '&gt;')
    });
    expect(html).toContain('&lt;script&gt;');
    expect(html.includes('<script>')).toBe(false);
  });
});

describe('perps market list filtering', () => {
  const markets = [
    { name: 'BTC', baseSymbol: 'BTC', pairLabel: 'BTC-USDC', category: 'crypto', markPx: 60000, change24hPct: 1.7, dayNtlVlm: 2_500_000_000 },
    { name: 'ETH', baseSymbol: 'ETH', pairLabel: 'ETH-USDC', category: 'crypto', markPx: 3000, change24hPct: 7.1, dayNtlVlm: 1_200_000_000 },
    { name: 'xyz:CRCL', baseSymbol: 'CRCL', pairLabel: 'CRCL-USDC', dex: 'xyz', category: 'stocks', markPx: 50, change24hPct: 4.1, dayNtlVlm: 8_300_000 },
    { name: 'SOL', baseSymbol: 'SOL', pairLabel: 'SOL-USDC', category: 'crypto', markPx: 150, change24hPct: -3.2, dayNtlVlm: 400_000_000 }
  ];

  it('sorts the overview by volume/price/change in both directions', () => {
    expect(filterAndSortPerpOverview({ markets }).map((m) => m.name)).toEqual(['BTC', 'ETH', 'SOL']);
    expect(filterAndSortPerpOverview({ markets, category: 'all', sortKey: 'px', sortDir: 'asc' }).map((m) => m.name))
      .toEqual(['xyz:CRCL', 'SOL', 'ETH', 'BTC']);
    expect(filterAndSortPerpOverview({ markets, category: 'all', sortKey: 'chg' }).map((m) => m.name))
      .toEqual(['ETH', 'xyz:CRCL', 'BTC', 'SOL']);
  });

  it('applies search, favorites and stock categories together', () => {
    expect(filterAndSortPerpOverview({ markets, query: 'cr', category: 'all' }).map((m) => m.name)).toEqual(['xyz:CRCL']);
    expect(filterAndSortPerpOverview({ markets, category: 'favorites', favorites: ['ETH', 'SOL'] }).map((m) => m.name))
      .toEqual(['ETH', 'SOL']);
    expect(filterAndSortPerpOverview({ markets, category: 'stocks' }).map((m) => m.name)).toEqual(['xyz:CRCL']);
    // crypto 分类在有关键词时不再排除股票，保证搜索结果完整
    expect(filterAndSortPerpOverview({ markets, query: 'cr', category: 'crypto' }).map((m) => m.name))
      .toEqual(['xyz:CRCL']);
  });

  it('pins hot markets first and still applies the search query', () => {
    const hot = filterAndSortPerpMarketSheet({ markets, filter: 'hot', pinned: ['SOL', 'BTC'], hotLimit: 1 });
    expect(hot.map((m) => m.name)).toEqual(['BTC', 'SOL', 'ETH']);
    const searched = filterAndSortPerpMarketSheet({ markets, filter: 'hot', pinned: ['BTC'], query: 'usdc' });
    expect(searched.map((m) => m.name)).toEqual(['BTC', 'ETH', 'SOL', 'xyz:CRCL']); // 关键词命中全部且 hot 不截断
    const gainers = filterAndSortPerpMarketSheet({ markets, filter: 'gainers', query: 'cr' });
    expect(gainers.map((m) => m.name)).toEqual(['xyz:CRCL']);
    const stocks = filterAndSortPerpMarketSheet({ markets, filter: 'stocks' });
    expect(stocks.map((m) => m.name)).toEqual(['xyz:CRCL']);
    expect(filterAndSortPerpMarketSheet({ markets, filter: 'vol' }).map((m) => m.name)).toEqual(['BTC', 'ETH', 'SOL', 'xyz:CRCL']);
  });

  it('formats 24h volume compactly including zero', () => {
    expect(formatPerpVolumeUsd(0)).toBe('$0');
    expect(formatPerpVolumeUsd(2_500_000_000)).toBe('$2.50B');
    expect(formatPerpVolumeUsd(8_300_000)).toBe('$8.30M');
    expect(formatPerpVolumeUsd(12_345)).toBe('$12.3K');
    expect(formatPerpVolumeUsd(999)).toBe('$999');
  });
});
