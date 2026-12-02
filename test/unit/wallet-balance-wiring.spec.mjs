// 接线测试：加载真实拼接产物 src/ui-controller.js（与浏览器同一份代码），
// 断言 040 的余额刷新真的把「目标计划 / 结果整形 / 写回」交给 Domain 聚合模块，
// 并且失败链不写 0（UI 显示 --）、成功链真实落盘、部分失败时给「仍在后台同步」提示。
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeClassList(el) {
  return {
    add: (...names) => names.forEach((n) => el._classes.add(n)),
    remove: (...names) => names.forEach((n) => el._classes.delete(n)),
    toggle: (name, force) => {
      const on = force === undefined ? !el._classes.has(name) : Boolean(force);
      if (on) el._classes.add(name);
      else el._classes.delete(name);
      return on;
    },
    contains: (name) => el._classes.has(name)
  };
}

const domMap = new Map();

function makeElement(id, tag = 'div') {
  const el = {
    id,
    tagName: String(tag).toUpperCase(),
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    dataset: {},
    children: [],
    parentNode: null,
    _classes: new Set(),
    style: { color: '', transform: '', setProperty() {}, removeProperty() {} },
    appendChild(child) { if (child) el.children.push(child); return child; },
    insertBefore(child) { return el.appendChild(child); },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    setAttribute() {},
    removeAttribute() {},
    getAttribute() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 120, height: 24, top: 0, left: 0 }; },
    closest() { return null; },
    focus() {},
    blur() {},
    click() {}
  };
  el.classList = makeClassList(el);
  return el;
}

function element(id) {
  if (!domMap.has(id)) domMap.set(id, makeElement(id));
  return domMap.get(id);
}

let env = null;
let ui;
let state;
let intents;
let contracts;
const bridgeCalls = { plan: 0, normalize: 0, apply: 0 };
const fetchCounts = {};
let wallet;

const stub = (obj, name, impl) => {
  obj[name] = impl;
};

