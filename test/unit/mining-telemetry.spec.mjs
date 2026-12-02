import { describe, it, expect } from 'vitest';
import {
  assembleNetworkAndPoolTelemetry,
  extractKryptexDataFromHtml,
  fetchNetworkAndPoolTelemetry,
  __resetTelemetryCache
} from '../../src/domain/mining/telemetry.mjs';
import { createPoolConfigCache } from '../../src/domain/mining/pool-config.mjs';

function ok(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, data };
}

const statusRes = ok({ tip_height: 123456, tip_hash: 'tip-abc', healthy: true, mempool_size: 7, indexer_lag: 0 });
const blocksRes = ok({
  items: [
    { height: 123456, hash: 'h1', time: '2026-11-20T14:14:00Z', difficulty: 9876543210, reward_grains: '123456789', tx_count: 3, miner_address: 'prl1miner', miner_label: 'PoolX' },
    { height: 123455, hash: 'h0', time: '2026-11-20T14:10:00Z', difficulty: 9000000000, reward_grains: '100000000' }
  ]
});
const poolsRes = ok({
  items: [
    { slug: 'alpha', name: 'Alpha', reported_hashrate_hps: 1000, reported_miners: 2, reported_workers: 5, fee_percent: 1.5, upstream_ok: true, blocks_24h: 4, pool_share_24h: 12.5, last_block_at: 1730000000, website_url: 'https://a' },
    { slug: 'beta', reported_hashrate_hps: 2000, reported_miners: 3, reported_workers: 7, fee_percent: 0 }
  ]
});
const heroRes = ok({
  config: { coinUnits: 1e8, minPaymentThreshold: 1000000000, fee: 1 },
  pool: { realHashrate: 280220000000000, miners: 100, workers: 200, totalBlocks: 5, totalPayments: 9, lastBlockFound: 1730000000, averageReward: 5000000000 },
  network: { height: 123450, difficulty: 655360000, difficultyTarget: 120, networkHashps: 111 },
  charts: { network_hashrate: [[1730000000, 65243.80279964209], [1730000060, 60000]] }
});
const kryptexInfo = {
  height: 123400, hashrate: 5000, net_hashrate: 999, miners: 10, workers: 20,
  fee: 0.5, fee_type: 'PPLNS', defpay: 25, block_reward: 3, block_time: 60,
  estimated_profit_day: 0.1, valid: 8, stale: 1, invalid: 2, servers: [{ host: 'x' }]
};

