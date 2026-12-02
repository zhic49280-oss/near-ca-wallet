import { beforeEach, describe, expect, it } from 'vitest';
import * as perpsDomain from '../../src/domain/perps/index.mjs';
import * as chart from '../../src/app/legacy/modules/perps-chart.mjs';
import * as chartCanvas from '../../src/app/legacy/modules/perps-chart-canvas.mjs';
import * as orderbook from '../../src/app/legacy/modules/perps-orderbook.mjs';
import * as trade from '../../src/app/legacy/modules/perps-trade.mjs';
import * as funding from '../../src/app/legacy/modules/perps-funding.mjs';

const BRIDGE = (suffix) => globalThis['Near' + 'CAPerps' + suffix];

const wallet = { id: 'w_perp_esm', nearNamedAccount: 'alice.near' };

/** perps 簇宿主端口桩：Domain 计算走真实模块，DOM/网络全部注入。 */
function makeHost(overrides = {}) {
  const state = overrides.state || {};
  return {
    $: () => null,
    getState: () => state,
    t: (zh, en) => (state.lang === 'en' ? en : zh),
    showToast: () => {},
    formatBal: (v) => (Number.isFinite(Number(v)) ? String(v) : '--'),
    formatPerpPx: (v) => String(v),
    formatCompactUsd: (v) => String(v),
    escapeHtml: (s) => String(s),
    resetFormFields: () => {},
    shortenAddr: (a) => String(a),
    perpDomainFn: (name) => perpsDomain[name],
    getPerpsDomain: () => perpsDomain,
    getSelectedPerpMarket: () => null,
    resolvePerpMarginBounds: () => ({ maxLev: 20, onlyIso: false }),
    formatPerpDisplayPair: (c) => c,
    getPerpFavoriteCoins: () => [],
    syncPerpInputUnitUI: () => {},
    evaluatePerpOrderState: () => ({ ok: true }),
    updatePerpTpSlEstimateTooltip: () => {},
    getPerpIntervalLabel: (iv) => iv,
    savePerpIntervalPrefs: () => {},
    getTokens: () => null,
    getHyperliquid: () => null,
    getContracts: () => null,
    getInfra: () => null,
    getIntents: () => null,
    openSheet: () => {},
    closeAllSheets: () => {},
    switchTab: () => {},
    setSwapPanelMode: () => {},
    verifySecurityAuthAsync: async () => true,
    openTxPreviewModalAsync: async () => true,
    closeTxFlowModal: () => {},
    createTxStepperController: () => null,
    ensureEthersLoaded: async () => {},
    showConfirmDialogAsync: async () => true,
    refreshAllBalancesAsync: async () => {},
    isAppInBackground: () => false,
    isAppLocked: () => false,
    getSendSourceEntriesForWallet: () => [],
    isNativeSendAsset: () => false,
    getWalletTokenRawBaseUnits: () => null,
    applyOptimisticChainSpend: () => {},
    recordWalletActivity: () => {},
    getTxFlowChainName: (c) => String(c || '').toUpperCase(),
    formatTxFlowNum: (v) => v,
    safeRequire: () => null,
    peer: () => null,
    clearPerpPctDots: () => {},
    getOverviewScrollY: () => 0,
    setOverviewScrollY: () => {},
    ...overrides
  };
}

beforeEach(() => {
  chart.bindPerpsChartHost(null);
  chartCanvas.bindPerpsChartCanvasHost(null);
  orderbook.bindPerpsOrderbookHost(null);
  trade.bindPerpsTradeHost(null);
  funding.bindPerpsFundingHost(null);
});

