// UI 层 · 兑换状态外观（src/app/store/swap-state.mjs）真实行为测试。
// 覆盖：目录缓存、币种解析、可用余额、收件人锁定、Gas 预留行、滑点摘要、价格影响、USD 估算与执行依赖。
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as swapIndex from '../../src/domain/swap/index.mjs';
import {
  SWAP_LIVE_GAS_TTL_MS,
  createSwapState,
  getSwapDomainModules
} from '../../src/app/store/swap-state.mjs';

const NEAR_TOK = {
  assetId: 'nep141:wrap.near', blockchain: 'near', symbol: 'NEAR',
  contractAddress: 'wrap.near', decimals: 24, networkName: 'NEAR'
};
const NEAR_USDC = {
  assetId: 'nep141:usdc.near', blockchain: 'near', symbol: 'USDC',
  contractAddress: 'usdc.near', decimals: 6, networkName: 'NEAR'
};
const SOL_JUP = {
  assetId: 'sol:jup', blockchain: 'sol', symbol: 'JUP',
  contractAddress: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', decimals: 6, networkName: 'Solana'
};
const BASE_ETH = {
  assetId: 'evm:base:native', blockchain: 'base', symbol: 'ETH',
  contractAddress: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', decimals: 18, networkName: 'Base'
};

const WALLET = {
  id: 'w1',
  nearNamedAccount: 'alice.near',
  nearAddress: 'a'.repeat(64),
  solAddress: 'SolAlice1111',
  evmAddress: '0x1111111111111111111111111111111111111111',
  balances: { NEAR: 4.2, USDC: 50, JUP: 3 }
};

const zhT = (zh) => zh;

function makeElement(id, tag = 'div') {
  const classes = new Set(['hidden']);
  return {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    textContent: '',
    disabled: false,
    _attrs: {},
    _classes: classes,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, force) => {
        const on = force === undefined ? !classes.has(n) : Boolean(force);
        if (on) classes.add(n); else classes.delete(n);
        return on;
      }
    },
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return this._attrs[k] ?? null; },
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

function makeHarness({ swap = {}, coreTokens = [NEAR_TOK, NEAR_USDC], dexTokens = [SOL_JUP], prices = { NEAR: 5, USDC: 1, JUP: 2, PRL: 0.5 } } = {}) {
  const dom = new Map();
  const state = {
    swap: Object.assign({ fromAssetId: 'nep141:wrap.near', toAssetId: 'nep141:usdc.near', slippageBps: 100, gasReserveMode: 'auto', recipientAddress: '' }, swap),
    dynamicSolTokens: [],
    liveTokens: [],
    getActiveWallet: () => WALLET,
    wallets: [WALLET]
  };
  const tokens = { UNIFIED_CORE_TOKENS: coreTokens, DEX_CHAIN_TOKENS: { sol: dexTokens } };
  const catalogApi = { updateSwapPrimaryButtonState: vi.fn() };
  const deps = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    getTokens: () => tokens,
    getContracts: () => ({ resolveWalletEvmSender: (w) => (w ? w.evmAddress : '') }),
    getIntents: () => ({ resolveOneClickAssetId: () => null, fromBaseUnits: (raw, dec) => String(Number(raw) / (10 ** dec)) }),
    t: zhT,
    evmChainKeys: ['base', 'arc', 'eth'],
    getSymbolPrice: (sym) => (prices[sym] === undefined ? null : prices[sym]),
    formatBal: (n, dp = 6) => (Number.isFinite(Number(n)) ? String(Number(Number(n).toFixed(dp))) : '--'),
    formatUsd: (n) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '--' : `$${Number(n).toFixed(2)}`),
    getTokenUnitPrice: (tok) => (tok && prices[tok.symbol] !== undefined ? prices[tok.symbol] : null),
    getWalletNativeBalanceForToken: (w, bc, sym) => (w && w.balances && w.balances[sym] !== undefined ? w.balances[sym] : null),
    getSwapCatalogApi: () => catalogApi
  };
  const api = createSwapState(deps);
  return { api, deps, state, tokens, dom, catalogApi, prices };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('目录与币种解析', () => {
  it('目录按核心币/PRL/DEX 币顺序构建并记忆化，PRL 价格变化才重建', () => {
    const env = makeHarness();
    const first = env.api.getSwapTokenCatalog();
    const second = env.api.getSwapTokenCatalog();
    expect(second).toBe(first);
    expect(first.map((x) => x.symbol)).toEqual(['NEAR', 'USDC', 'PRL', 'JUP']);
    expect(first.find((x) => x.symbol === 'PRL').price).toBe(0.5);

    env.prices.PRL = 0.9;
    const third = env.api.getSwapTokenCatalog();
    expect(third).not.toBe(first);
    expect(third.find((x) => x.symbol === 'PRL').price).toBe(0.9);

    env.api.resetSwapStateModule();
    expect(env.api.getSwapTokenCatalog()).not.toBe(third);
  });

  it('resolveSwapToken 命中 assetId，未命中回落下标币种', () => {
    const env = makeHarness();
    expect(env.api.resolveSwapToken('nep141:usdc.near').symbol).toBe('USDC');
    expect(env.api.resolveSwapToken('unknown:asset', 1).symbol).toBe('USDC');
    expect(env.api.resolveSwapToken('unknown:asset', 99)).toBeNull();
  });

  it('可用余额走钱包余额读取函数；缺钱包或缺币种返回 null（不伪装成 0）', () => {
    const env = makeHarness();
    expect(env.api.getSwapTokenAvailableBalance(NEAR_TOK)).toBe(4.2);
    expect(env.api.getSwapTokenAvailableBalance(null)).toBeNull();
    expect(env.api.getSwapTokenAvailableBalance({ symbol: 'XYZ', blockchain: 'near' })).toBeNull();
  });

  it('同链合约兑换 / 原生币 / PRL 判定委托 Domain', () => {
    const env = makeHarness();
    expect(env.api.isSameChainContractSwap(NEAR_TOK, NEAR_USDC)).toBe(true);
    expect(env.api.isSameChainContractSwap(NEAR_TOK, SOL_JUP)).toBe(false);
    expect(env.api.isSwapTokenNative(BASE_ETH)).toBe(true);
    expect(env.api.isSwapTokenNative(NEAR_USDC)).toBe(false);
    expect(env.api.isPrlSwapToken({ symbol: 'PRL', blockchain: 'prl' })).toBe(true);
  });

  it('getSwapDomain/getSwapControllers 暴露与 Domain 出口同一份实现', () => {
    const env = makeHarness();
    expect(env.api.getSwapDomain().buildSwapTokenCatalog).toBe(swapIndex.buildSwapTokenCatalog);
    expect(env.api.getSwapControllers().createSwapOrderController).toBe(swapIndex.createSwapOrderController);
    expect(getSwapDomainModules()).toContain('./domain/swap/form-state.mjs');
    expect(env.api.getSwapExecutionBridge().getTargetChainGasReserveInfo).toBe(swapIndex.getTargetChainGasReserveInfo);
    expect(env.api.SWAP_LIVE_GAS_TTL_MS).toBe(SWAP_LIVE_GAS_TTL_MS);
  });
});

