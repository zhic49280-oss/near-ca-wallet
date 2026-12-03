// Domain 层 · Pearl 网络 / 矿池遥测整形与编排（纯整形 + 缓存去重）。
// 输入是 Chains 原样返回的上游 payload（fetch result 形状），输出是 UI 直接可用的结构；
// 所有缺值严格保持 null / '--'，绝不伪造价格、算力或奖励。
// 依赖规则：不 import Chains / Infra —— 网络端口由调用方注入（src/domain/mining/index.ts 组合根）。

import {
  computeAvgBlockTimeSec,
  formatHashrate,
  grainsToPrl,
  normalizeHeroDifficulty,
  normalizeHeroHashrateHps,
  normalizeTimestampIso,
  parseHeroNetworkHistory,
  toPositiveOrZeroNumber
} from './format.ts';
import type { HeroNetworkHistoryPoint } from './format.ts';
import { GRAINS_PER_PRL } from './constants.ts';
import { poolConfigCache, primeHeroPoolConfig, primeKryptexPoolConfig } from './pool-config.ts';
import type { PoolConfigCache } from './pool-config.ts';

/** Chains 上游 fetch 结果（ok/status/data 三件套）。 */
export interface UpstreamFetchResult<T> {
  ok?: boolean;
  status?: number;
  data?: T | null;
}

/** Kryptex Nuxt SSR 里提取出的 worker。 */
export interface KryptexHtmlWorker {
  worker: string;
  status: 'online' | 'offline';
  avg_hashrate_30m: number | null;
  avg_hashrate_3h: number | null;
  avg_hashrate_24h: number | null;
  last_share: unknown;
  valid: number | null;
  stale: number | null;
  invalid: number | null;
  agent: string | null;
}

/** Kryptex Nuxt SSR 里提取出的余额。 */
export interface KryptexHtmlBalance {
  total: number | null;
  unconfirmed: number | null;
  confirmed: number | null;
  threshold: number | null;
  reached_pct: number | null;
  last_active: unknown;
}

/** Kryptex Nuxt SSR 里提取出的打款。 */
export interface KryptexHtmlPayout {
  txid: string;
  amount: number;
  date: unknown;
  status: string;
}

/** Kryptex SSR 提取结果。 */
export interface KryptexHtmlData {
  workers: KryptexHtmlWorker[];
  balance: KryptexHtmlBalance | null;
  payouts: KryptexHtmlPayout[];
  count: number;
}

/** prlscan /status payload。 */
export interface PrlscanStatusPayload {
  healthy?: unknown;
  tip_height?: unknown;
  tip_hash?: unknown;
  mempool_size?: unknown;
  indexer_lag?: unknown;
}

/** prlscan 区块条目。 */
export interface PrlscanBlockItem {
  height?: unknown;
  hash?: unknown;
  time?: unknown;
  difficulty?: unknown;
  reward_grains?: unknown;
  tx_count?: unknown;
  miner_address?: unknown;
  miner_label?: unknown;
}

/** prlscan 区块列表 payload。 */
export interface PrlscanBlocksPayload {
  items?: unknown;
}

/** prlscan 矿池条目。 */
export interface PrlscanPoolItem {
  slug?: unknown;
  name?: unknown;
  website_url?: unknown;
  address?: unknown;
  fee_percent?: unknown;
  upstream_ok?: unknown;
  reported_hashrate_hps?: unknown;
  reported_miners?: unknown;
  reported_workers?: unknown;
  blocks_24h?: unknown;
  pool_share_24h?: unknown;
  last_block_at?: unknown;
}

/** prlscan 矿池列表 payload。 */
export interface PrlscanPoolsPayload {
  items?: unknown;
}

/** HeroMiners pool/config/network（字段原样透传）。 */
export interface HeroMinersPoolPayload {
  error?: unknown;
  pool?: Record<string, unknown> | null;
  config?: Record<string, unknown> | null;
  network?: Record<string, unknown> | null;
  charts?: { network_hashrate?: unknown } | null;
}

/** 网络区块视图行。 */
export interface NetworkBlockRow {
  height: number | null;
  hash: unknown;
  time: string | null;
  difficulty: number | null;
  rewardPrl: number | null;
  txCount: number | null;
  minerAddress: unknown;
  minerLabel: unknown;
}

/** prlscan 上报矿池行。 */
export interface PoolSummaryRow {
  slug: unknown;
  name: unknown;
  websiteUrl: unknown;
  address: unknown;
  feePercent: number | null;
  upstreamOk: boolean | null;
  hashrateHps: number | null;
  hashrateFormatted: string;
  miners: number | null;
  workers: number | null;
  blocks24h: number | null;
  poolShare24hPct: number | null;
  lastBlockAt: string | null;
}