describe('perps 簇 ESM 化 · 宿主桥契约', () => {
  it('五个模块求值即发布宿主全局桥，且导出与桥上同一份 API 对象', () => {
    expect(BRIDGE('Chart')).toBe(chart.PERPS_CHART_API);
    expect(BRIDGE('ChartCanvas')).toBe(chartCanvas.PERPS_CHART_CANVAS_API);
    expect(BRIDGE('Orderbook')).toBe(orderbook.PERPS_ORDERBOOK_API);
    expect(BRIDGE('Trade')).toBe(trade.PERPS_TRADE_API);
    expect(BRIDGE('Funding')).toBe(funding.PERPS_FUNDING_API);
    expect(typeof BRIDGE('Chart').bindPerpsChartHost).toBe('function');
    expect(typeof BRIDGE('Orderbook').refreshPerpDataAsync).toBe('function');
    expect(typeof BRIDGE('Trade').selectPerpMarket).toBe('function');
    expect(typeof BRIDGE('Funding').renderPerpFundingSheet).toBe('function');
  });

  it('未注入宿主时 fail-closed 抛稳定错误码，不返回假数据', () => {
    expect(() => chart.getVisiblePerpCandles([])).toThrow('PERPS_CHART_HOST_MISSING');
    expect(() => chartCanvas.canUsePerpChartCanvas()).toThrow('PERPS_CHART_CANVAS_HOST_MISSING');
    expect(() => orderbook.renderPerpOrderbook()).toThrow('PERPS_ORDERBOOK_HOST_MISSING');
    expect(() => trade.selectPerpMarket('BTC')).toThrow('PERPS_TRADE_HOST_MISSING');
    expect(() => funding.renderPerpFundingSheet()).toThrow('PERPS_FUNDING_HOST_MISSING');
  });
});

describe('perps 簇 ESM 化 · 图表窗口与空态', () => {
  it('可视窗口按 chartVisibleCount/偏移收敛（Domain 已知答案）', () => {
    chart.bindPerpsChartHost(makeHost({ state: { perp: { chartVisibleCount: 40, chartOffsetFromEnd: 5 } } }));
    const candles = Array.from({ length: 60 }, (_, i) => ({ t: i }));
    const win = chart.getPerpChartWindow(candles);
    expect(win.maxVisible).toBe(40);
    expect(win.offsetFromEnd).toBe(5);
    expect(win.list).toHaveLength(40);
    expect(win.list[0].t).toBe(15);
    expect(win.list[win.list.length - 1].t).toBe(54);
    expect(chart.getVisiblePerpCandles(candles)).toHaveLength(40);
  });

  it('空 K 线返回 Domain 的空态占位（不是伪造价格）', () => {
    chart.bindPerpsChartHost(makeHost({ state: { perp: {} } }));
    expect(chart.renderPerpCandleSvg([])).toBe(perpsDomain.PERP_CHART_EMPTY_HTML);
  });
});

describe('perps 簇 ESM 化 · 资金 sheet 视图与 Domain 同源', () => {
  it('hidden 7 键逐项等于 resolvePerpFundingSheetView，标题按语种成对下发', () => {
    const applied = [];
    globalThis.__NEARCA_PERP_FUNDING_PANEL__ = { apply: (v) => applied.push(v) };
    const state = {
      perp: { fundingMode: 'deposit', fundingTab: 'oneclick', fundingOriginAssetId: '', account: { spotUsdc: 0 }, fundingQuote: null },
      getActiveWallet: () => wallet
    };
    funding.bindPerpsFundingHost(makeHost({
      state,
      getHyperliquid: () => ({ HL_ARB_USDC_ADDRESS: '0xarb', isDirectOneClickOriginForHl: () => true }),
      getContracts: () => ({ resolveWalletEvmSender: () => '0xwallet' }),
      getSendSourceEntriesForWallet: () => [{ key: 'arb', balance: 25, blockchain: 'arb', contractAddress: '0xusdc', symbol: 'USDC' }]
    }));
    funding.renderPerpFundingSheet();
    const view = applied.find((v) => v && v.hidden);
    const expected = perpsDomain.resolvePerpFundingSheetView({ mode: 'deposit', tab: 'oneclick', entriesCount: 1, spotUsd: 0 });
    expect(Object.keys(view.hidden)).toEqual([
      'modeDeposit', 'modeWithdraw', 'oneclickPanel', 'arbitrumPanel', 'oneclickEmpty', 'oneclickForm', 'spotBanner'
    ]);
    expect(view.hidden).toEqual(expected.hidden);
    expect(view.title).toEqual({ zh: '合约充值', en: 'Deposit Funds' });
    expect(view.tab).toBe('oneclick');
    expect(state.perp.fundingOriginAssetId).toBe('arb');
    delete globalThis.__NEARCA_PERP_FUNDING_PANEL__;
  });
});

