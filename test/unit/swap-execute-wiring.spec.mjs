// 真实行为测试：兑换执行入口准入必须调用 Domain 判定并在本地中止 ——
// 零金额 / 多段在途 都不得触发任何网络请求，也不得进入执行态。
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createSwapExecCore } from '../../src/domain/swap/exec-core.mjs';
import { createSwapState } from '../../src/app/store/swap-state.mjs';
import { createSwapCatalogFeature } from '../../src/domain/swap/catalog.mjs';
import { createSwapQuoteFeature } from '../../src/domain/swap/quote.mjs';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.mjs';
import { normalizeWalletRecord, setCryptoEngineResolver } from '../../src/app/store/state-core.mjs';
import { crypto as cryptoEngine } from '../../src/infra/crypto/index.mjs';
import { showToast, resetToastState } from '../../src/app/store/toast.mjs';
import { formatBal, formatUsd, formatTokenPrice, shortenAddr } from '../../src/domain/shared/format.mjs';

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
let execCore;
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

  setCryptoEngineResolver(() => cryptoEngine);
  const wallet = normalizeWalletRecord({
    id: 'w_swap_wiring',
    mnemonic: MNEMONIC,
    nearNamedAccount: 'alice.near',
    nativeBalances: { near: 10 },
    nearNep141Balances: {},
    splBalances: {},
    solAtaMints: {}
  });
  state = {
    wallets: [wallet],
    activeWalletId: wallet.id,
    lang: 'zh',
    liveTokens: [],
    dynamicSolTokens: [],
    swap: {
      fromAssetId: 'nep141:wrap.near',
      toAssetId: 'nep141:sol.omft.near',
      amountIn: '0',
      amountOut: '',
      slippageBps: 100,
      gasReserveMode: 'auto',
      recipientAddress: '',
      quoteData: null,
      activeOrder: null,
      _executing: false,
      _lastError: ''
    },
    getActiveWallet: () => state.wallets[0] || null
  };

  const $ = (id) => domMap.get(id) || null;
  const t = (zh, en) => (state.lang === 'zh' ? zh : en);
  let swapCatalog;
  let swapQuote;
  const swapState = createSwapState({
    $,
    getState: () => state,
    getTokens: () => TOKEN_REGISTRY,
    getContracts: () => ({}),
    getIntents: () => ({}),
    t,
    evmChainKeys: ['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood'],
    getSymbolPrice: () => null,
    formatBal,
    formatUsd,
    getTokenUnitPrice: () => null,
    getWalletNativeBalanceForToken: () => 10,
    getSwapCatalogApi: () => swapCatalog
  });
  swapCatalog = createSwapCatalogFeature({
    $,
    getState: () => state,
    getContracts: () => ({}),
    t,
    formatBal,
    formatUsd,
    evmChainKeys: ['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood'],
    getFramework: () => null,
    getDocument: () => globalThis.document,
    getTokenUnitPrice: () => null,
    getWalletNativeBalanceForToken: () => 10,
    getWalletChainNativeBalance: () => 10,
    getSwapStateApi: () => swapState,
    getSwapQuoteApi: () => swapQuote
  });
  swapQuote = createSwapQuoteFeature({
    $,
    getState: () => state,
    getTokens: () => TOKEN_REGISTRY,
    getContracts: () => ({}),
    getIntents: () => ({}),
    t,
    formatBal,
    formatUsd,
    formatTokenPrice,
    getTokenUnitPrice: () => null,
    escapeHtml: (s) => String(s || ''),
    getFramework: () => null,
    getDocument: () => globalThis.document,
    toUserFriendlyError: (err, zh) => (err && err.message) || zh || String(err || ''),
    resetFormFields: () => {},
    getSwapStateApi: () => swapState,
    getSwapCatalogApi: () => swapCatalog,
    getSwapOrdersApi: () => ({ renderSwapOrderCard: () => {}, renderSwapHistoryCard: () => {} })
  });
  execCore = createSwapExecCore({
    $,
    getState: () => state,
    getContracts: () => ({}),
    getIntents: () => ({}),
    t,
    showToast,
    shortenAddr,
    toUserFriendlyError: (err, zh) => (err && err.message) || zh || String(err || ''),
    getFramework: () => null,
    resolveSwapToken: swapState.resolveSwapToken,
    isSwapOriginSupported: swapState.isSwapOriginSupported,
    resetSwapQuoteDisplay: swapQuote.resetSwapQuoteDisplay,
    setSwapError: swapQuote.setSwapError,
    getSwapTokenAvailableBalance: swapState.getSwapTokenAvailableBalance,
    isSwapTokenNative: swapState.isSwapTokenNative,
    resolveEffectiveSwapGasPlan: swapCatalog.resolveEffectiveSwapGasPlan,
    isSameChainContractSwap: swapState.isSameChainContractSwap,
    isCustomThirdPartySwapRecipient: swapState.isCustomThirdPartySwapRecipient,
    isSwapMaxSweepActive: swapCatalog.isSwapMaxSweepActive,
    buildSwapLiveGasCacheKey: swapState.buildSwapLiveGasCacheKey,
    scaleSwapLiveGasUnits: swapCatalog.scaleSwapLiveGasUnits,
    updateSwapPrimaryButtonState: swapCatalog.updateSwapPrimaryButtonState,
    clearSwapAmountAndQuote: swapQuote.clearSwapAmountAndQuote,
    fetchLiveSwapQuoteAsync: swapQuote.fetchLiveSwapQuoteAsync,
    computeSwapPriceImpact: swapState.computeSwapPriceImpact,
    doesSwapRouteRequireSelfRecipient: swapState.doesSwapRouteRequireSelfRecipient,
    reconcileSwapLiveGasBeforeSignAsync: swapCatalog.reconcileSwapLiveGasBeforeSignAsync,
    validateSwapNearGasRequirement: swapState.validateSwapNearGasRequirement,
    getTargetChainGasReserveInfo: swapState.getTargetChainGasReserveInfo,
    resolveWalletEvmAddress: swapState.resolveWalletEvmAddress,
    getWalletDefaultRecipientForChain: swapState.getWalletDefaultRecipientForChain,
    isPrlSwapToken: swapState.isPrlSwapToken
  });
});

afterAll(() => {
  resetToastState();
  setCryptoEngineResolver(null);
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
      await execCore.executeActiveSwap();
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
      await execCore.executeActiveSwap();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(state.swap._executing).toBe(false);
      expect(domMap.get('toast').textContent).toContain('多段闪兑');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
