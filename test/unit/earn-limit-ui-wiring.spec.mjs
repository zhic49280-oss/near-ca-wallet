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

  state = require('../../src/state.js');
  require('../../src/crypto-engine.js');
  require('../../src/token-registry.js');
  require('../../src/near-intents.js');
  require('../../src/chain-contracts.js');
  require('../../src/limit-orders.js');

  // 浏览器里 main.jsx 会把 Domain 平铺挂到 NearCAFramework；这里挂真实模块（不含任何 mock 逻辑）。
  globalThis.NearCAFramework = Object.assign(
    {},
    require('../../src/domain/earn/pools.mjs'),
    require('../../src/domain/earn/available.mjs'),
    require('../../src/domain/limit/price.mjs')
  );

  ui = require('../../src/ui-controller.js');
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

describe('限价单列表 · 旧分片走 Domain', () => {
  it('renders domain progress and localized status labels', () => {
    setSolOrders([SOL_OPEN], []);
    state.limit.ordersTab = 'active';
    ui.renderLimitOrderView();
    const html = domMap.get('limit-orders-list').innerHTML;
    expect(html).toContain('width:70.0%');
    expect(html).toContain('挂单中');
    expect(html).toContain('data-action="cancel-limit-order"');
  });

  it('groups history with open orders first and hides claim/cancel buttons there', () => {
    setSolOrders([], [SOL_FILLED, SOL_OPEN]);
    state.limit.ordersTab = 'history';
    ui.renderLimitOrderView();
    const html = domMap.get('limit-orders-list').innerHTML;
    expect(html).toContain('挂单中');
    expect(html).toContain('已成交');
    expect(html.indexOf('挂单中')).toBeLessThan(html.indexOf('已成交'));
    expect(html).not.toContain('data-action="cancel-limit-order"');
  });

  it('hides the cancel button while a cancel request is in flight', () => {
    setSolOrders([SOL_OPEN], []);
    state.limit.ordersTab = 'active';
    state.limit.cancellingOrderId = 'order-open';
    ui.renderLimitOrderView();
    expect(domMap.get('limit-orders-list').innerHTML).not.toContain('data-action="cancel-limit-order"');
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
