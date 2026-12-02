// 真实行为测试：发送页在“余额不足”时必须在本地拒绝 —— 零 fetch、零签名、零报价请求。
// 直接加载 ESM store/send-sheet.mjs 并注入 Domain/Chains/Infra 端口触发 executeUnifiedSend。
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createSendSheet } from '../../src/app/store/send-sheet.mjs';
import { EVM_CHAIN_KEYS } from '../../src/app/store/send-host.mjs';
import { resetFormFields } from '../../src/app/store/dom.mjs';
import { normalizeWalletRecord } from '../../src/app/store/state-core.mjs';
import * as sendDispatch from '../../src/domain/send/dispatch.mjs';
import { buildAllOnChainAssetGroups, DEFAULT_VISIBLE_SYMBOLS } from '../../src/domain/wallet/token-list.mjs';
import { createIntentsApi } from '../../src/domain/swap/intents-api.mjs';
import { formatBal, shortenAddr } from '../../src/domain/shared/format.mjs';
import { toBaseUnits, fromBaseUnits } from '../../src/domain/amounts/base-units.mjs';
import { resolveWalletChainBalance, validateSufficientChainBalance } from '../../src/domain/amounts/balance-guard.mjs';
import * as evmRegistry from '../../src/chains/evm/registry.mjs';
import { readMergedGasBuffers } from '../../src/chains/shared/config.mjs';
import * as infra from '../../src/infra/index.mjs';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.mjs';
import { crypto as cryptoEngine } from '../../src/infra/crypto/index.mjs';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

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
    children: [],
    parentNode: null,
    _classes: new Set(),
    style: { color: '', setProperty() {}, removeProperty() {} },
    appendChild(child) {
      if (child) {
        child.parentNode = el;
        el.children.push(child);
        if (child.id) domMap.set(child.id, child);
      }
      return child;
    },
    insertBefore(child) {
      return el.appendChild(child);
    },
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
    click() { if (typeof el.onclick === 'function') el.onclick(); }
  };
  el.classList = makeClassList(el);
  return el;
}

const domMap = new Map();
let env = null;

function installDomEnv() {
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
  return () => {
    delete globalThis.document;
    delete globalThis.window;
  };
}

let sendApi;
let state;
let intents;
let contracts;

beforeAll(() => {
  for (const [id, tag] of [
    ['send-asset-select', 'select'],
    ['send-source-select', 'select'],
    ['send-amount-input', 'input'],
    ['send-recipient-input', 'input'],
    ['send-detected-net', 'div'],
    ['send-evm-chain-row', 'div'],
    ['send-evm-chain-pills', 'div'],
    ['send-route-preview', 'div'],
    ['send-gas-fix-banner', 'div'],
    ['send-gas-fix-text', 'div'],
    ['send-available-bal', 'div'],
    ['send-tx-receipt', 'div'],
    ['btn-send-max', 'button'],
    ['btn-confirm-send', 'button'],
    ['btn-send-gas-fix', 'button'],
    ['sheet-send', 'div'],
    ['sheet-backdrop', 'div'],
    ['toast', 'div']
  ]) {
    domMap.set(id, makeElement(id, tag));
  }
  env = installDomEnv();

  const $ = (id) => domMap.get(id) || null;
  const wallet = normalizeWalletRecord({
    id: 'w_send_wiring',
    mnemonic: MNEMONIC,
    nearNamedAccount: 'alice.near',
    nativeBalances: { near: 1.0, sol: 0, eth: 0 },
    nearNep141Balances: {},
    splBalances: {},
    solAtaMints: {}
  });
  state = {
    lang: 'en',
    wallets: [wallet],
    activeWalletId: wallet.id,
    liveTokens: [],
    send: { symbol: 'NEAR', chainKey: 'near', assetId: 'nep141:wrap.near', recipient: '', amount: '', detectedNetwork: null, quote: null, _liveGas: null },
    getActiveWallet: () => state.wallets.find((w) => w && w.id === state.activeWalletId) || state.wallets[0] || null,
    getWalletErc20Balance: () => 0
  };
  const t = (zh, en) => (state.lang === 'en' ? en : zh);
  const showToast = (msg) => { const el = $('toast'); if (el) el.textContent = String(msg || ''); };
  const DEFAULT_GAS_BUFFERS = readMergedGasBuffers(() => evmRegistry);
  intents = createIntentsApi({ root: globalThis, getInfra: () => infra });
  contracts = {
    EVM_CHAINS: evmRegistry.EVM_CHAINS,
    DEFAULT_GAS_BUFFERS,
    toBaseUnits,
    fromBaseUnits,
    resolveWalletChainBalance,
    validateSufficientChainBalance,
    ensureWalletSigningKeysAsync: async (w) => w,
    signAndSendNearTransfer: async () => ({ txHash: 'tx_ok_default' })
  };

  sendApi = createSendSheet({
    $,
    getState: () => state,
    getTokens: () => TOKEN_REGISTRY,
    getContracts: () => contracts,
    getIntents: () => intents,
    getCrypto: () => cryptoEngine,
    t,
    showToast,
    formatBal,
    shortenAddr,
    toUserFriendlyError: (err, zh) => String((err && err.message) || zh),
    resetFormFields,
    ensureEthersLoaded: async () => null,
    buildAllOnChainAssetGroups: (w) => buildAllOnChainAssetGroups(w, {
      dexChainTokens: TOKEN_REGISTRY.DEX_CHAIN_TOKENS || {},
      unifiedCoreTokens: TOKEN_REGISTRY.UNIFIED_CORE_TOKENS || [],
      liveTokens: [],
      priceFor: () => null,
      chainNameFor: (bc) => TOKEN_REGISTRY.getChainMeta(bc)?.name || '',
      erc20BalanceFor: () => 0
    }),
    recordWalletActivity: () => {},
    applyOptimisticChainSpend: () => {},
    verifySecurityAuthAsync: async () => true,
    refreshAllBalancesAsync: async () => {},
    resetSendTxReceipt: () => {},
    renderSendTxReceipt: () => {},
    buildSendTxFlowPlan: () => ({ steps: [] }),
    evmChainKeys: EVM_CHAIN_KEYS,
    defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
    getCrossQuoteTimer: () => null,
    setCrossQuoteTimer: () => {},
    getFramework: () => ({ ...sendDispatch, setPanelProps: () => {} })
  });
});

