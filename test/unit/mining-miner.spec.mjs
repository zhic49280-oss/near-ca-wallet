import { describe, it, expect } from 'vitest';
import {
  mapKryptexWorker,
  mapKryptexPayout,
  buildKryptexMinerTelemetry,
  parseHeroPayments,
  mapHeroWorker,
  buildHeroMinersMinerTelemetry,
  buildOnChainMinerData,
  scorePoolCandidate,
  buildUnifiedMinerTelemetry
} from '../../src/domain/mining/miner.mjs';
import { createPoolConfigCache } from '../../src/domain/mining/pool-config.mjs';

const NOW_SEC = 1730000000;

describe('Domain · Kryptex 矿工整形', () => {
  it('worker：算力单位/拒单合计/在线状态/时间归一', () => {
    const w = mapKryptexWorker({
      worker: 'rig-01', status: 'online', avg_hashrate_30m: 140.11e12,
      avg_hashrate_3h: 138e12, avg_hashrate_24h: 130e12,
      valid: 500, stale: 2, invalid: 1, last_share: NOW_SEC, agent: 'lolMiner'
    });
    expect(w.name).toBe('rig-01');
    expect(w.status).toBe('online');
    expect(w.hashrate30mFormatted).toBe('140.11 TH/s');
    expect(w.hashrate3hFormatted).toBe('138.00 TH/s');
    expect(w.hashrate24hFormatted).toBe('130.00 TH/s');
    expect(w.validShares).toBe(500);
    expect(w.rejectedShares).toBe(3);
    expect(w.lastShareTime).toBe('2024-10-27T03:33:20.000Z');
    expect(w.softwareAgent).toBe('lolMiner');
  });

  it('worker 无 stale/invalid 字段时拒单数为 null（不伪造 0）', () => {
    const w = mapKryptexWorker({ worker: 'x', hashrate: 1000, valid: 5 });
    expect(w.rejectedShares).toBe(null);
    expect(w.hashrate30mFormatted).toBe('1.00 KH/s');
  });

  it('payout：金额/状态/浏览器链接', () => {
    const p = mapKryptexPayout({ txid: 'k_tx_1', amount: 100, date: NOW_SEC, status: 'finished' });
    expect(p).toEqual({
      txid: 'k_tx_1',
      amountPrl: 100,
      timestamp: '2024-10-27T03:33:20.000Z',
      status: 'confirmed',
      explorerUrl: 'https://prlscan.com/tx/k_tx_1'
    });
  });

  it('余额 + worker + 打款：未结算/累计打款/算力汇总/份额汇总', () => {
    const config = createPoolConfigCache();
    const out = buildKryptexMinerTelemetry({
      balData: { total: 12.5, threshold: 50, last_active: NOW_SEC },
      workersData: { results: [
        { worker: 'rig-01', status: 'online', avg_hashrate_30m: 140.11e12, avg_hashrate_3h: 138e12, valid: 500, stale: 2, invalid: 1 },
        { worker: 'rig-02', status: 'offline', avg_hashrate_30m: 9.89e12, avg_hashrate_3h: 10e12, valid: 100, stale: 0, invalid: 0 }
      ] },
      payoutsData: { results: [
        { txid: 'k1', amount: 60, date: NOW_SEC, status: 'confirmed' },
        { txid: 'k2', amount: 40, date: NOW_SEC - 60, status: 'confirmed' }
      ] }
    }, { config });
    expect(out.poolSource).toBe('kryptex');
    expect(out.hasActivity).toBe(true);
    expect(out.unpaidBalancePrl).toBe(12.5);
    expect(out.payoutThresholdPrl).toBe(50);
    expect(out.totalPaidPrl).toBe(100);
    expect(out.hashrateCurrent).toBeCloseTo(150e12, 0);
    expect(out.hashrateAvg3h).toBeCloseTo(148e12, 0);
    expect(out.workers).toHaveLength(2);
    expect(out.sharesValid).toBe(600);
    expect(out.sharesInvalid).toBe(3);
    expect(out.payoutHistory.map((p) => p.txid)).toEqual(['k1', 'k2']);
  });

  it('阈值回退到矿池缓存；REST 全空且 SSR 无可用数据时返回 null', () => {
    const config = createPoolConfigCache();
    config.kryptexThresholdPrl = 75;
    const withCache = buildKryptexMinerTelemetry({ balData: { total: 1, threshold: 0 } }, { config });
    expect(withCache.payoutThresholdPrl).toBe(75);

    const html = '<script>[[{"worker":1,"status":2,"avg_hashrate_30m":3,"valid":4}]]</script>';
    const ssr = buildKryptexMinerTelemetry({ ssrHtml: html }, { config });
    expect(ssr).toBe(null);
  });

  it('完全无数据返回 null；extraPayouts 按页序追加', () => {
    expect(buildKryptexMinerTelemetry({}, {})).toBe(null);
    const out = buildKryptexMinerTelemetry({
      payoutsData: { results: [{ txid: 'p1', amount: 1 }] },
      extraPayouts: [{ txid: 'p2', amount: 2 }, { txid: 'p3', amount: 3 }]
    }, {});
    expect(out.payoutHistory.map((p) => p.txid)).toEqual(['p1', 'p2', 'p3']);
    expect(out.totalPaidPrl).toBe(6);
  });
});

