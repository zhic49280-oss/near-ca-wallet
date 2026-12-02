// Domain 层 · 矿工深度查询编排（auto 选池 / 显式矿池 / 链上直查）。
// 网络端口全部注入；缓存与并发去重语义与旧 src/mining-pro.js 一致（60s + 同键单飞）。

import {
  buildHeroMinersMinerTelemetry,
  buildKryptexMinerTelemetry,
  buildOnChainMinerData,
  buildUnifiedMinerTelemetry,
  scorePoolCandidate
} from './miner.mjs';
import { poolConfigCache } from './pool-config.mjs';

const minerStatsCache = new Map();
const minerStatsInFlight = new Map();

function settledValue(res) {
  return res && res.status === 'fulfilled' ? res.value : null;
}

/**
 * 查询矿工 / 单机深度遥测。
 * @param {object} params
 * @param {string} params.address 原始输入（可带 solo: / :worker 后缀）
 * @param {'auto'|'kryptex'|'herominers'|'onchain'} [params.poolKey='auto']
 * @param {{ useCache?: boolean, rpcGatewayUrl?: string }} [params.options]
 * @param {object} ports Chains 端口：cleanMinerAddress/validatePearlAddress/defaultRpcGateway/
 *   getKryptexMinerResources/getHeroMinersMiner/getHeroMinersPoolStats/getOnChainMinerResources
 * @param {{ now?: Function, config?: object }} [runtime]
 */
export async function queryMinerDeepStats(params, ports, runtime = {}) {
  const now = typeof runtime.now === 'function' ? runtime.now : () => Date.now();
  const config = runtime.config || poolConfigCache;
  const rawClean = ports.cleanMinerAddress(params.address);
  const check = ports.validatePearlAddress(rawClean);
  if (!check.valid) {
    const err = new Error(`Invalid Pearl miner address: ${check.error}`);
    err.code = 'INVALID_PEARL_ADDRESS';
    throw err;
  }

  const cleanAddr = rawClean.toLowerCase();
  const normalizedPool = String(params.poolKey || 'auto').trim().toLowerCase();
  const rpcGatewayUrl = params.options?.rpcGatewayUrl || ports.defaultRpcGateway;
  const cacheKey = `${cleanAddr}|${normalizedPool}|${rpcGatewayUrl}`;

  if (params.options && params.options.useCache === true) {
    const cached = minerStatsCache.get(cacheKey);
    if (cached && now() - cached.ts < 60_000) {
      return cached.data;
    }
  }
  if (minerStatsInFlight.has(cacheKey)) {
    return minerStatsInFlight.get(cacheKey);
  }

  const job = (async () => {
    const onChainPromise = ports
      .getOnChainMinerResources(cleanAddr, rpcGatewayUrl)
      .then((raw) => buildOnChainMinerData(raw));
    let result;

    if (normalizedPool === 'onchain') {
      const onChainData = await onChainPromise;
      result = buildUnifiedMinerTelemetry(cleanAddr, null, onChainData, 'onchain');
    } else if (normalizedPool === 'kryptex') {
      const settled = await Promise.allSettled([
        ports.getKryptexMinerResources(cleanAddr).then((raw) => buildKryptexMinerTelemetry(raw, { config })),
        onChainPromise
      ]);
      result = buildUnifiedMinerTelemetry(cleanAddr, settledValue(settled[0]), settledValue(settled[1]), 'kryptex');
    } else if (normalizedPool === 'herominers') {
      const settled = await Promise.allSettled([
        ports.getHeroMinersMiner(cleanAddr).then((res) => buildHeroMinersMinerTelemetry(res, {
          config,
          nowSec: Math.floor(now() / 1000),
          loadPoolStats: ports.getHeroMinersPoolStats
        })),
        onChainPromise
      ]);
      result = buildUnifiedMinerTelemetry(cleanAddr, settledValue(settled[0]), settledValue(settled[1]), 'herominers');
    } else {
      // auto：Kryptex / HeroMiners / 链上三路并发，按活动度打分选一个
      const settled = await Promise.allSettled([
        ports.getKryptexMinerResources(cleanAddr).then((raw) => buildKryptexMinerTelemetry(raw, { config })),
        ports.getHeroMinersMiner(cleanAddr).then((res) => buildHeroMinersMinerTelemetry(res, {
          config,
          nowSec: Math.floor(now() / 1000),
          loadPoolStats: ports.getHeroMinersPoolStats
        })),
        onChainPromise
      ]);
      const kryptexData = settledValue(settled[0]);
      const heroData = settledValue(settled[1]);
      const onChainData = settledValue(settled[2]);

      const kScore = scorePoolCandidate(kryptexData);
      const hScore = scorePoolCandidate(heroData);
      let chosen = null;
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
export function __resetMinerStatsCache() {
  minerStatsCache.clear();
  minerStatsInFlight.clear();
}
