// 限价簇下沉后的真实行为契约：src/domain/limit/core.mjs（领域编排）+ src/app/store/limit-orders.mjs（UI 编排）。
// 直接调用真实工厂 + 真实 Domain 纯函数（normalizeLimitTargetRateInput / decideLimitOrderActionById /
// normalizeLimitExpiryDays），只注入 State/DOM/网络端口；不做源码文本断言。
import { beforeEach, describe, expect, it } from 'vitest';
import { createLimitCore } from '../../src/domain/limit/core.mjs';
import { createLimitOrdersUi } from '../../src/app/store/limit-orders.mjs';

function makeEl(id, tag = 'input') {
  const classes = new Set();
  return {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    textContent: '',
    classList: {
      add: (...n) => n.forEach((x) => classes.add(x)),
      remove: (...n) => n.forEach((x) => classes.delete(x)),
      contains: (n) => classes.has(n),
      toggle: (n, force) => (force ? classes.add(n) : classes.delete(n))
    }
  };
}

function makeEnv({ walletId = 'w1' } = {}) {
  const dom = new Map([
    ['limit-amount-in', makeEl('limit-amount-in')],
    ['limit-target-rate', makeEl('limit-target-rate')],
    ['swap-market-panel', makeEl('swap-market-panel', 'div')],
    ['swap-limit-panel', makeEl('swap-limit-panel', 'div')],
    ['swap-mode-market-btn', makeEl('swap-mode-market-btn', 'button')],
    ['swap-mode-limit-btn', makeEl('swap-mode-limit-btn', 'button')]
  ]);
  const calls = { pushes: [], toasts: [], peers: [], swapRender: 0, listRender: 0, cancelRuns: 0 };
  const wallet = { id: walletId, nearNamedAccount: 'alice.near' };
  const state = {
    lang: 'zh',
    swap: { panelMode: 'limit' },
    limit: {
      chain: 'near',
      amountIn: '',
      targetRate: '',
      snappedPoint: null,
      priceInverted: false,
      sellContract: 'token.rhealab.near',
      buyContract: 'otoken.rhealab.near',
      ordersActive: [],
      ordersHistory: [],
      cancellingOrderId: ''
    },
    getActiveWallet: () => wallet
  };
  const resetFormFields = (ids, target, patch) => {
    if (target && patch) Object.assign(target, patch);
    ids.forEach((id) => { const el = dom.get(id); if (el) el.value = ''; });
  };
  const limitOrders = {
    COW_CHAINS: {},
    LIMIT_EVM_FALLBACK_TOKENS: {},
    SOL_NATIVE_MINT: 'So11111111111111111111111111111111111111112',
    getNearLimitSellTokens: () => ['token.rhealab.near', 'otoken.rhealab.near'],
    getNearLimitCounterTokens: () => ['otoken.rhealab.near'],
    isSolanaTokenEligibleForLimit: () => true,
    isEvmNativeSentinel: () => false,
    isEvmChainLimitSupported: () => false,
    // DCL 点价端口（真实 buildLimitTick 需要）：池子 id / point↔price 换算。
    resolveNearLimitPoolId: () => '',
    dclPointToPrice: () => 1,
    priceToDclPoint: () => 100,
    normalizeNearContract: (addr) => String(addr || ''),
    // 链适配器端口：真实 runLimitCancelAction 通过它落到链上（正向对照必须真的能命中）。
    cancelNearDclOrder: async () => { calls.cancelRuns += 1; return { txHash: 'mock-cancel' }; }
  };
  const coreHost = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    t: (zh) => zh,
    showToast: (msg) => calls.toasts.push(String(msg)),
    resetFormFields,
    getTokens: () => ({ TOKEN_ICON_MAP: {} }),
    getContracts: () => ({ resolveWalletChainBalance: () => 0 }),
    getLimitOrders: () => limitOrders,
    getSwapTokenCatalog: () => [],
    getSymbolPrice: () => 0,
    getTokenUnitPrice: () => 0,
    getWalletNativeBalanceForToken: () => 0,
    getWalletTokenRawBaseUnits: () => null,
    formatBal: (v) => String(v),
    formatTokenPrice: (v) => String(v),
    formatUsd: (v) => String(v),
    formatMaxDecimalString: (v) => String(v),
    isStablecoinSymbol: (s) => s === 'USDC',
    ensureEthersLoaded: async () => {},
    renderSwapView: () => { calls.swapRender += 1; },
    showConfirmDialogAsync: async () => true,
    adapterPortPairs: [['cancelNear', 'cancelNearDclOrder']],
    contractPortPairs: [],
    pushPanel: (vm) => calls.pushes.push(vm),
    peer: (name) => {
      calls.peers.push(name);
      if (name === 'renderLimitOrderView') return () => {};
      if (name === 'refreshLimitMarketContextAsync') return () => Promise.resolve();
      if (name === 'refreshLimitOrdersAsync') return () => Promise.resolve();
      if (name === 'renderLimitOrdersList') return () => calls.listRender += 1;
      return null;
    }
  };
  const uiHost = {
    ...coreHost,
    shortenAddr: (a) => String(a || ''),
    verifySecurityAuthAsync: async () => true,
    refreshAllBalancesAsync: async () => {},
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    formatTxFlowNum: (v) => v,
    formatTxFlowUsd: (v) => v,
    getTxFlowChainName: (c) => String(c || '').toUpperCase(),
    openTxPreviewModalAsync: async () => true,
    closeTxFlowModal: () => {},
    createTxStepperController: () => null,
    refreshOrders: () => Promise.resolve(),
    renderList: () => { calls.listRender += 1; }
  };
  return { dom, calls, state, wallet, coreHost, uiHost };
}