describe('Domain · HeroMiners 矿工整形', () => {
  it('payments 字符串对（txid:grains + 时间戳）与对象两种格式', () => {
    const list = parseHeroPayments(['tx1:2500000000', NOW_SEC, { txid: 'tx2', amountPrl: 1.5 }, { hash: 'tx3', amount: 50000000, status: 'pending' }]);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ txid: 'tx1', amountPrl: 25, timestamp: '2024-10-27T03:33:20.000Z', status: 'confirmed' });
    expect(list[1]).toMatchObject({ txid: 'tx2', amountPrl: 1.5 });
    expect(list[2]).toMatchObject({ txid: 'tx3', amountPrl: 0.5, status: 'pending' });
  });

  it('worker：realHashrate 不乘 2^32；hashrate 乘 2^32；30 分钟内 share 视为在线', () => {
    const real = mapHeroWorker({ name: 'real-rig', hashrate: 100, realHashrate: 250_000_000_000, lastShare: NOW_SEC }, NOW_SEC);
    expect(real.hashrate30m).toBe(250_000_000_000);
    expect(real.status).toBe('online');

    const scaled = mapHeroWorker({ name: 'scaled', hashrate: 100, lastShare: 0, shares_invalid: 2, shares_stale: 1 }, NOW_SEC);
    expect(scaled.hashrate30m).toBe(100 * 4294967296);
    expect(scaled.status).toBe('online');
    expect(scaled.rejectedShares).toBe(3);

    const stale = mapHeroWorker({ name: 'stale', hashrate: 0, lastShare: NOW_SEC - 3600 }, NOW_SEC);
    expect(stale.status).toBe('offline');
  });

  it('地址统计：2^32 缩放/余额 grains/阈值 <1e5 不缩放', async () => {
    const res = {
      ok: true,
      data: {
        stats: { hashrate: 100, balance: '500000000', paid: '20000000000', minPaymentThreshold: '1000000000', shares_good: 800, shares_invalid: 2, shares_stale: 1 },
        workers: [{ name: 'hero-rig-A', hashrate: 100, lastShare: NOW_SEC, shares_good: 800, shares_invalid: 2, shares_stale: 1 }],
        payments: ['hero_tx_1:2500000000', NOW_SEC]
      }
    };
    const config = createPoolConfigCache();
    const out = await buildHeroMinersMinerTelemetry(res, { config, nowSec: NOW_SEC });
    expect(out.poolSource).toBe('herominers');
    expect(out.hashrateCurrent).toBe(100 * 4294967296);
    expect(out.unpaidBalancePrl).toBe(5);
    expect(out.totalPaidPrl).toBe(200);
    expect(out.payoutThresholdPrl).toBe(10);
    expect(out.sharesValid).toBe(800);
    expect(out.sharesInvalid).toBe(3);
    expect(out.payoutHistory[0]).toMatchObject({ txid: 'hero_tx_1', amountPrl: 25 });
  });

  it('阈值缺失时回退矿池 config（注入 loader，不自己发请求）', async () => {
    const config = createPoolConfigCache();
    let loads = 0;
    const res = { ok: true, data: { stats: { balance: '0', paid: '0', minPaymentThreshold: '0' }, workers: [], payments: [] } };
    const out = await buildHeroMinersMinerTelemetry(res, {
      config,
      nowSec: NOW_SEC,
      loadPoolStats: async () => {
        loads += 1;
        return { ok: true, data: { config: { coinUnits: 1e8, minPaymentThreshold: 1000000000 } } };
      }
    });
    expect(loads).toBe(1);
    expect(out.payoutThresholdPrl).toBe(10);
    expect(config.heroMinPaymentPrl).toBe(10);

    // 已缓存时不再请求
    await buildHeroMinersMinerTelemetry(res, { config, nowSec: NOW_SEC, loadPoolStats: async () => { loads += 1; return { ok: false }; } });
    expect(loads).toBe(1);
  });

  it('上游 error / 非 ok 返回 null', async () => {
    expect(await buildHeroMinersMinerTelemetry({ ok: false, data: null })).toBe(null);
    expect(await buildHeroMinersMinerTelemetry({ ok: true, data: { error: 'nope' } })).toBe(null);
  });
});

