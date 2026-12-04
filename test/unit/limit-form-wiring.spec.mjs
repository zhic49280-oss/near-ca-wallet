// 真实接线测试：限价单（limit-core / limit-orders）必须把「余额/授权预检、终态闸门、表单双清、价格方向提示」
// 交给 Domain（src/domain/limit/*），失败时在本地下手、零网络请求。直接加载 ESM 模块并注入端口与最小 DOM。
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLimitCore } from '../../src/domain/limit/core.ts';
import { createLimitOrdersUi } from '../../src/app/store/limit-orders.mjs';
import * as dclMath from '../../src/domain/limit/dcl.ts';
import { createLimitError, formatLimitError } from '../../src/domain/limit/errors.ts';
import { createNearLimitOrders } from '../../src/chains/near/limit-orders.ts';
import { createSolanaLimitOrders } from '../../src/chains/solana/limit-orders.ts';
import { createEvmLimitOrders } from '../../src/chains/evm/limit-orders.ts';
import { EVM_CHAINS } from '../../src/chains/evm/registry.ts';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.ts';
import { toBaseUnits, fromBaseUnits } from '../../src/domain/amounts/base-units.ts';
import { resolveWalletChainBalance } from '../../src/domain/amounts/balance-guard.ts';
import { formatMaxDecimalString } from '../../src/domain/amounts/fee-plan.ts';
import { isStablecoinSymbol } from '../../src/domain/swap/catalog-controller.ts';
import { buildSwapTokenCatalog } from '../../src/domain/swap/catalog.ts';
import { resolveWalletNativeBalanceForToken } from '../../src/domain/send/send-asset.ts';
import { formatBal, formatTokenPrice, formatUsd, shortenAddr } from '../../src/domain/shared/format.ts';
import { normalizeWalletRecord } from '../../src/app/store/state-core.mjs';
import { resetFormFields } from '../../src/app/store/dom.mjs';
import { LIMIT_ADAPTER_PORTS, LIMIT_CONTRACT_PORTS } from '../../src/app/store/limit-ui.mjs';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

let domMap;
let restoreEnv = null;
let limitCore;
let limitUi;
let state;
let limitOrders;
let fetchCalls = 0;
let latestLimitVm = null;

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

