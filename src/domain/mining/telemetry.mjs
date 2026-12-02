// Domain 层 · Pearl 网络 / 矿池遥测整形与编排（纯整形 + 缓存去重）。
// 输入是 Chains 原样返回的上游 payload（fetch result 形状），输出是 UI 直接可用的结构；
// 所有缺值严格保持 null / '--'，绝不伪造价格、算力或奖励。
// 依赖规则：不 import Chains / Infra —— 网络端口由调用方注入（src/app/legacy/modules/mining-pro.mjs）。

import {
  computeAvgBlockTimeSec,
  formatHashrate,
  grainsToPrl,
  normalizeHeroDifficulty,
  normalizeHeroHashrateHps,
  normalizeTimestampIso,
  parseHeroNetworkHistory,
  toPositiveOrZeroNumber
} from './format.mjs';
import { GRAINS_PER_PRL } from './constants.mjs';
import { poolConfigCache, primeHeroPoolConfig, primeKryptexPoolConfig } from './pool-config.mjs';

// ======================== Kryptex Nuxt SSR HTML Extractor ========================

function resolveNuxtRef(data, val) {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < data.length) {
    return data[val];
  }
  return val;
}

/**
 * 从 Kryptex Nuxt SSR HTML 里提取 workers / balance / payouts（Nuxt 的整数引用表格式）。
 * 解析失败或没有任何数据返回 null。
 */
