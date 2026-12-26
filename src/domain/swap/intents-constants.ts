import { bytesToBase64 } from '../../shared/base64.ts';
export { bytesToBase64 };
import { EVM_ARB_ASSET_ID, EVM_AVAX_ASSET_ID, EVM_BASE_ASSET_ID, EVM_BNB_ASSET_ID, EVM_ETH_ASSET_ID, EVM_HOOD_ASSET_ID, EVM_OP_ASSET_ID, EVM_POL_ASSET_ID, NEAR_USDT_ASSET_ID, NEAR_WRAP_ASSET_ID } from '../../shared/assets.ts';
import { NEAR_DRPC_URL } from '../../shared/endpoints.ts';
// Domain 层 · near-intents 共享常量与纯解析工具（无网络、无状态、无私钥）。
//
// 类型口径：入参一律 unknown（旧调用方传字符串/对象/undefined 都有），
// 内部只做 String()/正则判定；返回值保持原样（null 表示未知，绝不补默认值）。

import { PLATFORM_APP_FEE_CONFIG } from './service-fee-policy.ts';
import {
  DCL_CONTRACT_ID,
  EVM_NATIVE_SENTINEL,
  INTENTS_CONTRACT_ID,
  NEAR_USDC_ASSET_ID,
  NEAR_USDC_CONTRACT,
  PRL_NEAR_ASSET_ID,
  PRL_NEAR_CONTRACT,
  PRL_PEARL_ASSET_ID,
  QTC_NEAR_ASSET_ID,
  QTC_NEAR_CONTRACT,
  QTC_ORIGIN_ASSET_ID,
  SOL_1CLICK_ASSET_ID,
  SOL_NATIVE_MINT,
  INTENTS_EVM_NATIVE_SENTINEL
} from '../../shared/assets.ts';
import {
  FASTNEAR_API_URL,
  JUPITER_BASE_URL,
  NEARCOM_ORIGIN,
  NEAR_FASTNEAR_RPC_URL,
  NEAR_RPC_URL,
  ONECLICK_API_URL,
  REF_SMART_ROUTER_URL,
  SOLVER_RELAY_URL
} from '../../shared/endpoints.ts';

export {
  INTENTS_CONTRACT_ID,
  INTENTS_EVM_NATIVE_SENTINEL,
  NEAR_USDC_ASSET_ID,
  NEAR_USDC_CONTRACT,
  PRL_NEAR_ASSET_ID,
  PRL_NEAR_CONTRACT,
  PRL_PEARL_ASSET_ID,
  QTC_NEAR_ASSET_ID,
  QTC_NEAR_CONTRACT,
  QTC_ORIGIN_ASSET_ID,
  SOL_1CLICK_ASSET_ID
};

/** Node 侧 base64 编码（浏览器/无 Node 环境为 undefined；tsconfig 未引入 @types/node）。 */
declare const Buffer:
  | { from(data: Uint8Array): { toString(encoding?: string): string } }
  | undefined;

/** 可带 assetId 的资产形状（字段只读不写，全部按 unknown 兜底）。 */
interface AssetIdLike {
  assetId?: string | null;
  blockchain?: string | null;
  contractAddress?: string | null;
  symbol?: string | null;
}

export const INTENTS_NEAR_RPC_URL = NEAR_RPC_URL;
export const INTENTS_FASTNEAR_RPC_URL = NEAR_FASTNEAR_RPC_URL;
export const INTENTS_NEAR_RPC_ENDPOINTS = Object.freeze([
  INTENTS_FASTNEAR_RPC_URL,
  NEAR_DRPC_URL,
  INTENTS_NEAR_RPC_URL
]);
export const INTENTS_FASTNEAR_API_URL = FASTNEAR_API_URL;
export const INTENTS_ONECLICK_API_URL = ONECLICK_API_URL;
export const INTENTS_SOLVER_RELAY_URL = SOLVER_RELAY_URL;
export const INTENTS_DEFAULT_REFERRAL_ACCOUNT = 'zhic49280.near';
export const INTENTS_APP_FEE_CONFIG = PLATFORM_APP_FEE_CONFIG;
export const INTENTS_DEFAULT_TIMEOUT_MS = 8000;
export const INTENTS_DEFAULT_JUPITER_BASE_URL = JUPITER_BASE_URL;
export const INTENTS_REF_SMART_ROUTER_URL = REF_SMART_ROUTER_URL;
export const INTENTS_DCL_CONTRACT_ID = DCL_CONTRACT_ID;

export const SOL_NATIVE_WSOL = SOL_NATIVE_MINT;
export const EVM_NATIVE_1CLICK_MAP: Readonly<Record<string, string>> = Object.freeze({
  eth: EVM_ETH_ASSET_ID,
  base: EVM_BASE_ASSET_ID,
  arb: EVM_ARB_ASSET_ID,
  bsc: EVM_BNB_ASSET_ID,
  pol: EVM_POL_ASSET_ID,
  avax: EVM_AVAX_ASSET_ID,
  op: EVM_OP_ASSET_ID,
  hood: EVM_HOOD_ASSET_ID
});

export const INTENTS_CONFIDENTIAL_VERIFYING_CONTRACT = 'intents.far';
export { NEARCOM_ORIGIN };
export const NEARCOM_CLI_VERSION = '0.4.0';
export const SMART_HUB_EVM_CHAINS = Object.freeze(['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood']);

