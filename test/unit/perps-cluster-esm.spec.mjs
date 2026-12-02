// perps 盘口 / 交易 / 资金三模块下沉 store 后的真实行为测试。
// 覆盖：Domain 已知答案（0.5 tick 累计）、盘口兜底 DOM 落笔、强制刷新编排、
// 切币进入交易页、资金 sheet 视图透传、Max 取整、Domain 缺失时 fail-closed、零 DOM 倒计时兜底。
import { afterEach, describe, expect, it } from 'vitest';
import * as perpsDomain from '../../src/domain/perps/index.mjs';
import { groupOrderbookLevels } from '../../src/domain/perps/orderbook.mjs';
import { isRealDomNode } from '../../src/app/components/realDom.js';
import { createPerpsOrderbookFeature } from '../../src/app/store/perps-orderbook.mjs';
import { createPerpsTradeFeature } from '../../src/app/store/perps-trade.mjs';
import { createPerpsFundingFeature } from '../../src/app/store/perps-funding.mjs';

const TR = (zh) => zh;
const wallet = { id: 'w_perp_store', nearNamedAccount: 'alice.near' };

function el(extra = {}) {
  return Object.assign({
    textContent: '',
    innerHTML: '',
    value: '',
    dataset: {},
    style: {},
    attributes: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); },
      toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); }
    },
    setAttribute(k, v) { this.attributes[k] = v; }
  }, extra);
}

afterEach(() => {
  delete globalThis.__NEARCA_PERP_FUNDING_PANEL__;
});

describe('perps store · 盘口聚合与兜底 DOM', () => {
  it('0.5 tick 合并后的买盘累计量为已知答案 [3,6]，兜底 innerHTML 按合并档位落笔', () => {
    const bids = [{ px: '100.4', sz: '1' }, { px: '100.2', sz: '2' }, { px: '99.9', sz: '3' }];
    const grouped = groupOrderbookLevels({ levels: bids, tickSize: 0.5, side: 'bid' });
    expect(grouped.map((r) => r.px)).toEqual([100, 99.5]);
    expect(grouped.map((r) => r.cumSz)).toEqual([3, 6]);

    const els = { 'perp-ob-bids': el(), 'perp-ob-asks': el(), 'perp-ob-bid-sz-hdr': el() };
    const state = { perp: { selectedCoin: 'BTC', orderbook: { bids: grouped, asks: [] } } };
    const feature = createPerpsOrderbookFeature({
      $: (id) => els[id] || null, getState: () => state, t: TR,
      getSelectedPerpMarket: () => ({ name: 'BTC', szDecimals: 2 }), formatPerpPx: (v) => String(v)
    });
    feature.renderPerpOrderbook();

    expect(els['perp-ob-bids'].innerHTML).toContain('data-px="100"');
    expect(els['perp-ob-bids'].innerHTML).toContain('data-px="99.5"');
    expect(els['perp-ob-bids'].innerHTML).not.toContain('>--<');
    // 空卖盘不补 0 档：Domain 约定渲染单行 --。
    expect(els['perp-ob-asks'].innerHTML).toContain('--');
    expect(els['perp-ob-bid-sz-hdr'].textContent).toBe('数量 (BTC)');
  });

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
    const feature = createPerpsOrderbookFeature({
      getState: () => state, t: TR, showToast: (msg) => { toasted = msg; },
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
    });
    await feature.refreshPerpDataAsync(true);
    expect(state.perp.markets.map((m) => m.name)).toEqual(['BTC', 'ETH']);
    expect(state.perp.account).toEqual({ accountValue: 42 });
    expect(state.perp.lastMarketSyncTs).toBeGreaterThan(0);
    expect(saved[0].accountAddr).toBe('0xabc');
    expect(saved[0].account).toEqual({ accountValue: 42 });
    expect(peerCalls).toContain('refreshPerpOrderbookAndCandlesAsync');
    expect(toasted).toBe('合约数据已刷新');
  });

  it('无真实 DOM 时资金费率倒计时走文本兜底（Preact 挂载不可用）', () => {
    const countdownEl = el();
    expect(isRealDomNode(countdownEl)).toBe(false);
    const feature = createPerpsOrderbookFeature({
      $: (id) => (id === 'perp-ob-funding-countdown' ? countdownEl : null),
      getState: () => ({ perp: {} }),
      t: TR,
      getSelectedPerpMarket: () => ({ name: 'BTC', fundingRate: 0.00001234 })
    });
    feature.updatePerpFundingCountdown();
    expect(countdownEl.textContent).toMatch(/^0\.0012% \/ (\d+:)?\d\d:\d\d$/);
  });
});