function boot(env) {
  const core = createLimitCore(env.coreHost);
  const ui = createLimitOrdersUi({ ...env.uiHost, core });
  return { core, ui };
}

let env;
let core;
let ui;

beforeEach(() => {
  env = makeEnv();
  ({ core, ui } = boot(env));
});

describe('限价簇下沉 · 工厂契约与 fail-closed', () => {
  it('工厂返回完整 API 面（核心 + UI 编排均在真实实现里）', () => {
    expect(typeof core.evaluateLimitOrderState).toBe('function');
    expect(typeof core.buildLimitFormViewModel).toBe('function');
    expect(typeof ui.executeLimitOrderAction).toBe('function');
    expect(typeof ui.cancelLimitOrderUI).toBe('function');
  });

  it('未注入宿主时调用显式报错，不静默返回假值', () => {
    const bareCore = createLimitCore(null);
    const bareUi = createLimitOrdersUi(null);
    expect(() => bareCore.handleLimitInput()).toThrow('LIMIT_ORDERS_CORE_HOST_MISSING');
    expect(() => bareUi.renderLimitOrderView()).toThrow('LIMIT_ORDERS_UI_HOST_MISSING');
  });
});

describe('限价簇下沉 · 表单状态机', () => {
  it('handleLimitInput 用 DOM 值（trim）落 State；handleLimitRateInput 走 Domain 归一', () => {
    env.dom.get('limit-amount-in').value = ' 2.5 ';
    core.handleLimitInput();
    expect(env.state.limit.amountIn).toBe('2.5');
    expect(env.calls.pushes.length).toBe(1);

    env.dom.get('limit-target-rate').value = '4';
    env.state.limit.priceInverted = false;
    core.handleLimitRateInput();
    expect(env.state.limit.targetRate).toBe('4');

    // 反向显示：用户输入的是买单价，canonical 汇率取倒数（真实 Domain 已知答案）。
    env.dom.get('limit-target-rate').value = '4';
    env.state.limit.priceInverted = true;
    core.handleLimitRateInput();
    expect(env.state.limit.targetRate).toBe('0.25');
    expect(env.state.limit.snappedPoint).toBeNull();
  });

  it('关闭限价面板：State + DOM 双清，币对偏好保留；重开不复活草稿', () => {
    env.state.limit.amountIn = '3';
    env.state.limit.targetRate = '7';
    env.dom.get('limit-amount-in').value = '3';
    env.dom.get('limit-target-rate').value = '7';

    core.setSwapPanelMode('market');

    expect(env.state.limit.amountIn).toBe('');
    expect(env.state.limit.targetRate).toBe('');
    expect(env.dom.get('limit-amount-in').value).toBe('');
    expect(env.dom.get('limit-target-rate').value).toBe('');
    expect(env.state.limit.sellContract).toBe('token.rhealab.near');
    expect(env.state.limit.buyContract).toBe('otoken.rhealab.near');
    expect(env.calls.swapRender).toBe(1);

    // 重新打开限价面板：只触发视图/行情/挂单刷新，不会把上次金额或委托价写回 State。
    core.setSwapPanelMode('limit');
    expect(env.state.limit.amountIn).toBe('');
    expect(env.state.limit.targetRate).toBe('');
    expect(env.dom.get('limit-amount-in').value).toBe('');
    expect(env.dom.get('limit-target-rate').value).toBe('');
    expect(env.calls.peers).toContain('renderLimitOrderView');
    expect(env.calls.peers).toContain('refreshLimitMarketContextAsync');
    expect(env.calls.peers).toContain('refreshLimitOrdersAsync');
  });

  it('setLimitChain 重置金额/委托价并失效派生缓存，再刷新视图与行情', () => {
    env.state.limit.amountIn = '5';
    env.state.limit.targetRate = '3';
    env.dom.get('limit-amount-in').value = '5';
    env.dom.get('limit-target-rate').value = '3';

    core.setLimitChain('base');

    expect(env.state.limit.chain).toBe('base');
    expect(env.state.limit.amountIn).toBe('');
    expect(env.state.limit.targetRate).toBe('');
    expect(env.dom.get('limit-amount-in').value).toBe('');
    expect(env.calls.peers).toContain('renderLimitOrderView');
    expect(env.calls.peers).toContain('refreshLimitMarketContextAsync');
  });
});

