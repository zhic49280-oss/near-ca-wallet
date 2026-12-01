import { describe, it, expect, vi, afterEach } from 'vitest';
import { createPendingSpendStore } from '../../src/domain/wallet/balance-sync.mjs';
import {
  CHAIN_FETCH_TIMEOUT_MS,
  createBalanceSyncState,
  createPriceIndexCache,
  rebuildPriceIndexCache,
  resolveCachedSymbolPrice,
  resolveTokenUnitPrice,
  resolveSymbolIconUrl,
  resolvePoolIconUrl,
  formatCompactTvlNumber,
  formatPoolTvlDisplayText,
  computePtrPullDistance,
  fetchChainBalanceTarget,
  runBalanceRefreshFlow,
  runOptimisticChainSpendFlow,
  reconcileWalletChainBalance
} from '../../src/domain/wallet/balance-sync-flow.mjs';

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeWallet(over = {}) {
  return {
    id: 'w_flow_1',
    nearNamedAccount: 'alice.near',
    nearPublicKey: 'ed25519:pk1',
    solAddress: 'Sol111',
    evmAddress: '0x1111111111111111111111111111111111111111',
    address: 'prl1abc',
    btcAddress: 'bc1qabc',
    nativeBalances: { near: null, sol: null, prl: null, btc: null, eth: null, base: null, arb: null },
    nearNep141Balances: {},
    splBalances: {},
    solAtaMints: {},
    erc20Balances: {},
    ...over
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('balance-sync-flow: concurrency gate & stale-request guard', () => {
  it('background silent sync NEVER locks manual pull-to-refresh, and stale silent results never overwrite manual sync', async () => {
    const state = createBalanceSyncState();
    const wallet = makeWallet();
    const silentNear = deferred();
    const manualNear = deferred();
    let callCount = 0;
    let refreshStarts = [];
    let syncCompletes = 0;
    let finallyCalls = [];

    const makePorts = (nearDeferred, evmVal) => ({
      evmChainKeys: ['eth'],
      getActiveWallet: () => wallet,
      getActiveWalletId: () => wallet.id,
      getActiveTab: () => 'wallet',
      ensureSigningKeys: async () => wallet,
      intents: {
        fetchNearNativeBalance: () => nearDeferred.promise,
        fetchNearNep141Balances: async () => ({}),
        fetchLiveDefuseTokenPrices: async () => []
      },
      contracts: {
        fetchSolanaNativeAndSplBalances: async () => ({ nativeSol: 1, tokens: {}, ataMints: {} }),
        fetchPearlNativeBalance: async () => ({ formatted: 2 }),
        fetchBitcoinNativeBalance: async () => 0.5,
        fetchEvmChainBalancesBatch: async () => ({ nativeFormatted: evmVal, tokens: {} })
      },
      onRefreshStart: (info) => refreshStarts.push(info.showFeedback),
      onSyncComplete: () => { syncCompletes += 1; },
      onRefreshFinally: (info) => finallyCalls.push(info)
    });

    const pSilent = runBalanceRefreshFlow({ state, showFeedback: false, ports: makePorts(silentNear, 99) });
    expect(state.isRefreshing).toBe(true);
    expect(state.feedbackRefreshing).toBe(false);

    // Duplicate silent sync is skipped & queued
    const dupSilent = await runBalanceRefreshFlow({ state, showFeedback: false, ports: makePorts(silentNear, 99) });
    expect(dupSilent).toEqual({ ok: true, skipped: true, queueAfter: true });
    expect(state.pendingPostRefresh).toBe(true);

    // Manual pull-to-refresh MUST NOT be blocked by background silent sync
    const pManual = runBalanceRefreshFlow({
      state,
      showFeedback: true,
      ports: {
        ...makePorts(manualNear, 1.25),
        intents: {
          fetchNearNativeBalance: () => { callCount += 1; return manualNear.promise; },
          fetchNearNep141Balances: async () => ({}),
          fetchLiveDefuseTokenPrices: async () => []
        }
      }
    });
    expect(callCount).toBe(1);
    expect(refreshStarts).toEqual([false, true]);
    expect(state.refreshGen).toBe(2);
    expect(state.feedbackRefreshing).toBe(true);

    // Manual sync finishes with fresh balances
    manualNear.resolve(5.5);
    const manualRes = await pManual;
    expect(manualRes).toMatchObject({ ok: true, stale: false });
    expect(wallet.nativeBalances.near).toBe(5.5);
    expect(wallet.nativeBalances.eth).toBe(1.25);
    expect(syncCompletes).toBe(1);
    expect(finallyCalls).toHaveLength(1);
    expect(finallyCalls[0]).toEqual({ showFeedback: true, hadPending: true });
    expect(state.isRefreshing).toBe(false);

    // Late resolution of stale silent sync must be ignored completely
    silentNear.resolve(999);
    const silentRes = await pSilent;
    expect(silentRes).toMatchObject({ ok: true, stale: true });
    expect(wallet.nativeBalances.near).toBe(5.5);
    expect(wallet.nativeBalances.eth).toBe(1.25);
    expect(syncCompletes).toBe(1);
    expect(finallyCalls).toHaveLength(1);
  });

  it('guards against active wallet switch while refresh is in-flight', async () => {
    const state = createBalanceSyncState();
    const w1 = makeWallet({ id: 'w1' });
    const w2 = makeWallet({ id: 'w2', nearNamedAccount: 'bob.near' });
    let activeWallet = w1;
    const w1Slow = deferred();
    const summaries = [];

    const p1 = runBalanceRefreshFlow({
      state,
      showFeedback: true,
      ports: {
        evmChainKeys: ['eth'],
        getActiveWallet: () => activeWallet,
        getActiveWalletId: () => activeWallet.id,
        ensureSigningKeys: async () => {},
        intents: {
          fetchNearNativeBalance: () => w1Slow.promise,
          fetchNearNep141Balances: async () => ({})
        },
        contracts: {
          fetchSolanaNativeAndSplBalances: async () => ({ nativeSol: 1, tokens: {}, ataMints: {} }),
          fetchPearlNativeBalance: async () => ({ formatted: 1 }),
          fetchBitcoinNativeBalance: async () => 1,
          fetchEvmChainBalancesBatch: async () => ({ nativeFormatted: 1, tokens: {} })
        },
        onSyncSummary: (s) => summaries.push(s)
      }
    });

    // User switches to w2 and starts w2 refresh
    activeWallet = w2;
    const p2 = runBalanceRefreshFlow({
      state,
      showFeedback: false,
      ports: {
        evmChainKeys: ['eth'],
        getActiveWallet: () => activeWallet,
        getActiveWalletId: () => activeWallet.id,
        ensureSigningKeys: async () => {},
        intents: {
          fetchNearNativeBalance: async () => 7,
          fetchNearNep141Balances: async () => ({})
        },
        contracts: {
          fetchSolanaNativeAndSplBalances: async () => ({ nativeSol: 2, tokens: {}, ataMints: {} }),
          fetchPearlNativeBalance: async () => ({ formatted: 3 }),
          fetchBitcoinNativeBalance: async () => 0.25,
          fetchEvmChainBalancesBatch: async () => ({ nativeFormatted: 4, tokens: {} })
        },
        onSyncSummary: (s) => summaries.push(s)
      }
    });

    const r2 = await p2;
    expect(r2).toMatchObject({ ok: true, stale: false });
    expect(w2.nativeBalances.near).toBe(7);

    // w1's late promise resolves -> must NOT write to w1 or unlock w2's gen
    w1Slow.resolve(123);
    const r1 = await p1;
    expect(r1).toMatchObject({ ok: true, stale: true });
    expect(w1.nativeBalances.near).toBeNull();
    expect(summaries).toHaveLength(1);
  });
});

describe('balance-sync-flow: multi-chain fanout, zero fake balances, and .near discovery', () => {
  it('keeps failed chains at null (--), preserves real 0, and collects failedChains in summary', async () => {
    const state = createBalanceSyncState();
    const wallet = makeWallet();
    const erc20Writes = [];
    const summaryReports = [];
    const priceSnapshots = [];

    const res = await runBalanceRefreshFlow({
      state,
      showFeedback: true,
      ports: {
        evmChainKeys: ['eth', 'base', 'arb'],
        dexTokensByChain: {
          eth: [{ contractAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 }],
          sol: [{ contractAddress: 'MintUSDC' }]
        },
        getActiveWallet: () => wallet,
        getActiveWalletId: () => wallet.id,
        ensureSigningKeys: async () => wallet,
        intents: {
          fetchNearNativeBalance: async () => 4.2,
          fetchNearNep141Balances: async () => ({ 'wrap.near': { formatted: 1.5 } }),
          fetchLiveDefuseTokenPrices: async ({ onFastUpdate }) => {
            onFastUpdate([{ symbol: 'NEAR', price: 3.1 }]);
            return [{ symbol: 'NEAR', price: 3.25 }];
          }
        },
        contracts: {
          fetchSolanaNativeAndSplBalances: async () => ({ nativeSol: 3.1, tokens: { MintUSDC: { formatted: 12 } }, ataMints: {} }),
          fetchPearlNativeBalance: async () => ({ formatted: 8.8 }),
          fetchBitcoinNativeBalance: async () => 0.25,
          fetchEvmChainBalancesBatch: async (chain) => {
            if (chain === 'arb') throw new Error('HTTP 502 Bad Gateway');
            if (chain === 'eth') return { nativeFormatted: 0, tokens: { usdc: { contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', formatted: 10 } } };
            return { nativeFormatted: 1.5, tokens: {} };
          }
        },
        setErc20: (w, chain, contract, value) => erc20Writes.push({ id: w.id, chain, contract, value }),
        onPricesUpdated: (list) => priceSnapshots.push(list),
        onSyncSummary: (s) => summaryReports.push(s)
      }
    });

    expect(res.ok).toBe(true);
    expect(wallet.nativeBalances).toMatchObject({
      near: 4.2, sol: 3.1, prl: 8.8, btc: 0.25, eth: 0, base: 1.5, arb: null
    });
    expect(wallet.splBalances).toEqual({ MintUSDC: 12 });
    expect(wallet.nearNep141Balances).toEqual({ 'wrap.near': { formatted: 1.5 } });
    expect(erc20Writes).toEqual([{ id: wallet.id, chain: 'eth', contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', value: 10 }]);
    expect(summaryReports[0].syncSummary.failedChains).toEqual(['arb']);
    expect(summaryReports[0].syncSummary.anyTimedOut).toBe(true);
    expect(priceSnapshots.at(-1)).toEqual([{ symbol: 'NEAR', price: 3.25 }]);
  });

  it('discovers .near named account, re-derives addresses, and queues post-refresh', async () => {
    const state = createBalanceSyncState();
    const wallet = makeWallet({ nearNamedAccount: '', nearAddress: 'implicit123', solAddress: 'solOld', evmAddress: '0xOld' });
    let rederivedCalls = 0;
    let queued = 0;
    const finallyPayloads = [];
    const slowEth = deferred();

    const p = runBalanceRefreshFlow({
      state,
      showFeedback: false,
      ports: {
        evmChainKeys: ['eth'],
        getActiveWallet: () => wallet,
        getActiveWalletId: () => wallet.id,
        ensureSigningKeys: async (w) => {
          if (w.nearNamedAccount === 'alice.near') {
            w.solAddress = 'solNew';
            w.evmAddress = '0xNew';
          }
        },
        intents: {
          fetchNearNativeBalance: async () => 2.5,
          fetchNearNep141Balances: async () => ({})
        },
        contracts: {
          discoverNearAccountsByPublicKeyAsync: async () => ['alice.near'],
          fetchSolanaNativeAndSplBalances: async () => ({ nativeSol: 0, tokens: {}, ataMints: {} }),
          fetchPearlNativeBalance: async () => ({ formatted: 0 }),
          fetchBitcoinNativeBalance: async () => 0,
          fetchEvmChainBalancesBatch: () => slowEth.promise
        },
        onQueuePostRefresh: () => { queued += 1; },
        onAddressesRederived: () => { rederivedCalls += 1; },
        onRefreshFinally: (info) => finallyPayloads.push(info)
      }
    });

    await tick(15);
    expect(wallet.nearNamedAccount).toBe('alice.near');
    expect(wallet.discoveredNearAccounts).toEqual(['alice.near']);
    expect(rederivedCalls).toBe(1);
    expect(queued).toBe(1);

    slowEth.resolve({ nativeFormatted: 1 });
    await p;
    expect(finallyPayloads).toEqual([{ showFeedback: false, hadPending: true }]);
  });

  it('dispatches fetchChainBalanceTarget and rejects invalid target kinds', async () => {
    const wallet = makeWallet();
    const contracts = {
      fetchEvmNativeAndErc20Balance: vi.fn(async () => ({ nativeFormatted: 1 }))
    };
    await fetchChainBalanceTarget({
      target: { kind: 'evm', chain: 'eth', queries: [{ contract: '0xabc', decimals: 6 }] },
      wallet,
      contracts
    });
    expect(contracts.fetchEvmNativeAndErc20Balance).toHaveBeenCalledWith('eth', wallet.evmAddress, '0xabc', 6);
    await expect(fetchChainBalanceTarget({ target: { kind: 'bogus' }, wallet })).rejects.toThrow(/unsupported balance target/);
    expect(CHAIN_FETCH_TIMEOUT_MS).toBe(3000);
  });
});

describe('balance-sync-flow: optimistic spend, price cache, TVL & PTR helpers', () => {
  it('applies optimistic spend and reconciles stale vs settled delayed rechecks', async () => {
    vi.useFakeTimers();
    let clock = 1_000;
    const store = createPendingSpendStore({ now: () => clock });
    const wallet = makeWallet({ nativeBalances: { prl: 13.67687844 } });
    const recheckResponses = [{ formatted: 13.67687844 }, { formatted: 12.67587198 }];
    let viewUpdates = 0;

    const res = runOptimisticChainSpendFlow({
      wallet,
      chainKey: 'PRL',
      transferAmount: 1,
      feeAmount: 0.00100646,
      txHash: 'tx_prl_1',
      pendingSpendStore: store,
      ports: {
        recheckDelaysMs: [4000, 16000],
        canApplyRecheck: (id) => id === wallet.id,
        createRecheckFetcher: () => async () => recheckResponses.shift(),
        onViewUpdate: () => { viewUpdates += 1; }
      }
    });

    expect(res).toEqual({ prevBal: 13.67687844, spentTotal: 1.00100646, nextBal: 12.67587198 });
    expect(wallet.nativeBalances.prl).toBe(12.67587198);
    expect(viewUpdates).toBe(1);

    // 4s: stale mempool balance -> stays at optimistic 12.67587198
    clock += 4000;
    await vi.advanceTimersByTimeAsync(4000);
    expect(wallet.nativeBalances.prl).toBe(12.67587198);
    expect(store.size()).toBe(1);

    // 16s: settled balance -> reconciles and clears pending record
    clock += 12000;
    await vi.advanceTimersByTimeAsync(12000);
    expect(wallet.nativeBalances.prl).toBe(12.67587198);
    expect(store.size()).toBe(0);
    expect(viewUpdates).toBe(3);
    expect(reconcileWalletChainBalance({ pendingSpendStore: store, wallet: null, chainKey: 'prl', liveBalance: 9 })).toBe(9);
  });

  it('caches symbol prices, resolves unit prices/icons, formats TVL without fake USD, and computes PTR damping', () => {
    const cache = createPriceIndexCache();
    const liveTokens = [{ symbol: 'NEAR', price: 3.5, logoURI: 'https://cdn/near.png' }];
    rebuildPriceIndexCache(cache, { liveTokens, pricesUpdatedAt: 100 });
    expect(resolveCachedSymbolPrice(cache, { symbol: 'WNEAR', liveTokens, pricesUpdatedAt: 100 })).toBe(3.5);
    expect(resolveCachedSymbolPrice(cache, { symbol: 'UNKNOWN', liveTokens, pricesUpdatedAt: 100 })).toBeNull();

    // Auto-rebuilds when pricesUpdatedAt changes
    const updatedLive = [{ symbol: 'NEAR', price: 4.1 }];
    expect(resolveCachedSymbolPrice(cache, { symbol: 'NEAR', liveTokens: updatedLive, pricesUpdatedAt: 200 })).toBe(4.1);

    expect(resolveTokenUnitPrice({ token: { symbol: 'NEAR', price: 5 } })).toBe(5);
    expect(resolveTokenUnitPrice({
      token: { symbol: 'X', assetId: 'id1', blockchain: 'eth' },
      findTokenByAssetId: () => ({ price: 2.2 })
    })).toBe(2.2);
    expect(resolveTokenUnitPrice({ token: { symbol: 'X' }, getSymbolPrice: () => null })).toBeNull();

    expect(resolveSymbolIconUrl({ symbol: '$near', iconMap: {}, liveTokens })).toBe('https://cdn/near.png');
    expect(resolvePoolIconUrl({ pool: { outSymbol: 'NEAR' }, iconMap: { NEAR: 'local.png' } })).toBe('local.png');

    expect(formatCompactTvlNumber(1_500_000, 'en')).toBe('1.50M');
    expect(formatCompactTvlNumber(250_000_000, 'zh')).toBe('2.50亿');
    expect(formatCompactTvlNumber(0, 'en')).toBeNull();

    expect(formatPoolTvlDisplayText(null)).toBe('--');
    expect(formatPoolTvlDisplayText({ tvlTokenAmount: 1000, inSymbol: 'USDC' }, { lang: 'en' })).toBe('1.0K USDC ($1.0K)');
    expect(formatPoolTvlDisplayText({ tvlTokenAmount: 1000, inSymbol: 'NOPE' }, { lang: 'en', getSymbolPrice: () => null })).toBe('1.0K NOPE');

    expect(computePtrPullDistance(0)).toBe(0);
    expect(computePtrPullDistance(-5)).toBe(0);
    expect(computePtrPullDistance(100)).toBeGreaterThan(computePtrPullDistance(50));
    expect(computePtrPullDistance(500)).toBeLessThan(68);
  });
});
