// Domain 层 · Pearl「Deep Mining Pro」组合根（原 src/app/legacy/modules/mining-pro.mjs，纯装配无业务实现）。
// 16 个对外键与旧调用签名保持不变；全部委托已下沉的唯一实现：
//   Chains  → src/chains/pearl/{mining-address,mining-api}.ts（地址校验 / 真实请求 / 报价）
//   Domain  → src/domain/mining/*.ts（整形、编排、缓存、收藏、归集口径）
//   Infra   → 存储句柄由调用方注入（Domain 不得 import Infra；网页入口在 UI 侧用动态 localStorage 句柄）
// 本文件禁止出现任何业务实现；收藏 storage 缺省退化为进程内内存（与旧经典脚本无 localStorage 时一致）。

import {
  PRL_ON_NEAR_ASSET_ID,
  PRL_ORIGIN_ASSET_ID,
  PRLSCAN_TX_EXPLORER_BASE,
  SAVED_MINERS_STORAGE_KEY
} from './constants.ts';
import { buildExplorerTxUrl, formatHashrate } from './format.ts';
import {
  extractKryptexDataFromHtml,
  fetchNetworkAndPoolTelemetry as fetchNetworkAndPoolTelemetryDomain
} from './telemetry.ts';
import type { NetworkAndPoolTelemetry, NetworkTelemetryPorts } from './telemetry.ts';
import { buildUnifiedMinerTelemetry } from './miner.ts';
import { queryMinerDeepStats } from './query.ts';
import type { MinerQueryPorts } from './query.ts';
import { prepareSweepMinerToNearIntent } from './sweep.ts';
import { createMiningWatchlist } from './watchlist.ts';
import type { MiningWatchlistStorage } from './watchlist.ts';
import { cleanMinerAddress, validatePearlAddress } from '../../chains/pearl/mining-address.ts';
import * as pearlMiningApi from '../../chains/pearl/mining-api.ts';

const chainPorts = {
  defaultRpcGateway: pearlMiningApi.DEFAULT_RPC_GATEWAY,
  cleanMinerAddress,
  validatePearlAddress,
  fetchNetworkTelemetrySources: pearlMiningApi.fetchNetworkTelemetrySources,
  getKryptexMinerResources: pearlMiningApi.getKryptexMinerResources,
  getHeroMinersMiner: pearlMiningApi.getHeroMinersMiner,
  getHeroMinersPoolStats: pearlMiningApi.getHeroMinersPoolStats,
  getOnChainMinerResources: pearlMiningApi.getOnChainMinerResources,
  getPearlAddress: pearlMiningApi.getPearlAddress,
  requestOneClickQuote: pearlMiningApi.requestOneClickQuote
};

/** Mining Pro 对外 API（每次 create 调用产生独立收藏句柄）。 */
export interface MiningProApi {
  SAVED_MINERS_STORAGE_KEY: string;
  PRL_ORIGIN_ASSET_ID: string;
  PRL_ON_NEAR_ASSET_ID: string;
  PRLSCAN_TX_EXPLORER_BASE: string;
  buildExplorerTxUrl: (txid: unknown) => string | null;
  fetchNetworkAndPoolTelemetry: (rpcGatewayUrl?: string, options?: { useCache?: boolean }) => Promise<NetworkAndPoolTelemetry>;
  queryMinerDeepStats: (minerAddress: unknown, poolKey?: unknown, options?: { useCache?: boolean; rpcGatewayUrl?: string }) => Promise<ReturnType<typeof buildUnifiedMinerTelemetry>>;
  buildUnifiedMinerTelemetry: typeof buildUnifiedMinerTelemetry;
  formatHashrate: (hps: unknown) => string;
  getSavedMinerAddresses: () => ReturnType<ReturnType<typeof createMiningWatchlist>['getSavedMinerAddresses']>;
  addSavedMinerAddress: (address: unknown, label?: unknown, poolHint?: unknown) => ReturnType<ReturnType<typeof createMiningWatchlist>['addSavedMinerAddress']>;
  removeSavedMinerAddress: (address: unknown) => ReturnType<ReturnType<typeof createMiningWatchlist>['removeSavedMinerAddress']>;
  prepareSweepMinerToNearIntent: (params?: Record<string, unknown>) => ReturnType<typeof prepareSweepMinerToNearIntent>;
  validatePearlAddress: typeof validatePearlAddress;
  cleanMinerAddress: typeof cleanMinerAddress;
  extractKryptexDataFromHtml: typeof extractKryptexDataFromHtml;
}

/**
 * 装配 Mining Pro 对外 API（每次调用产生独立收藏句柄）。
 * deps.storage 字符串键值端口（localStorage 动态句柄 / 测试 fake）。
 */
export function createMiningProApi({ storage = null }: { storage?: MiningWatchlistStorage | null } = {}): MiningProApi {
  const watchlist = createMiningWatchlist({
    storage,
    cleanMinerAddress,
    validatePearlAddress
  });

  return {
    SAVED_MINERS_STORAGE_KEY,
    PRL_ORIGIN_ASSET_ID,
    PRL_ON_NEAR_ASSET_ID,
    PRLSCAN_TX_EXPLORER_BASE,
    buildExplorerTxUrl,

    fetchNetworkAndPoolTelemetry(rpcGatewayUrl: unknown = undefined, options: { useCache?: unknown } = {}) {
      return fetchNetworkAndPoolTelemetryDomain(chainPorts, {
        rpcGatewayUrl: typeof rpcGatewayUrl === 'string' && rpcGatewayUrl ? rpcGatewayUrl : undefined,
        useCache: Boolean(options && options.useCache)
      });
    },

    queryMinerDeepStats(minerAddress: unknown, poolKey: unknown = 'auto', options: unknown = {}) {
      return queryMinerDeepStats({ address: minerAddress, poolKey, options: options as { useCache?: boolean; rpcGatewayUrl?: string } }, chainPorts);
    },

    buildUnifiedMinerTelemetry,
    formatHashrate,

    getSavedMinerAddresses: () => watchlist.getSavedMinerAddresses(),
    addSavedMinerAddress: (address, label = '', poolHint = 'auto') => watchlist.addSavedMinerAddress(address, label, poolHint),
    removeSavedMinerAddress: (address) => watchlist.removeSavedMinerAddress(address),

    prepareSweepMinerToNearIntent: (params: Record<string, unknown> = {}) => prepareSweepMinerToNearIntent(params, chainPorts),

    validatePearlAddress,
    cleanMinerAddress,
    extractKryptexDataFromHtml
  };
}