/** patch 限价单链适配层对象上的指定方法。 */
function patchLimitAdapter(name, impl) {
  const original = limitOrders[name];
  limitOrders[name] = impl;
  return () => { limitOrders[name] = original; };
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

  const $ = (id) => domMap.get(id) || null;
  state = {
    lang: 'zh',
    wallets: [],
    activeWalletId: null,
    swap: { panelMode: 'market' },
    limit: {
      chain: 'near', sellContract: 'token.rhealab.near', buyContract: 'otoken.rhealab.near',
      amountIn: '', targetRate: '', priceInverted: null, snappedPoint: null, splitTwoTicks: false,
      expiryDays: 7, ordersTab: 'active', pickerSide: null, liveMarketRate: null, poolInfo: null,
      dclStorageRegistered: true, evmAllowanceRaw: null, ordersActive: [], ordersHistory: [],
      ordersLoading: false, rateLimited: false, submitting: false, errorMsg: ''
    },
    getActiveWallet: () => state.wallets.find((w) => w && w.id === state.activeWalletId) || state.wallets[0] || null
  };
  const t = (zh, en) => (state.lang === 'en' ? en : zh);
  const showToast = (msg) => { const el = $('toast'); if (el) el.textContent = String(msg || ''); };
  const contracts = {
    EVM_CHAINS,
    toBaseUnits,
    fromBaseUnits,
    resolveWalletChainBalance,
    quoteNearRefFinanceSwap: async () => null,
    quoteSolanaJupiterSwap: async () => null,
    quoteEvmDexSwap: async () => null
  };
  const limitErrors = {
    create: (code, params) => createLimitError(code, params, { translate: t }),
    text: (code, params) => formatLimitError(code, params, t)
  };
  limitOrders = {
    ...createNearLimitOrders({ getContracts: () => contracts, translate: t, errors: limitErrors, math: dclMath }),
    ...createSolanaLimitOrders({ getContracts: () => contracts, requestJson: async () => ({ ok: false }), getCryptoEngine: () => null, errors: limitErrors }),
    ...createEvmLimitOrders({ getContracts: () => contracts, getEthers: () => null, getState: () => state, requestJson: async () => ({ ok: false }), errors: limitErrors })
  };

  const swapCatalog = buildSwapTokenCatalog({
    coreTokens: TOKEN_REGISTRY.UNIFIED_CORE_TOKENS || [],
    prlToken: null,
    dexTokens: Object.values(TOKEN_REGISTRY.DEX_CHAIN_TOKENS || {}).flat(),
    dynamicTokens: [],
    liveTokens: []
  });
  const hostCore = {
    $, getState: () => state, t, showToast, resetFormFields,
    getTokens: () => TOKEN_REGISTRY,
    getContracts: () => contracts,
    getLimitOrders: () => limitOrders,
    getSwapTokenCatalog: () => swapCatalog,
    getSymbolPrice: () => null,
    getTokenUnitPrice: () => null,
    getWalletNativeBalanceForToken: (w, bc, sym, contractAddr) => resolveWalletNativeBalanceForToken({ wallet: w, blockchain: bc, symbol: sym, contractAddress: contractAddr, contracts }),
    getWalletTokenRawBaseUnits: () => null,
    formatBal, formatTokenPrice, formatUsd, formatMaxDecimalString, isStablecoinSymbol,
    ensureEthersLoaded: async () => null,
    renderSwapView: () => {},
    showConfirmDialogAsync: async () => true,
    adapterPortPairs: LIMIT_ADAPTER_PORTS,
    contractPortPairs: LIMIT_CONTRACT_PORTS,
    pushPanel: (formVm) => {
      latestLimitVm = limitCore.buildLimitPanelProps(formVm);
      return true;
    },
    peer: (name) => {
      if (name === 'renderLimitOrdersList') return () => limitUi.renderLimitOrdersList();
      if (name === 'refreshLimitOrdersAsync') return (show) => limitUi.refreshLimitOrdersAsync(show);
      if (name === 'renderLimitOrderView') return () => limitUi.renderLimitOrderView();
      if (name === 'refreshLimitMarketContextAsync') return () => limitUi.refreshLimitMarketContextAsync();
      return null;
    }
  };
  limitCore = createLimitCore(hostCore);
  limitUi = createLimitOrdersUi({
    ...hostCore,
    shortenAddr,
    verifySecurityAuthAsync: async () => true,
    refreshAllBalancesAsync: async () => {},
    toUserFriendlyError: (err, zh) => String((err && err.message) || zh),
    core: limitCore,
    refreshOrders: async () => {
      const chain = state.limit.chain || 'near';
      const wallet = state.getActiveWallet();
      if (!wallet) return;
      state.limit.ordersLoading = true;
      try {
        const res = await limitCore.limitCall('loadLimitOrders', { chain, wallet, ports: limitCore.limitChainPorts(chain) }, null);
        if (res) Object.assign(state.limit, limitCore.limitCall('buildLimitOrdersLoadPatch', { chain, res }, null) || {});
      } finally {
        state.limit.ordersLoading = false;
      }
    },
    renderList: () => hostCore.pushPanel()
  });
});

afterAll(() => { if (restoreEnv) restoreEnv(); });

