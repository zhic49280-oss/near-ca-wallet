// 回归：Hyperliquid 永续取数一旦挂住（RPC 无响应 / 移动网络黑洞 / E2E mock 未 fulfill），
// 在途去重会让「正在加载…」永久卡死。执行器必须给单次取数加死线并解锁 in-flight。
import { describe, expect, it } from 'vitest';
import { createPerpRefreshRunner, PERP_REQUEST_TIMEOUT_MS } from '../../src/infra/hyperliquid/perp-refresh.mjs';
import * as infraBoot from '../../src/infra/boot.mjs';

const never = () => new Promise(() => {});

describe('Perp 刷新执行器取数死线', () => {
  it('首屏 infra 出口必须提供 runner 工厂（否则冷启动进合约页拿不到 runner，永久「正在加载」）', () => {
    // 回归：platform.infra 首屏注册的是 src/infra/boot.mjs；完整 infra 由 hub-tools 功能包在 boot 后异步注册。
    // 冷启动直接切合约页时只能拿到 boot 出口，这里缺 createPerpRefreshRunner 就会永远等不到数据。
    expect(typeof infraBoot.createPerpRefreshRunner).toBe('function');
  });

  it('默认死线是有限值（不允许无上限等待）', () => {
    expect(PERP_REQUEST_TIMEOUT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(PERP_REQUEST_TIMEOUT_MS)).toBe(true);
  });

  it('fetchMarkets 永挂：超时后 settle 为 null，并解锁在途去重', async () => {
    const runner = createPerpRefreshRunner({ requestTimeoutMs: 25 });
    let calls = 0;
    const run = () => runner.run({
      walletId: 'w1',
      address: null,
      force: false,
      hasMarkets: false,
      lastMarketSyncTs: 0,
      fetchMarkets: () => { calls += 1; return never(); },
      fetchAccount: async () => null
    });

    const first = await run();
    expect(first.status).toBe('ok');
    expect(first.markets).toBe(null);
    expect(runner.inFlight).toBe(null);

    const second = await run();
    expect(second.status).toBe('ok');
    // 关键：第二次必须真的重新取数，而不是加入第一次那个永远不 settle 的 Promise
    expect(calls).toBe(2);
  });

  it('fetchAccount 永挂：超时后退化为无账户数据，不阻塞行情写入', async () => {
    const runner = createPerpRefreshRunner({ requestTimeoutMs: 25 });
    const markets = [{ name: 'BTC' }, { name: 'ETH' }];
    const res = await runner.run({
      walletId: 'w1',
      address: '0xabc',
      force: false,
      hasMarkets: false,
      lastMarketSyncTs: 0,
      fetchMarkets: async () => markets,
      fetchAccount: never
    });
    expect(res.status).toBe('ok');
    expect(res.markets).toEqual(markets);
    expect(res.account).toBe(null);
    expect(runner.inFlight).toBe(null);
  });

  it('正常返回快于死线时不受影响', async () => {
    const runner = createPerpRefreshRunner({ requestTimeoutMs: 500 });
    const markets = [{ name: 'SOL' }];
    const res = await runner.run({
      walletId: 'w1', address: null, force: false, hasMarkets: false, lastMarketSyncTs: 0,
      fetchMarkets: async () => markets,
      fetchAccount: async () => null
    });
    expect(res.markets).toEqual(markets);
    expect(res.fetchedMarkets).toBe(true);
  });
});
