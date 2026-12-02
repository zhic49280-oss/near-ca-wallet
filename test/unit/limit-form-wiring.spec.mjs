// 真实接线测试：限价单旧分片（150/151）必须把「余额/授权预检、终态闸门、表单双清、价格方向提示」
// 交给 Domain（src/domain/limit/*），失败时在本地下手、零网络请求。加载真实产物 src/ui-controller.js，
// 只注入最小 DOM 与 Domain 模块，不 mock 任何 Domain 逻辑。
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

let domMap;
let restoreEnv = null;
let ui;
let state;
let limitOrders;
let fetchCalls = 0;

function makeElement(id, tag = 'div') {
  const el = {
    id,
    tagName: String(tag).toUpperCase(),
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    checked: false,
    dataset: {},
    _classes: new Set(),
    style: { color: '', setProperty() {}, removeProperty() {} },
    appendChild() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    setAttribute() {},
    removeAttribute() {},
    getAttribute() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    classList: {
      add(...names) { names.forEach((n) => el._classes.add(n)); },
      remove(...names) { names.forEach((n) => el._classes.delete(n)); },
      toggle(name, force) {
        const on = force === undefined ? !el._classes.has(name) : Boolean(force);
        if (on) el._classes.add(name); else el._classes.delete(name);
        return on;
      },
      contains(name) { return el._classes.has(name); }
    }
  };
  return el;
}

/** ui-controller 通过 globalThis.NearCALimitOrders 取链适配层；patch 必须打在同一个对象上。 */
function patchLimitAdapter(name, impl) {
  const target = globalThis.NearCALimitOrders || limitOrders;
  const original = target[name];
  target[name] = impl;
  return () => { target[name] = original; };
}

beforeAll(() => {
  domMap = new Map();
  for (const id of [
    'toast', 'limit-amount-in', 'limit-target-rate', 'limit-amount-out',
    'swap-limit-panel', 'swap-market-panel', 'swap-mode-market-btn', 'swap-mode-limit-btn', 'limit-orders-list'
  ]) {
    const isInput = id === 'limit-amount-in' || id === 'limit-target-rate';
    domMap.set(id, makeElement(id, isInput ? 'input' : 'div'));
  }

  globalThis.document = {
    activeElement: null,
    documentElement: { lang: 'zh-CN', classList: makeElement('html').classList, style: { setProperty() {} } },
    body: makeElement('body'),
    createElement: (tag) => makeElement('', tag),
    getElementById: (id) => domMap.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
  };
  globalThis.window = globalThis;
  restoreEnv = () => {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.fetch;
  };

  state = require('../../src/app-bundle.js').state;
  require('../../src/app-bundle.js').crypto;
  require('../../src/app-bundle.js').tokens;
  require('../../src/app-bundle.js').intents;
  require('../../src/app-bundle.js').contracts;
  limitOrders = require('../../src/app-bundle.js').limitOrders;

  // 浏览器里 main.jsx 只挂了少量 Domain 符号；这里挂真实模块（不含 mock 逻辑），
  // 同时验证 150 的 limitUiFn 能同时吃 NearCAFramework 与 safeRequire 两条路径。
  globalThis.NearCAFramework = Object.assign({},
    require('../../src/domain/limit/price.mjs'),
    require('../../src/domain/limit/selection.mjs'),
    require('../../src/domain/limit/form-model.mjs'),
    { setPanelProps: (slotId, props) => { if (slotId === 'limit-orders-list') globalThis.__limitVm = props; } });

  ui = require('../../src/app-bundle.js').ui;
  state.initState();
  state.lang = 'zh';
});

afterAll(() => { if (restoreEnv) restoreEnv(); });

