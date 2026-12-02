// UI 组合根 · Deep Mining Pro 门面（原 src/mining-pro.js 的唯一入口替代）。
// 旧经典脚本的 16 个导出键与调用签名保持不变，内部全部委托：
//   Chains  → src/chains/pearl/{mining-address,mining-api}.mjs（地址校验 / 真实请求 / 报价）
//   Domain  → src/domain/mining/*.mjs（整形、编排、缓存、收藏、归集口径）
//   Infra   → src/infra/http.mjs / src/infra/storage/local-store.mjs
// 本文件禁止出现任何业务实现；旧经典脚本的 window 全局不再发布（调用方改走 getMining()）。

import {
  PRL_ON_NEAR_ASSET_ID,
  PRL_ORIGIN_ASSET_ID,
  PRLSCAN_TX_EXPLORER_BASE,
  SAVED_MINERS_STORAGE_KEY
} from '../../../domain/mining/constants.mjs';
import { buildExplorerTxUrl, formatHashrate } from '../../../domain/mining/format.mjs';
import {
  extractKryptexDataFromHtml,
  fetchNetworkAndPoolTelemetry as fetchNetworkAndPoolTelemetryDomain
} from '../../../domain/mining/telemetry.mjs';
import { buildUnifiedMinerTelemetry } from '../../../domain/mining/miner.mjs';
import { queryMinerDeepStats } from '../../../domain/mining/query.mjs';
import { prepareSweepMinerToNearIntent } from '../../../domain/mining/sweep.mjs';
import { createMiningWatchlist } from '../../../domain/mining/watchlist.mjs';
import { cleanMinerAddress, validatePearlAddress } from '../../../chains/pearl/mining-address.mjs';
import * as pearlMiningApi from '../../../chains/pearl/mining-api.mjs';
import { createDynamicLocalStore } from '../../../infra/storage/local-store.mjs';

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

const watchlist = createMiningWatchlist({
  storage: createDynamicLocalStore(),
  cleanMinerAddress,
  validatePearlAddress
});

export const MINING_PRO_API = {
  SAVED_MINERS_STORAGE_KEY,
  PRL_ORIGIN_ASSET_ID,
  PRL_ON_NEAR_ASSET_ID,
  PRLSCAN_TX_EXPLORER_BASE,
  buildExplorerTxUrl,

  fetchNetworkAndPoolTelemetry(rpcGatewayUrl = undefined, options = {}) {
    return fetchNetworkAndPoolTelemetryDomain(chainPorts, {
      rpcGatewayUrl: typeof rpcGatewayUrl === 'string' && rpcGatewayUrl ? rpcGatewayUrl : undefined,
      useCache: Boolean(options && options.useCache)
    });
  },

  queryMinerDeepStats(minerAddress, poolKey = 'auto', options = {}) {
    return queryMinerDeepStats({ address: minerAddress, poolKey, options }, chainPorts);
  },

  buildUnifiedMinerTelemetry,
  formatHashrate,

  getSavedMinerAddresses: () => watchlist.getSavedMinerAddresses(),
  addSavedMinerAddress: (address, label = '', poolHint = 'auto') => watchlist.addSavedMinerAddress(address, label, poolHint),
  removeSavedMinerAddress: (address) => watchlist.removeSavedMinerAddress(address),

  prepareSweepMinerToNearIntent: (params = {}) => prepareSweepMinerToNearIntent(params, chainPorts),

  validatePearlAddress,
  cleanMinerAddress,
  extractKryptexDataFromHtml
};

export function getMiningProApi() {
  return MINING_PRO_API;
}

export default MINING_PRO_API;
