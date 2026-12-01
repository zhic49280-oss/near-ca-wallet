'use strict';

const {
  test,
  assert,
  fs,
  path,
  ROOT_DIR,
  hlPerps
} = require('./helpers.js');

test('Phase 4.1: formatHlPrice never returns 0 for ultra-low meme prices & handles >= 100k', () => {
  assert.equal(hlPerps.formatHlPrice(120000.6, 5), '120001');
  assert.equal(hlPerps.formatHlPrice(0.000000123456, 0), '0.000001');
  assert.notEqual(hlPerps.formatHlPrice(0.000000123456, 0), '0');
  assert.equal(hlPerps.formatHlPrice(0.000123456, 0), '0.000123');
});

test('Phase 4.2: computeEstimatedLiqPrice uses dynamic MMR from maxLeverage', () => {
  const liq100 = hlPerps.computeEstimatedLiqPrice({ markPx: 1000, leverage: 10, isLong: true, maxLeverage: 100 });
  const liq10 = hlPerps.computeEstimatedLiqPrice({ markPx: 1000, leverage: 10, isLong: true, maxLeverage: 10 });
  assert.ok(liq10 > liq100, 'Lower maxLeverage (higher MMR) must produce higher long liquidation price');
});

test('Phase 4.3: Perps WS live feed, reverse leverage passthrough, TP/SL validation, and chart rAF fix', async () => {
  const hlCode = fs.readFileSync(path.join(ROOT_DIR, 'src/hyperliquid-perps.js'), 'utf8');
  assert.ok(hlCode.includes('leverage: curLev'), 'reverseHlPositionMarket must pass actual position leverage instead of null');
  assert.ok(hlCode.includes('warn.oldCancelled = true'), 'updateHlPositionTpSl must flag when old triggers cancelled before new order failure');
  assert.ok(hlCode.includes('slippageBps = 250'), 'closeHlPositionMarket must use safer 250bps protective slippage');

  // 163 实时流与交易动作已下沉 Domain（live-controller.mjs / trade-actions.mjs）：直接校验真实行为，不再匹配分片源码字符串。
  const { createPerpLiveController, createPerpTradeActions } = require('../src/domain/perps/index.mjs');
  const startedSessions = [];
  const liveCtrl = createPerpLiveController({
    getState: () => ({ activeTab: 'perp', perp: { subView: 'trade', selectedCoin: 'BTC', chartInterval: '15m' } }),
    getHyperliquid: () => ({}),
    getInfra: () => ({
      createPerpLiveSession: (opts) => ({
        start: () => startedSessions.push(opts),
        stop: () => {},
        isFeedOpen: () => false
      })
    }),
    domainFn: (n) => require('../src/domain/perps/index.mjs')[n],
    isActive: () => true,
    evmAddress: () => '0xabc',
    formatPx: (v) => String(v),
    getMarket: () => ({ name: 'BTC', markPx: 60000 }),
    wsUrl: 'wss://api.hyperliquid.xyz/ws'
  });
  liveCtrl.start();
  assert.equal(startedSessions.length, 1);
  assert.equal(startedSessions[0].feedOptions.url, 'wss://api.hyperliquid.xyz/ws');

  let authBusy = false;
  const actions = createPerpTradeActions({
    getState: () => ({ perp: { submitting: false, account: { positions: [{ coin: 'BTC', szi: '0.1', isLong: true }] } }, getActiveWallet: () => ({ id: 'w1' }) }),
    flowFn: (n) => require('../src/domain/perps/index.mjs')[n],
    getMarket: () => ({ name: 'BTC', markPx: 60000 }),
    getHyperliquid: () => ({ closeHlPositionMarket: async () => ({ txHash: '0x1' }) }),
    t: (zh) => zh,
    verifyAuth: async () => { authBusy = actions.isPerpActionBusy(); return false; },
    domainFn: (n) => require('../src/domain/perps/index.mjs')[n]
  });
  await actions.closePerpPositionUI('BTC');
  assert.equal(authBusy, true, 'closePerpPositionUI must hold busy lock during auth');
  assert.equal(actions.isPerpActionBusy(), false, 'busy lock must release after completion');
  // TP/SL 参考价口径已下沉 Domain：直接断言真实函数结果，不再匹配源码字符串。
  const { resolvePerpTpSlRefPx } = require('../src/domain/perps/tpsl.mjs');
  assert.equal(resolvePerpTpSlRefPx({ isLimitLike: true, limitPrice: '59000', markPx: 60000 }), 59000, '限价单用用户限价作为 TP/SL 参考价');
  assert.equal(resolvePerpTpSlRefPx({ isLimitLike: false, limitPrice: '59000', markPx: 60000 }), 60000, '市价单用最新价作为 TP/SL 参考价');

  // scheduleChartRedraw 已下沉 Domain（createPerpChartController / chart-viewport.mjs）：验证快速连续平移在单帧内只排一次 rAF。
  const { createPerpChartController } = require('../src/domain/perps/index.mjs');
  const chartSt = { perp: { candles: Array.from({ length: 60 }, (_, i) => ({ t: 1700000000000 + i * 60000, o: 100, h: 102, l: 98, c: 101, v: 10 })), chartVisibleCount: 30, chartOffsetFromEnd: 0, inspectedCandleIdx: null } };
  const hostListeners = {};
  const rafQueue = [];
  let canvasDraws = 0;
  const mockHost = {
    dataset: {},
    style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 216 }),
    addEventListener: (ev, fn) => { hostListeners[ev] = fn; }
  };
  const chartCtrl = createPerpChartController({
    getState: () => chartSt,
    getHost: () => mockHost,
    canUseCanvas: () => true,
    drawCanvas: () => { canvasDraws += 1; return true; },
    getDocument: () => ({ addEventListener: () => {} }),
    getWindow: () => null,
    getResizeObserver: () => null,
    getRaf: () => (fn) => { rafQueue.push(fn); return rafQueue.length; },
    getCaf: () => () => {}
  });
  chartCtrl.bindGestures();
  hostListeners.touchstart({ touches: [{ identifier: 1, clientX: 200, clientY: 100 }] });
  hostListeners.touchmove({ touches: [{ identifier: 1, clientX: 180, clientY: 100 }], cancelable: true, preventDefault: () => {} });
  hostListeners.touchmove({ touches: [{ identifier: 1, clientX: 160, clientY: 100 }], cancelable: true, preventDefault: () => {} });
  assert.equal(rafQueue.length, 1, 'rapid pan moves in the same frame must throttle to a single pending rAF');
  assert.equal(canvasDraws, 0, 'redraw must wait for the scheduled rAF rather than drawing synchronously');
  rafQueue.shift()();
  assert.equal(canvasDraws, 1);

  const obCode = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/162-perps-orderbook.part.js'), 'utf8');
  assert.ok(obCode.includes('evaluatePerpOrderUI(false)'), 'renderPerpView must not reverse-sync DOM input into state');

  // 报价防抖/过期响应丢弃已下沉 Domain（createPerpQuoteScheduler），这里断言真实行为而非源码字符串：
  // 第二次输入必须取消第一次请求，过期的报价结果绝不能落 state。
  const { createPerpQuoteScheduler } = require('../src/domain/perps/funding-transfer.mjs');
  const pending = [];
  const results = [];
  const scheduler = createPerpQuoteScheduler({
    quote: async ({ amount }) => ({ status: 'quoted', quote: { amountOutFormatted: String(amount) } }),
    onResult: (res) => results.push(res.quote.amountOutFormatted),
    delayMs: 360,
    setTimer: (fn) => { pending.push(fn); return { unref() {} }; },
    clearTimer: () => {}
  });
  scheduler.schedule({ amount: '1' });
  scheduler.schedule({ amount: '2' });
  assert.equal(pending.length, 2, '每次输入都排一次防抖任务');
  await pending[0]();
  assert.deepEqual(results, [], '被取代的第一次请求不得回写结果');
  await pending[1]();
  assert.deepEqual(results, ['2'], '只有最后一次输入的结果生效');
});
