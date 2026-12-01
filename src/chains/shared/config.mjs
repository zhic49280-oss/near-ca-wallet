// Chains 层 · 跨链共享配置、常量与轻量缓存辅助。
// 依赖规则：不 import UI / Domain / 旧全局；私钥解析（resolveWalletEvmSender）留在 Chains 内。

export const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
export const DEFAULT_NEAR_RPC_ENDPOINTS = Object.freeze([
  'https://free.rpc.fastnear.com',
  'https://near.drpc.org',
  NEAR_RPC_URL
]);
export const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
export const DEFAULT_SOLANA_RPC_ENDPOINTS = Object.freeze([
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com'
]);
export const SOLSCAN_TX = 'https://solscan.io/tx/';
export const DEFAULT_JUPITER_BASE_URL = 'https://lite-api.jup.ag';
export const RAYDIUM_API_URL = 'https://transaction-v1.raydium.io';
export const OPENOCEAN_API_URL = 'https://open-api.openocean.finance/v4';
export const LIFI_API_URL = 'https://li.quest/v1';
export const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const SPL_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const DEFAULT_SOL_FEE_RECIPIENT = 'ANB4P6mVYUMVuznmt6zkkctB6kjzrQydXG34ZqJqSYGD';
export const DEFAULT_EVM_FEE_RECEIVER = '0x00dCBFDe63933Dc710Dd804dE58602d267BCCE34';
export const NATIVE_EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const V1_SIGNER_CONTRACT = 'v1.signer';
export const V1_SIGNER_ROOT_PK_BASE58 = '3tFRbMqmoa6AAALMrEFAYCEoHcqKxeW38YptwowBVBtXK1vo36HDbUWuR6EZmoK4JcH6HDkNMGGqP1ouV7VZUWya';
export const DEFAULT_TIMEOUT_MS = 10000;

export const NON_EVM_GAS_BUFFERS = Object.freeze({
  near: 0.002,
  sol: 0.002,
  btc: 0.00005,
  prl: 0.003
});

export const GAS_CHAIN_ALIASES = Object.freeze(
  Object.assign(Object.create(null), {
    bnb: 'bsc',
    smartchain: 'bsc',
    ethereum: 'eth',
    arbitrum: 'arb',
    optimism: 'op',
    polygon: 'pol',
    matic: 'pol',
    avalanche: 'avax',
    hyperevm: 'hype',
    robinhood: 'hood',
    arcnetwork: 'arc',
    solana: 'sol',
    bitcoin: 'btc',
    pearl: 'prl'
  })
);

/** 只读 lazy 表：每次访问都取当前值，键枚举/展开/hasOwnProperty 与普通冻结对象一致。 */
export function createLazyTable(read) {
  return new Proxy(Object.create(null), {
    get(_target, prop) {
      const table = read();
      return table ? table[prop] : undefined;
    },
    has(_target, prop) {
      const table = read();
      return Boolean(table && prop in table);
    },
    ownKeys() {
      const table = read();
      return table ? Reflect.ownKeys(table) : [];
    },
    getOwnPropertyDescriptor(_target, prop) {
      const table = read();
      if (!table || !Object.prototype.hasOwnProperty.call(table, prop)) return undefined;
      return { value: table[prop], enumerable: true, configurable: true, writable: false };
    },
    set() {
      return false;
    },
    deleteProperty() {
      return false;
    }
  });
}

/** 合并非 EVM 与 EVM 注册表的 Gas 预留表。 */
export function readMergedGasBuffers(getEvmRegistry) {
  const registry = typeof getEvmRegistry === 'function' ? getEvmRegistry() : null;
  const evm = registry ? registry.EVM_CHAINS : null;
  const merged = Object.assign({}, NON_EVM_GAS_BUFFERS);
  if (!evm) return merged;
  for (const key of Object.keys(evm)) {
    const reserve = registry.getEvmChainGasReserve(key);
    if (typeof reserve === 'number') merged[key] = reserve;
  }
  return Object.freeze(merged);
}

export function resolveNativeGasReserve(chainKey, gasBuffers, aliases = GAS_CHAIN_ALIASES) {
  const raw = String(chainKey || '').trim().toLowerCase();
  const key = Object.prototype.hasOwnProperty.call(aliases, raw) ? aliases[raw] : raw;
  const value = gasBuffers ? gasBuffers[key] : undefined;
  return typeof value === 'number' ? value : 0;
}

/** 若运行在本地 http(s) 开发服务器且非原生 Capacitor 容器，前置本地 /solana-rpc 代理。 */
export function appendLocalSolanaProxyEndpoint(endpoints) {
  if (
    typeof window !== 'undefined' &&
    typeof location !== 'undefined' &&
    /^https?:$/i.test(location.protocol || '') &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost') &&
    !(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform())
  ) {
    const proxyUrl = `${location.origin}/solana-rpc`;
    if (!endpoints.includes(proxyUrl)) endpoints.unshift(proxyUrl);
  }
  return endpoints;
}

/** 从本地私钥或 MPC 账户解析发送方 EVM 地址；私钥不离开 Chains。 */
export function resolveWalletEvmSender(wallet, ethersLib = null) {
  if (!wallet) return '';
  if (wallet.evmPrivateKey) {
    if (ethersLib && typeof ethersLib.Wallet === 'function') {
      try {
        return new ethersLib.Wallet(wallet.evmPrivateKey).address;
      } catch (_) {}
    }
    if (wallet.evmAddress) return wallet.evmAddress;
  }
  return wallet.mpcEvmAddress || wallet.evmAddress || '';
}

/** 创建「成功报价才缓存 + 单飞去重」运行器。 */
export function createQuoteCacheAndDedup({ getSingleFlight, getFetchRef, maxEntries = 80 } = {}) {
  const cacheMap = new Map();
  let dedup = null;
  return async function withQuoteCacheAndDedup(cacheKey, ttlMs, fn) {
    const fetchRef = typeof getFetchRef === 'function'
      ? getFetchRef()
      : ((typeof globalThis !== 'undefined' && globalThis.fetch) || null);
    const key = String(cacheKey);
    const hit = cacheMap.get(key);
    if (hit && hit.fetchRef === fetchRef && Date.now() - hit.ts < ttlMs) {
      return { ...hit.val };
    }
    if (!dedup && typeof getSingleFlight === 'function') {
      dedup = getSingleFlight({ ttlMs: 0, maxEntries });
    }
    const promise = dedup ? dedup.run(key, fn, { scope: fetchRef }) : Promise.resolve().then(fn);
    const val = await promise;
    if (val && (val.ok || val.outAmount)) {
      cacheMap.set(key, { ts: Date.now(), fetchRef, val });
      if (cacheMap.size > maxEntries) cacheMap.delete(cacheMap.keys().next().value);
    }
    return val;
  };
}