describe('收件人输入状态', () => {
  it('跨链到 Solana SPL（非 1Click 直连）锁定为本人地址', () => {
    const env = makeHarness();
    const input = makeElement('swap-recipient-input', 'input');
    const contacts = makeElement('swap-recipient-contacts-btn', 'button');
    env.dom.set('swap-recipient-input', input);
    env.dom.set('swap-recipient-contacts-btn', contacts);

    const locked = env.api.syncSwapRecipientInputState(WALLET, NEAR_TOK, SOL_JUP);

    expect(locked).toBe(true);
    expect(input.disabled).toBe(true);
    expect(contacts.disabled).toBe(true);
    expect(input.value).toBe('SolAlice1111');
  });

  it('NEAR→NEAR 第三方地址在报价前仍可编辑且不被覆盖', () => {
    const env = makeHarness({ swap: { recipientAddress: 'bob.near' } });
    const input = makeElement('swap-recipient-input', 'input');
    env.dom.set('swap-recipient-input', input);

    const locked = env.api.syncSwapRecipientInputState(WALLET, NEAR_TOK, NEAR_USDC);

    expect(locked).toBe(false);
    expect(input.disabled).toBe(false);
    expect(input.value).toBe('bob.near');
  });

  it('缺少输入框时返回 false 且不改 State', () => {
    const env = makeHarness();
    expect(env.api.syncSwapRecipientInputState(WALLET, NEAR_TOK, SOL_JUP)).toBe(false);
    expect(env.state.swap.recipientAddress).toBe('');
  });

  it('isCustomThirdPartySwapRecipient 用当前收件人判断第三方地址', () => {
    const env = makeHarness({ swap: { recipientAddress: 'bob.near' } });
    expect(env.api.isCustomThirdPartySwapRecipient(WALLET, NEAR_USDC)).toBe(true);
    env.state.swap.recipientAddress = 'alice.near';
    expect(env.api.isCustomThirdPartySwapRecipient(WALLET, NEAR_USDC)).toBe(false);
  });
});