export const INTENTS_NETWORK_LABELS: Readonly<Record<string, string>> = Object.freeze({
  near: 'NEAR Protocol',
  eth: 'Ethereum',
  bsc: 'BNB Smart Chain (BSC)',
  base: 'Base',
  arb: 'Arbitrum One',
  sol: 'Solana',
  tron: 'TRON',
  btc: 'Bitcoin',
  hood: 'Robinhood Chain',
  arc: 'Arc Network',
  qtc: 'Quantus Network',
  hypercore: 'Hyperliquid',
  op: 'Optimism',
  pol: 'Polygon',
  avax: 'Avalanche',
  sui: 'Sui',
  ton: 'TON',
  aptos: 'Aptos',
  bera: 'Berachain',
  gnosis: 'Gnosis',
  scroll: 'Scroll',
  doge: 'Dogecoin',
  xrp: 'XRP Ledger',
  ltc: 'Litecoin',
  bch: 'Bitcoin Cash',
  zec: 'Zcash',
  xlm: 'Stellar',
  ada: 'Cardano'
});

export function utf8ToBase64(str: unknown): string {
  return bytesToBase64(new TextEncoder().encode(String(str)));
}

export function isPrlAssetId(assetId: unknown): boolean {
  const low = String(assetId || '').trim().toLowerCase();
  return low === PRL_PEARL_ASSET_ID || low === PRL_NEAR_ASSET_ID || low === PRL_NEAR_CONTRACT;
}

export function extractNearTokenContract(assetId: unknown): string | null {
  const s = String(assetId || '').trim();
  const low = s.toLowerCase();
  if (low === PRL_PEARL_ASSET_ID || low === PRL_NEAR_ASSET_ID || low === PRL_NEAR_CONTRACT) return PRL_NEAR_CONTRACT;
  if (low === NEAR_WRAP_ASSET_ID || low === 'wrap.near' || low === 'near') return 'wrap.near';
  if (low === NEAR_USDT_ASSET_ID || low === 'usdt.tether-token.near') return 'usdt.tether-token.near';
  if (low === NEAR_USDC_ASSET_ID || low === NEAR_USDC_CONTRACT) return NEAR_USDC_CONTRACT;
  if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
  if (low.startsWith('nep141:')) {
    const inner = s.slice('nep141:'.length);
    if (inner && !inner.toLowerCase().endsWith('.omft.near') && !inner.toLowerCase().endsWith('.omdep.near')) {
      return inner;
    }
  }
  return null;
}

const NATIVE_SENTINEL_SYMBOLS = new Set(['ETH', 'BNB', 'POL', 'MATIC', 'AVAX', 'OP', 'SOL', 'NEAR', 'HYPE']);

/** 资产 ID 解析端口（注册表集合只读，来源是外部数据源，Domain 不直接读全局）。 */
export interface OneClickAssetRegistryPort {
  LIVE_DEFUSE_TOKENS?: unknown;
  UNIFIED_CORE_TOKENS?: unknown;
}

export function resolveOneClickAssetId(
  tokenOrAssetId: unknown,
  blockchainHint = '',
  { cachedTokens = [], registry = null }: { cachedTokens?: AssetIdLike[]; registry?: OneClickAssetRegistryPort | null } = {}
): string {
  const isObj = tokenOrAssetId && typeof tokenOrAssetId === 'object';
  const tokenObj = (isObj ? tokenOrAssetId : null) as AssetIdLike | null;
  const rawId = String(tokenObj ? (tokenObj.assetId || '') : (tokenOrAssetId || '')).trim();
  if (/^(nep141:|nep245:|1cs_v1:)/i.test(rawId)) return rawId;

  const bc = String(blockchainHint || (tokenObj ? tokenObj.blockchain : '') || '').trim().toLowerCase();
  const contractRaw = String(tokenObj ? (tokenObj.contractAddress || rawId) : rawId).trim().toLowerCase();
  const symUpper = String(tokenObj ? (tokenObj.symbol || '') : '').trim().replace(/^\$/, '').toUpperCase();
  const isNativeSentinel = contractRaw === INTENTS_EVM_NATIVE_SENTINEL
    || contractRaw === 'sol1111111111111111111111111111111111111111'
    || contractRaw === 'so11111111111111111111111111111111111111112'
    || contractRaw.includes(':native:')
    || ((contractRaw === '' || contractRaw === 'native') && NATIVE_SENTINEL_SYMBOLS.has(symUpper));

  const pools: AssetIdLike[][] = [];
  if (Array.isArray(cachedTokens) && cachedTokens.length > 0) pools.push(cachedTokens as AssetIdLike[]);
  if (registry) {
    if (Array.isArray(registry.LIVE_DEFUSE_TOKENS)) pools.push(registry.LIVE_DEFUSE_TOKENS as AssetIdLike[]);
    if (Array.isArray(registry.UNIFIED_CORE_TOKENS)) pools.push(registry.UNIFIED_CORE_TOKENS as AssetIdLike[]);
  }

  for (const list of pools) {
    for (const item of list) {
      if (!item || !/^(nep141:|nep245:|1cs_v1:)/i.test(String(item.assetId || ''))) continue;
      if (bc && String(item.blockchain || '').toLowerCase() !== bc) continue;
      const itemContract = String(item.contractAddress || '').trim().toLowerCase();
      if (contractRaw && !isNativeSentinel && itemContract && itemContract === contractRaw) return String(item.assetId);
    }
  }

  if (bc && symUpper) {
    for (const list of pools) {
      for (const item of list) {
        if (!item || !/^(nep141:|nep245:|1cs_v1:)/i.test(String(item.assetId || ''))) continue;
        if (String(item.blockchain || '').toLowerCase() !== bc) continue;
        if (String(item.symbol || '').trim().toUpperCase() === symUpper) return String(item.assetId);
      }
    }
  }

  if (isNativeSentinel && bc && EVM_NATIVE_1CLICK_MAP[bc]) return EVM_NATIVE_1CLICK_MAP[bc];
  return rawId;
}
