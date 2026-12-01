import { describe, it, expect } from 'vitest';
import {
  BALANCE_PLACEHOLDER,
  compareBalanceDirection,
  computeOptimisticBalance,
  createPendingSpendStore,
  formatChainBalanceText,
  normalizeFetchedChainBalance,
  reconcilePendingBalance,
  resolveCachedOrLiveBalance,
  roundBalance,
  shouldDiscoverNearAccount,
  shouldRefreshStakingMetrics,
  shouldSkipConcurrentRefresh,
  shouldSyncStakingPositions,
  softCapPromise,
  summarizeChainSync
} from '../../src/domain/wallet/balance-sync.mjs';

describe('refresh throttling and TTL gates', () => {
  it('skips a duplicate background refresh and queues exactly one follow-up', () => {
    expect(shouldSkipConcurrentRefresh({ isRefreshing: true, isDifferentWallet: false, showFeedback: false }))
      .toEqual({ skip: true, queueAfter: true });
    // 用户主动下拉刷新：不排队、直接放行（允许并发）
    expect(shouldSkipConcurrentRefresh({ isRefreshing: true, showFeedback: true, feedbackRefreshing: false }))
      .toEqual({ skip: false, queueAfter: false });
    // 已经在做反馈刷新：重复点击直接忽略
    expect(shouldSkipConcurrentRefresh({ isRefreshing: true, showFeedback: true, feedbackRefreshing: true }))
      .toEqual({ skip: true, queueAfter: false });
    // 切了钱包：旧请求不该挡住新钱包
    expect(shouldSkipConcurrentRefresh({ isRefreshing: true, isDifferentWallet: true, showFeedback: false }))
      .toEqual({ skip: false, queueAfter: false });
    expect(shouldSkipConcurrentRefresh({})).toEqual({ skip: false, queueAfter: false });
  });

  it('syncs staking positions on demand, on the earn tab, or after the 120s TTL', () => {
    expect(shouldSyncStakingPositions({ now: 1_000, lastSyncAt: 999_000, activeTab: 'wallet' })).toBe(false);
    expect(shouldSyncStakingPositions({ now: 200_000, lastSyncAt: 0, activeTab: 'wallet' })).toBe(true);
    expect(shouldSyncStakingPositions({ now: 1_000, lastSyncAt: 999_000, activeTab: 'wallet', showFeedback: true })).toBe(true);
    expect(shouldSyncStakingPositions({ now: 1_000, lastSyncAt: 999_000, activeTab: 'earn' })).toBe(true);
    expect(shouldSyncStakingPositions({ now: 1_000, lastSyncAt: 0, activeTab: 'wallet', ttlMs: 1 })).toBe(true);
  });

  it('gates .near discovery on missing name, public key and a 15s cooldown', () => {
    const base = { publicKey: 'ed25519:abc', now: 100_000, lastCheckedAt: 0 };
    expect(shouldDiscoverNearAccount(base)).toBe(true);
    expect(shouldDiscoverNearAccount({ ...base, namedAccount: 'alice.near' })).toBe(false);
    expect(shouldDiscoverNearAccount({ ...base, publicKey: '' })).toBe(false);
    expect(shouldDiscoverNearAccount({ ...base, lastCheckedAt: 100_000 - 14_999 })).toBe(false);
    expect(shouldDiscoverNearAccount({ ...base, lastCheckedAt: 100_000 - 15_000 })).toBe(true);
    expect(shouldDiscoverNearAccount({ ...base, canDiscover: false })).toBe(false);
  });

  it('refreshes staking metrics only when stale and not already loading', () => {
    expect(shouldRefreshStakingMetrics({ pools: null, updatedAt: 0, now: 10 })).toBe(true);
    expect(shouldRefreshStakingMetrics({ pools: [{}], updatedAt: 1_000, now: 1_100 })).toBe(false);
    expect(shouldRefreshStakingMetrics({ pools: [{}], updatedAt: 1_000, now: 200_000 })).toBe(false);
    expect(shouldRefreshStakingMetrics({ pools: [{}], updatedAt: 1_000, now: 900_000 })).toBe(true);
    expect(shouldRefreshStakingMetrics({ pools: null, updatedAt: 0, loading: true, now: 900_000 })).toBe(false);
  });
});

