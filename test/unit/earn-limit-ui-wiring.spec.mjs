// 真实接线测试：Earn / 限价单必须先走 Domain 纯函数（状态文案、进度、撤单可用性、Max 上限），
// 直接加载 ESM store 模块（createLimitCore / createLimitOrdersUi / EARN_API），只注入端口与最小 DOM。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLimitCore } from '../../src/domain/limit/core.ts';
import { createLimitOrdersUi } from '../../src/app/store/limit-orders.mjs';
import * as limitPriceDomain from '../../src/domain/limit/price.ts';
import * as dclMath from '../../src/domain/limit/dcl.ts';
import { createLimitError, formatLimitError } from '../../src/domain/limit/errors.ts';
import { createNearLimitOrders } from '../../src/chains/near/limit-orders.mjs';
import { createSolanaLimitOrders } from '../../src/chains/solana/limit-orders.ts';
import { createEvmLimitOrders } from '../../src/chains/evm/limit-orders.ts';
import { EVM_CHAINS } from '../../src/chains/evm/registry.ts';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.ts';
import { createSolanaLimitOrders } from '../../src/chains/solana/limit-orders.ts';
import { createEvmLimitOrders } from '../../src/chains/evm/limit-orders.ts';
import { EVM_CHAINS } from '../../src/chains/evm/registry.ts';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.ts';
import { STAKING_POOLS, findStakingPool } from '../../src/infra/staking-pools.mjs';
import { toBaseUnits, fromBaseUnits } from '../../src/domain/amounts/base-units.ts';
import { resolveWalletChainBalance } from '../../src/domain/amounts/balance-guard.ts';
import { formatMaxDecimalString } from '../../src/domain/amounts/fee-plan.ts';
import { isStablecoinSymbol } from '../../src/domain/swap/catalog-controller.ts';
import { resolveWalletNativeBalanceForToken } from '../../src/domain/send/send-asset.ts';
import { escapeHtml, formatBal, formatTokenPrice, formatUsd, isValidHttpsUrl, shortenAddr } from '../../src/domain/shared/format.mjs';
import { normalizeWalletRecord } from '../../src/app/store/state-core.mjs';
import { resetFormFields, setHtmlIfChanged } from '../../src/app/store/dom.mjs';
import { EARN_API } from '../../src/app/store/earn.mjs';
import * as earnDomain from '../../src/domain/earn/index.ts';
import {
  formatLockTierLabel as domainFormatLockTierLabel,
  formatPoolApyText as domainFormatPoolApyText,
  formatPoolStakersText as domainFormatPoolStakersText
} from '../../src/domain/earn/ui-helpers.ts';
import { LIMIT_ADAPTER_PORTS, LIMIT_CONTRACT_PORTS } from '../../src/app/store/limit-ui.mjs';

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
let limitUi;
let earnApi;
let state;
let capturedPanel = null;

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

  const $ = (id) => domMap.get(id) || null;
  const wallet = normalizeWalletRecord({
    id: 'w_earn_limit_ui',
    mnemonic: MNEMONIC,
    nearNamedAccount: 'alice.near',
    nativeBalances: { near: 1.28456789, sol: 2, eth: 0 },
    nearNep141Balances: {},
    splBalances: {}
  });
  state = {
    lang: 'zh',
    wallets: [wallet],
    activeWalletId: wallet.id,
    limit: {
      chain: 'near',
      sellContract: 'token.rhealab.near',
      buyContract: 'otoken.rhealab.near',
      amountIn: '',
      targetRate: '',
      priceInverted: null,
      snappedPoint: null,
      splitTwoTicks: false,
      expiryDays: 7,
      ordersTab: 'active',
      pickerSide: null,
      liveMarketRate: null,
      poolInfo: null,
      dclStorageRegistered: null,
      evmAllowanceRaw: null,
      ordersActive: [],
      ordersHistory: [],
      ordersLoading: false,
      rateLimited: false,
      submitting: false,
      errorMsg: ''
    },
    staking: { selectedPoolId: 'rhea_rnear', filter: 'featured', search: '', lockDays: 181, amountIn: '', pools: null, updatedAt: null, lastTx: null, loading: false },
    getActiveWallet: () => state.wallets.find((w) => w && w.id === state.activeWalletId) || state.wallets[0] || null
  };
  const t = (zh, en) => (state.lang === 'en' ? en : zh);
  const showToast = (msg) => { const el = $('toast'); if (el) el.textContent = String(msg || ''); };
  const contracts = {
    EVM_CHAINS,
    STAKING_POOLS,
    findStakingPool,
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
  const limitOrders = {
    ...createNearLimitOrders({ getContracts: () => contracts, translate: t, errors: limitErrors, math: dclMath }),
    ...createSolanaLimitOrders({ getContracts: () => contracts, requestJson: async () => ({ ok: false }), getCryptoEngine: () => null, errors: limitErrors }),
    ...createEvmLimitOrders({ getContracts: () => contracts, getEthers: () => null, getState: () => state, requestJson: async () => ({ ok: false }), errors: limitErrors })
  };

  const limitHostCore = {
    $, getState: () => state, t, showToast, resetFormFields,
    getTokens: () => TOKEN_REGISTRY,
    getContracts: () => contracts,
    getLimitOrders: () => limitOrders,
    getSwapTokenCatalog: () => [],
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
      capturedPanel = { slotId: 'limit-orders-list', props: limitCore.buildLimitPanelProps(formVm) };
      return true;
    },
    peer: (name) => (name === 'renderLimitOrderView' ? () => limitUi.renderLimitOrderView() : null)
  };
  const limitCore = createLimitCore(limitHostCore);
  limitUi = createLimitOrdersUi({
    ...limitHostCore,
    core: limitCore,
    refreshOrders: async () => {},
    renderList: () => limitHostCore.pushPanel()
  });

  EARN_API.bindEarnHost({
    $,
    getState: () => state,
    getContracts: () => contracts,
    getTokens: () => TOKEN_REGISTRY,
    t,
    escapeHtml,
    shortenAddr,
    formatBal,
    isValidHttpsUrl,
    earnUiFn: (name) => (typeof earnDomain[name] === 'function' ? earnDomain[name] : null),
    getPoolIconUrl: () => '',
    formatPoolTvlDisplay: () => '--',
    formatPoolApyText: (p) => domainFormatPoolApyText(p, t),
    formatPoolStakersText: (p) => domainFormatPoolStakersText(p),
    formatLockTierLabel: (tier) => domainFormatLockTierLabel(tier, t),
    setHtmlIfChanged,
    openSheet: () => {},
    showToast,
    refreshAllBalancesAsync: async () => {},
    recordWalletActivity: () => {},
    ensureEthersLoaded: async () => null,
    getTxFlowChainName: (bc) => String(bc || '').toUpperCase(),
    verifySecurityAuthAsync: async () => true,
    renderTokenDetailSheet: () => {},
    renderPoolsList: () => {}
  });
  earnApi = EARN_API;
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

