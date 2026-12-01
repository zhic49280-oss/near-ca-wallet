import { describe, it, expect } from 'vitest';
import { createPerpRefreshRunner, PERP_MARKET_TTL_MS } from '../../src/infra/hyperliquid/perp-refresh.mjs';

describe('infra/hyperliquid/perp-refresh', () => {
  it('returns no_ports when walletId is missing or neither markets nor account is needed', async () => {
    const runner = createPerpRefreshRunner();
    const noWallet = await runner.run({ walletId: null });
    expect(noWallet.status).toBe('no_ports');

    const freshNoAddr = await runner.run({
      walletId: 'w1',
      address: null,
      hasMarkets: true,
      lastMarketSyncTs: Date.now(),
      force: false
    });
    expect(freshNoAddr.status).toBe('no_ports');
  });

  it('deduplicates concurrent non-force refreshes for the same wallet and forces new request on wallet switch', async () => {
    const runner = createPerpRefreshRunner({ now: () => 100_000 });
    let resolveA;
    const calls = [];
    const p1 = runner.run({
      walletId: 'wA',
      address: '0xaaa',
      hasMarkets: true,
      lastMarketSyncTs: 99_000,
      fetchAccount: (addr) => {
        calls.push(addr);
        return new Promise((r) => { resolveA = r; });
      }
    });
    const p1Dup = runner.run({
      walletId: 'wA',
      address: '0xaaa',
      hasMarkets: true,
      lastMarketSyncTs: 99_000,
      fetchAccount: () => Promise.resolve({ unexpected: true })
    });
    expect(p1Dup).toBe(p1);
    expect(calls).toEqual(['0xaaa']);

    const p2 = runner.run({
      walletId: 'wB',
      address: '0xbbb',
      hasMarkets: true,
      lastMarketSyncTs: 99_000,
      fetchAccount: async (addr) => {
        calls.push(addr);
        return { accountValue: 42 };
      }
    });
    expect(p2).not.toBe(p1);
    resolveA({ accountValue: 99 });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe('stale');
    expect(r1.account).toBeNull();
    expect(r2.status).toBe('ok');
    expect(r2.account).toEqual({ accountValue: 42 });
    expect(calls).toEqual(['0xaaa', '0xbbb']);
  });

  it('respects 30s market TTL and bypasses in-flight dedup when force=true', async () => {
    let clock = 100_000;
    const runner = createPerpRefreshRunner({ now: () => clock });
    let marketCalls = 0;

    const freshRes = await runner.run({
      walletId: 'w1',
      address: '0x111',
      hasMarkets: true,
      lastMarketSyncTs: 80_000,
      fetchMarkets: async () => { marketCalls += 1; return [{ name: 'BTC' }]; },
      fetchAccount: async () => ({ availableMargin: 10 })
    });
    expect(freshRes.fetchedMarkets).toBe(false);
    expect(marketCalls).toBe(0);

    clock += PERP_MARKET_TTL_MS + 1;
    const staleRes = await runner.run({
      walletId: 'w1',
      address: '0x111',
      hasMarkets: true,
      lastMarketSyncTs: 80_000,
      fetchMarkets: async () => { marketCalls += 1; return [{ name: 'BTC' }]; },
      fetchAccount: async () => ({ availableMargin: 10 })
    });
    expect(staleRes.fetchedMarkets).toBe(true);
    expect(marketCalls).toBe(1);

    const forceRes = await runner.run({
      walletId: 'w1',
      resolveAddress: async () => '0x111',
      hasMarkets: true,
      lastMarketSyncTs: clock,
      force: true,
      fetchMarkets: async () => { marketCalls += 1; return [{ name: 'ETH' }]; },
      fetchAccount: async (addr) => ({ availableMargin: 50, addr })
    });
    expect(forceRes.status).toBe('ok');
    expect(forceRes.address).toBe('0x111');
    expect(forceRes.markets).toEqual([{ name: 'ETH' }]);
    expect(marketCalls).toBe(2);
  });
});