describe('perps store · 交易页接线', () => {
  it('切币进入交易页：写 state、清盘口、按缓存载入 K 线并回调渲染/滚动/实时流', () => {
    const calls = [];
    const state = {
      perp: { subView: 'overview', selectedCoin: 'BTC', orderbook: { bids: [] }, account: { positions: [] }, chartInterval: '15m', markets: [] },
      getCachedPerpCandles: () => [{ t: 1 }],
      loadCachedPerpSnapshot: () => calls.push('snapshot')
    };
    const feature = createPerpsTradeFeature({
      getState: () => state, t: TR,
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
    });
    feature.selectPerpMarket('ETH');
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

describe('perps store · 资金 sheet 与 Domain 同源', () => {
  it('hidden 7 键逐项等于 resolvePerpFundingSheetView，标题按语种成对下发', () => {
    const applied = [];
    globalThis.__NEARCA_PERP_FUNDING_PANEL__ = { apply: (v) => applied.push(v) };
    const state = {
      perp: { fundingMode: 'deposit', fundingTab: 'oneclick', fundingOriginAssetId: '', account: { spotUsdc: 0 }, fundingQuote: null },
      getActiveWallet: () => wallet
    };
    const feature = createPerpsFundingFeature({
      $: () => null, getState: () => state, t: TR, formatBal: (v) => String(v),
      getHyperliquid: () => ({ HL_ARB_USDC_ADDRESS: '0xarb', isDirectOneClickOriginForHl: () => true }),
      getContracts: () => ({ resolveWalletEvmSender: () => '0xwallet' }),
      getSendSourceEntriesForWallet: () => [{ key: 'arb', balance: 25, blockchain: 'arb', contractAddress: '0xusdc', symbol: 'USDC' }]
    });
    feature.renderPerpFundingSheet();
    const view = applied.find((v) => v && v.hidden);
    const expected = perpsDomain.resolvePerpFundingSheetView({ mode: 'deposit', tab: 'oneclick', entriesCount: 1, spotUsd: 0 });
    expect(Object.keys(view.hidden)).toEqual([
      'modeDeposit', 'modeWithdraw', 'oneclickPanel', 'arbitrumPanel', 'oneclickEmpty', 'oneclickForm', 'spotBanner'
    ]);
    expect(view.hidden).toEqual(expected.hidden);
    expect(view.title).toEqual({ zh: '合约充值', en: 'Deposit Funds' });
    expect(view.tab).toBe('oneclick');
    expect(state.perp.fundingOriginAssetId).toBe('arb');
  });

  it('提现 Max 走 Domain 向下取整（50.129 → 50.12，0 时清空而不是写 0.00）', () => {
    const input = el({ value: 'keep' });
    const state = { perp: { account: { withdrawable: 50.129 } } };
    const feature = createPerpsFundingFeature({
      $: (id) => (id === 'perp-withdraw-amount' ? input : null), getState: () => state, t: TR
    });
    feature.setPerpWithdrawMax();
    expect(input.value).toBe('50.12');

    state.perp.account = { withdrawable: 0 };
    input.value = 'keep';
    feature.setPerpWithdrawMax();
    expect(input.value).toBe('');
  });

  it('Domain 缺符号时 fail-closed：提现判定禁用且不返回假数据', () => {
    const feature = createPerpsFundingFeature({
      getState: () => ({ perp: { account: { withdrawable: 100 } } }),
      t: TR,
      resolveDomainFn: () => null
    });
    const res = feature.evaluatePerpWithdrawState({ amount: 5, withdrawable: 100 });
    expect(res.disabled).toBe(true);
    expect(res.code).toBe('unavailable');
    expect(res.netReceive).toBeNull();
  });
});