beforeEach(() => {
  fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('network blocked in test'); };
  const wallet = state.normalizeWalletRecord({
    id: 'w_limit_wiring',
    mnemonic: MNEMONIC,
    nearNamedAccount: 'alice.near',
    nativeBalances: { near: 5, sol: 2, base: 0.5 },
    nearNep141Balances: { 'token.rhealab.near': { raw: '1000000000000000000', formatted: 1 } },
    splBalances: {}
  });
  state.wallets = [wallet];
  state.activeWalletId = wallet.id;
  state.limit.chain = 'near';
  state.limit.sellContract = 'token.rhealab.near';
  state.limit.buyContract = 'otoken.rhealab.near';
  state.limit.amountIn = '100';
  state.limit.targetRate = '2';
  state.limit.snappedPoint = null;
  state.limit.liveMarketRate = null;
  state.limit.poolInfo = null;
  state.limit.priceInverted = null;
  state.limit.dclStorageRegistered = true;
  state.limit.evmAllowanceRaw = null;
  state.limit.evmAllowanceFailed = false;
  state.limit.solUnavailable = false;
  state.limit.errorMsg = '';
  state.limit.ordersActive = [];
  state.limit.ordersHistory = [];
  state.limit.cancellingOrderId = '';
  state.limit.submitting = false;
  domMap.get('limit-amount-in').value = '';
  domMap.get('limit-target-rate').value = '';
  domMap.get('toast').textContent = '';
});

describe('余额不足 · 本地拦截（0 次 RPC）', () => {
  it('blocks a 100 RHEA order against a 1 RHEA balance before any request or signature', async () => {
    const place = patchLimitAdapter('placeNearDclLimitOrder', async () => { throw new Error('must not place'); });
    try {
      const btn = ui.evaluateLimitOrderState();
      expect(btn.disabled).toBe(true);
      expect(btn.text).toContain('余额不足');
      expect(btn.text).toContain('RHEA');

      await ui.executeLimitOrderAction();

      expect(fetchCalls).toBe(0);
      expect(domMap.get('toast').textContent).toContain('余额不足');
      expect(state.limit.submitting).toBe(false);
      expect(state.limit.errorMsg).toBe('');
    } finally {
      place();
    }
  });

  it('keeps the submit button disabled in the pushed form view model', () => {
    ui.renderLimitOrderView();
    const vm = globalThis.__limitVm;
    expect(vm.form.submitDisabled).toBe(true);
    expect(vm.form.submitText).toContain('余额不足');
  });
});

describe('订单终态闸门', () => {
  it('refuses to cancel a filled order without signing or broadcasting', async () => {
    const cancel = patchLimitAdapter('cancelNearDclOrder', async () => { throw new Error('must not cancel'); });
    state.limit.ordersActive = [{ orderKey: 'ord-filled', status: 'Fulfilled', makingAmount: '100', remainingMakingAmount: '0' }];
    try {
      await ui.cancelLimitOrderUI('near', 'ord-filled', '0', 'token.rhealab.near', 'otoken.rhealab.near');
      expect(fetchCalls).toBe(0);
      expect(domMap.get('toast').textContent).toMatch(/已结束|无法撤销/);
      expect(state.limit.cancellingOrderId).toBe('');
    } finally {
      cancel();
    }
  });

  it('still lets the legacy layer call the adapter for an open order (gate is status-based, not blanket)', async () => {
    // 正向对照：同一个 patch 通道必须真的能命中链适配层，否则上面的「0 次调用」就是假绿。
    let adapterCalls = 0;
    const fetchOrders = patchLimitAdapter('fetchNearDclOrders', async () => { adapterCalls += 1; return { active: [], history: [] }; });
    try {
      await ui.refreshLimitOrdersAsync(false);
      expect(adapterCalls).toBe(1);
      expect(fetchCalls).toBe(0);
      expect(state.limit.ordersLoading).toBe(false);
    } finally {
      fetchOrders();
    }
  });
});

