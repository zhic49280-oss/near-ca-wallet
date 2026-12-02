// 真实接线测试：Earn / 限价单旧分片必须先走 Domain 纯函数（状态文案、进度、撤单可用性、Max 上限），
// 加载真实产物 src/ui-controller.js（与浏览器同一份代码），只注入 Domain 模块与最小 DOM。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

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
    getAttribute() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    classList: {
      add(...names) {
        names.forEach((n) => el._classes.add(n));
      },
      remove(...names) {
        names.forEach((n) => el._classes.delete(n));
      },
      toggle(name, force) {
        const on = force === undefined ? !el._classes.has(name) : Boolean(force);
        if (on) el._classes.add(name);
        else el._classes.delete(name);
        return on;
      },
      contains(name) {
        return el._classes.has(name);
      }
    }
  };
  return el;
}

const domMap = new Map();
let restoreEnv = null;
let ui;
let state;

beforeAll(() => {
  for (const id of [
    'limit-orders-list',
    'earn-amount-in',
    'earn-est-out',
    'earn-lockup-notice',
    'toast'
  ]) domMap.set(id, makeElement(id, id.startsWith('earn-amount') ? 'input' : 'div'));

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
  };

  state = require('../../src/app-bundle.js').state;
  require('../../src/app-bundle.js').crypto;
  require('../../src/app-bundle.js').tokens;
  require('../../src/app-bundle.js').intents;
  require('../../src/app-bundle.js').contracts;
  require('../../src/app-bundle.js').limitOrders;

  // 浏览器里 main.jsx 会把 Domain 平铺挂到 NearCAFramework；这里挂真实模块（不含任何 mock 逻辑）。
  globalThis.NearCAFramework = Object.assign(
    {},
    require('../../src/domain/earn/pools.mjs'),
    require('../../src/domain/earn/available.mjs'),
    require('../../src/domain/limit/price.mjs')
  );

  ui = require('../../src/app-bundle.js').ui;
  state.initState();
  const wallet = state.normalizeWalletRecord({
    id: 'w_earn_limit_ui',
    mnemonic: MNEMONIC,
    nearNamedAccount: 'alice.near',
    nativeBalances: { near: 1.28456789, sol: 2, eth: 0 },
    nearNep141Balances: {},
    splBalances: {}
  });
  state.wallets = [wallet];
  state.activeWalletId = wallet.id;
  state.lang = 'zh';
});

afterAll(() => {
  if (restoreEnv) restoreEnv();
});

function setSolOrders(active, history) {
  state.limit.chain = 'sol';
  state.limit.ordersActive = active;
  state.limit.ordersHistory = history;
  state.limit.rateLimited = false;
  state.limit.ordersLoading = false;
  state.limit.claimingOrderId = '';
  state.limit.cancellingOrderId = '';
}

const SOL_OPEN = {
  orderKey: 'order-open',
  inputMint: 'So11111111111111111111111111111111111111112',
  outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  makingAmount: '1000000000',
  remainingMakingAmount: '300000000',
  takingAmount: '150000000',
  status: 'Open'
};
const SOL_FILLED = {
  orderKey: 'order-filled',
  inputMint: 'So11111111111111111111111111111111111111112',
  outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  makingAmount: '2000000000',
  remainingMakingAmount: '0',
  takingAmount: '300000000',
  status: 'Fulfilled'
};

describe('限价单列表 · 旧分片走 Domain（列表 DOM 已由 Preact 独占）', () => {
  // 旧分片不再拼 HTML：只把「订单 + 表单视图模型」推给 #limit-orders-list 的 Preact 岛。
  function captureLimitPanelProps() {
    let captured = null;
    globalThis.NearCAFramework.setPanelProps = (slotId, props) => { captured = { slotId, props }; };
    return () => captured;
  }

  it('pushes active SOL orders plus a Domain-derived form view model instead of writing list HTML', () => {
    setSolOrders([SOL_OPEN], []);
    state.limit.ordersTab = 'active';
    const read = captureLimitPanelProps();
    ui.renderLimitOrderView();
    const call = read();
    expect(call.slotId).toBe('limit-orders-list');
    expect(call.props.chain).toBe('sol');
    expect(call.props.isHistory).toBe(false);
    expect(call.props.items).toHaveLength(1);
    expect(call.props.items[0].orderKey).toBe('order-open');
    // 表单读面（提交按钮文案/可用性）同样来自 Domain 判定后的视图模型
    expect(typeof call.props.form.submitText).toBe('string');
    expect(call.props.form.submitText.length).toBeGreaterThan(0);
    expect(call.props.form.submitDisabled).toBe(true);
    // 旧分片一次都没有往列表容器写 HTML（否则就是第二份列表）
    expect(domMap.get('limit-orders-list').innerHTML).toBe('');
  });

  it('orders history with still-open orders first (Domain sort) and marks the page as history', () => {
    setSolOrders([], [SOL_FILLED, SOL_OPEN]);
    state.limit.ordersTab = 'history';
    const read = captureLimitPanelProps();
    ui.renderLimitOrderView();
    const call = read();
    expect(call.props.isHistory).toBe(true);
    expect(call.props.items.map((item) => item.orderKey)).toEqual(['order-open', 'order-filled']);
    expect(domMap.get('limit-orders-list').innerHTML).toBe('');
  });

  it('forwards the in-flight cancel id so the Preact row can only render it disabled', () => {
    setSolOrders([SOL_OPEN], []);
    state.limit.ordersTab = 'active';
    state.limit.cancellingOrderId = 'order-open';
    const read = captureLimitPanelProps();
    ui.renderLimitOrderView();
    const call = read();
    expect(call.props.cancellingOrderId).toBe('order-open');
    // 判定仍是 Domain 单源：在途请求下该订单不可撤（按钮只是置灰）
    const domain = require('../../src/domain/limit/price.mjs');
    expect(domain.canCancelLimitOrder({
      orderId: call.props.items[0].orderKey,
      isHistory: call.props.isHistory,
      inFlight: Boolean(call.props.cancellingOrderId)
    })).toBe(false);
    state.limit.cancellingOrderId = '';
  });
});

describe('Earn · 旧分片走 Domain', () => {
  it('fills Max with balance minus gas reserve, floored to 6 decimals', () => {
    state.staking.selectedPoolId = 'metapool_stnear';
    state.staking.pools = null;
    globalThis.setEarnMaxAmount();
    expect(domMap.get('earn-amount-in').value).toBe('1.234567');
  });

  it('shows -- for the estimate when the pool has no real rate', () => {
    state.staking.selectedPoolId = 'rate_missing_pool';
    state.staking.pools = [{ id: 'rate_missing_pool', name: 'A', inSymbol: 'AAA', outSymbol: 'BBB', chain: 'near', rate: null }];
    domMap.get('earn-amount-in').value = '2';
    globalThis.updateEarnEstimatedOut();
    expect(domMap.get('earn-est-out').textContent).toBe('--');
  });

  it('maps the lock notice through the domain kind code', () => {
    ui.selectStakingPool('rhea_orhea_convert');
    expect(domMap.get('earn-lockup-notice').textContent).toContain('15~181');
  });
});