describe('Domain · 网络/矿池遥测组装（已知答案）', () => {
  it('优先 prlscan tip_height，汇聚区块/矿池/Hero/Kryptex 字段', () => {
    const config = createPoolConfigCache();
    const out = assembleNetworkAndPoolTelemetry(statusRes, blocksRes, poolsRes, heroRes, kryptexInfo, {
      config,
      rpcGatewayUrl: 'https://api.prlscan.com/v1'
    });

    expect(out.rpcGatewayUrl).toBe('https://api.prlscan.com/v1');
    expect(out.network.height).toBe(123456);
    expect(out.network.tipHash).toBe('tip-abc');
    expect(out.network.healthy).toBe(true);
    expect(out.network.mempoolSize).toBe(7);
    expect(out.network.difficulty).toBe(9876543210);
    expect(out.network.difficultyM).toBe(9876.54);
    expect(out.network.blockRewardPrl).toBe(1.23456789);
    expect(out.network.avgBlockTimeSec).toBe(240);
    expect(out.network.networkHashrateHps).toBe(111);
    expect(out.network.networkHashrateFormatted).toBe('111.00 H/s');
    expect(out.network.networkHashrateHistory[0].time).toBe('03:33');
    expect(out.network.recentBlocks[0]).toEqual({
      height: 123456,
      hash: 'h1',
      time: '2026-11-20T14:14:00.000Z',
      difficulty: 9876543210,
      rewardPrl: 1.23456789,
      txCount: 3,
      minerAddress: 'prl1miner',
      minerLabel: 'PoolX'
    });
    expect(out.pools).toHaveLength(2);
    expect(out.pools[0].hashrateFormatted).toBe('1.00 KH/s');
    expect(out.poolsSummary.totalReportedHashrateHps).toBe(3000);
    expect(out.poolsSummary.totalReportedHashrateFormatted).toBe('3.00 KH/s');
    expect(out.poolsSummary.totalReportedMiners).toBe(5);
    expect(out.poolsSummary.totalReportedWorkers).toBe(12);
    expect(out.herominers.hashrateFormatted).toBe('280.22 TH/s');
    expect(out.herominers.payoutThresholdPrl).toBe(10);
    expect(out.herominers.feePercent).toBe(1);
    expect(out.herominers.averageRewardPrl).toBe(50);
    expect(out.kryptex.feePercent).toBe(50);
    expect(out.kryptex.payoutThresholdPrl).toBe(25);
    expect(out.kryptex.servers).toEqual([{ host: 'x' }]);
    expect(out.sources).toEqual({
      prlscanStatus: true, prlscanBlocks: true, prlscanPools: true, herominers: true, kryptex: true
    });
    // 配置缓存必须被回填，供后续矿工查询阈值回退
    expect(config.heroMinPaymentPrl).toBe(10);
    expect(config.heroFeePercent).toBe(1);
    expect(config.kryptexThresholdPrl).toBe(25);
    expect(config.kryptexFeePercent).toBe(50);
  });

  it('全 404 时所有字段保持 null / 0，不伪造数据', () => {
    const out = assembleNetworkAndPoolTelemetry(ok(null, 404), ok(null, 404), ok(null, 404), ok(null, 404), null);
    expect(out.network.height).toBe(null);
    expect(out.network.difficulty).toBe(null);
    expect(out.network.difficultyM).toBe(null);
    expect(out.network.blockRewardPrl).toBe(null);
    expect(out.network.avgBlockTimeSec).toBe(null);
    expect(out.network.networkHashrateHps).toBe(null);
    expect(out.network.networkHashrateFormatted).toBe('--');
    expect(out.network.recentBlocks).toEqual([]);
    expect(out.poolsSummary.totalReportedHashrateHps).toBe(null);
    expect(out.poolsSummary.totalReportedMiners).toBe(null);
    expect(out.herominers).toBe(null);
    expect(out.kryptex).toBe(null);
    expect(out.sources.prlscanStatus).toBe(false);
    expect(out.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('难度回退：Hero 2^16 缩放；区块奖励回退 Kryptex；网络算力回退 Kryptex', () => {
    const out = assembleNetworkAndPoolTelemetry(
      ok({}),
      ok({ items: [{ height: 1, time: '2026-11-20T14:00:00Z' }] }),
      ok({ items: [] }),
      heroRes,
      kryptexInfo
    );
    expect(out.network.difficulty).toBe(10000);
    expect(out.network.difficultyM).toBe(0.01);
    expect(out.network.blockRewardPrl).toBe(3);
    expect(out.network.avgBlockTimeSec).toBe(60);
    expect(out.network.networkHashrateHps).toBe(111);
  });
});

describe('Domain · Kryptex SSR 解析（保持旧行为）', () => {
  it('旧 Nuxt 载荷（[[ 前缀）沿用旧解析器：不产生可解析数据', () => {
    // 旧实现只接受以 `[[` 开头的 script 载荷，但该形状解析后是「数组的数组」，
    // 循环会跳过所有顶层数组项 → 返回 null。迁移保持该行为不变（已知遗留缺陷，
    // 修复会改变线上 SSR 兜底数据，需单独评估，不在本卡处理）。
    const html = '<html><script>[[{"worker":1,"status":2,"avg_hashrate_30m":3,"valid":4,"stale":0,"invalid":1},' +
      '{"total":5,"unconfirmed":0,"confirmed":5,"threshold":6,"reached_pct":7,"last_active":1700000000},"rig-01",' +
      '"online",100,500,"tx1",50,"FINISHED"]]</script></html>';
    expect(extractKryptexDataFromHtml(html)).toBe(null);
  });

  it('无 Nuxt 数据 / 非法 JSON / 非字符串返回 null', () => {
    expect(extractKryptexDataFromHtml('<html></html>')).toBe(null);
    expect(extractKryptexDataFromHtml('<script>[[bad json</script>')).toBe(null);
    expect(extractKryptexDataFromHtml(null)).toBe(null);
  });
});

describe('Domain · 网络遥测编排（缓存/单飞）', () => {
  it('60s 缓存与并发去重生效，返回 rpcGatewayUrl', async () => {
    __resetTelemetryCache();
    let calls = 0;
    const ports = {
      fetchNetworkTelemetrySources: async () => {
        calls += 1;
        return [statusRes, blocksRes, poolsRes, heroRes, kryptexInfo];
      },
      defaultRpcGateway: 'https://api.prlscan.com/v1'
    };
    let now = 1_000_000;
    const opts = { useCache: true, now: () => now };
    const first = await fetchNetworkAndPoolTelemetry(ports, opts);
    const second = await fetchNetworkAndPoolTelemetry(ports, opts);
    expect(second).toBe(first);
    expect(calls).toBe(1);
    expect(first.rpcGatewayUrl).toBe('https://api.prlscan.com/v1');

    now += 61_000;
    await fetchNetworkAndPoolTelemetry(ports, opts);
    expect(calls).toBe(2);
  });
});
