// Domain 层 · near-intents 共享常量与纯解析工具（无网络、无状态、无私钥）。
//
// 类型口径：入参一律 unknown（旧调用方传字符串/对象/undefined 都有），
// 内部只做 String()/正则判定；返回值保持原样（null 表示未知，绝不补默认值）。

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

export const INTENTS_NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
export const INTENTS_FASTNEAR_RPC_URL = 'https://free.rpc.fastnear.com';
export const INTENTS_NEAR_RPC_ENDPOINTS = Object.freeze([
  INTENTS_FASTNEAR_RPC_URL,
  'https://near.drpc.org',
  INTENTS_NEAR_RPC_URL
]);
export const INTENTS_FASTNEAR_API_URL = 'https://api.fastnear.com';
export const INTENTS_ONECLICK_API_URL = 'https://1click.chaindefuser.com/v0';
export const INTENTS_SOLVER_RELAY_URL = 'https://solver-relay-v2.chaindefuser.com/rpc';
export const INTENTS_CONTRACT_ID = 'intents.near';
export const INTENTS_DEFAULT_REFERRAL_ACCOUNT = 'zhic49280.near';
export const INTENTS_APP_FEE_CONFIG = Object.freeze({
  SWAP_CROSS_CHAIN_BPS: 25,
  SWAP_SAME_CHAIN_BPS: 0,
  SEND_CROSS_CHAIN_BPS: 25,
  CONFIDENTIAL_MIN_FEE_USD: 0.01
});
export const INTENTS_DEFAULT_TIMEOUT_MS = 8000;
export const INTENTS_DEFAULT_JUPITER_BASE_URL = 'https://lite-api.jup.ag';
export const INTENTS_REF_SMART_ROUTER_URL = 'https://smartrouter.ref.finance/findPath';
export const INTENTS_DCL_CONTRACT_ID = 'dclv2.ref-labs.near';

export const PRL_PEARL_ASSET_ID = 'nep141:prl.omft.near';
export const PRL_NEAR_ASSET_ID = '1cs_v1:near:nep141:prl.omft.near';
export const PRL_NEAR_CONTRACT = 'prl.omft.near';
export const QTC_ORIGIN_ASSET_ID = 'nep141:qtc.omft.near';
export const QTC_NEAR_ASSET_ID = '1cs_v1:near:nep141:qtc.omft.near';
export const QTC_NEAR_CONTRACT = 'qtc.omft.near';
export const NEAR_USDC_ASSET_ID = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';
export const NEAR_USDC_CONTRACT = '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1';

export const SOL_NATIVE_WSOL = 'So11111111111111111111111111111111111111112';
export const SOL_1CLICK_ASSET_ID = 'nep141:sol.omft.near';
export const INTENTS_EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const EVM_NATIVE_1CLICK_MAP: Readonly<Record<string, string>> = Object.freeze({
  eth: 'nep141:eth.omft.near',
  base: 'nep141:base.omft.near',
  arb: 'nep141:arb.omft.near',
  bsc: 'nep141:bnb.omdep.near',
  pol: 'nep141:pol.omdep.near',
  avax: 'nep141:avax.omdep.near',
  op: 'nep245:v2_1.omni.hot.tg:10_11111111111111111111',
  hood: 'nep141:hood.omft.near'
});

export const INTENTS_CONFIDENTIAL_VERIFYING_CONTRACT = 'intents.far';
export const NEARCOM_ORIGIN = 'https://near.com';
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

export function bytesToBase64(bytes: Uint8Array | ArrayLike<number> | ArrayBuffer): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined') return Buffer.from(arr).toString('base64');
  let bin = '';
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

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
  if (low === 'nep141:wrap.near' || low === 'wrap.near' || low === 'near') return 'wrap.near';
  if (low === 'nep141:usdt.tether-token.near' || low === 'usdt.tether-token.near') return 'usdt.tether-token.near';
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