describe('限价簇下沉 · 终态订单本地闸门（零网络请求）', () => {
  it('cancelled 订单撤单：Domain 闸门拦截，0 次链上动作、0 次列表重绘、只提示已结束', async () => {
    const fresh = makeEnv();
    const api = boot(fresh);
    fresh.state.limit.ordersActive = [{ orderKey: 'ord-filled', status: 'Fulfilled', remainingMakingAmount: '0' }];
    await api.ui.cancelLimitOrderUI('near', 'ord-filled', '0', { contractAddress: 'sell' }, { contractAddress: 'buy' });
    expect(fresh.calls.cancelRuns).toBe(0);
    expect(fresh.calls.listRender).toBe(0);
    expect(fresh.state.limit.cancellingOrderId).toBe('');
    expect(fresh.calls.toasts.join(' ')).toMatch(/已结束|无法撤销/);
  });

  it('正向对照：open 订单仍会真正调用链上撤单动作（闸门按状态而非一刀切）', async () => {
    const fresh = makeEnv();
    const api = boot(fresh);
    fresh.state.limit.ordersActive = [{ orderKey: 'ord-open', status: 'Open', remainingMakingAmount: '5' }];
    await api.ui.cancelLimitOrderUI('near', 'ord-open', '5', { contractAddress: 'sell' }, { contractAddress: 'buy' });
    expect(fresh.calls.cancelRuns).toBe(1);
    expect(fresh.state.limit.cancellingOrderId).toBe('');
    expect(fresh.calls.listRender).toBeGreaterThanOrEqual(2);
  });
});