describe('Domain · 链上数据与统一视图', () => {
  it('链上：404 视为 0；只统计正 delta 转入', () => {
    const missing = buildOnChainMinerData({ addrRes: { ok: false, status: 404 }, txsRes: null });
    expect(missing).toEqual({ onChainBalancePrl: 0, totalReceivedPrl: 0, incomingTxs: [] });

    const out = buildOnChainMinerData({
      addrRes: { ok: true, status: 200, data: { balance_grains: '1500000000', received_grains: '3500000000' } },
      txsRes: { ok: true, status: 200, data: [
        { txid: 'in', delta_grains: '1500000000', time: NOW_SEC, status: 'confirmed' },
        { txid: 'out', delta_grains: '-5' }
      ] }
    });
    expect(out.onChainBalancePrl).toBe(15);
    expect(out.totalReceivedPrl).toBe(35);
    expect(out.incomingTxs).toHaveLength(1);
    expect(out.incomingTxs[0]).toMatchObject({ txid: 'in', amountPrl: 15 });
  });

  it('auto 模式不把普通链上转入当矿池打款；onchain 模式才展示', () => {
    const onChain = { onChainBalancePrl: 10, totalReceivedPrl: 1, incomingTxs: [{ txid: 't', amountPrl: 1 }] };
    const auto = buildUnifiedMinerTelemetry('a', null, onChain, 'auto');
    expect(auto.poolSource).toBe('none');
    expect(auto.totalPaidPrl).toBe(null);
    expect(auto.payoutHistory).toEqual([]);
    expect(auto.onChainBalancePrl).toBe(10);

    const onchain = buildUnifiedMinerTelemetry('a', null, onChain, 'onchain');
    expect(onchain.poolSource).toBe('onchain');
    expect(onchain.totalPaidPrl).toBe(1);
    expect(onchain.payoutHistory).toHaveLength(1);
    expect(onchain.payoutProgressPct).toBe(null);
  });

  it('统一视图：进度/接受率/在线台数/格式化字段', () => {
    const poolData = {
      poolSource: 'kryptex',
      hasActivity: true,
      hashrateCurrent: 150e12,
      hashrateAvg3h: 148e12,
      hashrateAvg24h: 140e12,
      unpaidBalancePrl: 12.5,
      totalPaidPrl: 100,
      payoutThresholdPrl: 50,
      sharesValid: 800,
      sharesInvalid: 3,
      workers: [{ status: 'online' }, { status: 'offline' }],
      payoutHistory: [{ txid: 'k1', amountPrl: 100 }]
    };
    const out = buildUnifiedMinerTelemetry('prl1abc', poolData, null, 'auto');
    expect(out.poolSource).toBe('kryptex');
    expect(out.payoutProgressPct).toBe(25);
    expect(out.shareAcceptRatePct).toBe(99.63);
    expect(out.workersOnlineCount).toBe(1);
    expect(out.workersOfflineCount).toBe(1);
    expect(out.hashrateCurrentFormatted).toBe('150.00 TH/s');
    expect(out.hashrateAvg3hFormatted).toBe('148.00 TH/s');
    expect(out.hashrateAvg24hFormatted).toBe('140.00 TH/s');
    expect(out.totalPaidPrl).toBe(100);
  });

  it('矿池打分：无活动 -1；在线台数 > 算力 > 待结算 > 打款记录', () => {
    expect(scorePoolCandidate(null)).toBe(-1);
    expect(scorePoolCandidate({ hasActivity: false, workers: [], payoutHistory: [] })).toBe(-1);
    const oneOnline = scorePoolCandidate({ hasActivity: true, workers: [{ status: 'online' }], payoutHistory: [] });
    const twoOnline = scorePoolCandidate({ hasActivity: true, workers: [{ status: 'online' }, { status: 'online' }], payoutHistory: [] });
    expect(twoOnline).toBeGreaterThan(oneOnline);
    const hashrateOnly = scorePoolCandidate({ hasActivity: true, workers: [], payoutHistory: [], hashrateCurrent: 5 });
    expect(hashrateOnly).toBe(1000);
    expect(scorePoolCandidate({ hasActivity: true, workers: [], payoutHistory: [{ txid: 'x' }] })).toBe(10);
    expect(scorePoolCandidate({ hasActivity: true, workers: [{ status: 'online' }], payoutHistory: [], hashrateCurrent: 5, unpaidBalancePrl: 1 }))
      .toBe(11200);
  });
});
