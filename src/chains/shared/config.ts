// Chains 层 · 跨链共享配置、常量与轻量缓存辅助。
// 依赖规则：不 import UI / Domain / 旧全局；私钥解析（resolveWalletEvmSender）留在 Chains 内。

export const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
export const DEFAULT_NEAR_RPC_ENDPOINTS: ReadonlyArray<string> = Object.freeze([
  'https://free.rpc.fastnear.com',
  'https://near.drpc.org',
  NEAR_RPC_URL
]);
export const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
export const DEFAULT_SOLANA_RPC_ENDPOINTS: ReadonlyArray<string> = Object.freeze([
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

export const NON_EVM_GAS_BUFFERS: Readonly<Record<string, number>> = Object.freeze({
  near: 0.002,
  sol: 0.002,
  btc: 0.00005,
  prl: 0.003
});

export const GAS_CHAIN_ALIASES: Readonly<Record<string, string>> = Object.freeze(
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
) as Readonly<Record<string, string>>;

/** 只读 lazy 表：每次访问都取当前值，键枚举/展开/hasOwnProperty 与普通冻结对象一致。 */
export function createLazyTable(read: () => Record<string, unknown> | null): Record<string, unknown> {
  return new Proxy(Object.create(null) as Record<string, unknown>, {
    get(_target, prop) {
      const table = read();
      return table ? table[prop as string] : undefined;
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
      return { value: table[prop as string], enumerable: true, configurable: true, writable: false };
    },
    set() {
      return false;
    },
    deleteProperty() {
      return false;
    }
  });
}

/** EVM 注册表的最小可读面（readMergedGasBuffers 用）。 */
export interface EvmRegistryLike {
  EVM_CHAINS?: Record<string, unknown> | null;
  getEvmChainGasReserve?: (chainKey: string) => unknown;
}

/** 合并非 EVM 与 EVM 注册表的 Gas 预留表。 */
export function readMergedGasBuffers(getEvmRegistry?: (() => EvmRegistryLike | null) | null): Readonly<Record<string, number>> {
  const registry = typeof getEvmRegistry === 'function' ? getEvmRegistry() : null;
  const evm = registry ? registry.EVM_CHAINS : null;
  const merged: Record<string, number> = Object.assign({}, NON_EVM_GAS_BUFFERS);
  if (!evm) return merged;
  for (const key of Object.keys(evm)) {
    const reserve = registry && typeof registry.getEvmChainGasReserve === 'function' ? registry.getEvmChainGasReserve(key) : undefined;
    if (typeof reserve === 'number') merged[key] = reserve;
  }
  return Object.freeze(merged);
}

export function resolveNativeGasReserve(
  chainKey: unknown,
  gasBuffers: Record<string, unknown> | null | undefined,
  aliases: Readonly<Record<string, string>> = GAS_CHAIN_ALIASES
): number {
  const raw = String(chainKey || '').trim().toLowerCase();
  const key = Object.prototype.hasOwnProperty.call(aliases, raw) ? aliases[raw] : raw;
  const value = gasBuffers ? gasBuffers[key] : undefined;
  return typeof value === 'number' ? value : 0;
}

/** 若运行在本地 http(s) 开发服务器且非原生 Capacitor 容器，前置本地 /solana-rpc 代理。 */
export function appendLocalSolanaProxyEndpoint(endpoints: string[]): string[] {
  // 先探全局存在性，再读 window（Node 单测里没有 window，提前取会 ReferenceError）。
  const hasBrowserGlobals = typeof window !== 'undefined' && typeof location !== 'undefined';
  const capacitor = hasBrowserGlobals
    ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
    : undefined;
  if (
    hasBrowserGlobals &&
    /^https?:$/i.test(location.protocol || '') &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost') &&
    !(capacitor && typeof capacitor.isNativePlatform === 'function' && capacitor.isNativePlatform())
  ) {
    const proxyUrl = `${location.origin}/solana-rpc`;
    if (!endpoints.includes(proxyUrl)) endpoints.unshift(proxyUrl);
  }
  return endpoints;
}

/** 解析发送方 EVM 地址时读取的钱包字段。 */
export interface EvmSenderWallet {
  evmPrivateKey?: string | null;
  evmAddress?: string | null;
  mpcEvmAddress?: string | null;
  [field: string]: unknown;
}

/** 注入的 ethers 表面：只声明 Wallet 构造器（解析地址用）。 */
export interface EvmSenderEthersLib {
  Wallet?: new (privateKey: string) => { address: string };
}

/** 从本地私钥或 MPC 账户解析发送方 EVM 地址；私钥不离开 Chains。 */
export function resolveWalletEvmSender(
  wallet: EvmSenderWallet | null | undefined,
  ethersLib: EvmSenderEthersLib | null = null
): string {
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

/** 单飞去重器（Infra createSingleFlight 的结构子集）。 */
export interface SingleFlightLike {
  run<T>(key: string, task: () => Promise<T>, options?: { scope?: unknown }): Promise<T>;
}

/** 「成功报价才缓存 + 单飞去重」运行器。 */
export function createQuoteCacheAndDedup({
  getSingleFlight = null,
  getFetchRef = null,
  maxEntries = 80
}: {
  getSingleFlight?: ((opts: { ttlMs: number; maxEntries: number }) => SingleFlightLike) | null;
  getFetchRef?: (() => unknown) | null;
  maxEntries?: number;
} = {}) {
  const cacheMap = new Map<string, { ts: number; fetchRef: unknown; val: { ok?: unknown; outAmount?: unknown } }>();
  let dedup: SingleFlightLike | null = null;
  return async function withQuoteCacheAndDedup<T extends { ok?: unknown; outAmount?: unknown }>(
    cacheKey: unknown,
    ttlMs: number,
    fn: () => Promise<T>
  ): Promise<T> {
    const fetchRef = typeof getFetchRef === 'function'
      ? getFetchRef()
      : ((typeof globalThis !== 'undefined' && (globalThis as { fetch?: unknown }).fetch) || null);
    const key = String(cacheKey);
    const hit = cacheMap.get(key);
    if (hit && hit.fetchRef === fetchRef && Date.now() - hit.ts < ttlMs) {
      return { ...(hit.val as T) };
    }
    if (!dedup && typeof getSingleFlight === 'function') {
      dedup = getSingleFlight({ ttlMs: 0, maxEntries });
    }
    const promise = dedup ? dedup.run(key, fn, { scope: fetchRef }) : Promise.resolve().then(fn);
    const val = await promise;
    if (val && (val.ok || val.outAmount)) {
      cacheMap.set(key, { ts: Date.now(), fetchRef, val });
      if (cacheMap.size > maxEntries) {
        const oldest = cacheMap.keys().next().value;
        if (oldest !== undefined) cacheMap.delete(oldest);
      }
    }
    return val;
  };
}