describe('optimistic spend and reconciliation', () => {
  it('deducts amount + fee immediately and never goes negative', () => {
    expect(computeOptimisticBalance({ prevBalance: 13.67687844, transferAmount: 1, feeAmount: 0.00100646 }))
      .toEqual({ prevBal: 13.67687844, spentTotal: 1.00100646, nextBal: 12.67587198 });
    expect(computeOptimisticBalance({ prevBalance: 0.5, transferAmount: 1 })).toEqual({ prevBal: 0.5, spentTotal: 1, nextBal: 0 });
    // 余额未知时不做乐观扣款（否则会写 0 冒充真实余额）
    expect(computeOptimisticBalance({ prevBalance: undefined, transferAmount: 2 })).toBeNull();
    expect(computeOptimisticBalance({ prevBalance: null, transferAmount: 2 })).toBeNull();
    expect(computeOptimisticBalance({ prevBalance: 10, transferAmount: 0, feeAmount: 0 })).toBeNull();
    expect(computeOptimisticBalance({ prevBalance: 10, transferAmount: -1, feeAmount: NaN })).toBeNull();
  });

  it('keeps the optimistic value while the node still reports the pre-mempool balance', () => {
    const pending = { prevBal: 13.67687844, spentTotal: 1.00100646, expiresAt: 10_000 };
    const decision = reconcilePendingBalance({ pending, now: 5_000, liveBalance: 13.67687844 });
    expect(decision).toMatchObject({ balance: 12.67587198, keepPending: true, reason: 'staleNode' });
  });

  it('accepts the live balance once the chain has settled the spend', () => {
    const pending = { prevBal: 13.67687844, spentTotal: 1.00100646, expiresAt: 10_000 };
    expect(reconcilePendingBalance({ pending, now: 5_000, liveBalance: 12.67587198 }))
      .toMatchObject({ balance: 12.67587198, keepPending: false, reason: 'settled' });
    // 链上出现别的变动（既非旧值也非乐观值）：以链上为准
    expect(reconcilePendingBalance({ pending, now: 5_000, liveBalance: 20 }))
      .toMatchObject({ balance: 20, keepPending: false, reason: 'liveWins' });
  });

  it('drops expired records and unknown live values without inventing a zero', () => {
    const pending = { prevBal: 13.67, spentTotal: 1, expiresAt: 10_000 };
    expect(reconcilePendingBalance({ pending, now: 10_001, liveBalance: 12.67 }))
      .toMatchObject({ balance: 12.67, keepPending: false, reason: 'expired' });
    expect(reconcilePendingBalance({ pending, now: 5_000, liveBalance: null }))
      .toMatchObject({ balance: null, keepPending: false, reason: 'invalidLive' });
    expect(reconcilePendingBalance({ pending: null, now: 5_000, liveBalance: 3 }))
      .toMatchObject({ balance: 3, keepPending: false, reason: 'noPending' });
  });

  it('stores pending spends with a 90s TTL and expires them by itself', () => {
    let clock = 1_000;
    const store = createPendingSpendStore({ now: () => clock });
    store.record({ walletId: 'w1', chain: 'PRL', txHash: 'tx1', prevBal: 5, spentTotal: 1 });
    expect(store.size()).toBe(1);
    expect(store.get('w1', 'prl')).toMatchObject({ txHash: 'tx1', prevBal: 5, spentTotal: 1 });

    clock = 1_000 + 89_999;
    expect(store.reconcile({ walletId: 'w1', chain: 'prl', liveBalance: 5 })).toMatchObject({
      balance: 4,
      keepPending: true,
      hadPending: true
    });

    clock = 1_000 + 90_001;
    expect(store.reconcile({ walletId: 'w1', chain: 'prl', liveBalance: 5 })).toMatchObject({
      balance: 5,
      keepPending: false,
      reason: 'expired'
    });
    expect(store.size()).toBe(0);
    expect(store.reconcile({ walletId: 'w1', chain: 'prl', liveBalance: 5 }).hadPending).toBe(false);
    expect(store.record({ chain: 'prl' })).toBeNull();
    store.record({ walletId: 'w2', chain: 'btc', prevBal: 1, spentTotal: 1 });
    expect(store.keys()).toEqual(['w2:btc']);
    store.clear();
    expect(store.size()).toBe(0);
  });
});