describe('限价单列表 · store 走 Domain（列表 DOM 已由 Preact 独占）', () => {
  function captureLimitPanelProps() {
    capturedPanel = null;
    return () => capturedPanel;
  }

  it('pushes active SOL orders plus a Domain-derived form view model instead of writing list HTML', () => {
    setSolOrders([SOL_OPEN], []);
    state.limit.ordersTab = 'active';
    const read = captureLimitPanelProps();
    limitUi.renderLimitOrderView();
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
    limitUi.renderLimitOrderView();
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
    limitUi.renderLimitOrderView();
    const call = read();
    expect(call.props.cancellingOrderId).toBe('order-open');
    // 判定仍是 Domain 单源：在途请求下该订单不可撤（按钮只是置灰）
    expect(limitPriceDomain.canCancelLimitOrder({
      orderId: call.props.items[0].orderKey,
      isHistory: call.props.isHistory,
      inFlight: Boolean(call.props.cancellingOrderId)
    })).toBe(false);
    state.limit.cancellingOrderId = '';
  });
});

describe('Earn · store 走 Domain', () => {
  it('fills Max with balance minus gas reserve, floored to 6 decimals', () => {
    state.staking.selectedPoolId = 'metapool_stnear';
    state.staking.pools = null;
    earnApi.setEarnMaxAmount();
    expect(domMap.get('earn-amount-in').value).toBe('1.234567');
  });

  it('shows -- for the estimate when the pool has no real rate', () => {
    state.staking.selectedPoolId = 'rate_missing_pool';
    state.staking.pools = [{ id: 'rate_missing_pool', name: 'A', inSymbol: 'AAA', outSymbol: 'BBB', chain: 'near', rate: null }];
    domMap.get('earn-amount-in').value = '2';
    earnApi.updateEarnEstimatedOut();
    expect(domMap.get('earn-est-out').textContent).toBe('--');
  });

  it('maps the lock notice through the domain kind code', () => {
    earnApi.selectStakingPool('rhea_orhea_convert');
    expect(domMap.get('earn-lockup-notice').textContent).toContain('15~181');
  });
});