/** HeroMiners 矿池摘要。 */
export interface HeroMinersPoolSummary {
  available: true;
  hashrateHps: number | null;
  hashrateFormatted: string;
  miners: number | null;
  workers: number | null;
  feePercent: number | null;
  payoutThresholdPrl: number | null;
  totalBlocks: number | null;
  totalPayments: number | null;
  lastBlockFoundTs: string | null;
  averageRewardPrl: number | null;
}

/** Kryptex 矿池摘要。 */
export interface KryptexPoolSummary {
  available: true;
  hashrateHps: number | null;
  hashrateFormatted: string;
  networkHashrateHps: number | null;
  miners: number | null;
  workers: number | null;
  feePercent: number | null;
  feeType: unknown;
  payoutThresholdPrl: number | null;
  estimatedProfitDayPerHps: number | null;
  validShares: number | null;
  staleShares: number | null;
  invalidShares: number | null;
  servers: unknown[];
}

/** 网络 / 矿池遥测总视图。 */
export interface NetworkAndPoolTelemetry {
  fetchedAt: string;
  rpcGatewayUrl: string | null;
  network: {
    healthy: boolean | null;
    height: number | null;
    tipHash: unknown;
    mempoolSize: number | null;
    indexerLag: number | null;
    difficulty: number | null;
    difficultyM: number | null;
    blockRewardPrl: number | null;
    avgBlockTimeSec: number | null;
    networkHashrateHps: number | null;
    networkHashrateFormatted: string;
    networkHashrateHistory: HeroNetworkHistoryPoint[];
    recentBlocks: NetworkBlockRow[];
  };
  poolsSummary: {
    totalReportedHashrateHps: number | null;
    totalReportedHashrateFormatted: string;
    totalReportedMiners: number | null;
    totalReportedWorkers: number | null;
  };
  pools: PoolSummaryRow[];
  herominers: HeroMinersPoolSummary | null;
  kryptex: KryptexPoolSummary | null;
  sources: {
    prlscanStatus: boolean;
    prlscanBlocks: boolean;
    prlscanPools: boolean;
    herominers: boolean;
    kryptex: boolean;
  };
}

// ======================== Kryptex Nuxt SSR HTML Extractor ========================

function resolveNuxtRef(data: unknown[], val: unknown): unknown {
  if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val < data.length) {
    return data[val];
  }
  return val;
}

/**
 * 从 Kryptex Nuxt SSR HTML 里提取 workers / balance / payouts（Nuxt 的整数引用表格式）。
 * 解析失败或没有任何数据返回 null。
 */
