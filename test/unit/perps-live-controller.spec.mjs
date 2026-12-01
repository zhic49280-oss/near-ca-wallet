import { describe, expect, it, vi } from 'vitest';
import { createPerpLiveController } from '../../src/domain/perps/live-controller.mjs';
import * as perpsDomain from '../../src/domain/perps/index.mjs';

function makeLiveHarness(overrides = {}) {
  let markPx = 95000;
  const st = {
    activeTab: 'perp',
    perp: {
      subView: 'trade',
      selectedCoin: 'BTC',
      chartInterval: '15m',
      showChart: true,
      inspectedCandleIdx: null,
      chartOffsetFromEnd: 0,
      marginInput: '100',
      limitPriceInput: '',
      tpInput: '',
      slInput: '',
      side: 'long',
      orderType: 'market',
      inputUnit: 'margin',
      leverage: 10,
      reduceOnly: false,
      candles: [],
      markets: [{ name: 'BTC', markPx: 95000 }],
      orderbook: null
    },
    getCachedPerpCandles: vi.fn(() => [{ t: 1000, o: 1, h: 2, l: 1, c: 2, v: 5 }]),
    putCachedPerpCandles: vi.fn(),
    emitStateTopic: vi.fn()
  };
  const sessionMock = {
    open: true,
    feed: { resubscribeCandles: vi.fn() },
    start: vi.fn(),
    stop: vi.fn(),
    isFeedOpen: () => sessionMock.open,
    getFeed: () => sessionMock.feed
  };
  const createSession = vi.fn(() => sessionMock);
  const notify = vi.fn();
  const renderOrderbook = vi.fn();
  const renderView = vi.fn();
  const renderBottom = vi.fn();
  const evaluateOrder = vi.fn();
  const refresh = vi.fn(async () => {});
  const stopChartMotion = vi.fn();
  const saveIntervalPrefs = vi.fn();

  const ctrl = createPerpLiveController({
    getState: () => st,
    getHyperliquid: () => ({ fetchHlOrderbook: vi.fn(async () => null) }),
    getInfra: () => ({ createPerpLiveSession: createSession, createPerpWsFeed: vi.fn() }),
    domainFn: (name) => perpsDomain[name],
    isActive: () => st.activeTab === 'perp' && st.perp.subView === 'trade',
    evmAddress: () => '0x1111111111111111111111111111111111111111',
    formatPx: (v) => Number(v).toFixed(1),
    notify,
    renderView,
    getMarket: () => ({ name: 'BTC', markPx }),
    refresh,
    renderBottom,
    evaluateOrder,
    stopChartMotion,
    saveIntervalPrefs,
    emit: (topic) => st.emitStateTopic(topic),
    renderOrderbook,
    wsUrl: 'wss://api.hyperliquid.xyz/ws',
    ...overrides
  });

  return {
    ctrl,
    st,
    sessionMock,
    createSession,
    notify,
    renderOrderbook,
    renderView,
    renderBottom,
    evaluateOrder,
    refresh,
    stopChartMotion,
    saveIntervalPrefs,
    setMarkPx: (v) => { markPx = v; }
  };
}

describe('createPerpLiveController (Domain)', () => {
  it('start/stop manages Infra live session lifecycle and skips when inactive', () => {
    const h = makeLiveHarness();
    h.ctrl.start();
    expect(h.createSession).toHaveBeenCalledTimes(1);
    expect(h.sessionMock.start).toHaveBeenCalledTimes(1);

    h.ctrl.stop();
    expect(h.sessionMock.stop).toHaveBeenCalledTimes(1);

    h.st.activeTab = 'wallet';
    h.ctrl.start();
    expect(h.createSession).toHaveBeenCalledTimes(1);
  });

  it('scheduleMidsRender updates Preact + orderbook mid on price change and throttles duplicate ticks', () => {
    const h = makeLiveHarness();
    h.ctrl.scheduleMidsRender();
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.renderOrderbook).toHaveBeenCalledTimes(1);
    expect(h.evaluateOrder).toHaveBeenCalledWith(false);

    // Within 150ms throttle window, subsequent call schedules timer rather than flushing synchronously
    h.setMarkPx(95100);
    h.ctrl.scheduleMidsRender();
    expect(h.notify).toHaveBeenCalledTimes(1);
    h.ctrl.stop();
  });

  it('setChartInterval validates interval, resets inspection, reloads cache, and resubscribes WS', () => {
    const h = makeLiveHarness();
    h.ctrl.start();
    h.st.perp.inspectedCandleIdx = 3;
    h.st.perp.chartOffsetFromEnd = 10;

    h.ctrl.setChartInterval('1h');
    expect(h.st.perp.chartInterval).toBe('1h');
    expect(h.st.perp.inspectedCandleIdx).toBeNull();
    expect(h.st.perp.chartOffsetFromEnd).toBe(0);
    expect(h.stopChartMotion).toHaveBeenCalledTimes(1);
    expect(h.saveIntervalPrefs).toHaveBeenCalledTimes(1);
    expect(h.sessionMock.feed.resubscribeCandles).toHaveBeenCalledWith({ coin: 'BTC', interval: '1h' });
    expect(h.st.emitStateTopic).toHaveBeenCalledWith('perp');
    expect(h.renderView).toHaveBeenCalledTimes(1);

    h.ctrl.setChartInterval('invalid_iv');
    expect(h.st.perp.chartInterval).toBe('15m');
    h.ctrl.stop();
  });

  it('handleEvent stops feed when leaving perp trade view and routes orderbook/candles', () => {
    const h = makeLiveHarness();
    h.ctrl.start();

    h.ctrl.handleEvent({ type: 'orderbook', book: { bids: [{ px: 95000, sz: 1 }], asks: [] } }, '0x1111111111111111111111111111111111111111');
    expect(h.renderOrderbook).toHaveBeenCalledTimes(1);

    h.ctrl.handleEvent({ type: 'candles', bars: [{ t: 2000, o: 2, h: 3, l: 2, c: 3, v: 4 }] }, '0x1111111111111111111111111111111111111111');
    expect(h.st.putCachedPerpCandles).toHaveBeenCalledTimes(1);

    h.st.perp.subView = 'overview';
    h.ctrl.handleEvent({ type: 'markPrice', px: 95200 }, '0x1111111111111111111111111111111111111111');
    expect(h.sessionMock.stop).toHaveBeenCalledTimes(1);
  });
});
