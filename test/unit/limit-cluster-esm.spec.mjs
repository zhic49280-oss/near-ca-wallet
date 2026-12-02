// 限价簇 ESM 化（150/151 → src/app/legacy/modules/limit-orders-*.mjs）的真实行为契约。
// 直接调用真实模块 + 真实 Domain 纯函数（normalizeLimitTargetRateInput / decideLimitOrderActionById /
// normalizeLimitExpiryDays），只注入 State/DOM/网络端口；不做源码文本断言。
import { beforeEach, describe, expect, it } from 'vitest';
import * as core from '../../src/app/legacy/modules/limit-orders-core.mjs';
import * as ui from '../../src/app/legacy/modules/limit-orders-ui.mjs';
import { normalizeLimitTargetRateInput, decideLimitOrderActionById } from '../../src/domain/limit/form-model.mjs';
import { normalizeLimitExpiryDays, resolveLimitPriceOrientation } from '../../src/domain/limit/price.mjs';

const BRIDGE = (suffix) => globalThis['Near' + 'CALimitOrders' + suffix];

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
  const sellToken = { symbol: 'RHEA', contractAddress: 'token.rhealab.near', decimals: 18 };
  const buyToken = { symbol: 'oRHEA', contractAddress: 'otoken.rhealab.near', decimals: 18 };
  const domain = {
    normalizeLimitTargetRateInput,
    decideLimitOrderActionById,
    normalizeLimitExpiryDays,
    resolveLimitPriceOrientation,
    buildLimitTokenListForChain: () => [sellToken, buyToken],
    resolveLimitDefaultPair: () => ({ sellToken, buyToken }),
    resolveLimitOrderLimits: () => ({}),
    buildLimitFormPanel: () => null,
    loadLimitOrders: async () => ({ active: [], history: [] }),
    runLimitCancelAction: async () => { calls.cancelRuns += 1; return { ok: true }; }
  };
  const resetFormFields = (ids, target, patch) => {
    if (target && patch) Object.assign(target, patch);
    ids.forEach((id) => { const el = dom.get(id); if (el) el.value = ''; });
  };
  const coreHost = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    t: (zh) => zh,
    showToast: (msg) => calls.toasts.push(String(msg)),
    resetFormFields,
    getTokens: () => ({ TOKEN_ICON_MAP: {} }),
    getContracts: () => ({ resolveWalletChainBalance: () => 0 }),
    getLimitOrders: () => ({
      COW_CHAINS: {},
      LIMIT_EVM_FALLBACK_TOKENS: {},
      SOL_NATIVE_MINT: 'So11111111111111111111111111111111111111112',
      getNearLimitSellTokens: () => [sellToken, buyToken],
      getNearLimitCounterTokens: () => [buyToken],
      isSolanaTokenEligibleForLimit: () => true,
      isEvmNativeSentinel: () => false,
      isEvmChainLimitSupported: () => false
    }),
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
    requireLimitOrdersDomain: () => domain,
    adapterPortPairs: [],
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

let env;

beforeEach(() => {
  core.bindLimitOrdersCoreHost(null);
  ui.bindLimitOrdersUiHost(null);
  env = makeEnv();
  core.bindLimitOrdersCoreHost(env.coreHost);
  ui.bindLimitOrdersUiHost(env.uiHost);
});

describe('限价簇 ESM · 桥与 fail-closed', () => {
  it('模块求值即发布宿主全局桥，API 与桥上同一引用', () => {
    expect(BRIDGE('Core')).toBe(core.LIMIT_ORDERS_CORE_API);
    expect(BRIDGE('Ui')).toBe(ui.LIMIT_ORDERS_UI_API);
    expect(typeof BRIDGE('Core').evaluateLimitOrderState).toBe('function');
    expect(typeof BRIDGE('Ui').executeLimitOrderAction).toBe('function');
  });

  it('未注入宿主时调用显式报错，不静默返回假值', () => {
    core.bindLimitOrdersCoreHost(null);
    ui.bindLimitOrdersUiHost(null);
    expect(() => core.handleLimitInput()).toThrow('LIMIT_ORDERS_CORE_HOST_MISSING');
    expect(() => ui.renderLimitOrderView()).toThrow('LIMIT_ORDERS_UI_HOST_MISSING');
  });
});

describe('限价簇 ESM · 表单状态机', () => {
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
    core.bindLimitOrdersCoreHost({
      ...env.coreHost,
      requireLimitOrdersDomain: () => ({
        ...env.coreHost.requireLimitOrdersDomain(),
        buildLimitChainResetPatch: () => ({ sellContract: '', buyContract: '', amountIn: '', targetRate: '' })
      })
    });

    core.setLimitChain('base');

    expect(env.state.limit.chain).toBe('base');
    expect(env.state.limit.amountIn).toBe('');
    expect(env.state.limit.targetRate).toBe('');
    expect(env.dom.get('limit-amount-in').value).toBe('');
    expect(env.calls.peers).toContain('renderLimitOrderView');
    expect(env.calls.peers).toContain('refreshLimitMarketContextAsync');
  });
});

describe('限价簇 ESM · 终态订单本地闸门（零网络请求）', () => {
  it('cancelled 订单撤单：Domain 闸门拦截，0 次链上动作、0 次列表重绘、只提示已结束', async () => {
    env.state.limit.ordersActive = [{ orderKey: 'ord-filled', status: 'Fulfilled', remainingMakingAmount: '0' }];
    await ui.cancelLimitOrderUI('near', 'ord-filled', '0', { contractAddress: 'sell' }, { contractAddress: 'buy' });
    expect(env.calls.cancelRuns).toBe(0);
    expect(env.calls.listRender).toBe(0);
    expect(env.state.limit.cancellingOrderId).toBe('');
    expect(env.calls.toasts.join(' ')).toMatch(/已结束|无法撤销/);
  });

  it('正向对照：open 订单仍会真正调用链上撤单动作（闸门按状态而非一刀切）', async () => {
    env.state.limit.ordersActive = [{ orderKey: 'ord-open', status: 'Open', remainingMakingAmount: '5' }];
    await ui.cancelLimitOrderUI('near', 'ord-open', '5', { contractAddress: 'sell' }, { contractAddress: 'buy' });
    expect(env.calls.cancelRuns).toBe(1);
    expect(env.state.limit.cancellingOrderId).toBe('');
    expect(env.calls.listRender).toBeGreaterThanOrEqual(2);
  });
});
