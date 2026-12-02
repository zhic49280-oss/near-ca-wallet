// 真实行为测试：040-balance-sync → src/app/legacy/modules/balance-sync.mjs（分片只剩薄桥）。
// 直接调用真实模块 + 真实 Domain（src/domain/wallet/{balance-sync,balance-sync-flow,balances}.mjs），断言：
// 1) 失败链保持 null（UI 显示 --，绝不写 0）；2) Domain 缺失时 fail-closed 且不动钱包余额；
// 3) 价格缺失返回 null（不是 0）；4) 乐观扣款/对账；5) 刷新在途标志（061 共享）与下拉刷新触发真实刷新。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bindBalanceSyncHost, resetBalanceSyncState, refreshAllBalancesAsync, getSymbolPrice, getTokenUnitPrice,
  requireBalanceSyncDomain, applyOptimisticChainSpend, reconcileFetchedChainBalance, computePtrPullDistance,
  initHomePullToRefresh, formatPoolTvlDisplay, BALANCE_SYNC_API
} from '../../src/app/legacy/modules/balance-sync.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const safeRequire = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));
const balanceSyncDomain = safeRequire('./domain/wallet/balance-sync.mjs');
const balanceSyncFlow = safeRequire('./domain/wallet/balance-sync-flow.mjs');
const balanceAggregate = safeRequire('./domain/wallet/balances.mjs');
const { syncWalletCompatBalances } = safeRequire('./app/store/state-core.mjs');

const execution = { balanceSync: balanceSyncDomain, balanceSyncFlow, balanceAggregate };

function makeClassList() {
  const classes = new Set();
  return {
    add: (...names) => names.forEach((n) => classes.add(n)),
    remove: (...names) => names.forEach((n) => classes.delete(n)),
    contains: (n) => classes.has(n),
    toggle: (n, force) => {
      const next = force === undefined ? !classes.has(n) : Boolean(force);
      if (next) classes.add(n); else classes.delete(n);
      return next;
    }
  };
}

function makeEl(id) {
  return {
    id,
    textContent: '',
    disabled: false,
    value: '',
    style: {},
    scrollTop: 0,
    classList: makeClassList(),
    listeners: {},
    addEventListener(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
    querySelector() { return null; }
  };
}

function buildEnv() {
  const dom = new Map(['btn-home-refresh', 'home-ptr-indicator', 'home-ptr-text', 'view-wallet', 'swap-from-balance', 'swap-to-balance']
    .map((id) => [id, makeEl(id)]));
  dom.get('btn-home-refresh').textContent = '刷新';
  const wallet = {
    id: 'w_bal',
    nearNamedAccount: 'alice.near',
    nearAddress: 'alice.near',
    solAddress: '',
    evmAddress: '',
    address: 'prl1example',
    btcAddress: '',
    nativeBalances: { near: null, prl: null }
  };
  const state = {
    lang: 'zh',
    activeTab: 'wallet',
    activeWalletId: wallet.id,
    liveTokens: [],
    dynamicSolTokens: [],
    pricesUpdatedAt: 0,
    staking: { pools: [], updatedAt: 0, loading: false },
    getActiveWallet: () => wallet,
    saveWallets() {},
    saveWalletsDebounced() {},
    saveCachedLiveTokens() {},
    setWalletErc20Balance() {},
    syncWalletCompatBalances
  };
  const flags = { seq: [], inflight: false };
  const network = { near: 0, pearl: 0, prices: 0 };
  const toasts = [];
  const host = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    getTokens: () => ({ UNIFIED_CORE_TOKENS: [], DEX_CHAIN_TOKENS: {} }),
    getIntents: () => ({
      fetchNearNativeBalance: async () => { network.near += 1; return 2; }
    }),
    getContracts: () => ({
      DEFAULT_GAS_BUFFERS: {},
      ensureWalletSigningKeysAsync: async () => ({}),
      fetchPearlNativeBalance: async () => { network.pearl += 1; throw new Error('pearl rpc down'); }
    }),
    getInfra: () => null,
    safeRequire,
    t: (zh) => zh,
    showToast: (msg) => toasts.push(String(msg)),
    toUserFriendlyError: (err, zh) => (err && err.message) || zh,
    formatBal: (v) => String(v),
    getExecution: () => execution,
    isRefreshing: () => flags.inflight,
    setRefreshing: (v) => { flags.inflight = Boolean(v); flags.seq.push(Boolean(v)); },
    refreshStakingMetrics: () => {},
    renderHeaderAndHero: () => {},
    renderUnifiedAssetList: () => {},
    renderSwapGasReserveRow: () => {},
    updateSwapUsdEstimates: () => {},
    updateSwapPrimaryButtonState: () => {},
    renderTokenDetailSheet: () => {},
    renderEarnView: () => {},
    renderReceiveSheet: () => {},
    renderSendSheet: null,
    renderSwapView: () => {},
    renderWalletView: () => {},
    renderAll: () => {},
    resolveSwapToken: () => null,
    getSwapTokenAvailableBalance: () => null
  };
  return { dom, state, wallet, host, flags, network, toasts };
}