describe('滑点摘要 / Gas 预留行 / 详情开关', () => {
  it('摘要与滑点同源（bps → 百分比）', () => {
    const env = makeHarness();
    const sum = makeElement('swap-details-summary');
    env.dom.set('swap-details-summary', sum);
    env.api.updateSwapDetailsSummary();
    expect(sum.textContent).toBe('滑点 1%');

    env.state.swap.slippageBps = 250;
    env.api.updateSwapDetailsSummary();
    expect(sum.textContent).toBe('滑点 2.5%');
  });

  it('toggleSwapDetails 切换 body 隐藏态并同步 aria-expanded', () => {
    const env = makeHarness();
    const body = makeElement('swap-details-body');
    const btn = makeElement('swap-details-toggle', 'button');
    env.dom.set('swap-details-body', body);
    env.dom.set('swap-details-toggle', btn);

    env.api.toggleSwapDetails();
    expect(body.classList.contains('hidden')).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    env.api.toggleSwapDetails();
    expect(body.classList.contains('hidden')).toBe(true);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('setSwapGasReserveMode 切换模式、重算净输出并刷新按钮态', () => {
    const env = makeHarness({ swap: { amountIn: '2', amountOut: '9', quoteData: { amountOutFormatted: '9.5', amountOutUsd: 19 } } });
    const amountOutEl = makeElement('swap-amount-out', 'input');
    const usdOutEl = makeElement('swap-usd-out');
    const row = makeElement('swap-gas-reserve-row');
    env.dom.set('swap-amount-out', amountOutEl);
    env.dom.set('swap-usd-out', usdOutEl);
    env.dom.set('swap-gas-reserve-row', row);
    env.dom.set('swap-details-summary', makeElement('swap-details-summary'));

    env.api.setSwapGasReserveMode('extra');

    expect(env.state.swap.gasReserveMode).toBe('extra');
    expect(env.state.swap.amountOut).toBe('9.5');
    expect(amountOutEl.value).toBe('9.5');
    expect(usdOutEl.textContent).toBe('$19.00');
    // NEAR→NEAR 无目标链 DEX 阶段，预留行保持隐藏
    expect(row.classList.contains('hidden')).toBe(true);
    expect(env.catalogApi.updateSwapPrimaryButtonState).toHaveBeenCalledTimes(1);

    env.api.setSwapGasReserveMode('nonsense');
    expect(env.state.swap.gasReserveMode).toBe('auto');
  });
});

describe('价格影响与 USD 估算', () => {
  it('价格影响横幅按 Domain 阈值切换 hidden / is-critical 并写入文案', () => {
    const env = makeHarness({ swap: { quoteData: { amountOut: '80' }, amountOut: '80', _usdInVal: 100, _usdOutVal: 80 } });
    const banner = makeElement('swap-price-impact-banner');
    env.dom.set('swap-price-impact-banner', banner);

    const impact = env.api.updateSwapPriceImpactUI();

    expect(impact.pct).toBeCloseTo(20, 5);
    expect(banner.classList.contains('hidden')).toBe(false);
    expect(banner.classList.contains('is-critical')).toBe(true);
    expect(banner.textContent).toContain('20');
  });

  it('无有效报价时横幅隐藏且不误报', () => {
    const env = makeHarness({ swap: { quoteData: null, amountOut: '' } });
    const banner = makeElement('swap-price-impact-banner');
    env.dom.set('swap-price-impact-banner', banner);

    expect(env.api.updateSwapPriceImpactUI()).toEqual({ pct: null, level: 'none', usdIn: null, usdOut: null });
    expect(banner.classList.contains('hidden')).toBe(true);
    expect(banner.textContent).toBe('');
  });

  it('无横幅节点时返回 null（不抛错）', () => {
    const env = makeHarness();
    expect(env.api.updateSwapPriceImpactUI()).toBeNull();
  });

  it('USD 估算：有金额写 in、无输出金额显示 -- 且不伪造报价', () => {
    const env = makeHarness({ swap: { amountIn: '2', amountOut: '' } });
    const usdIn = makeElement('swap-usd-in');
    const usdOut = makeElement('swap-usd-out');
    env.dom.set('swap-usd-in', usdIn);
    env.dom.set('swap-usd-out', usdOut);

    env.api.updateSwapUsdEstimates();

    expect(env.state.swap._usdInVal).toBe(10);
    expect(usdIn.textContent).toBe('$10.00');
    expect(env.state.swap._usdOutVal).toBeNull();
    expect(usdOut.textContent).toBe('--');
  });

  it('computeSwapPriceImpact 委托 Domain（负影响夹到 0 以外的真实值）', () => {
    const env = makeHarness();
    expect(env.api.computeSwapPriceImpact(100, 97).pct).toBeCloseTo(3, 5);
  });
});

describe('执行依赖与实时 Gas', () => {
  it('getSwapExecutionDeps 携带 TTL / 链键 / base units 换算与实时 Gas 读取', () => {
    const env = makeHarness({ swap: { _destDexLiveGas: { key: 'live' } } });
    const deps = env.api.getSwapExecutionDeps();
    expect(deps.destGasTtlMs).toBe(SWAP_LIVE_GAS_TTL_MS);
    expect(deps.evmChainKeys).toEqual(['base', 'arc', 'eth']);
    expect(deps.now()).toBeTypeOf('number');
    expect(deps.fromBaseUnits('1000000', 6)).toBe('1');
    expect(deps.getDestDexLiveGas()).toEqual({ key: 'live' });
  });

  it('getFreshSwapLiveGas 只认同一 key 且未过期（15s TTL）', () => {
    vi.useFakeTimers();
    try {
      const env = makeHarness();
      const now = Date.now();
      env.state.swap._liveGas = { key: 'k1', ts: now, data: { ok: true } };
      expect(env.api.getFreshSwapLiveGas('k1')).toEqual({ ok: true });
      expect(env.api.getFreshSwapLiveGas('k2')).toBeNull();

      vi.advanceTimersByTime(SWAP_LIVE_GAS_TTL_MS + 1);
      expect(env.api.getFreshSwapLiveGas('k1')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
