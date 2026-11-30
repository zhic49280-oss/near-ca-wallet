'use strict';

/**
 * C3-SWAP-EXEC 接线测试：旧分片必须优先调用 Domain 实现（这里注入带 spy 的 Domain 门面），
 * 并在 Domain 符号缺失时显式回退旧实现 + console.warn 留痕（不得静默）。
 */

const { test, assert, uiController, state, tokenRegistry, TEST_MNEMONIC } = require('./helpers.js');
const cryptoEngine = require('../src/crypto-engine.js');

function makeDom() {
  const domMap = new Map();
  const mkEl = (id) => {
    const el = {
      id,
      textContent: '',
      innerHTML: '',
      value: '',
      disabled: false,
      title: '',
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
        toggle(c, on) { if (on === undefined ? !this._set.has(c) : on) this._set.add(c); else this._set.delete(c); }
      },
      getAttribute: () => null,
      setAttribute: () => {},
      addEventListener: () => {}
    };
    domMap.set(id, el);
    return el;
  };
  [
    'swap-amount-in', 'swap-amount-out', 'swap-from-token-btn', 'swap-to-token-btn',
    'swap-from-balance', 'swap-to-balance', 'swap-from-net-label', 'swap-to-net-label',
    'swap-auto-route-badge', 'swap-quote-route', 'swap-quote-fee', 'swap-usd-in', 'swap-usd-out',
    'swap-error-banner', 'swap-recipient-input', 'btn-execute-swap', 'swap-gas-reserve-label',
    'swap-details-summary', 'swap-flip-btn'
  ].forEach(mkEl);
  domMap.get('swap-error-banner').classList.add('hidden');
  globalThis.document = {
    getElementById: (id) => domMap.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  return domMap;
}

async function seedWallet() {
  const keys = await cryptoEngine.deriveAllChainKeysAsync(TEST_MNEMONIC);
  const w = state.normalizeWalletRecord({
    id: 'w_swap_exec',
    mnemonic: TEST_MNEMONIC,
    nearNamedAccount: 'alice.near',
    nearPublicKey: keys.nearPublicKey,
    nearPrivateKey: keys.nearPrivateKey,
    nativeBalances: { near: 1 },
    nearNep141Balances: {}
  });
  state.wallets = [w];
  state.activeWalletId = w.id;
  state.lang = 'zh';
  const wrap = tokenRegistry.UNIFIED_CORE_TOKENS.find((t) => t.blockchain === 'near' && t.symbol === 'NEAR');
  const usdc = tokenRegistry.UNIFIED_CORE_TOKENS.find((t) => t.blockchain === 'near' && t.symbol === 'USDC');
  state.swap.fromAssetId = wrap.assetId;
  state.swap.toAssetId = usdc.assetId;
  state.swap.amountIn = '1';
  state.swap.quoteData = null;
  state.swap.activeOrder = null;
  state.swap._executing = false;
  state.swap._lastError = '';
  return w;
}

test('C3-SWAP-EXEC: renderSwapView 与 executeActiveSwap 优先调用 Domain 实现', async () => {
  const dom = makeDom();
  const w = await seedWallet();
  const prevFw = globalThis.NearCAFramework;
  const prevFetch = globalThis.fetch;
  const calls = { badge: 0, block: 0 };
  let fetchCalls = 0;
  // 门面只需提供 buildSwapQuoteView（Domain 桥的就绪标记）+ 被测符号。
  globalThis.NearCAFramework = Object.assign({}, prevFw, {
    buildSwapQuoteView: () => null,
    resolveSwapRouteBadgeText: (args, deps) => {
      calls.badge += 1;
      assert.equal(typeof deps.t, 'function', 'i18n must be injected into Domain');
      assert.equal(deps.shortNameOf('near'), 'NEAR');
      return 'DOMAIN_BADGE';
    },
    shouldBlockNewSwap: () => { calls.block += 1; return true; }
  });
  globalThis.fetch = () => { fetchCalls += 1; throw new Error('network must not be touched'); };
  try {
    uiController.renderSwapView();
    const fetchAfterRender = fetchCalls;
    assert.equal(dom.get('swap-auto-route-badge').textContent, 'DOMAIN_BADGE');
    assert.equal(calls.badge, 1, 'Domain badge helper must be called exactly once');

    state.swap.activeOrder = {
      walletId: w.id,
      status: 'PENDING_DEPOSIT',
      followUpBridgeOut: { recipient: 'alice.near' }
    };
    await uiController.executeActiveSwap();
    assert.equal(calls.block, 1, 'Domain shouldBlockNewSwap must gate the swap');
    assert.equal(fetchCalls, fetchAfterRender, 'blocked swap must not fire any network request');
    assert.equal(state.swap._executing, false, 'blocked swap must not enter executing state');
  } finally {
    globalThis.NearCAFramework = prevFw;
    globalThis.fetch = prevFetch;
    state.swap.activeOrder = null;
  }
});

test('C3-SWAP-EXEC: Domain 符号缺失时显式回退旧实现并 console.warn 留痕', async () => {
  const dom = makeDom();
  await seedWallet();
  const prevFw = globalThis.NearCAFramework;
  const prevWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  // 重新加载一份 ui-controller，让 Domain 桥缓存按缺失符号重新解析。
  const entry = require.resolve('../src/ui-controller.js');
  delete require.cache[entry];
  const freshUi = require('../src/ui-controller.js');
  globalThis.NearCAFramework = Object.assign({}, prevFw, { buildSwapQuoteView: () => null });
  delete globalThis.NearCAFramework.resolveSwapRouteBadgeText;
  try {
    freshUi.renderSwapView();
    assert.equal(dom.get('swap-auto-route-badge').textContent, 'NEAR 最优路由');
    assert.ok(
      warnings.some((w) => w.includes('Domain resolveSwapRouteBadgeText unavailable')),
      `expected explicit fallback warning, got: ${warnings.join(' | ')}`
    );
  } finally {
    globalThis.NearCAFramework = prevFw;
    console.warn = prevWarn;
    delete require.cache[entry];
    require('../src/ui-controller.js');
  }
});