beforeEach(() => {
  fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error('network blocked in test'); };
  const wallet = normalizeWalletRecord({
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

describe('限价单默认兑换价格（预计获得立即可见）', () => {
  it('目标价为空时输入金额用实时参考价兜底，预计获得立即有值', () => {
    state.limit.targetRate = '';
    state.limit.liveMarketRate = 2;
    state.limit.amountIn = '';
    domMap.get('limit-amount-in').value = '1.5';
    limitCore.handleLimitInput();
    expect(state.limit.amountIn).toBe('1.5');
    expect(Number(state.limit.targetRate)).toBe(2);
    expect(latestLimitVm).toBeTruthy();
    expect(String((latestLimitVm.form || {}).estOut || '')).toMatch(/1\.5|3|oRHEA/);
  });

  it('用户已显式填写目标价时不被参考价覆盖', () => {
    state.limit.targetRate = '3';
    state.limit.liveMarketRate = 2;
    domMap.get('limit-amount-in').value = '2';
    limitCore.handleLimitInput();
    expect(state.limit.targetRate).toBe('3');
  });

  it('金额为空时不写默认价（避免关面板后草稿复活）', () => {
    state.limit.targetRate = '';
    state.limit.liveMarketRate = 2;
    domMap.get('limit-amount-in').value = '';
    limitCore.handleLimitInput();
    expect(state.limit.targetRate).toBe('');
  });
});

describe('余额不足 · 本地拦截（0 次 RPC）', () => {
  it('blocks a 100 RHEA order against a 1 RHEA balance before any request or signature', async () => {
    const place = patchLimitAdapter('placeNearDclLimitOrder', async () => { throw new Error('must not place'); });
    try {
      const btn = limitCore.evaluateLimitOrderState();
      expect(btn.disabled).toBe(true);
      expect(btn.text).toContain('余额不足');
      expect(btn.text).toContain('RHEA');

      await limitUi.executeLimitOrderAction();

      expect(fetchCalls).toBe(0);
      expect(domMap.get('toast').textContent).toContain('余额不足');
      expect(state.limit.submitting).toBe(false);
      expect(state.limit.errorMsg).toBe('');
    } finally {
      place();
    }
  });

  it('keeps the submit button disabled in the pushed form view model', () => {
    limitUi.renderLimitOrderView();
    const vm = latestLimitVm;
    expect(vm.form.submitDisabled).toBe(true);
    expect(vm.form.submitText).toContain('余额不足');
  });
});

describe('订单终态闸门', () => {
  it('refuses to cancel a filled order without signing or broadcasting', async () => {
    const cancel = patchLimitAdapter('cancelNearDclOrder', async () => { throw new Error('must not cancel'); });
    state.limit.ordersActive = [{ orderKey: 'ord-filled', status: 'Fulfilled', makingAmount: '100', remainingMakingAmount: '0' }];
    try {
      await limitUi.cancelLimitOrderUI('near', 'ord-filled', '0', 'token.rhealab.near', 'otoken.rhealab.near');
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
      await limitUi.refreshLimitOrdersAsync(false);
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

    limitCore.setSwapPanelMode('market');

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

    limitCore.setLimitChain('base');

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

    limitUi.renderLimitOrderView();

    const form = latestLimitVm.form;
    expect(form.warningTone).toBe('critical');
    expect(form.warning).toContain('卖单价低于市价 -5.0%');
  });

  it('tells a buyer that the buy price is above market when the price is inverted', () => {
    solPair();
    state.limit.priceInverted = true;
    state.limit.liveMarketRate = 1;
    state.limit.targetRate = '0.95';

    limitUi.renderLimitOrderView();

    const form = latestLimitVm.form;
    expect(form.warningTone).toBe('critical');
    // 反向显示：1 SOL = 1.0526 USDC → 买单价高于市价 +5.3%
    expect(form.warning).toContain('买单价高于市价 +5.3%');
  });

  it('shows no warning at or above market (no fabricated reference)', () => {
    solPair();
    state.limit.priceInverted = false;
    state.limit.liveMarketRate = 1;
    state.limit.targetRate = '1.05';

    limitUi.renderLimitOrderView();

    expect(latestLimitVm.form.warning).toBe('');
    expect(latestLimitVm.form.warningTone).toBe('');
  });
});