afterAll(() => {
  vi.restoreAllMocks();
  if (env) env();
});

function selectNearSource() {
  // 不指定源链条目：getSelectedSendAsset 会按 symbolKey=NEAR 命中余额条目。
  domMap.get('send-asset-select').value = 'NEAR';
  domMap.get('send-source-select').value = '';
}

describe('send wiring · 余额不足时零网络/零签名', () => {
  it('NEAR 余额 1.0 转 2.0：本地拒绝，无 fetch、无签名、无报价', async () => {
    selectNearSource();
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    const signSpy = vi.spyOn(contracts, 'signAndSendNearTransfer').mockResolvedValue({ txHash: 'should_not_happen' });
    const ensureSpy = vi.spyOn(contracts, 'ensureWalletSigningKeysAsync').mockResolvedValue(null);
    const quoteSpy = vi.spyOn(intents, 'quoteIntentSwapOrWithdraw').mockResolvedValue({ ok: true });
    try {
      domMap.get('send-recipient-input').value = 'bob.near';
      domMap.get('send-amount-input').value = '2';
      await sendApi.executeUnifiedSend();

      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(signSpy).toHaveBeenCalledTimes(0);
      expect(ensureSpy).toHaveBeenCalledTimes(0);
      expect(quoteSpy).toHaveBeenCalledTimes(0);
      expect(domMap.get('toast').textContent).toMatch(/余额不足|balance insufficient|手续费/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('金额精度超限：在本地拒绝，无 fetch、无签名', async () => {
    selectNearSource();
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    const signSpy = vi.spyOn(contracts, 'signAndSendNearTransfer').mockResolvedValue({ txHash: 'should_not_happen' });
    try {
      domMap.get('send-recipient-input').value = 'bob.near';
      domMap.get('send-amount-input').value = '0.0000000000000000000000001';
      await sendApi.executeUnifiedSend();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(signSpy).toHaveBeenCalledTimes(0);
      expect(domMap.get('toast').textContent).toMatch(/精度|decimal/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('重复提交拦截：同一意图在途时第二次调用直接返回', async () => {
    selectNearSource();
    const calls = [];
    const signSpy = vi.spyOn(contracts, 'signAndSendNearTransfer').mockImplementation(async (arg) => {
      calls.push(arg);
      return { txHash: 'tx_ok_1' };
    });
    vi.spyOn(contracts, 'ensureWalletSigningKeysAsync').mockResolvedValue(null);
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' }));
    try {
      domMap.get('send-recipient-input').value = 'bob.near';
      domMap.get('send-amount-input').value = '0.5';
      const first = sendApi.executeUnifiedSend();
      const second = sendApi.executeUnifiedSend();
      await Promise.all([first, second]);
      expect(calls.length, '并发两次提交只能有一次真实签名/广播').toBe(1);
      expect(signSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('send wiring · 余额不足文案（本地拦截口径）', () => {
  it('中文环境：toast 含「余额不足 (当前可用:」，零 fetch/签名/报价', async () => {
    selectNearSource();
    const prevLang = state.lang;
    state.lang = 'zh';
    const fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    const signSpy = vi.spyOn(contracts, 'signAndSendNearTransfer').mockResolvedValue({ txHash: 'should_not_happen' });
    const quoteSpy = vi.spyOn(intents, 'quoteIntentSwapOrWithdraw').mockResolvedValue({ ok: true });
    try {
      domMap.get('send-recipient-input').value = 'bob.near';
      domMap.get('send-amount-input').value = '2';
      await sendApi.executeUnifiedSend();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(signSpy).toHaveBeenCalledTimes(0);
      expect(quoteSpy).toHaveBeenCalledTimes(0);
      // 唯一文案实现在 Domain（balance-guard）：`<币种> 余额不足 (当前可用: X 币种)`。
      expect(domMap.get('toast').textContent).toContain('余额不足 (当前可用:');
      expect(domMap.get('toast').textContent).toContain('NEAR');
    } finally {
      state.lang = prevLang;
      globalThis.fetch = origFetch;
    }
  });
});
