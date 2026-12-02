// 真实行为测试：120 分片（executeActiveSwap）的入口准入必须调用 Domain 判定并在本地中止 ——
// 零金额 / 多段在途 都不得触发任何网络请求，也不得进入执行态。
// 通过加载真实拼接产物 src/ui-controller.js（与浏览器同一份代码）触发。
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function makeClassList(el) {
  return {
    add: (...names) => names.forEach((n) => el._classes.add(n)),
    remove: (...names) => names.forEach((n) => el._classes.delete(n)),
    toggle: (name, force) => {
      const on = force === undefined ? !el._classes.has(name) : Boolean(force);
      if (on) el._classes.add(name); else el._classes.delete(name);
      return on;
    },
    contains: (name) => el._classes.has(name)
  };
}

function makeElement(id, tag = 'div') {
  const el = {
    id, tagName: String(tag).toUpperCase(), value: '', textContent: '', innerHTML: '',
    disabled: false, checked: false, dataset: {}, children: [], parentNode: null,
    _classes: new Set(), style: { color: '', setProperty() {}, removeProperty() {} },
    appendChild(child) { if (child) { child.parentNode = el; el.children.push(child); if (child.id) domMap.set(child.id, child); } return child; },
    insertBefore(child) { return el.appendChild(child); },
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 120, height: 24, top: 0, left: 0 }; },
    closest() { return null; }, focus() {}, blur() {},
    click() { if (typeof el.onclick === 'function') el.onclick(); }
  };
  el.classList = makeClassList(el);
  return el;
}

const domMap = new Map();
let env = null;
let ui;
let state;

beforeAll(() => {
  for (const [id, tag] of [
    ['swap-amount-in', 'input'], ['swap-amount-out', 'div'], ['swap-from-token-btn', 'button'],
    ['swap-to-token-btn', 'button'], ['swap-flip-btn', 'button'], ['swap-recipient-input', 'input'],
    ['swap-auto-route-badge', 'div'], ['swap-error-banner', 'div'], ['swap-order-card', 'div'],
    ['swap-quote-route', 'div'], ['btn-execute-swap', 'button'], ['toast', 'div']
  ]) domMap.set(id, makeElement(id, tag));

  const makeDoc = () => ({
    hidden: false,
    activeElement: null,
    documentElement: { lang: 'zh', scrollTop: 0, style: { setProperty() {} }, classList: makeClassList({ _classes: new Set() }) },
    body: { scrollTop: 0, appendChild() {}, classList: makeClassList({ _classes: new Set() }) },
    createElement: (tag) => makeElement('', tag),
    getElementById: (id) => domMap.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {}
  });
  globalThis.document = makeDoc();
  globalThis.window = globalThis;
  env = () => { delete globalThis.document; delete globalThis.window; };

  state = require('../../src/app-bundle.js').state;
  require('../../src/domain/swap/index.mjs');
  ui = require('../../src/app-bundle.js').ui;
  // 假 DOM：摘掉产物自带框架的 Preact 挂载入口，保留纯函数。
  globalThis.NearCAFramework = Object.assign({}, globalThis.NearCAFramework);
  for (const k of Object.keys(globalThis.NearCAFramework)) {
    if (k.startsWith('mount') || k === 'render') delete globalThis.NearCAFramework[k];
  }
  state.initState();
  const wallet = state.normalizeWalletRecord({
    id: 'w_swap_wiring',
    mnemonic: MNEMONIC,
    nearNamedAccount: 'alice.near',
    nativeBalances: { near: 10 },
    nearNep141Balances: {},
    splBalances: {},
    solAtaMints: {}
  });
  state.wallets = [wallet];
  state.activeWalletId = wallet.id;
  state.lang = 'zh';
});

afterAll(() => {
  vi.restoreAllMocks();
  if (env) env();
});

function resetSwapState() {
  state.swap.amountIn = '0';
  state.swap.quoteData = null;
  state.swap.activeOrder = null;
  state.swap._executing = false;
  state.swap._lastError = '';
  domMap.get('toast').textContent = '';
  domMap.get('swap-error-banner').textContent = '';
}

describe('swap wiring · 入口准入在本地拦截（0 网络）', () => {
  it('金额为零：提示「请输入兑换数量」，无 fetch、未进入执行态', async () => {
    resetSwapState();
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      await ui.executeActiveSwap();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(state.swap._executing).toBe(false);
      expect(domMap.get('toast').textContent).toContain('请输入兑换数量');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('多段在途订单：提示等待完成，无 fetch（Domain shouldBlockNewSwap 生效）', async () => {
    resetSwapState();
    state.swap.amountIn = '1';
    state.swap.activeOrder = {
      walletId: state.wallets[0].id,
      status: 'PENDING_DEPOSIT',
      followUpBridgeOut: { recipient: 'alice.near' }
    };
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    try {
      await ui.executeActiveSwap();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(state.swap._executing).toBe(false);
      expect(domMap.get('toast').textContent).toContain('多段闪兑');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
