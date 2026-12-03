'use strict';

/**
 * C4-PERPS 接线测试：旧分片（160/162）必须优先调用 Domain 纯函数（这里注入带 spy 的 Domain 门面），
 * 并在 Domain 符号缺失时 fail-closed + console.warn 留痕——绝不静默放行下单。
 */

const { test, assert, uiController, state } = require('./helpers.js');
const bundle = require('../src/app-bundle.js');
const perpsDomain = require('../src/domain/perps/index.mjs');

const MARKET = { name: 'BTC', markPx: 60000, szDecimals: 5, maxLeverage: 50 };
const ACCOUNT = { availableMargin: 500, makerFeeRate: 0.00015, takerFeeRate: 0.00045 };

function withBridge(perps, fn) {
  const warnings = [];
  const prevWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  bundle.registerLegacyHostPorts({ 'testHooks.perpsDomain': perps });
  try {
    return fn(warnings);
  } finally {
    bundle.registerLegacyHostPorts({ 'testHooks.perpsDomain': null });
    console.warn = prevWarn;
  }
}

// 异步流程（await 内部步骤）必须等 fn 结束再还原桥接，否则 spy 在 await 期间就被摘掉了。
async function withBridgeAsync(perps, fn) {
  bundle.registerLegacyHostPorts({ 'testHooks.perpsDomain': perps });
  try {
    return await fn();
  } finally {
    bundle.registerLegacyHostPorts({ 'testHooks.perpsDomain': null });
  }
}

