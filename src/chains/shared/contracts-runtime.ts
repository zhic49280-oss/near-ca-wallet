// Chains 层 · 旧分片 src/parts/chain-contracts/000 + src/parts/chain-contracts/010 + src/parts/chain-contracts/020 + src/parts/chain-contracts/030 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 chains 模块与全局桥，不 import UI/Domain/旧全局。
//
// 类型说明：本运行时的宿主是「按名调用」的动态命名空间（root / 各层端口 / peers 全由外部注入），
// 因此对外只承诺 createContractsRuntime 的入参（ContractsHostOptions）与转发结果，
// 内部命名空间统一按 InjectedBag（InjectedBag[key] -> unknown）读取并在调用点显式收窄。

import * as evmRegistryModule from '../evm/registry.mjs';
import * as chainsBytesModule from '../utils/bytes.mjs';
import * as infraNamespace from '../../infra/boot.mjs';
import { crypto as infraCrypto } from '../../infra/crypto/index.mjs';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.mjs';
import type {
  ChainsSharedBridge,
  ContractsHostOptions,
  ContractsRoot,
  EvmRegistryModule,
  HostNamespace,
  InjectedBag,
  LazyTable,
  LazyTableReader,
  NexusEndpoints,
  QuoteRunner,
  RpcPoolRegistry,
  StakingPool
} from './contracts.ts';

/** 质押池来源（Infra / 注入 override）：只声明本层按名读取的两个成员。 */
interface StakingPoolsSource {
  STAKING_POOLS: StakingPool[];
  findStakingPool?: (poolId: unknown) => unknown;
}

/** 金额端口（src/domain/amounts）：本层只按名调用这几个方法。 */
interface AmountsPort {
  toBaseUnits?: (amountInput: unknown, decimals: number) => string;
  fromBaseUnits?: (baseStr: string, decimals: number) => string;
  resolveWalletChainBalance?: (wallet: unknown, chain: unknown, opts: { aliases: LazyTable }) => unknown;
  validateSufficientChainBalance?: (opts: unknown, deps: InjectedBag) => unknown;
  [key: string]: unknown;
}

/** Solana 链适配器集合（peers.getSolanaChains 的返回）。 */
interface SolanaChainsLike {
  fetchSolanaAccountStakingPositions(deps: InjectedBag): Promise<unknown>;
  [key: string]: unknown;
}

