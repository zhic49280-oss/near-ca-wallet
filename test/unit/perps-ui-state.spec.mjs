import { describe, it, expect } from 'vitest';
import {
  PERP_FIELD_IDS,
  normalizePerpOrderType,
  resolvePerpTif,
  reducePerpUiState,
  resolvePerpTpslErrorCode,
  resolvePerpPctDotActive,
  resolvePerpPairLabel,
  buildOrderbookHeaderView,
  buildPerpFundingCountdownView,
  buildPerpOrderMetaView,
  buildPerpTradeChromeView,
  buildPerpTradingSurfaceView,
  buildPerpOverviewChromeView,
  buildPerpBottomChromeView,
  buildPerpOrderbookChromeView,
  buildPerpOverviewRowsView,
  buildPerpFillItemsView,
  buildPerpTicketMetaView,
  buildPerpTicketFallbackView
} from '../../src/domain/perps/index.mjs';

describe('domain/perps/ui-state', () => {
  it('normalizes orderType and maps TIF accurately', () => {
    expect(normalizePerpOrderType('limit')).toBe('limit');
    expect(normalizePerpOrderType('post_only')).toBe('post_only');
    expect(normalizePerpOrderType('bogus')).toBe('market');
    expect(resolvePerpTif('market')).toBe('Ioc');
    expect(resolvePerpTif('limit')).toBe('Gtc');
    expect(resolvePerpTif('post_only')).toBe('Alo');
  });

  it('handles select-side, set-margin-mode (onlyIsolated guard), and reset-order-form', () => {
    const sideRes = reducePerpUiState({ side: 'long', errorMsg: 'err', tpInput: '100', slInput: '90' }, { type: 'select-side', side: 'short' });
    expect(sideRes.patch).toEqual({ side: 'short', errorMsg: '', tpInput: '', slInput: '' });
    expect(sideRes.clearFields).toEqual([PERP_FIELD_IDS.tp, PERP_FIELD_IDS.sl]);

    const isoBlocked = reducePerpUiState({}, { type: 'set-margin-mode', mode: 'cross' }, { market: { onlyIsolated: true } });
    expect(isoBlocked.toast?.en).toMatch(/Isolated/i);
    expect(isoBlocked.patch).toEqual({});

    const resetRes = reducePerpUiState({ orderType: 'limit', limitPriceInput: '95000' }, { type: 'reset-order-form' });
    expect(resetRes.patch).toEqual({
      errorMsg: '',
      orderType: 'market',
      tif: 'Ioc',
      limitPriceInput: '',
      marginInput: '',
      tpInput: '',
      slInput: '',
      reduceOnly: false
    });
    expect(resetRes.clearPctDots).toBe(true);
  });

  it('prefills limit price on set-order-type and fill-bbo-price', () => {
    const limitRes = reducePerpUiState({ limitPriceInput: '' }, { type: 'set-order-type', orderType: 'limit' }, { market: { markPx: 95000 } });
    expect(limitRes.patch).toEqual({ orderType: 'limit', tif: 'Gtc', limitPriceInput: '95000' });
    expect(limitRes.fields).toEqual([[PERP_FIELD_IDS.limitPrice, '95000']]);

    const mktRes = reducePerpUiState({ limitPriceInput: '95000' }, { type: 'set-order-type', orderType: 'market' });
    expect(mktRes.patch).toEqual({ orderType: 'market', tif: 'Ioc', limitPriceInput: '' });

    const bboRes = reducePerpUiState(
      { side: 'long', orderType: 'market', orderbook: { bids: [{ px: 94990, sz: 1 }], asks: [{ px: 95010, sz: 1 }] } },
      { type: 'fill-bbo-price' },
      { market: { markPx: 95000 } }
    );
    expect(bboRes.patch.orderType).toBe('limit');
    expect(bboRes.patch.limitPriceInput).toBe('94990');
  });

  it('computes margin-percent in USDC and coin modes and blocks when availableMargin=0', () => {
    const noMargin = reducePerpUiState({}, { type: 'margin-percent', percent: 0.5 }, { account: { availableMargin: 0 } });
    expect(noMargin.toast?.zh).toMatch(/可用保证金为 0/);

    const usdcRes = reducePerpUiState(
      { leverage: 10, inputUnit: 'usdc' },
      { type: 'margin-percent', percent: 0.5 },
      { account: { availableMargin: 1000, takerFeeRate: 0.00045 } }
    );
    expect(usdcRes.patch.marginInput).toBe('500.00');
    expect(usdcRes.pctDots).toBe(0.5);

    const maxRes = reducePerpUiState(
      { leverage: 10, inputUnit: 'usdc' },
      { type: 'margin-percent', percent: 1 },
      { account: { availableMargin: 1000, takerFeeRate: 0.00045 } }
    );
    expect(Number(maxRes.patch.marginInput)).toBeCloseTo(990.52, 2);
    expect(maxRes.pctDots).toBe(1);

    const coinRes = reducePerpUiState(
      { leverage: 10, inputUnit: 'coin', orderType: 'market' },
      { type: 'margin-percent', percent: 0.5 },
      { account: { availableMargin: 1000, takerFeeRate: 0.00045 }, market: { markPx: 50000, szDecimals: 4 } }
    );
    expect(Number(coinRes.patch.marginInput)).toBeGreaterThan(0);
    expect(coinRes.fields[0][0]).toBe(PERP_FIELD_IDS.margin);
  });

  it('validates TP/SL error precedence and pct dots', () => {
    expect(resolvePerpTpslErrorCode({ perp: { side: 'long', tpInput: '-5', slInput: '' }, market: { markPx: 60000 } })).toBe('tp_invalid');
    expect(resolvePerpTpslErrorCode({ perp: { side: 'long', tpInput: '59000', slInput: '' }, market: { markPx: 60000 } })).toBe('tp_direction');
    expect(resolvePerpTpslErrorCode({ perp: { side: 'long', tpInput: '59000', reduceOnly: true }, market: { markPx: 60000 } })).toBe('');
    expect(resolvePerpPctDotActive(0.25)).toBe(0.25);
    expect(resolvePerpPctDotActive(0)).toBeNull();
    const clearOv = reducePerpUiState({ overviewSearch: 'BTC' }, { type: 'clear-overview-search' });
    expect(clearOv.patch).toEqual({ overviewSearch: '' });
    expect(clearOv.clearFields).toEqual([PERP_FIELD_IDS.overviewSearch]);
    expect(clearOv.focusId).toBe(PERP_FIELD_IDS.overviewSearch);
    expect(reducePerpUiState({}, { type: 'unknown-xyz' }).error).toBe('unknown_action');
  });
});