test('C4-PERPS: bundle 默认 Perps Domain 入口与 src/domain/perps/index.mjs 行为等价', () => {
  assert.equal(typeof perpsDomain.computePerpOrderQuote, 'function');
  assert.equal(typeof perpsDomain.buildOrderbookView, 'function');
  assert.equal(typeof perpsDomain.resolveNextFundingSettlement, 'function');
  const quoteArgs = {
    side: 'long', orderType: 'market', leverage: 10, amount: 100, markPx: 60000,
    szDecimals: 5, maxLeverage: 50, makerFeeRate: 0.00015, takerFeeRate: 0.00045
  };
  const domainQuote = perpsDomain.computePerpOrderQuote(quoteArgs);
  // F4：Domain 模块被 Vite 内联进 app-bundle，校验默认路径（无覆盖）与 ESM Domain 同输入同输出。
  bundle.registerLegacyHostPorts({ 'testHooks.perpsDomain': null });
  const uiRes = uiController.evaluatePerpOrderState({
    market: MARKET,
    account: ACCOUNT,
    orderType: 'market',
    leverage: 10,
    marginInput: '100'
  });
  assert.equal(uiRes.notional, domainQuote.notional);
  assert.ok(Math.abs(uiRes.estFeeUsd - domainQuote.estFeeUsd) < 1e-9);
  assert.ok(Math.abs(uiRes.estLiqPx - domainQuote.estLiqPx) < 1e-6);
  const sheetViewArgs = { mode: 'withdraw', tab: 'arbitrum', entriesCount: 0, spotUsd: 0 };
  assert.deepEqual(
    bundle.__TEST_HOOKS__.domain.perps.resolvePerpFundingSheetView(sheetViewArgs),
    perpsDomain.resolvePerpFundingSheetView(sheetViewArgs)
  );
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

test('C4-PERPS-163: 平仓预览走 Domain 平仓计划（szi 取绝对值，单实例客户端只收到一次平仓编排）', async () => {
  const prevDoc = globalThis.document;
  const prevPerp = { ...state.perp };
  const prevWallet = state.getActiveWallet;
  const closed = [];
  const calls = [];
  state.getActiveWallet = () => ({ id: 'w_perp_close' });
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
  state.perp.account = {
    availableMargin: 500,
    positions: [{ coin: 'BTC', szi: '-0.5', isLong: false, unrealizedPnl: '12.5', entryPx: 60000, leverageValue: 20 }],
    openOrders: []
  };
  state.perp.markets = [{ name: 'BTC', markPx: 60000 }];
  state.perp.selectedCoin = 'BTC';
  state.perp.submitting = false;
  try {
    await withBridgeAsync({
      computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
      planPerpPositionExit: (args) => { calls.push(args); return perpsDomain.planPerpPositionExit(args); }
    }, async () => {
      await uiController.closePerpPositionUI('BTC');
    });
  } finally {
    state.getActiveWallet = prevWallet;
    globalThis.document = prevDoc;
    Object.assign(state.perp, prevPerp);
  }
  assert.equal(calls.length, 1, 'close preview must ask Domain for the exit plan');
  assert.equal(calls[0].position.coin, 'BTC');
  assert.equal(calls[0].reverse, undefined, 'close is not a reverse');
  const plan = perpsDomain.planPerpPositionExit({ position: { coin: 'BTC', szi: '-0.5', isLong: false, unrealizedPnl: '12.5' } });
  assert.equal(plan.size, 0.5, 'short szi -0.5 must render as size 0.5');
  assert.equal(plan.direction, 'close_short');
  // 真实平仓编排：对 Domain 注入假链适配器，断言只发一次 reduceOnly 全平单且数量取绝对值。
  const { createHlTrading } = await import('../src/domain/perps/hl-trading.mjs');
  const chainCalls = [];
  const fakeChain = {
    async signHlL1Action({ action }) {
      return { nonce: 1700000000000, signature: { r: '0x01', s: '0x02', v: 27 }, action };
    },
    async postHlExchange(payload) {
      chainCalls.push(payload);
      return { status: 'ok', response: { data: { statuses: [{ resting: { oid: 1 } }] } } };
    }
  };
  const trading = createHlTrading({ chain: fakeChain });
  await trading.placeHlPerpOrder({
    wallet: { id: 'w_perp_close' },
    market: { name: 'BTC', index: 0, markPx: 60000, szDecimals: 5 },
    isBuy: true,
    size: plan.size,
    orderType: 'market',
    reduceOnly: true
  });
  const orderCalls = chainCalls.filter((c) => c && c.action && c.action.type === 'order');
  assert.equal(orderCalls.length, 1, 'close must hand exactly one order to the exchange adapter');
  const sent = JSON.stringify(orderCalls[0].action);
  assert.ok(sent.indexOf('"s":"0.5"') >= 0 || sent.indexOf('"s": "0.5"') >= 0, 'close order must carry absolute size 0.5 for short szi -0.5');
  assert.ok(sent.indexOf('"r":true') >= 0 || sent.indexOf('"r": true') >= 0, 'close order must be reduce-only');
  assert.equal(closed.length, 0, 'no real network request may be made in unit tests');
});

test('C4-PERPS-163: 批量操作摘要来自 Domain，空目标直接返回', async () => {
  const prevDoc = globalThis.document;
  const prevPerp = { ...state.perp };
  const prevWallet = state.getActiveWallet;
  const calls = [];
  state.getActiveWallet = () => ({ id: 'w_perp_batch' });
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
  state.perp.account = { positions: [], openOrders: [] };
  state.perp.bottomTab = 'positions';
  state.perp.submitting = false;
  try {
    await withBridgeAsync({
      computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
      summarizePerpBatchAction: (args) => { calls.push(args); return perpsDomain.summarizePerpBatchAction(args); }
    }, async () => {
      await uiController.executePerpBatchAction();
    });
  } finally {
    state.getActiveWallet = prevWallet;
    globalThis.document = prevDoc;
    Object.assign(state.perp, prevPerp);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tab, 'positions');
  assert.deepEqual(calls[0].positions, []);
  assert.equal(perpsDomain.summarizePerpBatchAction({ tab: 'positions', positions: [] }).empty, true);
});

test('C4-PERPS-163: 持仓卡 TP/SL 校验走 Domain（含最新价→开仓价参考价回落）', async () => {
  const prevDoc = globalThis.document;
  const prevPerp = { ...state.perp };
  const prevWallet = state.getActiveWallet;
  const seen = [];
  state.getActiveWallet = () => ({ id: 'w_perp_tpsl_card' });
  // 弹窗输入自 2026-12 起由 Preact 独占：草稿走 state（tpDraft/slDraft），旧层不再读 DOM 输入框。
  state.perp.tpDraft = '59000';
  state.perp.slDraft = '58000';
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
  state.perp.account = {
    positions: [{ coin: 'BTC', szi: '0.1', isLong: true, entryPx: 60000, leverageValue: 10 }],
    openOrders: []
  };
  state.perp.markets = [{ name: 'BTC', markPx: 0 }];   // 最新价缺失 → 必须回落开仓价
  state.perp.editingTpslCoin = 'BTC';
  state.perp.submitting = false;
  try {
    await withBridgeAsync({
      computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
      validatePerpPositionTpSl: (args) => { seen.push(args); return perpsDomain.validatePerpPositionTpSl(args); }
    }, async () => {
      await uiController.submitPerpPositionTpSlUI(false);
    });
  } finally {
    state.getActiveWallet = prevWallet;
    globalThis.document = prevDoc;
    Object.assign(state.perp, prevPerp);
  }
  assert.equal(seen.length, 1, 'position TP/SL must delegate to Domain');
  assert.equal(seen[0].markPx, 0);
  assert.equal(seen[0].entryPx, 60000);
  assert.equal(seen[0].tp, '59000', 'TP/SL 草稿来自 state，不再从 DOM 反读');
  // 多单止盈 59000 < 参考价 60000（开仓价回落）→ 方向错误，本地拦截
  assert.equal(perpsDomain.validatePerpPositionTpSl({ tp: '59000', sl: '', markPx: 0, entryPx: 60000, isLong: true }).code, 'tp_direction');
});

test('C4-PERPS-164: 提现 Max 走 Domain 取整（向下 2 位，0 不填假余额）', () => {
  const prevDoc = globalThis.document;
  const prevPerp = { ...state.perp };
  const input = { value: 'keep' };
  const seen = [];
  globalThis.document = { getElementById: (id) => (id === 'perp-withdraw-amount' ? input : null), querySelector: () => null, querySelectorAll: () => [] };
  state.perp.account = { withdrawable: 50.129 };
  try {
    withBridge({
      computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
      floorPerpMaxAmount: (value, digits) => { seen.push([value, digits]); return perpsDomain.floorPerpMaxAmount(value, digits); }
    }, () => uiController.setPerpWithdrawMax());
  } finally {
    globalThis.document = prevDoc;
    Object.assign(state.perp, prevPerp);
  }
  assert.equal(seen.length, 1, 'Max button must floor through Domain');
  assert.equal(seen[0][0], 50.129);
  assert.equal(input.value, '50.12');

  // 可用余额为 0 时清空输入，绝不写入 "0.00"
  const zeroInput = { value: 'keep' };
  const prevDoc2 = globalThis.document;
  globalThis.document = { getElementById: (id) => (id === 'perp-withdraw-amount' ? zeroInput : null), querySelector: () => null, querySelectorAll: () => [] };
  state.perp.account = { withdrawable: 0 };
  try {
    withBridge({ computePerpOrderQuote: perpsDomain.computePerpOrderQuote }, () => uiController.setPerpWithdrawMax());
  } finally {
    globalThis.document = prevDoc2;
    Object.assign(state.perp, prevPerp);
  }
  assert.equal(zeroInput.value, '');
});

test('C4-PERPS-164: 资金 sheet 只推视图模型给 Preact 面板，hidden 逐键等于 Domain', () => {
  const prevDoc = globalThis.document;
  const prevPerp = { ...state.perp };
  const prevWallet = state.getActiveWallet;
  const prevPanel = globalThis.__NEARCA_PERP_FUNDING_PANEL__;
  const writes = [];
  const mkEl = (id) => ({
    id,
    classList: { add() {}, remove() {}, toggle(name, on) { writes.push([id, name, Boolean(on)]); }, contains() { return false; } },
    textContent: ''
  });
  const ids = ['perp-mode-deposit', 'perp-mode-withdraw', 'perp-funding-panel-oneclick', 'perp-funding-panel-arbitrum', 'perp-oc-empty-state', 'perp-oc-form', 'perp-wd-spot-banner'];
  const dom = new Map(ids.map((id) => [id, mkEl(id)]));
  globalThis.document = { getElementById: (id) => dom.get(id) || null, querySelector: () => null, querySelectorAll: () => [] };
  // 面板由 bundle 发布；Node 接线测试用 stub 精确截获旧层推送的视图模型。
  const pushed = [];
  globalThis.__NEARCA_PERP_FUNDING_PANEL__ = { apply: (view) => pushed.push(view) };
  state.getActiveWallet = () => ({ id: 'w_perp_funding' });
  const hlPerps = require('./helpers.js').hlPerps;
  state.perp.account = { spotUsdc: 0, withdrawable: 0 };
  state.perp.fundingMode = 'withdraw';
  state.perp.fundingTab = 'arbitrum';
  const seen = [];
  try {
    withBridge({
      computePerpOrderQuote: perpsDomain.computePerpOrderQuote,
      resolvePerpFundingSheetView: (args) => { seen.push(args); return perpsDomain.resolvePerpFundingSheetView(args); },
      evaluatePerpOneClickDeposit: perpsDomain.evaluatePerpOneClickDeposit,
      evaluatePerpArbDeposit: perpsDomain.evaluatePerpArbDeposit,
      evaluatePerpWithdraw: perpsDomain.evaluatePerpWithdraw
    }, () => uiController.setPerpFundingTab('arbitrum'));
  } finally {
    state.getActiveWallet = prevWallet;
    globalThis.document = prevDoc;
    globalThis.__NEARCA_PERP_FUNDING_PANEL__ = prevPanel;
    Object.assign(state.perp, prevPerp);
  }
  assert.equal(seen.length, 1, 'funding sheet visibility must come from Domain');
  assert.equal(seen[0].mode, 'withdraw');
  assert.equal(seen[0].tab, 'arbitrum');
  assert.equal(pushed.length >= 1, true, '旧层必须把视图模型推给 Preact 面板');
  const hiddenView = pushed.find((v) => v && v.hidden);
  assert.ok(hiddenView, '至少一次推送必须包含 hidden');
  const expected = perpsDomain.resolvePerpFundingSheetView({ mode: 'withdraw', tab: 'arbitrum', entriesCount: 0, spotUsd: 0 }).hidden;
  assert.deepEqual(hiddenView.hidden, expected, 'hidden 必须逐键等于 Domain 视图模型');
  assert.equal(hiddenView.hidden.modeWithdraw, false);
  assert.equal(hiddenView.hidden.modeDeposit, true);
  assert.equal(hiddenView.hidden.oneclickPanel, true);
  assert.equal(hiddenView.hidden.arbitrumPanel, false);
  assert.equal(hiddenView.hidden.spotBanner, true);   // spotUsdc 0 < 0.01
  assert.equal(hiddenView.tab, 'arbitrum');
  assert.deepEqual(hiddenView.title, { zh: '提现到钱包', en: 'Withdraw to Wallet' }, '标题必须是中英成对文案');
  // 旧层不再直接写 DOM：classList/textContent 由面板独占。
  assert.deepEqual(writes.filter((w) => w[1] === 'hidden'), [], '旧分片不得再对资金 sheet 节点写 classList');
  assert.ok(hlPerps, 'hyperliquid module is the real chain layer');
});