let env;

beforeEach(() => {
  env = buildEnv();
  resetBalanceSyncState();
  bindBalanceSyncHost(env.host);
});

afterEach(() => {
  resetBalanceSyncState();
  bindBalanceSyncHost(null);
});

describe('balance-sync ESM · 模块契约与 fail-closed', () => {
  it('模块求值即发布宿主全局桥（计算属性写入），API 形状与旧分片一致', () => {
    expect(globalThis['Near' + 'CABalanceSync']).toBe(BALANCE_SYNC_API);
    for (const name of ['refreshAllBalancesAsync', 'getSymbolPrice', 'getTokenUnitPrice', 'applyOptimisticChainSpend',
      'reconcileFetchedChainBalance', 'computePtrPullDistance', 'initHomePullToRefresh', 'requireBalanceSyncDomain']) {
      expect(typeof BALANCE_SYNC_API[name]).toBe('function');
    }
  });

  it('未注入宿主时显式报错（不静默返回 0 / 假余额）', async () => {
    bindBalanceSyncHost(null);
    await expect(refreshAllBalancesAsync(false)).rejects.toThrow('BALANCE_SYNC_HOST_MISSING');
  });

  it('Domain 桥缺失时 fail-closed 抛带 code 的错误，且钱包余额保持 null', async () => {
    bindBalanceSyncHost({ ...env.host, getExecution: () => null, safeRequire: () => null });
    await expect(refreshAllBalancesAsync(false)).rejects.toMatchObject({ code: 'BALANCE_SYNC_FLOW_UNAVAILABLE' });
    expect(env.wallet.nativeBalances).toEqual({ near: null, prl: null });
    expect(env.network.near).toBe(0);
  });

  it('requireBalanceSyncDomain 走真实 Domain（不是分片内副本）', () => {
    expect(requireBalanceSyncDomain('probe')).toBe(balanceSyncDomain);
    bindBalanceSyncHost({ ...env.host, getExecution: () => null, safeRequire: () => null });
    expect(() => requireBalanceSyncDomain('probe')).toThrow(/余额同步模块不可用/);
  });
});

