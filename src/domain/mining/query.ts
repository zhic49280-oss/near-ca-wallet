// Domain 层 · 矿工深度查询编排（auto 选池 / 显式矿池 / 链上直查）。
// 网络端口全部注入；缓存与并发去重语义与旧 src/mining-pro.js 一致（60s + 同键单飞）。

import {
  buildHeroMinersMinerTelemetry,
  buildKryptexMinerTelemetry,
  buildOnChainMinerData,
  buildUnifiedMinerTelemetry,
  scorePoolCandidate
} from './miner.ts';
import type {
  HeroMinersMinerResult,
  HeroMinersStatsResult,
  KryptexRawResources,
  OnChainMinerData,
  PoolMinerTelemetry,
  PrlscanAddressResult,
  PrlscanTxsResult,
  UnifiedMinerTelemetry
} from './miner.ts';
import { poolConfigCache } from './pool-config.ts';
import type { PoolConfigCache } from './pool-config.ts';

/** 链侧地址校验结果。 */
export interface MinerAddressCheck {
  valid: boolean;
  error?: string;
}

/** Chains 注入的矿工查询端口。 */
export interface MinerQueryPorts {
  cleanMinerAddress: (address: unknown) => string;
  validatePearlAddress: (address: unknown) => MinerAddressCheck;
  defaultRpcGateway?: string;
  getKryptexMinerResources: (address: string) => Promise<KryptexRawResources>;
  getHeroMinersMiner: (address: string) => Promise<unknown>;
  getHeroMinersPoolStats: () => Promise<unknown>;
  getOnChainMinerResources: (address: string, rpcGatewayUrl: string) => Promise<unknown>;
}

/** 链上资源原始 payload（prlscan 地址 + 交易）。 */
export interface OnChainResourcesPayload {
  addrRes?: PrlscanAddressResult | null;
  txsRes?: PrlscanTxsResult | null;
}

/** 查询参数。 */
export interface MinerQueryParams {
  address: unknown;
  poolKey?: unknown;
  options?: { useCache?: boolean; rpcGatewayUrl?: string };
}

/** 查询运行时（测试可注入 now / config）。 */
export interface MinerQueryRuntime {
  now?: () => number;
  config?: PoolConfigCache;
}

const minerStatsCache = new Map<string, { ts: number; data: UnifiedMinerTelemetry }>();
const minerStatsInFlight = new Map<string, Promise<UnifiedMinerTelemetry>>();

function settledValue<T>(res: PromiseSettledResult<T> | null | undefined): T | null {
  return res && res.status === 'fulfilled' ? res.value : null;
}

/**
 * 查询矿工 / 单机深度遥测。
 * params.address 原始输入（可带 solo: / :worker 后缀）；
 * params.poolKey 'auto' | 'kryptex' | 'herominers' | 'onchain'。
 */
export async function queryMinerDeepStats(
  params: MinerQueryParams,
  ports: MinerQueryPorts,
  runtime: MinerQueryRuntime = {}
): Promise<UnifiedMinerTelemetry> {
  const now = typeof runtime.now === 'function' ? runtime.now : () => Date.now();
  const config = runtime.config || poolConfigCache;
  const rawClean = ports.cleanMinerAddress(params.address);
  const check = ports.validatePearlAddress(rawClean);
  if (!check.valid) {
    const err = new Error(`Invalid Pearl miner address: ${check.error}`) as Error & { code: string };
    err.code = 'INVALID_PEARL_ADDRESS';
    throw err;
  }

  const cleanAddr = rawClean.toLowerCase();
  const normalizedPool = String(params.poolKey || 'auto').trim().toLowerCase();
  const rpcGatewayUrl = params.options?.rpcGatewayUrl || (ports.defaultRpcGateway as string);
  const cacheKey = `${cleanAddr}|${normalizedPool}|${rpcGatewayUrl}`;

  if (params.options && params.options.useCache === true) {
    const cached = minerStatsCache.get(cacheKey);
    if (cached && now() - cached.ts < 60_000) {
      return cached.data;
    }
  }
  if (minerStatsInFlight.has(cacheKey)) {
    return minerStatsInFlight.get(cacheKey) as Promise<UnifiedMinerTelemetry>;
  }

  const job = (async () => {
    const onChainPromise = ports
      .getOnChainMinerResources(cleanAddr, rpcGatewayUrl)
      .then((raw) => buildOnChainMinerData(raw as OnChainResourcesPayload));
    let result: UnifiedMinerTelemetry;

    if (normalizedPool === 'onchain') {
      const onChainData = await onChainPromise;
      result = buildUnifiedMinerTelemetry(cleanAddr, null, onChainData, 'onchain');
    } else if (normalizedPool === 'kryptex') {
      const settled = await Promise.allSettled<PoolMinerTelemetry | OnChainMinerData | null>([
        ports.getKryptexMinerResources(cleanAddr).then((raw) => buildKryptexMinerTelemetry(raw, { config })),
        onChainPromise
      ]);
      result = buildUnifiedMinerTelemetry(cleanAddr, settledValue(settled[0]) as PoolMinerTelemetry | null, settledValue(settled[1]) as OnChainMinerData | null, 'kryptex');
    } else if (normalizedPool === 'herominers') {
      const settled = await Promise.allSettled<PoolMinerTelemetry | OnChainMinerData | null>([
        ports.getHeroMinersMiner(cleanAddr).then((res) => buildHeroMinersMinerTelemetry(res as HeroMinersMinerResult, {
          config,
          nowSec: Math.floor(now() / 1000),
          loadPoolStats: ports.getHeroMinersPoolStats as () => Promise<HeroMinersStatsResult>
        })),
        onChainPromise
      ]);
      result = buildUnifiedMinerTelemetry(cleanAddr, settledValue(settled[0]) as PoolMinerTelemetry | null, settledValue(settled[1]) as OnChainMinerData | null, 'herominers');
    } else {
      // auto：Kryptex / HeroMiners / 链上三路并发，按活动度打分选一个
      const settled = await Promise.allSettled<PoolMinerTelemetry | OnChainMinerData | null>([
        ports.getKryptexMinerResources(cleanAddr).then((raw) => buildKryptexMinerTelemetry(raw, { config })),
        ports.getHeroMinersMiner(cleanAddr).then((res) => buildHeroMinersMinerTelemetry(res as HeroMinersMinerResult, {
          config,
          nowSec: Math.floor(now() / 1000),
          loadPoolStats: ports.getHeroMinersPoolStats as () => Promise<HeroMinersStatsResult>
        })),
        onChainPromise
      ]);
      const kryptexData = settledValue(settled[0]) as PoolMinerTelemetry | null;
      const heroData = settledValue(settled[1]) as PoolMinerTelemetry | null;
      const onChainData = settledValue(settled[2]) as OnChainMinerData | null;

      const kScore = scorePoolCandidate(kryptexData);
      const hScore = scorePoolCandidate(heroData);
      let chosen: PoolMinerTelemetry | null = null;
      if (kScore >= 0 || hScore >= 0) {
        chosen = kScore >= hScore ? kryptexData : heroData;
      }
      result = buildUnifiedMinerTelemetry(cleanAddr, chosen, onChainData, 'auto');
    }

    minerStatsCache.set(cacheKey, { ts: now(), data: result });
    return result;
  })().finally(() => {
    minerStatsInFlight.delete(cacheKey);
  });
  minerStatsInFlight.set(cacheKey, job);
  return job;
}

/** 只供测试：清空 60s 缓存与在途表。 */
export function __resetMinerStatsCache(): void {
  minerStatsCache.clear();
  minerStatsInFlight.clear();
}
