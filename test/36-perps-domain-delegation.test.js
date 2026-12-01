'use strict';

/**
 * C4-PERPS 接线测试：旧分片（160/162）必须优先调用 Domain 纯函数（这里注入带 spy 的 Domain 门面），
 * 并在 Domain 符号缺失时 fail-closed + console.warn 留痕——绝不静默放行下单。
 */

const { test, assert, uiController, state } = require('./helpers.js');
const perpsDomain = require('../src/domain/perps/index.mjs');

const MARKET = { name: 'BTC', markPx: 60000, szDecimals: 5, maxLeverage: 50 };
const ACCOUNT = { availableMargin: 500, makerFeeRate: 0.00015, takerFeeRate: 0.00045 };

function withBridge(perps, fn) {
  const prevExec = globalThis.NearCAExecution;
  const prevFw = globalThis.NearCAFramework;
  const warnings = [];
  const prevWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    if (prevFw && prevFw.computePerpOrderQuote) delete prevFw.computePerpOrderQuote;
    globalThis.NearCAExecution = Object.assign({}, prevExec, { perps });
    return fn(warnings);
  } finally {
    globalThis.NearCAExecution = prevExec;
    if (prevFw) globalThis.NearCAFramework = prevFw;
    console.warn = prevWarn;
  }
}

test('C4-PERPS: Domain 出口把纯函数发布到 NearCAExecution.perps（同一函数对象）', () => {
  const bridge = globalThis.NearCAExecution && globalThis.NearCAExecution.perps;
  assert.ok(bridge, 'NearCAExecution.perps must be published by src/domain/perps/index.mjs');
  assert.equal(typeof bridge.computePerpOrderQuote, 'function');
  assert.equal(typeof bridge.buildOrderbookView, 'function');
  assert.equal(typeof bridge.resolveNextFundingSettlement, 'function');
  assert.equal(bridge.computePerpOrderQuote, perpsDomain.computePerpOrderQuote, 'bridge exposes Domain functions, not copies');
});

test('C4-PERPS: evaluatePerpOrderState 把精度/费率传给 Domain 并透传结果', () => {
  const calls = [];
  withBridge({
    computePerpOrderQuote: (args) => { calls.push(['quote', args]); return perpsDomain.computePerpOrderQuote(args); },
    validatePerpOrder: (args) => { calls.push(['validate', args]); return perpsDomain.validatePerpOrder(args); },
    parsePerpCoinName: perpsDomain.parsePerpCoinName
  }, () => {
    const res = uiController.evaluatePerpOrderState({ market: MARKET, account: ACCOUNT, orderType: 'market', leverage: 10, marginInput: '100' });
    assert.equal(calls.length, 2, 'both Domain quote + validation must be called');
    assert.equal(calls[0][0], 'quote');
    assert.equal(calls[0][1].szDecimals, 5, 'size precision comes from the market, not a global');
    assert.equal(calls[0][1].takerFeeRate, 0.00045, 'taker fee comes from the account');
    assert.equal(calls[0][1].maxLeverage, 50);
    assert.equal(calls[1][1].minNotionalUsd, 10);
    assert.equal(res.disabled, false);
    assert.equal(res.notional, 1000);
    assert.ok(Math.abs(res.estFeeUsd - 0.45) < 1e-9, `expected $0.45 taker fee, got ${res.estFeeUsd}`);
    assert.ok(Math.abs(res.estLiqPx - 54600) < 1e-6, 'est liq price = 60000*(1-1/10+1/(2*50))');
    assert.ok(String(res.text).includes('BTC-USDC'));
  });
});

test('C4-PERPS: Domain 缺 validatePerpOrder 时 fail-closed 并一次性 console.warn', () => {
  withBridge({
    computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
    parsePerpCoinName: perpsDomain.parsePerpCoinName
  }, (warnings) => {
    const res = uiController.evaluatePerpOrderState({ market: MARKET, account: ACCOUNT, orderType: 'market', leverage: 10, marginInput: '100' });
    assert.equal(res.disabled, true, 'missing Domain validation must never enable the order button');
    assert.match(String(res.text), /加载中|loading/i);
    assert.ok(
      warnings.some((w) => w.includes('Domain validatePerpOrder unavailable')),
      `expected explicit fallback warning, got: ${warnings.join(' | ')}`
    );
    // 第二次调用不再重复刷日志
    const count = warnings.length;
    uiController.evaluatePerpOrderState({ market: MARKET, account: ACCOUNT, orderType: 'market', leverage: 10, marginInput: '100' });
    assert.equal(warnings.filter((w) => w.includes('Domain validatePerpOrder unavailable')).length, 1, 'warn only once per symbol');
    assert.ok(warnings.length >= count);
  });
});

test('C4-PERPS: 资金费率倒计时走 Domain 结算周期（8h 口径下文案带小时）', () => {
  const prevDoc = globalThis.document;
  const el = { id: 'perp-ob-funding-countdown', textContent: '' };
  const seen = [];
  try {
    globalThis.document = { getElementById: (id) => (id === 'perp-ob-funding-countdown' ? el : null), querySelector: () => null, querySelectorAll: () => [] };
    const prevMarkets = state.perp.markets;
    const prevCoin = state.perp.selectedCoin;
    state.perp.markets = [{ name: 'BTC', fundingRate: 0.00001234 }];
    state.perp.selectedCoin = 'BTC';
    withBridge({
      computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
      selectPerpMarket: perpsDomain.selectPerpMarket,
      formatFundingRate: (rate, digits) => perpsDomain.formatFundingRate(rate, digits),
      resolveNextFundingSettlement: (args) => {
        seen.push(args);
        return perpsDomain.resolveNextFundingSettlement({ ...args, intervalMs: 8 * 3_600_000 });
      }
    }, () => {
      uiController.updatePerpFundingCountdown();
    });
    state.perp.markets = prevMarkets;
    state.perp.selectedCoin = prevCoin;
  } finally {
    globalThis.document = prevDoc;
  }
  assert.equal(seen.length, 1, 'countdown must ask Domain for the settlement time');
  assert.ok(Number.isFinite(seen[0].now), 'DOM-free now timestamp is injected');
  // 倒计时格式是「约定式」的：不足 1 小时 mm:ss，超过 1 小时 H:mm:ss（见 domain/perps/funding.mjs 注释）。
  // 原断言无条件要求 H:mm:ss，导致每小时最后 1 小时内必红；这里改为两个分支都精确断言。
  assert.match(el.textContent, /^0\.0012% \/ (\d+:)?\d\d:\d\d$/, `unexpected countdown text: ${el.textContent}`);
  // 已知答案：格式化的两个分支都必须对（不再依赖运行时刻）
  assert.equal(perpsDomain.formatFundingCountdown(7 * 3_600_000 + 40 * 60_000 + 11_000), '7:40:11');
  assert.equal(perpsDomain.formatFundingCountdown(40 * 60_000 + 11_000), '40:11');
  assert.equal(perpsDomain.formatFundingCountdown(0), '00:00');
});