beforeAll(() => {
  for (const id of ['btn-home-refresh', 'toast', 'view-wallet', 'home-ptr-indicator', 'home-ptr-text']) element(id);
  const doc = {
    hidden: false,
    activeElement: null,
    documentElement: { lang: 'en', scrollTop: 0, style: { setProperty() {} }, classList: makeClassList({ _classes: new Set() }) },
    body: { scrollTop: 0, appendChild() {}, classList: makeClassList({ _classes: new Set() }) },
    createElement: (tag) => makeElement('', tag),
    getElementById: (id) => domMap.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {}
  };
  globalThis.document = doc;
  globalThis.window = globalThis;
  globalThis.localStorage = {
    _data: new Map(),
    getItem(k) { return this._data.has(k) ? this._data.get(k) : null; },
    setItem(k, v) { this._data.set(k, String(v)); },
    removeItem(k) { this._data.delete(k); },
    key() { return null; },
    get length() { return this._data.size; }
  };
  env = () => {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.localStorage;
  };

  state = require('../../src/app-bundle.js').state;
  intents = require('../../src/app-bundle.js').intents;
  contracts = require('../../src/app-bundle.js').contracts;

  // 真实 Domain 聚合模块 + 计数包装：证明 040 走的是 Domain 唯一实现，而不是分片内的旧副本。
  const realAggregate = require('../../src/domain/wallet/balances.mjs');
  globalThis.NearCAExecution = Object.assign({}, globalThis.NearCAExecution || {}, {
    balanceAggregate: Object.assign({}, realAggregate, {
      planChainSyncTargets: (args) => { bridgeCalls.plan += 1; return realAggregate.planChainSyncTargets(args); },
      normalizeChainFetchResult: (args) => { bridgeCalls.normalize += 1; return realAggregate.normalizeChainFetchResult(args); },
      applyChainBalanceResults: (args) => { bridgeCalls.apply += 1; return realAggregate.applyChainBalanceResults(args); }
    })
  });

  ui = require('../../src/app-bundle.js').ui;
  // 假 DOM 下不能走真实 Preact 面板：产物自带的 NearCAFramework 有 mount*，这里只保留纯函数。
  globalThis.NearCAFramework = Object.assign({}, globalThis.NearCAFramework);
  for (const k of Object.keys(globalThis.NearCAFramework)) {
    if (k.startsWith('mount') || k === 'render') delete globalThis.NearCAFramework[k];
  }
  state.initState();
  state.lang = 'en';

  wallet = {
    id: 'w_balance_wiring',
    name: 'Wiring',
    nearNamedAccount: 'alice.near',
    nearPublicKey: 'ed25519:11111111111111111111111111111111',
    solAddress: 'SoLAddr111',
    evmAddress: '0x1111111111111111111111111111111111111111',
    address: 'prl1wiring',
    btcAddress: 'bc1qwiring',
    nativeBalances: { near: null, sol: null, prl: null, btc: null, eth: null, base: null, arb: null, bsc: null, op: null, pol: null, avax: null, hype: null, hood: null, arc: null },
    nearNep141Balances: {},
    splBalances: {},
    solAtaMints: {},
    erc20Balances: {}
  };
  state.wallets = [wallet];
  state.activeWalletId = wallet.id;

  stub(contracts, 'ensureWalletSigningKeysAsync', async () => wallet);
  stub(intents, 'fetchLiveDefuseTokenPrices', async () => []);
  stub(intents, 'fetchNearNativeBalance', async () => 3);
  stub(intents, 'fetchNearNep141Balances', async () => ({}));
  stub(contracts, 'fetchSolanaNativeAndSplBalances', async () => ({ nativeSol: 2.5, tokens: {}, ataMints: {} }));
  stub(contracts, 'fetchPearlNativeBalance', async () => ({ formatted: 4.2 }));
  stub(contracts, 'fetchBitcoinNativeBalance', async () => 0.75);
  stub(contracts, 'fetchEvmChainBalancesBatch', async (chain) => {
    fetchCounts[chain] = (fetchCounts[chain] || 0) + 1;
    await tick(3);
    if (chain === 'arb') throw new Error('HTTP 502 Bad Gateway');
    return { nativeFormatted: chain === 'eth' ? 1.25 : 0, tokens: {} };
  });
});

afterAll(() => {
  vi.restoreAllMocks();
  delete globalThis.NearCAExecution;
  if (env) env();
});

describe('040 余额刷新 · 真实产物接线', () => {
  it('目标计划/整形/写回都由 Domain 聚合模块执行，每个链只抓一次', async () => {
    await ui.refreshAllBalancesAsync(true);

    expect(bridgeCalls.plan).toBe(1);
    // near:native + near:nep141 + sol + prl + btc + 10 条 EVM = 15 个目标
    expect(bridgeCalls.normalize).toBe(15);
    expect(bridgeCalls.apply).toBe(15);
    for (const chain of ['eth', 'base', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc', 'arb']) {
      expect(fetchCounts[chain], `chain ${chain} fetched once`).toBe(1);
    }
  });

  it('失败链保持 null（--），成功链落真实值（含真实 0），部分失败给待同步提示', async () => {
    const toast = element('toast');
    expect(wallet.nativeBalances).toMatchObject({ near: 3, sol: 2.5, prl: 4.2, btc: 0.75, eth: 1.25, base: 0 });
    expect(wallet.nativeBalances.arb).toBeNull();
    expect(wallet.nativeBalances.arb).not.toBe(0);
    expect(toast.textContent).toMatch(/Syncing remaining chains|仍在后台同步/);
    expect(element('btn-home-refresh').disabled).toBe(false);
  });

  it('失败链不进总额：可求和余额只包含 live 链', async () => {
    const live = Object.entries(wallet.nativeBalances).filter(([, v]) => typeof v === 'number');
    const total = live.reduce((sum, [, v]) => sum + v, 0);
    // 3 + 2.5 + 4.2 + 0.75 + 1.25 + 0(base) + 0×8 其余 EVM
    expect(live.some(([k]) => k === 'arb')).toBe(false);
    expect(total).toBeCloseTo(11.7, 6);
  });
});