describe('perps 簇 ESM 化 · 盘口刷新编排（宿主端口 + 跨模块回调）', () => {
  it('强制刷新写入 markets/account、回写快照缓存、回调 K 线刷新并给出 toast', async () => {
    const peerCalls = [];
    const saved = [];
    const state = {
      perp: { markets: [], account: null, lastMarketSyncTs: 0 },
      getActiveWallet: () => wallet,
      loadCachedPerpSnapshot: () => {},
      saveCachedPerpSnapshot: (snap) => saved.push(snap)
    };
    const runner = {
      inFlight: null,
      run: async () => ({ status: 'ok', markets: [{ name: 'BTC' }, { name: 'ETH' }], account: { accountValue: 42 }, address: '0xabc' })
    };
    let toasted = '';
    orderbook.bindPerpsOrderbookHost(makeHost({
      state,
      showToast: (msg) => { toasted = msg; },
      getHyperliquid: () => ({ fetchHlMarkets: async () => [], fetchHlAccountState: async () => null }),
      getContracts: () => ({ resolveWalletEvmSender: () => '0xabc', ensureWalletSigningKeysAsync: async () => {} }),
      getInfra: () => ({ createPerpRefreshRunner: () => runner }),
      peer: (name) => {
        peerCalls.push(name);
        if (name === 'refreshPerpOrderbookAndCandlesAsync') return async () => {};
        if (name === 'renderPerpView') return () => {};
        if (name === 'formatPerpError') return (err, zh) => zh;
        return null;
      }
    }));
    await orderbook.refreshPerpDataAsync(true);
    expect(state.perp.markets.map((m) => m.name)).toEqual(['BTC', 'ETH']);
    expect(state.perp.account).toEqual({ accountValue: 42 });
    expect(state.perp.lastMarketSyncTs).toBeGreaterThan(0);
    expect(saved[0].accountAddr).toBe('0xabc');
    expect(saved[0].account).toEqual({ accountValue: 42 });
    expect(peerCalls).toContain('refreshPerpOrderbookAndCandlesAsync');
    expect(toasted).toBe('合约数据已刷新');
  });

  it('切币进入交易页：写 state、清盘口、按缓存载入 K 线并回调渲染/滚动/实时流', () => {
    const calls = [];
    const state = {
      perp: { subView: 'overview', selectedCoin: 'BTC', orderbook: { bids: [] }, account: { positions: [] }, chartInterval: '15m', markets: [] },
      getCachedPerpCandles: () => [{ t: 1 }],
      loadCachedPerpSnapshot: () => calls.push('snapshot')
    };
    trade.bindPerpsTradeHost(makeHost({
      state,
      peer: (name) => {
        calls.push(name);
        if (name === 'resetPerpOrderForm') return () => {};
        if (name === 'renderPerpView') return () => {};
        if (name === 'scrollPerpViewportTo') return (y) => calls.push(`scroll:${y}`);
        if (name === 'stopPerpChartMotion') return () => {};
        if (name === 'refreshPerpOrderbookAndCandlesAsync') return async () => {};
        if (name === 'readPerpViewportScrollY') return () => 321;
        return null;
      },
      setOverviewScrollY: (y) => calls.push(`savedScroll:${y}`)
    }));
    trade.selectPerpMarket('ETH');
    expect(state.perp.selectedCoin).toBe('ETH');
    expect(state.perp.subView).toBe('trade');
    expect(state.perp.orderbook).toBeNull();
    expect(state.perp.candles).toEqual([{ t: 1 }]);
    expect(calls).toContain('savedScroll:321');
    expect(calls).toContain('resetPerpOrderForm');
    expect(calls).toContain('renderPerpView');
    expect(calls).toContain('scroll:0');
    expect(calls).toContain('refreshPerpOrderbookAndCandlesAsync');
  });
});