export function createContractsRuntime(opts: ContractsHostOptions = {}, peers: HostNamespace) {
  const { root, getInfra: hostGetInfra, consts, requireLegacyModule } = opts || {};
  // 注入缺失时保持迁移前的行为（调用即 TypeError），故这里只收窄类型、不加兜底。
  const getChainsShared = opts.getChainsShared as () => ChainsSharedBridge;
  function getDomainPort(name: string): InjectedBag | null {
    if (!name) return null;
    if (opts && typeof opts.getDomainPort === 'function') {
      const found = opts.getDomainPort(name);
      if (found) return found;
    }
    if (opts && opts.ports && typeof opts.ports === 'object' && opts.ports[name]) {
      return opts.ports[name] as InjectedBag;
    }
    return null;
  }
  const getInfra = (): InjectedBag => getDomainPort('infra') || (typeof hostGetInfra === 'function' ? hostGetInfra() : null) || (infraNamespace as unknown as InjectedBag);
  const { NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, SOLANA_RPC_ENDPOINTS, EVM_CHAINS, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT, STAKING_POOLS } = consts || {};
  const viewNearContractCall = (...args: unknown[]) => peers.viewNearContractCall(...args);
  const findStakingPool = (...args: unknown[]) => peers.findStakingPool(...args);
  const getSolanaChains = (...args: unknown[]) => peers.getSolanaChains(...args) as SolanaChainsLike | null;
  const callSolanaRpc = (...args: unknown[]) => peers.callSolanaRpc(...args);

    const NEXUS_ENDPOINTS: NexusEndpoints = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
    const rootBag = root as ContractsRoot;
    const _nearRpc429Until: Record<string, unknown> = (rootBag.__nearRpc429Until as Record<string, unknown>) || (rootBag.__nearRpc429Until = Object.create(null) as Record<string, unknown>);
    const _solRpcCooldownUntil: Record<string, unknown> = {};
    const _aggCooldownUntil: Record<string, unknown> = {};
    const _evmRpcCooldownUntil: Record<string, unknown> = {};

    function shouldCooldownRpcError(err: unknown): boolean {
      const infra = getInfra();
      const judge = infra && infra.shouldCooldownHttpError;
      return typeof judge === 'function' ? (judge as (e: unknown) => boolean)(err) : false;
    }

    let _quoteRunner: QuoteRunner | null = null;
    function withQuoteCacheAndDedup(cacheKey: string, ttlMs: number, fn: unknown): unknown {
      if (!_quoteRunner) {
        const shared = getChainsShared();
        _quoteRunner = shared.createQuoteCacheAndDedup({
          getSingleFlight: (singleFlightOpts: unknown) => {
            const infra = getInfra();
            return infra && typeof infra.createSingleFlight === 'function' ? (infra.createSingleFlight as (o: unknown) => unknown)(singleFlightOpts) : null;
          }
        });
      }
      return _quoteRunner(cacheKey, ttlMs, fn);
    }

    function resolveWalletEvmSender(wallet: unknown, ethersLib: unknown = null): unknown {
      return getChainsShared().resolveWalletEvmSender(wallet, ethersLib || getEthersLib());
    }

    const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
    const _sharedInit = getChainsShared();
    if (_sharedInit && typeof _sharedInit.appendLocalSolanaProxyEndpoint === 'function') {
      _sharedInit.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
    }
    const SOLSCAN_TX = 'https://solscan.io/tx/';
    const JUPITER_BASE_URL = ((root && root.NEXUS_JUPITER_BASE_URL) as string | undefined) || NEXUS_ENDPOINTS.JUPITER_BASE_URL || (NEXUS_ENDPOINTS.JUPITER_BASE_URL = 'https://lite-rt.api.jup.ag');
    const JUPITER_API_URL = `${JUPITER_BASE_URL}/swap/v1`;
    const JUPITER_API_FALLBACK_URLS = Array.from(new Set([JUPITER_API_URL, 'https://lite-rt.api.jup.ag/swap/v1']));
    const RAYDIUM_API_URL = 'https://transaction-v1.raydium.io';
    const OPENOCEAN_API_URL = 'https://open-rt.api.openocean.finance/v4';
    const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
    const SPL_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
    const WSOL_MINT = 'So11111111111111111111111111111111111111112';
    const DEFAULT_SOL_FEE_RECIPIENT = 'ANB4P6mVYUMVuznmt6zkkctB6kjzrQydXG34ZqJqSYGD';
    const DEFAULT_EVM_FEE_RECEIVER = '0x00dCBFDe63933Dc710Dd804dE58602d267BCCE34';
    const NATIVE_EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
    const V1_SIGNER_ROOT_PK_BASE58 = '3tFRbMqmoa6AAALMrEFAYCEoHcqKxeW38YptwowBVBtXK1vo36HDbUWuR6EZmoK4JcH6HDkNMGGqP1ouV7VZUWya';
    const DEFAULT_TIMEOUT_MS = 10000;

    let _evmRegistry: EvmRegistryModule | null = null;
    let _evmRegistryWarned = false;
    function getEvmRegistry(): EvmRegistryModule | null {
      if (_evmRegistry) return _evmRegistry;
      const mod = evmRegistryModule as unknown as EvmRegistryModule;
      if (!mod || !mod.EVM_CHAINS) {
        if (!_evmRegistryWarned) {
          _evmRegistryWarned = true;
          console.warn('[chains] EVM chain registry unavailable (src/chains/evm/registry.mjs)');
        }
        return null;
      }
      _evmRegistry = mod;
      return mod;
    }

    function createConfigLazyTable(read: LazyTableReader): LazyTable {
      const shared = getChainsShared();
      if (shared && typeof shared.createLazyTable === 'function') return shared.createLazyTable(read);
      const handler: ProxyHandler<LazyTable> = {
        get(_target, prop) { const table = read(); return table ? table[prop] : undefined; },
        has(_target, prop) { const table = read(); return Boolean(table && prop in table); },
        ownKeys() { const table = read(); return table ? Reflect.ownKeys(table) : []; },
        getOwnPropertyDescriptor(_target, prop) {
          const table = read();
          if (!table || !Object.prototype.hasOwnProperty.call(table, prop)) return undefined;
          return { value: table[prop], enumerable: true, configurable: true, writable: false };
        },
        set() { return false; },
        deleteProperty() { return false; }
      };
      return new Proxy(Object.create(null) as LazyTable, handler);
    }

    let _gasBuffersCache: null = null;
    const GAS_CHAIN_ALIASES = createConfigLazyTable(() => {
      const shared = getChainsShared();
      return shared ? shared.GAS_CHAIN_ALIASES : null;
    });

    function getNativeGasReserve(chainKey: string): unknown {
      return getChainsShared().resolveNativeGasReserve(chainKey, DEFAULT_GAS_BUFFERS as LazyTable, GAS_CHAIN_ALIASES);
    }
    let _stakingPoolsOverride: { STAKING_POOLS?: StakingPool[] } | null = (opts && opts.stakingPoolsModule) || null;
    function setStakingPoolsModule(mod: { STAKING_POOLS?: StakingPool[] } | null): void {
      if (mod && Array.isArray(mod.STAKING_POOLS)) {
        _stakingPoolsOverride = mod;
        const alreadySet = consts && Array.isArray(consts.STAKING_POOLS) && consts.STAKING_POOLS.length > 0;
        if (!alreadySet) {
          if (consts && typeof consts === 'object') consts.STAKING_POOLS = mod.STAKING_POOLS;
          if (_rtExports) _rtExports.STAKING_POOLS = mod.STAKING_POOLS;
        }
      }
    }
    function resolveStakingPoolsInfra(): StakingPoolsSource {
      const infra = getInfra();
      if (infra && Array.isArray(infra.STAKING_POOLS) && typeof infra.findStakingPool === 'function') {
        return infra as unknown as StakingPoolsSource;
      }
      if (_stakingPoolsOverride && Array.isArray(_stakingPoolsOverride.STAKING_POOLS)) {
        return _stakingPoolsOverride as StakingPoolsSource;
      }
      if (opts && typeof opts.getStakingPoolsInfra === 'function') {
        const provided = opts.getStakingPoolsInfra();
        if (provided && Array.isArray(provided.STAKING_POOLS)) return provided as unknown as StakingPoolsSource;
      }
      return { STAKING_POOLS: [], findStakingPool: () => null };
    }
    // 质押/理财池静态表（21 个池 + 图标）的唯一实现在 Infra：`src/infra/staking-pools.mjs`（Earn 加载时合入）。
    const _stakingPoolsInfra = {
      get STAKING_POOLS() { return resolveStakingPoolsInfra().STAKING_POOLS; },
      findStakingPool: (poolId: unknown) => {
        const src = resolveStakingPoolsInfra();
        return typeof src.findStakingPool === 'function' ? src.findStakingPool(poolId) : null;
      }
    };
    const _solFeeAtaCache: InjectedBag = {};

    let _rpcPoolRegistry: RpcPoolRegistry | null = null;
    function getRpcPoolRegistry(): RpcPoolRegistry {
      if (!_rpcPoolRegistry) {
        const shared = getChainsShared();
        if (shared && typeof shared.appendLocalSolanaProxyEndpoint === 'function') {
          shared.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
        }
        _rpcPoolRegistry = shared.createChainRpcPoolRegistry({
          getInfra,
          shouldCooldown: shouldCooldownRpcError,
          solanaEndpoints: SOLANA_RPC_ENDPOINTS,
          solanaCooldownStore: _solRpcCooldownUntil,
          nearEndpoints: NEAR_RPC_ENDPOINTS,
          nearCooldownStore: _nearRpc429Until,
          getEvmChain: (key: string) => (EVM_CHAINS as LazyTable)[key],
          evmCooldownStore: _evmRpcCooldownUntil
        });
      }
      return _rpcPoolRegistry;
    }
    const getSolanaRpcPool = () => getRpcPoolRegistry().getSolanaRpcPool();
    const getNearRpcPool = () => getRpcPoolRegistry().getNearRpcPool();
    const getEvmRpcPool = (chainKey: string) => getRpcPoolRegistry().getEvmRpcPool(chainKey);

    function translateInfraRequestError(err: unknown, infra: unknown): unknown {
      return getChainsShared().translateInfraRequestError(err, infra, t);
    }

    function getCryptoEngine(): InjectedBag {
      return getDomainPort('crypto') || (opts && opts.crypto) || (infraCrypto as unknown as InjectedBag);
    }

    function getTokenRegistry(): InjectedBag {
      return getDomainPort('tokens') || (opts && opts.tokens) || (TOKEN_REGISTRY as unknown as InjectedBag);
    }

    function getEthersLib(): unknown {
      const portGetEthers = getDomainPort('getEthers');
      const portEthers = getDomainPort('ethers');
      const injected =
        (opts && typeof opts.getEthers === 'function' && opts.getEthers()) ||
        (opts && opts.ethers) ||
        (typeof portGetEthers === 'function' && (portGetEthers as () => unknown)()) ||
        portEthers ||
        (opts && opts.ports && typeof opts.ports.getEthers === 'function' && (opts.ports.getEthers as () => unknown)()) ||
        (opts && opts.ports && opts.ports.ethers) ||
        null;
      return (
        injected ||
        (typeof window !== 'undefined' && (window as unknown as { ethers?: unknown }).ethers) ||
        (typeof globalThis !== 'undefined' && (globalThis as unknown as { ethers?: unknown }).ethers) ||
        null
      );
    }

    function getConfiguredLang(): 'zh' | 'en' | null {
      const statePort = getDomainPort('state');
      const globalState = (globalThis as unknown as { state?: { currentLang?: unknown } }).state;
      const lang =
        (statePort && (statePort.lang || statePort.currentLang)) ||
        (typeof globalThis !== 'undefined' && globalState && globalState.currentLang) ||
        null;
      if (!lang) return null;
      return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function t(zh: string, en: string): string {
      return getConfiguredLang() === 'en' ? en : zh;
    }

    function toUserFriendlyError(err: unknown, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.'): unknown {
      return getChainsShared().toUserFriendlyError(err, fallbackZh, fallbackEn, { lang: getConfiguredLang() || 'zh' });
    }

    function createBridgeDispatcher(
      readBridge: () => InjectedBag | null,
      mod: InjectedBag | null,
      warnMsg: string,
      errCode: string,
      errPrefix: string
    ): (name: string, args: unknown[]) => unknown {
      let cached: InjectedBag | null = null;
      let warned = false;
      return (name: string, args: unknown[]): unknown => {
        if (!cached) {
          cached = readBridge() || mod;
          if (!cached && !warned) {
            warned = true;
            console.warn(warnMsg);
          }
        }
        const fn = cached && cached[name];
        if (typeof fn !== 'function') {
          const err = new Error(`${errPrefix}: ${name}`) as Error & { code?: string };
          err.code = errCode;
          throw err;
        }
        return (fn as (...a: unknown[]) => unknown)(...args);
      };
    }

    function requireAmountsPort(methodName?: string): AmountsPort {
      const mod = getDomainPort('amounts') as AmountsPort | null;
      if (mod && (!methodName || typeof mod[methodName] === 'function')) return mod;
      const err = new Error(methodName ? `AMOUNTS_PORT_REQUIRED:${methodName}` : 'AMOUNTS_PORT_REQUIRED') as Error & { code?: string };
      err.code = 'AMOUNTS_PORT_REQUIRED';
      throw err;
    }
    const amountsMathCall = (name: string, args: unknown[]) => (requireAmountsPort(name)[name] as (...a: unknown[]) => unknown)(...args);
    const toBaseUnits = (amountInput: unknown, decimals: number) => requireAmountsPort('toBaseUnits').toBaseUnits!(amountInput, decimals);
    const fromBaseUnits = (baseStr: string, decimals: number) => requireAmountsPort('fromBaseUnits').fromBaseUnits!(baseStr, decimals);

    const chainsBytesCall = createBridgeDispatcher(
      () => null,
      chainsBytesModule as unknown as InjectedBag,
      '[chains] Chains bytes bridge unavailable; encoding helpers will throw',
      'CHAINS_BYTES_UNAVAILABLE',
      'Chains bytes bridge missing'
    );
    const base58Encode = (bytes: unknown) => chainsBytesCall('base58Encode', [bytes]);
    const base58Decode = (str: unknown) => chainsBytesCall('base58Decode', [str]);
    const bytesToBase64 = (bytes: unknown) => chainsBytesCall('bytesToBase64', [bytes]);
    const base64ToBytes = (b64: unknown) => chainsBytesCall('base64ToBytes', [b64]);
    const bytesToHex = (bytes: unknown) => chainsBytesCall('bytesToHex', [bytes]);
    const hexToBytes = (hexStr: unknown) => chainsBytesCall('hexToBytes', [hexStr]);
    const concatUint8Arrays = (arrs: unknown) => chainsBytesCall('concatBytes', [arrs]);
    const decodeCompactU16 = (bytes: unknown, offset: unknown) => chainsBytesCall('decodeCompactU16', [bytes, offset]);
    const encodeCompactU16 = (n: unknown) => chainsBytesCall('encodeCompactU16', [n]);
    const encodeU32LE = (n: unknown) => chainsBytesCall('encodeU32LE', [n]);
    const encodeU64LE = (n: unknown) => chainsBytesCall('encodeU64LE', [n]);
    const encodeU128LE = (n: unknown) => chainsBytesCall('encodeU128LE', [n]);
    const encodeBorshString = (str: unknown) => chainsBytesCall('encodeBorshString', [str]);
    const sha256BytesAsync = (data: unknown) => chainsBytesCall('sha256BytesAsync', [data]);

    async function deriveMpcEvmAddressAsync(nearAccountId: string, path = 'ethereum-1'): Promise<unknown> {
      return getChainsShared().deriveMpcEvmAddress({
        nearAccountId,
        path,
        cryptoEngine: getCryptoEngine(),
        translate: t
      });
    }
    async function fetchJsonWithTimeout(url: string, options: unknown = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
      return getChainsShared().fetchJsonWithTimeout({
        url,
        options,
        timeoutMs,
        infra: getInfra(),
        translate: t
      });
    }

    let _fastNearFtFetcher: ((acct: unknown, timeoutMs: number) => Promise<unknown>) | null = null;
    async function fetchFastNearAccountFt(acct: unknown, timeoutMs = 4000): Promise<unknown> {
      if (!_fastNearFtFetcher) {
        _fastNearFtFetcher = getChainsShared().createFastNearFtFetcher({
          getInfra,
          fetchJson: fetchJsonWithTimeout
        });
      }
      return _fastNearFtFetcher(acct, timeoutMs);
    }

    async function runWithConcurrency(items: unknown[], limit: number, worker: unknown): Promise<unknown> {
      return getChainsShared().runWithConcurrency(items, limit, worker, getInfra());
    }

    async function discoverNearAccountsByPublicKeyAsync(publicKeyStr: string): Promise<unknown> {
      return getChainsShared().discoverNearAccountsByPublicKey({
        publicKeyStr,
        fetchJson: fetchJsonWithTimeout
      });
    }

    async function fetchNearAccountStakingPositionsAsync(nearAccountId: string): Promise<unknown> {
      return getChainsShared().fetchNearAccountStakingPositions({
        nearAccountId,
        fetchJson: fetchJsonWithTimeout,
        viewNear: viewNearContractCall,
        runWithConcurrency,
        fromBaseUnits,
        findStakingPool,
        stakingPools: STAKING_POOLS,
        translate: t
      });
    }

    async function fetchSolanaAccountStakingPositionsAsync(solAddress: string): Promise<unknown> {
      const chains = getSolanaChains();
      if (!chains) return [];
      return chains.fetchSolanaAccountStakingPositions({
        solAddress,
        chains,
        base58Decode,
        base64ToBytes,
        runRpc: callSolanaRpc
      });
    }

    async function ensureWalletSigningKeysAsync(wallet: unknown): Promise<unknown> {
      return getChainsShared().ensureWalletSigningKeys({
        wallet,
        cryptoEngine: getCryptoEngine(),
        translate: t
      });
    }

    const _amountsBridge: null = null;
    const _amountsWarned = false;
    function getAmountsBridge(): AmountsPort {
      return requireAmountsPort();
    }

    function resolveWalletChainBalance(wallet: unknown, chain: unknown): unknown {
      const mod = requireAmountsPort('resolveWalletChainBalance');
      return mod.resolveWalletChainBalance!(wallet, chain, { aliases: GAS_CHAIN_ALIASES });
    }

    function validateSufficientChainBalance(balanceOpts: Record<string, unknown> = {}): unknown {
      const mod = requireAmountsPort('validateSufficientChainBalance');
      return mod.validateSufficientChainBalance!(balanceOpts, {
        aliases: GAS_CHAIN_ALIASES,
        gasReserve: getNativeGasReserve,
        translate: t,
        lang: getConfiguredLang()
      });
    }
  const _rtExports = { root, getInfra, getChainsShared, getDomainPort, requireLegacyModule, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, SOLANA_RPC_ENDPOINTS, EVM_CHAINS, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT, STAKING_POOLS, NEXUS_ENDPOINTS, _nearRpc429Until, _solRpcCooldownUntil, _aggCooldownUntil, _evmRpcCooldownUntil, shouldCooldownRpcError, _quoteRunner, withQuoteCacheAndDedup, resolveWalletEvmSender, NEAR_EXPLORER_TX, _sharedInit, SOLSCAN_TX, JUPITER_BASE_URL, JUPITER_API_URL, JUPITER_API_FALLBACK_URLS, RAYDIUM_API_URL, OPENOCEAN_API_URL, SPL_TOKEN_PROGRAM_ID, SPL_TOKEN_2022_PROGRAM_ID, WSOL_MINT, DEFAULT_SOL_FEE_RECIPIENT, DEFAULT_EVM_FEE_RECEIVER, NATIVE_EVM_SENTINEL, ZERO_ADDRESS, V1_SIGNER_ROOT_PK_BASE58, DEFAULT_TIMEOUT_MS, _evmRegistry, _evmRegistryWarned, getEvmRegistry, createConfigLazyTable, _gasBuffersCache, GAS_CHAIN_ALIASES, getNativeGasReserve, _stakingPoolsInfra, setStakingPoolsModule, _solFeeAtaCache, _rpcPoolRegistry, getRpcPoolRegistry, getSolanaRpcPool, getNearRpcPool, getEvmRpcPool, translateInfraRequestError, getCryptoEngine, getTokenRegistry, getEthersLib, getConfiguredLang, t, toUserFriendlyError, createBridgeDispatcher, amountsMathCall, toBaseUnits, fromBaseUnits, chainsBytesCall, base58Encode, base58Decode, bytesToBase64, base64ToBytes, bytesToHex, hexToBytes, concatUint8Arrays, decodeCompactU16, encodeCompactU16, encodeU32LE, encodeU64LE, encodeU128LE, encodeBorshString, sha256BytesAsync, deriveMpcEvmAddressAsync, fetchJsonWithTimeout, _fastNearFtFetcher, fetchFastNearAccountFt, runWithConcurrency, discoverNearAccountsByPublicKeyAsync, fetchNearAccountStakingPositionsAsync, fetchSolanaAccountStakingPositionsAsync, ensureWalletSigningKeysAsync, _amountsBridge, _amountsWarned, getAmountsBridge, resolveWalletChainBalance, validateSufficientChainBalance };
  return _rtExports;
}

/** 宿主运行时表面（由 createContractsRuntime 的返回值推导，避免手写巨型接口）。 */
export type ContractsRuntime = ReturnType<typeof createContractsRuntime>;