describe('domain/perps/view-model', () => {
  it('builds orderbook header view without turning null bidRatioPct into 0%', () => {
    expect(resolvePerpPairLabel('xyz:NVDA')).toBe('NVDA-USDC');

    const empty = buildOrderbookHeaderView({ orderbook: null, market: { name: 'BTC', markPx: 95000, change24hPct: 2.5 }, coin: 'BTC' });
    expect(empty.baseSymbol).toBe('BTC');
    expect(empty.midBadge).toBe('$95,000');
    expect(empty.midTone).toBe('up');
    expect(empty.bidSummary).toBe('--');
    expect(empty.bidFrac).toBe(0.5);

    const withNullRatio = buildOrderbookHeaderView({
      orderbook: { bids: [{ px: 94990, sz: 2 }], asks: [{ px: 95010, sz: 1 }], bidRatioPct: null },
      market: { name: 'BTC', markPx: 95000, change24hPct: -1.25 }
    });
    expect(withNullRatio.hasDepth).toBe(true);
    expect(withNullRatio.bidSummary).toBe('B 50%');
    expect(withNullRatio.askSummary).toBe('50% S');
    expect(withNullRatio.midTone).toBe('down');

    const withExplicitRatio = buildOrderbookHeaderView({
      orderbook: { bids: [{ px: 94990, sz: 2 }], asks: [{ px: 95010, sz: 1 }], bidRatioPct: 72 },
      market: { name: 'BTC', markPx: 95000 }
    });
    expect(withExplicitRatio.bidSummary).toBe('B 72%');
    expect(withExplicitRatio.askSummary).toBe('28% S');
  });

  it('formats funding countdown, order meta, and chrome views with known outputs', () => {
    const funding = buildPerpFundingCountdownView({
      market: { fundingRate: 0.0000125 },
      now: Date.UTC(2026, 0, 1, 10, 45, 30),
      intervalMs: 3_600_000
    });
    expect(funding.text).toBe('0.0013% / 14:30');

    const meta = buildPerpOrderMetaView({
      evalRes: { notional: 1000, sizeNum: 0.01, sizeStr: '0.0100', estLiqPx: 54600, estFeeUsd: 0.45, feeRate: 0.00045, isLimitLike: false },
      perp: { inputUnit: 'usdc', selectedCoin: 'BTC' },
      market: { name: 'BTC' }
    });
    expect(meta.notional).toBe('$1000.00 USDC');
    expect(meta.size).toBe('0.0100 BTC');
    expect(meta.liq).toBe('$54,600');
    expect(meta.fee).toBe('$0.4500 (Taker 0.045%)');

    const chrome = buildPerpTradeChromeView({
      perp: { selectedCoin: 'BTC', subView: 'trade', leverage: 10, markets: [{ name: 'BTC', markPx: 60000, dayNtlVlm: 2_500_000, openInterest: 100 }] },
      account: { accountValue: 1200, availableMargin: 800, spotUsdc: 5, positions: [{ coin: 'BTC', szi: '0.1', unrealizedPnl: 25 }] }
    });
    expect(chrome.texts['perp-equity-val']).toBe('$1200.00');
    expect(chrome.texts['perp-upnl-val']).toBe('+$25.00');
    expect(chrome.hideSpotBanner).toBe(false);
    expect(chrome.isTradeView).toBe(true);

    const surface = buildPerpTradingSurfaceView({
      perp: { selectedCoin: 'BTC', subView: 'trade', orderType: 'market', marginMode: 'isolated', leverage: 10 },
      market: { name: 'BTC', markPx: 60000 },
      maxLev: 50,
      onlyIso: true,
      tr: (_zh, en) => en
    });
    expect(surface.disabled).toContainEqual(['perp-mode-cross', true]);
    expect(surface.disabled).toContainEqual(['perp-limit-price-input', true]);
    expect(surface.inputs).toContainEqual(['perp-limit-price-input', '']);

    const ovChrome = buildPerpOverviewChromeView({ perp: { overviewCategory: 'favorites', overviewSortKey: 'px', overviewSortDir: 'asc', overviewSearch: 'BTC' }, favorites: ['BTC', 'ETH'], tr: (_zh, en) => en });
    expect(ovChrome.texts).toContainEqual(['perp-sort-ind-px', '↑']);
    expect(ovChrome.queries).toContainEqual(['#perp-overview-cats [data-cat="favorites"]', 'text', '⭐ Watchlist (2)']);

    const botChrome = buildPerpBottomChromeView({ perp: { actionBusyKey: 'batch' }, tab: 'positions', account: { positions: [{ coin: 'BTC' }], openOrders: [] }, tr: (_zh, en) => en });
    expect(botChrome.texts).toContainEqual(['btn-perp-batch-action', 'Closing...']);
    expect(botChrome.disabled).toEqual([['btn-perp-batch-action', true]]);

    const obChrome = buildPerpOrderbookChromeView({ market: { name: 'ETH' }, tr: (_zh, en) => en });
    expect(obChrome.sizeHeader).toBe('Size (ETH)');

    const ovRows = buildPerpOverviewRowsView({
      markets: [{ name: 'xyz:NVDA', dex: 'xyz', category: 'stocks', dayNtlVlm: 5000000, markPx: 140 }],
      query: ' nvda ',
      category: 'all',
      tr: (_zh, en) => en
    });
    expect(ovRows.query).toBe('NVDA');
    expect(ovRows.rows[0].pair).toBe('NVDA-USDC');
    expect(ovRows.rows[0].dexTag).toBe('XYZ');

    const fills = buildPerpFillItemsView({ fills: [{ coin: 'BTC', px: '95000', sz: '0.1', fee: null, time: 1700000000000 }] });
    expect(fills[0].pair).toBe('BTC-USDC');
    expect('fee' in fills[0]).toBe(false);

    const ticketMeta = buildPerpTicketMetaView({ evalRes: { notional: 100 }, perp: { selectedCoin: 'BTC' }, tr: (_zh, en) => en });
    expect(ticketMeta.texts[0]).toEqual(['perp-meta-notional', '$100.00 USDC']);

    const fb = buildPerpTicketFallbackView({ evalRes: { disabled: true, text: 'Enter amount' }, perp: { leverage: 8, submitting: false }, errText: 'Bad TP', tr: (_zh, en) => en });
    expect(fb.hidden).toEqual([['perp-error-banner', false]]);
    expect(fb.texts).toContainEqual(['btn-perp-submit-long', 'Buy Long 8x']);
  });
});