describe('表单生命周期双清（AGENTS §4）', () => {
  it('clears amount + target price in state and DOM when the limit panel is closed', () => {
    state.limit.amountIn = '5';
    state.limit.targetRate = '3';
    state.limit.sellContract = 'token.rhealab.near';
    state.limit.buyContract = 'otoken.rhealab.near';
    domMap.get('limit-amount-in').value = '5';
    domMap.get('limit-target-rate').value = '3';
    state.swap.panelMode = 'limit';

    ui.setSwapPanelMode('market');

    expect(state.swap.panelMode).toBe('market');
    expect(state.limit.amountIn).toBe('');
    expect(state.limit.targetRate).toBe('');
    expect(domMap.get('limit-amount-in').value).toBe('');
    expect(domMap.get('limit-target-rate').value).toBe('');
    // 币对偏好保留，只有交易金额与委托价被清空
    expect(state.limit.sellContract).toBe('token.rhealab.near');
    expect(state.limit.buyContract).toBe('otoken.rhealab.near');
  });

  it('clears amount + target price and invalidates derived caches on chain switch', () => {
    state.limit.amountIn = '5';
    state.limit.targetRate = '3';
    state.limit.evmAllowanceFailed = true;
    state.limit.solUnavailable = true;
    state.limit.errorMsg = 'stale';
    state.limit.poolInfo = { poolId: 'x', currentPoint: 100 };
    domMap.get('limit-amount-in').value = '5';
    domMap.get('limit-target-rate').value = '3';

    ui.setLimitChain('base');

    expect(state.limit.chain).toBe('base');
    expect(state.limit.amountIn).toBe('');
    expect(state.limit.targetRate).toBe('');
    expect(domMap.get('limit-amount-in').value).toBe('');
    expect(domMap.get('limit-target-rate').value).toBe('');
    // 渲染后回落到新链的默认币对（不再是 NEAR 的两个合约）
    expect(state.limit.sellContract).not.toBe('token.rhealab.near');
    expect(state.limit.buyContract).not.toBe('otoken.rhealab.near');
    expect(state.limit.poolInfo).toBeNull();
    expect(state.limit.evmAllowanceFailed).toBe(false);
    expect(state.limit.solUnavailable).toBe(false);
    expect(state.limit.errorMsg).toBe('');
  });
});

describe('劣于市价提示 · 方向感知（Domain 判定 + 旧层文案）', () => {
  const solPair = () => {
    state.limit.chain = 'sol';
    state.limit.sellContract = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    state.limit.buyContract = 'So11111111111111111111111111111111111111112';
    state.limit.amountIn = '10';
    state.limit.poolInfo = null;
    state.limit.snappedPoint = null;
  };

  it('tells a seller that the sell price is below market', () => {
    solPair();
    state.limit.priceInverted = false;
    state.limit.liveMarketRate = 1;
    state.limit.targetRate = '0.95';

    ui.renderLimitOrderView();

    const form = globalThis.__limitVm.form;
    expect(form.warningTone).toBe('critical');
    expect(form.warning).toContain('卖单价低于市价 -5.0%');
  });

  it('tells a buyer that the buy price is above market when the price is inverted', () => {
    solPair();
    state.limit.priceInverted = true;
    state.limit.liveMarketRate = 1;
    state.limit.targetRate = '0.95';

    ui.renderLimitOrderView();

    const form = globalThis.__limitVm.form;
    expect(form.warningTone).toBe('critical');
    // 反向显示：1 SOL = 1.0526 USDC → 买单价高于市价 +5.3%
    expect(form.warning).toContain('买单价高于市价 +5.3%');
  });

  it('shows no warning at or above market (no fabricated reference)', () => {
    solPair();
    state.limit.priceInverted = false;
    state.limit.liveMarketRate = 1;
    state.limit.targetRate = '1.05';

    ui.renderLimitOrderView();

    expect(globalThis.__limitVm.form.warning).toBe('');
    expect(globalThis.__limitVm.form.warningTone).toBe('');
  });
});