export function extractKryptexDataFromHtml(html) {
  if (!html || typeof html !== 'string') return null;
  try {
    const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    let rawJsonStr = null;
    while ((match = scriptRegex.exec(html)) !== null) {
      const body = (match[1] || '').trim();
      if (body.startsWith('[[')) {
        rawJsonStr = body;
        break;
      }
    }
    if (!rawJsonStr) return null;
    const data = JSON.parse(rawJsonStr);
    if (!Array.isArray(data)) return null;

    const workers = [];
    const payouts = [];
    let balance = null;

    for (let i = 0; i < data.length; i++) {
      const item = data[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;

      if ('worker' in item && ('avg_hashrate_24h' in item || 'avg_hashrate_30m' in item)) {
        const workerName = resolveNuxtRef(data, item.worker);
        const status = resolveNuxtRef(data, item.status);
        const h30m = toPositiveOrZeroNumber(resolveNuxtRef(data, item.avg_hashrate_30m));
        const h3h = toPositiveOrZeroNumber(resolveNuxtRef(data, item.avg_hashrate_3h));
        const h24h = toPositiveOrZeroNumber(resolveNuxtRef(data, item.avg_hashrate_24h));
        const lastShare = resolveNuxtRef(data, item.last_share);
        const valid = toPositiveOrZeroNumber(resolveNuxtRef(data, item.valid));
        const stale = toPositiveOrZeroNumber(resolveNuxtRef(data, item.stale));
        const invalid = toPositiveOrZeroNumber(resolveNuxtRef(data, item.invalid));
        const agent = resolveNuxtRef(data, item.agent);

        workers.push({
          worker: String(workerName || 'worker'),
          status: String(status || 'offline').toLowerCase() === 'online' ? 'online' : 'offline',
          avg_hashrate_30m: h30m,
          avg_hashrate_3h: h3h,
          avg_hashrate_24h: h24h,
          last_share: lastShare,
          valid,
          stale,
          invalid,
          agent: agent ? String(agent) : null
        });
      } else if (!balance && 'total' in item && 'unconfirmed' in item && 'confirmed' in item && 'threshold' in item) {
        balance = {
          total: toPositiveOrZeroNumber(resolveNuxtRef(data, item.total)),
          unconfirmed: toPositiveOrZeroNumber(resolveNuxtRef(data, item.unconfirmed)),
          confirmed: toPositiveOrZeroNumber(resolveNuxtRef(data, item.confirmed)),
          threshold: toPositiveOrZeroNumber(resolveNuxtRef(data, item.threshold)),
          reached_pct: toPositiveOrZeroNumber(resolveNuxtRef(data, item.reached_pct)),
          last_active: resolveNuxtRef(data, item.last_active)
        };
      } else if ('txid' in item && 'amount' in item && 'status' in item) {
        const txid = resolveNuxtRef(data, item.txid);
        const amount = toPositiveOrZeroNumber(resolveNuxtRef(data, item.amount));
        const date = resolveNuxtRef(data, item.date);
        const status = resolveNuxtRef(data, item.status);
        if (txid && amount !== null) {
          payouts.push({
            txid: String(txid),
            amount,
            date,
            status: status ? String(status) : 'FINISHED'
          });
        }
      }
    }

    if (workers.length === 0 && !balance && payouts.length === 0) return null;
    return { workers, balance, payouts, count: workers.length };
  } catch (_) {
    return null;
  }
}

// ======================== 网络 / 矿池组装 ========================

function settledValue(res) {
  return res && res.status === 'fulfilled' ? res.value : null;
}

/**
 * 把 5 路上游结果组装成网络 / 矿池遥测。
 * @param {object} statusRes prlscan /status fetch result
 * @param {object} blocksRes prlscan /blocks fetch result
 * @param {object} poolsRes  prlscan /pools fetch result
 * @param {object} heroRes   HeroMiners /stats fetch result
 * @param {object|null} kryptexData Kryptex /pool/info 解析后的对象
 * @param {{ rpcGatewayUrl?: string, config?: object }} [options]
 */
export function assembleNetworkAndPoolTelemetry(statusRes, blocksRes, poolsRes, heroRes, kryptexData, options = {}) {
  const config = options.config || poolConfigCache;
  const rpcGatewayUrl = options.rpcGatewayUrl || null;

  const statusData = statusRes && statusRes.ok ? statusRes.data : null;
  const blockItems = blocksRes && blocksRes.ok && blocksRes.data && Array.isArray(blocksRes.data.items)
    ? blocksRes.data.items.filter(Boolean)
    : [];
  const poolItems = poolsRes && poolsRes.ok && poolsRes.data && Array.isArray(poolsRes.data.items)
    ? poolsRes.data.items.filter(Boolean)
    : [];
  const heroData = heroRes && heroRes.ok && heroRes.data && !heroRes.data.error ? heroRes.data : null;
  const kryptexInfo = kryptexData && typeof kryptexData === 'object' ? kryptexData : null;

  // 1. Network-level telemetry
  const latestBlock = blockItems[0] || null;
  const height =
    toPositiveOrZeroNumber(statusData && statusData.tip_height) ??
    toPositiveOrZeroNumber(latestBlock && latestBlock.height) ??
    toPositiveOrZeroNumber(heroData && heroData.network && heroData.network.height) ??
    toPositiveOrZeroNumber(kryptexInfo && kryptexInfo.height) ??
    null;

  const tipHash =
    (statusData && statusData.tip_hash) ||
    (latestBlock && latestBlock.hash) ||
    null;

  const healthy = statusData && typeof statusData.healthy === 'boolean' ? statusData.healthy : null;
  const mempoolSize = toPositiveOrZeroNumber(statusData && statusData.mempool_size);
  const indexerLag = toPositiveOrZeroNumber(statusData && statusData.indexer_lag);

  let difficulty = toPositiveOrZeroNumber(latestBlock && latestBlock.difficulty);
  if (difficulty === null && heroData && heroData.network && heroData.network.difficulty) {
    const heroDifficulty = normalizeHeroDifficulty(heroData.network.difficulty);
    if (heroDifficulty !== null) difficulty = heroDifficulty;
  }
  const difficultyM = difficulty !== null ? Number((difficulty / 1e6).toFixed(2)) : null;

  const blockRewardPrl =
    grainsToPrl(latestBlock && latestBlock.reward_grains) ??
    toPositiveOrZeroNumber(kryptexInfo && kryptexInfo.block_reward) ??
    grainsToPrl(heroData && heroData.pool && heroData.pool.averageReward) ??
    null;

  const avgBlockTimeSec =
    computeAvgBlockTimeSec(blockItems) ??
    toPositiveOrZeroNumber(kryptexInfo && kryptexInfo.block_time) ??
    (heroData && heroData.network && toPositiveOrZeroNumber(heroData.network.difficultyTarget) !== null
      ? Math.round(Number(heroData.network.difficultyTarget))
      : null);

  const networkHashrateHps =
    toPositiveOrZeroNumber(heroData && heroData.network && heroData.network.networkHashps) ??
    toPositiveOrZeroNumber(kryptexInfo && kryptexInfo.net_hashrate) ??
    null;

  const recentBlocks = blockItems.map((b) => ({
    height: toPositiveOrZeroNumber(b.height),
    hash: b.hash || null,
    time: normalizeTimestampIso(b.time),
    difficulty: toPositiveOrZeroNumber(b.difficulty),
    rewardPrl: grainsToPrl(b.reward_grains),
    txCount: toPositiveOrZeroNumber(b.tx_count),
    minerAddress: b.miner_address || null,
    minerLabel: b.miner_label || null
  }));

  // 2. prlscan reported pools aggregation
  let reportedHashSum = 0;
  let hasReportedHash = false;
  let reportedMinersSum = 0;
  let hasReportedMiners = false;
  let reportedWorkersSum = 0;
  let hasReportedWorkers = false;

  const pools = poolItems.map((p) => {
    const hps = toPositiveOrZeroNumber(p.reported_hashrate_hps);
    const miners = toPositiveOrZeroNumber(p.reported_miners);
    const workers = toPositiveOrZeroNumber(p.reported_workers);
    if (hps !== null) {
      reportedHashSum += hps;
      hasReportedHash = true;
    }
    if (miners !== null) {
      reportedMinersSum += miners;
      hasReportedMiners = true;
    }
    if (workers !== null) {
      reportedWorkersSum += workers;
      hasReportedWorkers = true;
    }
    return {
      slug: p.slug || '',
      name: p.name || p.slug || '',
      websiteUrl: p.website_url || null,
      address: p.address || null,
      feePercent: toPositiveOrZeroNumber(p.fee_percent),
      upstreamOk: typeof p.upstream_ok === 'boolean' ? p.upstream_ok : null,
      hashrateHps: hps,
      hashrateFormatted: formatHashrate(hps),
      miners,
      workers,
      blocks24h: toPositiveOrZeroNumber(p.blocks_24h),
      poolShare24hPct: toPositiveOrZeroNumber(p.pool_share_24h),
      lastBlockAt: normalizeTimestampIso(p.last_block_at)
    };
  });

  // 3. HeroMiners pool summary
  let herominers = null;
  if (heroData) {
    const hPool = heroData.pool || {};
    const hCfg = heroData.config || {};
    const coinUnits = toPositiveOrZeroNumber(hCfg.coinUnits) || GRAINS_PER_PRL;
    const minPayRaw = toPositiveOrZeroNumber(hCfg.minPaymentThreshold);
    const heroThreshold = minPayRaw !== null ? Number((minPayRaw / coinUnits).toFixed(8)) : null;
    const heroFee = toPositiveOrZeroNumber(hCfg.fee);
    const heroHash =
      toPositiveOrZeroNumber(hPool.realHashrate) ??
      normalizeHeroHashrateHps(hPool.hashrate);

    if (heroThreshold !== null) config.heroMinPaymentPrl = heroThreshold;
    if (heroFee !== null) config.heroFeePercent = heroFee;

    herominers = {
      available: true,
      hashrateHps: heroHash,
      hashrateFormatted: formatHashrate(heroHash),
      miners: toPositiveOrZeroNumber(hPool.miners),
      workers: toPositiveOrZeroNumber(hPool.workers),
      feePercent: heroFee,
      payoutThresholdPrl: heroThreshold,
      totalBlocks: toPositiveOrZeroNumber(hPool.totalBlocks),
      totalPayments: toPositiveOrZeroNumber(hPool.totalPayments),
      lastBlockFoundTs: normalizeTimestampIso(hPool.lastBlockFound),
      averageRewardPrl: grainsToPrl(hPool.averageReward)
    };
  }

  // 4. Kryptex pool summary
  let kryptex = null;
  if (kryptexInfo) {
    const kHash = toPositiveOrZeroNumber(kryptexInfo.hashrate);
    const kFeeRaw = toPositiveOrZeroNumber(kryptexInfo.fee);
    const kFeePct = kFeeRaw !== null ? Number((kFeeRaw <= 1 ? kFeeRaw * 100 : kFeeRaw).toFixed(2)) : null;
    const kThreshold =
      toPositiveOrZeroNumber(kryptexInfo.defpay) ??
      toPositiveOrZeroNumber(kryptexInfo.minpay) ??
      null;

    if (kThreshold !== null) config.kryptexThresholdPrl = kThreshold;
    if (kFeePct !== null) config.kryptexFeePercent = kFeePct;

    kryptex = {
      available: true,
      hashrateHps: kHash,
      hashrateFormatted: formatHashrate(kHash),
      networkHashrateHps: toPositiveOrZeroNumber(kryptexInfo.net_hashrate),
      miners: toPositiveOrZeroNumber(kryptexInfo.miners),
      workers: toPositiveOrZeroNumber(kryptexInfo.workers),
      feePercent: kFeePct,
      feeType: kryptexInfo.fee_type || null,
      payoutThresholdPrl: kThreshold,
      estimatedProfitDayPerHps: toPositiveOrZeroNumber(kryptexInfo.estimated_profit_day),
      validShares: toPositiveOrZeroNumber(kryptexInfo.valid),
      staleShares: toPositiveOrZeroNumber(kryptexInfo.stale),
      invalidShares: toPositiveOrZeroNumber(kryptexInfo.invalid),
      servers: Array.isArray(kryptexInfo.servers) ? kryptexInfo.servers : []
    };
  }

  return {
    fetchedAt: new Date().toISOString(),
    rpcGatewayUrl,
    network: {
      healthy,
      height,
      tipHash,
      mempoolSize,
      indexerLag,
      difficulty,
      difficultyM,
      blockRewardPrl,
      avgBlockTimeSec,
      networkHashrateHps,
      networkHashrateFormatted: formatHashrate(networkHashrateHps),
      networkHashrateHistory: heroData ? parseHeroNetworkHistory(heroData.charts) : [],
      recentBlocks
    },
    poolsSummary: {
      totalReportedHashrateHps: hasReportedHash ? reportedHashSum : null,
      totalReportedHashrateFormatted: formatHashrate(hasReportedHash ? reportedHashSum : null),
      totalReportedMiners: hasReportedMiners ? reportedMinersSum : null,
      totalReportedWorkers: hasReportedWorkers ? reportedWorkersSum : null
    },
    pools,
    herominers,
    kryptex,
    sources: {
      prlscanStatus: Boolean(statusData),
      prlscanBlocks: blockItems.length > 0,
      prlscanPools: poolItems.length > 0,
      herominers: Boolean(heroData),
      kryptex: Boolean(kryptexInfo)
    }
  };
}

// ======================== 网络遥测编排（60s 缓存 + 并发去重） ========================

/**
 * 拉取并组装网络 / 矿池遥测。
 * @param {{ fetchNetworkTelemetrySources: Function }} ports Chains 注入
 * @param {{ rpcGatewayUrl?: string, useCache?: boolean, now?: Function }} [options]
 */
export async function fetchNetworkAndPoolTelemetry(ports, options = {}) {
  const gatewayUrl = String(options.rpcGatewayUrl || (ports && ports.defaultRpcGateway) || '').replace(/\/+$/, '');
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const cache = telemetryCache;
  if (options.useCache === true) {
    const cached = cache.get(gatewayUrl);
    if (cached && nowFn() - cached.ts < 60_000) return cached.data;
  }
  if (telemetryInFlight.has(gatewayUrl)) return telemetryInFlight.get(gatewayUrl);

  const job = (async () => {
    const settled = await ports.fetchNetworkTelemetrySources(gatewayUrl);
    const statusRes = settled[0] || { ok: false, data: null };
    const blocksRes = settled[1] || { ok: false, data: null };
    const poolsRes = settled[2] || { ok: false, data: null };
    const heroRes = settled[3] || { ok: false, data: null };
    const kryptexData = settled[4];
    const result = assembleNetworkAndPoolTelemetry(statusRes, blocksRes, poolsRes, heroRes, kryptexData, {
      config: options.config,
      rpcGatewayUrl: gatewayUrl
    });
    cache.set(gatewayUrl, { ts: nowFn(), data: result });
    return result;
  })().finally(() => {
    telemetryInFlight.delete(gatewayUrl);
  });
  telemetryInFlight.set(gatewayUrl, job);
  return job;
}

const telemetryCache = new Map();
const telemetryInFlight = new Map();

/** 只供测试：清空 60s 缓存与在途表。 */
export function __resetTelemetryCache() {
  telemetryCache.clear();
  telemetryInFlight.clear();
}