export function extractKryptexDataFromHtml(html: unknown): KryptexHtmlData | null {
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
    const parsed: unknown = JSON.parse(rawJsonStr);
    if (!Array.isArray(parsed)) return null;
    const data: unknown[] = parsed;

    const workers: KryptexHtmlWorker[] = [];
    const payouts: KryptexHtmlPayout[] = [];
    let balance: KryptexHtmlBalance | null = null;

    for (let i = 0; i < data.length; i++) {
      const item = data[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;

      if ('worker' in record && ('avg_hashrate_24h' in record || 'avg_hashrate_30m' in record)) {
        const workerName = resolveNuxtRef(data, record.worker);
        const status = resolveNuxtRef(data, record.status);
        const h30m = toPositiveOrZeroNumber(resolveNuxtRef(data, record.avg_hashrate_30m));
        const h3h = toPositiveOrZeroNumber(resolveNuxtRef(data, record.avg_hashrate_3h));
        const h24h = toPositiveOrZeroNumber(resolveNuxtRef(data, record.avg_hashrate_24h));
        const lastShare = resolveNuxtRef(data, record.last_share);
        const valid = toPositiveOrZeroNumber(resolveNuxtRef(data, record.valid));
        const stale = toPositiveOrZeroNumber(resolveNuxtRef(data, record.stale));
        const invalid = toPositiveOrZeroNumber(resolveNuxtRef(data, record.invalid));
        const agent = resolveNuxtRef(data, record.agent);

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
      } else if (!balance && 'total' in record && 'unconfirmed' in record && 'confirmed' in record && 'threshold' in record) {
        balance = {
          total: toPositiveOrZeroNumber(resolveNuxtRef(data, record.total)),
          unconfirmed: toPositiveOrZeroNumber(resolveNuxtRef(data, record.unconfirmed)),
          confirmed: toPositiveOrZeroNumber(resolveNuxtRef(data, record.confirmed)),
          threshold: toPositiveOrZeroNumber(resolveNuxtRef(data, record.threshold)),
          reached_pct: toPositiveOrZeroNumber(resolveNuxtRef(data, record.reached_pct)),
          last_active: resolveNuxtRef(data, record.last_active)
        };
      } else if ('txid' in record && 'amount' in record && 'status' in record) {
        const txid = resolveNuxtRef(data, record.txid);
        const amount = toPositiveOrZeroNumber(resolveNuxtRef(data, record.amount));
        const date = resolveNuxtRef(data, record.date);
        const status = resolveNuxtRef(data, record.status);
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

function settledValue<T>(res: PromiseSettledResult<T> | undefined): T | null {
  return res && res.status === 'fulfilled' ? res.value : null;
}

/**
 * 把 5 路上游结果组装成网络 / 矿池遥测。
 * statusRes prlscan /status fetch result；blocksRes /blocks；poolsRes /pools；heroRes HeroMiners /stats；
 * kryptexData Kryptex /pool/info 解析后的对象。
 */
export function assembleNetworkAndPoolTelemetry(
  statusRes: UpstreamFetchResult<PrlscanStatusPayload> | null | undefined,
  blocksRes: UpstreamFetchResult<PrlscanBlocksPayload> | null | undefined,
  poolsRes: UpstreamFetchResult<PrlscanPoolsPayload> | null | undefined,
  heroRes: UpstreamFetchResult<HeroMinersPoolPayload> | null | undefined,
  kryptexData: Record<string, unknown> | null | undefined,
  options: { rpcGatewayUrl?: string; config?: PoolConfigCache } = {}
): NetworkAndPoolTelemetry {
  const config = options.config || poolConfigCache;
  const rpcGatewayUrl = options.rpcGatewayUrl || null;

  const statusData = statusRes && statusRes.ok ? statusRes.data as PrlscanStatusPayload : null;
  const blockItems: PrlscanBlockItem[] = blocksRes && blocksRes.ok && blocksRes.data && Array.isArray(blocksRes.data.items)
    ? (blocksRes.data.items as PrlscanBlockItem[]).filter(Boolean)
    : [];
  const poolItems: PrlscanPoolItem[] = poolsRes && poolsRes.ok && poolsRes.data && Array.isArray(poolsRes.data.items)
    ? (poolsRes.data.items as PrlscanPoolItem[]).filter(Boolean)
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
  let herominers: HeroMinersPoolSummary | null = null;
  if (heroData) {
    const hPool: Record<string, unknown> = heroData.pool || {};
    const hCfg: Record<string, unknown> = heroData.config || {};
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
  let kryptex: KryptexPoolSummary | null = null;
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

/** Chains 注入的网络遥测端口。 */
export interface NetworkTelemetryPorts {
  defaultRpcGateway?: string;
  fetchNetworkTelemetrySources: (gatewayUrl: string) => Promise<unknown[]>;
}

/**
 * 拉取并组装网络 / 矿池遥测。
 */
export async function fetchNetworkAndPoolTelemetry(
  ports: NetworkTelemetryPorts,
  options: { rpcGatewayUrl?: string; useCache?: boolean; now?: () => number; config?: PoolConfigCache } = {}
): Promise<NetworkAndPoolTelemetry> {
  const gatewayUrl = String(options.rpcGatewayUrl || (ports && ports.defaultRpcGateway) || '').replace(/\/+$/, '');
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const cache = telemetryCache;
  if (options.useCache === true) {
    const cached = cache.get(gatewayUrl);
    if (cached && nowFn() - cached.ts < 60_000) return cached.data;
  }
  if (telemetryInFlight.has(gatewayUrl)) return telemetryInFlight.get(gatewayUrl) as Promise<NetworkAndPoolTelemetry>;

  const job = (async () => {
    const settled: unknown[] = await ports.fetchNetworkTelemetrySources(gatewayUrl);
    const statusRes = (settled[0] || { ok: false, data: null }) as UpstreamFetchResult<PrlscanStatusPayload>;
    const blocksRes = (settled[1] || { ok: false, data: null }) as UpstreamFetchResult<PrlscanBlocksPayload>;
    const poolsRes = (settled[2] || { ok: false, data: null }) as UpstreamFetchResult<PrlscanPoolsPayload>;
    const heroRes = (settled[3] || { ok: false, data: null }) as UpstreamFetchResult<HeroMinersPoolPayload>;
    const kryptexData = settled[4] as Record<string, unknown> | null | undefined;
    const result = assembleNetworkAndPoolTelemetry(
      statusRes,
      blocksRes,
      poolsRes,
      heroRes,
      kryptexData,
      {
        config: options.config,
        rpcGatewayUrl: gatewayUrl
      }
    );
    cache.set(gatewayUrl, { ts: nowFn(), data: result });
    return result;
  })().finally(() => {
    telemetryInFlight.delete(gatewayUrl);
  });
  telemetryInFlight.set(gatewayUrl, job);
  return job;
}

const telemetryCache = new Map<string, { ts: number; data: NetworkAndPoolTelemetry }>();
const telemetryInFlight = new Map<string, Promise<NetworkAndPoolTelemetry>>();

/** 只供测试：清空 60s 缓存与在途表。 */
export function __resetTelemetryCache(): void {
  telemetryCache.clear();
  telemetryInFlight.clear();
}