describe('balance change comparison and rounding', () => {
  it('compares directions with a float-noise dead zone', () => {
    expect(compareBalanceDirection(1, 2)).toBe('up');
    expect(compareBalanceDirection(2, 1)).toBe('down');
    expect(compareBalanceDirection(1, 1 + 5e-7)).toBe('same');
    expect(compareBalanceDirection(1, 1 + 2e-6)).toBe('up');
    expect(compareBalanceDirection(Number.NaN, 1)).toBe('unknown');
  });

  it('rounds balances up and down at 8 decimals', () => {
    expect(roundBalance(0.123456789)).toBe(0.12345679);
    expect(roundBalance(0.123456789, { mode: 'floor' })).toBe(0.12345678);
    expect(roundBalance(0.123456781, { mode: 'ceil' })).toBe(0.12345679);
    expect(roundBalance(1.005, { decimals: 2 })).toBe(1.0);
    expect(roundBalance('abc')).toBe(0);
  });
});

describe('failed chain degradation (placeholder, never zero)', () => {
  it('renders -- for failed or unknown balances and 0 only for a real zero', () => {
    expect(formatChainBalanceText({ value: null, failed: true })).toBe(BALANCE_PLACEHOLDER);
    expect(formatChainBalanceText({ value: 12.5, failed: true })).toBe('--');
    expect(formatChainBalanceText({ value: null })).toBe('--');
    expect(formatChainBalanceText({ value: Number.NaN })).toBe('--');
    expect(formatChainBalanceText({ value: 0, failed: false, formatValue: (v) => v.toFixed(2) })).toBe('0.00');
    expect(formatChainBalanceText({ value: 0, failed: true })).not.toBe('0');
  });

  it('normalizes fetch outcomes so a failed fetch can never be written as 0', () => {
    const failed = normalizeFetchedChainBalance({ chain: 'sol', failed: true });
    expect(failed).toEqual({ chain: 'sol', value: null, status: 'failed', display: '--' });
    expect(failed.value).not.toBe(0);

    expect(normalizeFetchedChainBalance({ chain: 'btc', value: undefined })).toMatchObject({ value: null, status: 'unknown', display: '--' });
    expect(normalizeFetchedChainBalance({ chain: 'btc', value: 'oops' })).toMatchObject({ value: null, status: 'failed' });
    expect(normalizeFetchedChainBalance({ chain: 'eth', value: 0, formatValue: (v) => `${v}` }))
      .toEqual({ chain: 'eth', value: 0, status: 'live', display: '0' });
  });

  it('summarizes which required chains are still pending', () => {
    const summary = summarizeChainSync({
      chains: [
        { chain: 'near', status: 'live' },
        { chain: 'sol', status: 'failed' },
        { chain: 'eth', status: 'unknown' },
        { chain: 'btc', status: 'failed', required: false }
      ]
    });
    expect(summary.failedChains).toEqual(['sol']);
    expect(summary.unknownChains).toEqual(['eth']);
    expect(summary.pendingChains).toEqual(['sol', 'eth']);
    expect(summary.anyTimedOut).toBe(true);
    expect(summary.liveCount).toBe(1);
    expect(summary.total).toBe(3);
    expect(summarizeChainSync({ chains: [{ chain: 'near', status: 'live' }] }).anyTimedOut).toBe(false);
  });
});

describe('soft timeout and cached-vs-live balance', () => {
  it('caps slow requests with the fallback value instead of pretending 0', async () => {
    const slow = new Promise((resolve) => setTimeout(() => resolve(42), 60));
    await expect(softCapPromise(slow, 5)).resolves.toBeNull();
    await expect(softCapPromise(Promise.resolve(7), 50)).resolves.toBe(7);
    await expect(softCapPromise(Promise.reject(new Error('boom')), 50)).resolves.toBeNull();
    await expect(softCapPromise(slow, 5, { enabled: false })).resolves.toBe(42);
  });

  it('prefers the cached balance, else the live fetch, else null (never 0)', async () => {
    expect(await resolveCachedOrLiveBalance({ cachedBalance: 2.5 })).toBe(2.5);
    expect(await resolveCachedOrLiveBalance({ cachedBalance: -1, fetchLive: null })).toBe(0);
    expect(await resolveCachedOrLiveBalance({ cachedBalance: null, fetchLive: async () => ({ formatted: 3.5 }) })).toBe(3.5);
    expect(await resolveCachedOrLiveBalance({ cachedBalance: null, fetchLive: async () => ({ formatted: -2 }) })).toBe(0);
    expect(await resolveCachedOrLiveBalance({ cachedBalance: null, fetchLive: async () => null })).toBeNull();
    expect(await resolveCachedOrLiveBalance({ cachedBalance: undefined, fetchLive: async () => { throw new Error('rpc down'); } })).toBeNull();
    expect(await resolveCachedOrLiveBalance({})).toBeNull();
  });
});
