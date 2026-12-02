import { describe, it, expect, beforeEach } from 'vitest';
import { queryMinerDeepStats, __resetMinerStatsCache } from '../../src/domain/mining/query.mjs';
import { cleanMinerAddress, validatePearlAddress } from '../../src/chains/pearl/mining-address.mjs';

const MINER = 'prl1pr6yuq8u2r95wjzzgpdy8cpnncpl7l8zgy6x5q0367pnc53s2famqg7pt74';

function makePorts(overrides = {}) {
  const calls = { kryptex: 0, hero: 0, onchain: 0, heroPool: 0 };
  const ports = {
    defaultRpcGateway: 'https://api.prlscan.com/v1',
    cleanMinerAddress,
    validatePearlAddress,
    getKryptexMinerResources: async () => {
      calls.kryptex += 1;
      return { balData: { total: 12.5, threshold: 50, last_active: 1730000000 } };
    },
    getHeroMinersMiner: async () => {
      calls.hero += 1;
      return { ok: true, data: { stats: { balance: '0', paid: '0', minPaymentThreshold: '0' }, workers: [], payments: [] } };
    },
    getHeroMinersPoolStats: async () => {
      calls.heroPool += 1;
      return { ok: false, data: null };
    },
    getOnChainMinerResources: async () => {
      calls.onchain += 1;
      return {
        addrRes: { ok: true, status: 200, data: { balance_grains: '2500000000', received_grains: '12500000000' } },
        txsRes: { ok: true, status: 200, data: [] }
      };
    },
    ...overrides
  };
  return { ports, calls };
}

describe('Domain · 矿工深度查询编排', () => {
  beforeEach(() => __resetMinerStatsCache());

  it('地址非法时抛 INVALID_PEARL_ADDRESS 且不发任何链请求', async () => {
    const { ports, calls } = makePorts();
    await expect(queryMinerDeepStats({ address: 'bc1qbad' }, ports))
      .rejects.toMatchObject({ code: 'INVALID_PEARL_ADDRESS' });
    expect(calls).toEqual({ kryptex: 0, hero: 0, onchain: 0, heroPool: 0 });
  });

  it('显式 kryptex：只查 kryptex + 链上，返回统一视图', async () => {
    const { ports, calls } = makePorts();
    const out = await queryMinerDeepStats({ address: `solo:${MINER}:rig1`, poolKey: 'kryptex' }, ports);
    expect(out.poolSource).toBe('kryptex');
    expect(out.address).toBe(MINER);
    expect(out.unpaidBalancePrl).toBe(12.5);
    expect(out.payoutThresholdPrl).toBe(50);
    expect(out.onChainBalancePrl).toBe(25);
    expect(out.payoutHistory).toEqual([]);
    expect(calls.kryptex).toBe(1);
    expect(calls.onchain).toBe(1);
    expect(calls.hero).toBe(0);
  });

  it('显式 herominers：仍并发拉链上余额（用于 KPI）', async () => {
    const { ports, calls } = makePorts({
      getHeroMinersMiner: async () => {
        calls.hero += 1;
        return {
          ok: true,
          data: {
            stats: { hashrate: 100, balance: '500000000', paid: '0', minPaymentThreshold: '0', shares_good: 10 },
            workers: [],
            payments: []
          }
        };
      }
    });
    const out = await queryMinerDeepStats({ address: MINER, poolKey: 'herominers' }, ports);
    expect(out.poolSource).toBe('herominers');
    expect(out.hashrateCurrent).toBe(100 * 4294967296);
    expect(out.unpaidBalancePrl).toBe(5);
    expect(out.onChainBalancePrl).toBe(25);
    expect(calls.onchain).toBe(1);
  });

  it('onchain：只认链上转入，不查矿池', async () => {
    const { ports, calls } = makePorts({
      getOnChainMinerResources: async () => {
        calls.onchain += 1;
        return {
          addrRes: { ok: true, status: 200, data: { balance_grains: '1500000000', received_grains: '3500000000' } },
          txsRes: { ok: true, status: 200, data: [{ txid: 'in1', delta_grains: '1500000000', time: 1730000100, status: 'confirmed' }] }
        };
      }
    });
    const out = await queryMinerDeepStats({ address: MINER, poolKey: 'onchain' }, ports);
    expect(out.poolSource).toBe('onchain');
    expect(out.totalPaidPrl).toBe(35);
    expect(out.payoutHistory.map((p) => p.txid)).toEqual(['in1']);
    expect(calls.kryptex).toBe(0);
    expect(calls.hero).toBe(0);
  });

  it('auto：按活动度选池（Hero 有在线矿机时胜出，Kryptex 无活动）', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { ports } = makePorts({
      getKryptexMinerResources: async () => ({ balData: { total: 0, threshold: 50 } }),
      getHeroMinersMiner: async () => ({
        ok: true,
        data: {
          stats: { balance: '0', paid: '0', minPaymentThreshold: '1000000000' },
          workers: [{ name: 'r1', realHashrate: 1e12, lastShare: nowSec, shares_good: 1 }],
          payments: []
        }
      })
    });
    const out = await queryMinerDeepStats({ address: MINER, poolKey: 'auto' }, ports);
    expect(out.poolSource).toBe('herominers');
    expect(out.workersOnlineCount).toBe(1);
    expect(out.payoutThresholdPrl).toBe(10);
  });

  it('auto：两边都无活动时 poolSource=none，且不展示链上转入为打款', async () => {
    const { ports } = makePorts({
      getKryptexMinerResources: async () => null,
      getHeroMinersMiner: async () => ({ ok: false, data: null })
    });
    const out = await queryMinerDeepStats({ address: MINER, poolKey: 'auto' }, ports);
    expect(out.poolSource).toBe('none');
    expect(out.totalPaidPrl).toBe(null);
    expect(out.payoutHistory).toEqual([]);
    expect(out.onChainBalancePrl).toBe(25);
  });

  it('useCache：60s 内同键返回同一对象且不重复抓取；不同矿池键各自缓存', async () => {
    let now = 1_000_000;
    const { ports, calls } = makePorts();
    const runtime = { now: () => now };
    const first = await queryMinerDeepStats({ address: MINER, poolKey: 'kryptex', options: { useCache: true } }, ports, runtime);
    const second = await queryMinerDeepStats({ address: MINER, poolKey: 'kryptex', options: { useCache: true } }, ports, runtime);
    expect(second).toBe(first);
    expect(calls.kryptex).toBe(1);

    await queryMinerDeepStats({ address: MINER, poolKey: 'onchain', options: { useCache: true } }, ports, runtime);
    expect(calls.onchain).toBe(2);

    now += 61_000;
    await queryMinerDeepStats({ address: MINER, poolKey: 'kryptex', options: { useCache: true } }, ports, runtime);
    expect(calls.kryptex).toBe(2);
  });

  it('并发同键只抓一次（in-flight 去重）', async () => {
    const { ports, calls } = makePorts();
    const [a, b] = await Promise.all([
      queryMinerDeepStats({ address: MINER, poolKey: 'kryptex' }, ports),
      queryMinerDeepStats({ address: MINER, poolKey: 'kryptex' }, ports)
    ]);
    expect(a).toBe(b);
    expect(calls.kryptex).toBe(1);
    expect(calls.onchain).toBe(1);
  });
});
