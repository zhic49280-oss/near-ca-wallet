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

  const tradeCode = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/163-perps-trade.part.js'), 'utf8');
  assert.ok(tradeCode.includes('function startPerpLiveFeed()'));
  assert.ok(tradeCode.includes('wss://api.hyperliquid.xyz/ws'));
  assert.ok(tradeCode.includes('_perpTradeActionBusy'));
  // TP/SL 参考价口径已下沉 Domain：直接断言真实函数结果，不再匹配源码字符串。
  const { resolvePerpTpSlRefPx } = require('../src/domain/perps/tpsl.mjs');
  assert.equal(resolvePerpTpSlRefPx({ isLimitLike: true, limitPrice: '59000', markPx: 60000 }), 59000, '限价单用用户限价作为 TP/SL 参考价');
  assert.equal(resolvePerpTpSlRefPx({ isLimitLike: false, limitPrice: '59000', markPx: 60000 }), 60000, '市价单用最新价作为 TP/SL 参考价');

  const chartCode = fs.readFileSync(path.join(ROOT_DIR, 'src/parts/ui-controller/161-perps-chart.part.js'), 'utf8');
  assert.ok(chartCode.includes('if (rafId) return;'), 'scheduleChartRedraw must throttle instead of redrawing synchronously when rafId is set');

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