describe('balance-sync ESM · 失败链保持 null（红线：显示 --，绝不写 0）', () => {
  it('prl 抓取失败 → 余额保持 null、compat 余额为 null（不是 0），near 成功写入 2', async () => {
    const res = await refreshAllBalancesAsync(false);

    expect(res.ok).toBe(true);
    expect(env.wallet.nativeBalances.near).toBe(2);
    expect(env.wallet.nativeBalances.prl).toBe(null);
    expect(env.wallet.balance).toBe(null); // state-core: 非有限数字一律 null → UI 显示 --
    expect(res.syncSummary.failedChains).toEqual(['prl']);
    expect(env.network.pearl).toBe(1); // 真实抓取过一次，失败不吞
  });

  it('价格缺失返回 null 而不是 0；有真实 liveTokens 时返回价格', () => {
    expect(getSymbolPrice('NEAR')).toBe(null);
    expect(getTokenUnitPrice({ symbol: 'NEAR' })).toBe(null);
    expect(getTokenUnitPrice({ symbol: 'NEAR', price: 0 })).toBe(null);

    env.state.liveTokens = [{ symbol: 'NEAR', price: 1.5 }];
    expect(getSymbolPrice('NEAR')).toBe(1.5);
    expect(getTokenUnitPrice({ symbol: 'NEAR' })).toBe(1.5);
  });

  it('formatPoolTvlDisplay 缺数据时退化为 --（不写假 0）', () => {
    expect(formatPoolTvlDisplay({})).toBe('--');
  });
});

describe('balance-sync ESM · 乐观扣款 / 价格索引 / 共享刷新标志', () => {
  it('刷新期间把「在途」标志经宿主访问器置 true，结束后置 false（061 共享同一标志）', async () => {
    await refreshAllBalancesAsync(true);
    expect(env.flags.seq).toEqual([true, false]);
    expect(env.flags.inflight).toBe(false);
  });

  it('applyOptimisticChainSpend 立即扣减本金+手续费，随后陈旧 live 余额不会把余额顶回去', () => {
    env.wallet.nativeBalances.prl = 10;
    const optimistic = applyOptimisticChainSpend(env.wallet, 'prl', 3, 0.5, 'tx_1');
    expect(optimistic.nextBal).toBe(6.5);
    expect(env.wallet.nativeBalances.prl).toBe(6.5);

    // 链上还没结算（live 仍是旧值 10）：待确认支出保护，余额仍是 6.5。
    expect(reconcileFetchedChainBalance(env.wallet, 'prl', 10)).toBe(6.5);
    // 链上已结算到 6.5 附近：接受真实余额，不再顶回。
    expect(reconcileFetchedChainBalance(env.wallet, 'prl', 6.5)).toBe(6.5);
    // 抓取失败（null）原样返回 null，绝不当作 0。
    expect(reconcileFetchedChainBalance(env.wallet, 'prl', null)).toBe(null);
  });

  it('computePtrPullDistance 走 Domain 阻尼：<=0 为 0，正位移单调且不超过上限', () => {
    expect(computePtrPullDistance(-5)).toBe(0);
    expect(computePtrPullDistance(0)).toBe(0);
    const a = computePtrPullDistance(40, 68);
    const b = computePtrPullDistance(120, 68);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(68);
  });
});

describe('balance-sync ESM · 下拉刷新（后台同步不锁死手动下拉）', () => {
  it('下拉超过阈值触发放松 → 真的发起一次前台刷新，且只绑定一次监听', async () => {
    // initHomePullToRefresh 只在 DOM 宿主存在时绑定（与浏览器分支同一段代码）。
    globalThis.document = { documentElement: { scrollTop: 0 } };
    globalThis.window = { scrollY: 0, addEventListener() {} };
    initHomePullToRefresh();
    initHomePullToRefresh();
    const view = env.dom.get('view-wallet');
    expect(view.listeners.touchstart.length).toBe(1);
    expect(view.listeners.touchend.length).toBe(1);

    const touch = (y) => ({ touches: [{ clientX: 10, clientY: y }], cancelable: true, preventDefault() {} });
    view.listeners.touchstart[0](touch(100));
    view.listeners.touchmove[0](touch(100 + 130));
    expect(view.classList.contains('ptr-pulling')).toBe(true);

    view.listeners.touchend[0]({ touches: [] });
    await new Promise((r) => setTimeout(r, 40));

    expect(env.flags.seq).toContain(true);
    expect(env.network.near).toBeGreaterThan(0);
    expect(view.classList.contains('ptr-pulling')).toBe(false);
    delete globalThis.document;
    delete globalThis.window;
  });
});
