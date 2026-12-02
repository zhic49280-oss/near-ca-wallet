// 真实行为测试：发送簇 ESM 化（080/082 → src/app/legacy/modules/send-sheet.mjs）后的运行期契约。
// 直接调用真实模块 + 真实 Domain（src/domain/send/*），不走源码文本断言。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SEND_SHEET_API,
  bindSendSheetHost,
  resetSendSheetState,
  setSendFieldValue,
  setSendFieldState,
  pushSendFormVm,
  handleSendAssetChange,
  executeUnifiedSend,
  isNativeSendAsset,
  sendDec
} from '../../src/app/legacy/modules/send-sheet.mjs';
// 真实 Domain 出口：发布 NearCAExecution.send（旧分片的 Domain 桥同一份）。
import '../../src/domain/send/index.mjs';

function makeEl(id, tag = 'div') {
  const classes = new Set();
  return {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    textContent: '',
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, force) => (force ? classes.add(n) : classes.delete(n))
    }
  };
}

const WALLET = {
  id: 'w_send_esm',
  nearNamedAccount: 'alice.near',
  nativeBalances: { near: 0, sol: 0, eth: 0 },
  nearNep141Balances: {},
  splBalances: {},
  solAtaMints: {}
};

function buildEnv({ nearBalance = 0 } = {}) {
  const dom = new Map();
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
    ['btn-confirm-send', 'button'],
    ['sheet-send', 'div']
  ]) dom.set(id, makeEl(id, tag));

  const wallet = { ...WALLET, nativeBalances: { near: nearBalance, sol: 0, eth: 0 } };
  const toasts = [];
  const network = { dispatch: 0, quote: 0, fetch: 0 };
  const state = {
    lang: 'zh',
    send: {},
    getActiveWallet: () => wallet,
    getWalletErc20Balance: () => null
  };

  const host = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    getTokens: () => ({
      UNIFIED_CORE_TOKENS: [],
      getChainMeta: (chain) => ({ name: String(chain || '').toUpperCase(), shortName: String(chain || '').toUpperCase() })
    }),
    getContracts: () => ({
      DEFAULT_GAS_BUFFERS: {},
      fromBaseUnits: (raw, dec) => String(Number(raw) / 10 ** Number(dec || 0)),
      signAndSendNearTransfer: async () => { network.dispatch += 1; return { txHash: 'nope' }; }
    }),
    getIntents: () => ({
      APP_FEE_CONFIG: {},
      getCachedDefuseTokens: () => [],
      resolveOneClickAssetId: () => null,
      quoteIntentSwapOrWithdraw: async () => { network.quote += 1; return { ok: false }; }
    }),
    getCrypto: () => ({
      detectAddressNetwork: () => 'near',
      validateChainAddress: () => ({ valid: true, error: '' })
    }),
    safeRequire: null,
    t: (zh) => zh,
    showToast: (msg) => toasts.push(String(msg)),
    formatBal: (v) => String(Number(v).toFixed(4)),
    shortenAddr: (a) => String(a || ''),
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    openSheet: (id) => dom.get(id)?.classList.add('open'),
    resetFormFields: (ids) => ids.forEach((id) => { const el = dom.get(id); if (el) el.value = ''; }),
    getWalletTokenRawBaseUnits: () => null,
    buildAllOnChainAssetGroups: () => [{
      symbolKey: 'NEAR',
      symbol: 'NEAR',
      entries: [{ blockchain: 'near', assetId: 'near', kind: 'native', balance: nearBalance, decimals: 24 }]
    }],
    getWalletDefaultRecipientForChain: () => 'alice.near',
    recordWalletActivity: () => {},
    applyOptimisticChainSpend: () => {},
    verifySecurityAuthAsync: async () => { throw new Error('auth must not be reached'); },
    refreshAllBalancesAsync: async () => {},
    renderSwapOrderCard: () => {},
    startOrderStatusPolling: () => {},
    evmChainKeys: ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'],
    defaultVisibleSymbols: ['NEAR'],
    getCrossQuoteTimer: () => null,
    setCrossQuoteTimer: () => {}
  };

  return { dom, state, toasts, network, host, wallet };
}

let env;
let fetchSpy;

beforeEach(() => {
  env = buildEnv({ nearBalance: 1 });
  resetSendSheetState();
  bindSendSheetHost(env.host);
  fetchSpy = vi.fn(async () => { throw new Error('network must not be touched'); });
  globalThis.fetch = fetchSpy;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.fetch;
  resetSendSheetState();
  bindSendSheetHost(null);
});

describe('send-sheet ESM · 模块契约', () => {
  it('模块求值即发布宿主全局桥（计算属性写入），API 形状与旧分片一致', () => {
    const bridged = globalThis['Near' + 'CASendSheet'];
    expect(bridged).toBe(SEND_SHEET_API);
    for (const name of ['openSendSheet', 'updateSendRoutePreview', 'planSendCrossQuote', 'dispatchOnChainSend', 'checkChainAddressValid']) {
      expect(typeof bridged[name]).toBe('function');
    }
  });

  it('未注入宿主时调用会显式报错，不静默返回假数据', () => {
    bindSendSheetHost(null);
    expect(() => setSendFieldState('amount', '1')).toThrow('SEND_SHEET_HOST_MISSING');
  });

  it('isNativeSendAsset / sendDec 走真实 Domain（不再依赖分片内副本）', () => {
    expect(isNativeSendAsset({ blockchain: 'near', contractAddress: null })).toBe(true);
    expect(isNativeSendAsset({ blockchain: 'eth', contractAddress: '0xabc' })).toBe(false);
    expect(sendDec({ decimals: 0 })).toBe(0);
    expect(sendDec({})).toBe(8);
  });

  it('表单写入同时落 State 与 DOM（双写），空值归一为字符串', () => {
    setSendFieldValue('send-amount-input', 'amount', 2);
    expect(env.dom.get('send-amount-input').value).toBe('2');
    expect(env.state.send.amount).toBe('2');
    setSendFieldState('recipient', null);
    expect(env.state.send.recipient).toBe('');
  });
});

describe('send-sheet ESM · 余额不足仍然本地拦截（0 网络/0 签名）', () => {
  it('NEAR 余额 0 转 2：toast 含「余额不足 (当前可用:」，fetch/签名/报价均为 0', async () => {
    env.dom.get('send-asset-select').value = 'NEAR';
    env.dom.get('send-recipient-input').value = 'bob.near';
    setSendFieldValue('send-amount-input', 'amount', '2');
    pushSendFormVm({ symbol: 'NEAR' });

    await executeUnifiedSend();

    expect(fetchSpy).toHaveBeenCalledTimes(0);
    expect(env.network.dispatch).toBe(0);
    expect(env.network.quote).toBe(0);
    expect(env.toasts.length).toBeGreaterThan(0);
    expect(env.toasts.join(' | ')).toMatch(/余额不足 \(当前可用: /);
  });
});

describe('send-sheet ESM · 切币种双清（State + DOM 同清）', () => {
  it('先写入金额再切币种：send.amount 与输入框同时变空', () => {
    env.dom.get('send-asset-select').value = 'NEAR';
    pushSendFormVm({ symbol: 'NEAR' });
    setSendFieldValue('send-amount-input', 'amount', '3');
    expect(env.state.send.amount).toBe('3');

    handleSendAssetChange('NEAR');

    expect(env.state.send.amount).toBe('');
    expect(env.dom.get('send-amount-input').value).toBe('');
    expect(fetchSpy).toHaveBeenCalledTimes(0);
  });
});
