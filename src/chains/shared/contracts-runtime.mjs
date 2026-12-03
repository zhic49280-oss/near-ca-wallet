// Chains 层 · 旧分片 src/parts/chain-contracts/000 + src/parts/chain-contracts/010 + src/parts/chain-contracts/020 + src/parts/chain-contracts/030 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 chains 模块与全局桥，不 import UI/Domain/旧全局。

import * as evmRegistryModule from '../evm/registry.mjs';
import * as chainsBytesModule from '../utils/bytes.mjs';
import * as infraNamespace from '../../infra/boot.mjs';
import { crypto as infraCrypto } from '../../infra/crypto/index.mjs';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.mjs';

export function createContractsRuntime(opts, peers) {
  const { root, getInfra: hostGetInfra, getChainsShared, consts, requireLegacyModule } = opts || {};
  function getDomainPort(name) {
    if (!name) return null;
    if (opts && typeof opts.getDomainPort === 'function') {
      const found = opts.getDomainPort(name);
      if (found) return found;
    }
    if (opts && opts.ports && typeof opts.ports === 'object' && opts.ports[name]) {
      return opts.ports[name];
    }
    return null;
  }
  const getInfra = () => getDomainPort('infra') || (typeof hostGetInfra === 'function' ? hostGetInfra() : null) || infraNamespace;
  const { NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, SOLANA_RPC_ENDPOINTS, EVM_CHAINS, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT, STAKING_POOLS } = consts || {};
  const viewNearContractCall = (...args) => peers.viewNearContractCall(...args);
  const findStakingPool = (...args) => peers.findStakingPool(...args);
  const getSolanaChains = (...args) => peers.getSolanaChains(...args);
  const callSolanaRpc = (...args) => peers.callSolanaRpc(...args);

    const NEXUS_ENDPOINTS = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
    const _nearRpc429Until = root.__nearRpc429Until || (root.__nearRpc429Until = Object.create(null));
    const _solRpcCooldownUntil = {};
    const _aggCooldownUntil = {};
    const _evmRpcCooldownUntil = {};

    function shouldCooldownRpcError(err) {
      const infra = getInfra();
      const judge = infra && infra.shouldCooldownHttpError;
      return typeof judge === 'function' ? judge(err) : false;
    }

    let _quoteRunner = null;
    function withQuoteCacheAndDedup(cacheKey, ttlMs, fn) {
      if (!_quoteRunner) {
        const shared = getChainsShared();
        _quoteRunner = shared.createQuoteCacheAndDedup({
          getSingleFlight: (opts) => {
            const infra = getInfra();
            return infra && typeof infra.createSingleFlight === 'function' ? infra.createSingleFlight(opts) : null;
          }
        });
      }
      return _quoteRunner(cacheKey, ttlMs, fn);
    }

    function resolveWalletEvmSender(wallet, ethersLib = null) {
      return getChainsShared().resolveWalletEvmSender(wallet, ethersLib || getEthersLib());
    }

    const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
    const _sharedInit = getChainsShared();
    if (_sharedInit && typeof _sharedInit.appendLocalSolanaProxyEndpoint === 'function') {
      _sharedInit.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
    }
    const SOLSCAN_TX = 'https://solscan.io/tx/';
    const JUPITER_BASE_URL = (root && root.NEXUS_JUPITER_BASE_URL) || NEXUS_ENDPOINTS.JUPITER_BASE_URL || (NEXUS_ENDPOINTS.JUPITER_BASE_URL = 'https://lite-rt.api.jup.ag');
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

    let _evmRegistry = null;
    let _evmRegistryWarned = false;
    function getEvmRegistry() {
      if (_evmRegistry) return _evmRegistry;
      const mod = evmRegistryModule;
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

    function createConfigLazyTable(read) {
      const shared = getChainsShared();
      if (shared && typeof shared.createLazyTable === 'function') return shared.createLazyTable(read);
      return new Proxy(Object.create(null), {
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
      });
    }

    let _gasBuffersCache = null;
    const GAS_CHAIN_ALIASES = createConfigLazyTable(() => {
      const shared = getChainsShared();
      return shared ? shared.GAS_CHAIN_ALIASES : null;
    });

    function getNativeGasReserve(chainKey) {
      return getChainsShared().resolveNativeGasReserve(chainKey, DEFAULT_GAS_BUFFERS, GAS_CHAIN_ALIASES);
    }
    let _stakingPoolsOverride = (opts && opts.stakingPoolsModule) || null;
    function setStakingPoolsModule(mod) {
      if (mod && Array.isArray(mod.STAKING_POOLS)) {
        _stakingPoolsOverride = mod;
        const alreadySet = consts && Array.isArray(consts.STAKING_POOLS) && consts.STAKING_POOLS.length > 0;
        if (!alreadySet) {
          if (consts && typeof consts === 'object') consts.STAKING_POOLS = mod.STAKING_POOLS;
          if (_rtExports) _rtExports.STAKING_POOLS = mod.STAKING_POOLS;
        }
      }
    }
    function resolveStakingPoolsInfra() {
      const infra = getInfra();
      if (infra && Array.isArray(infra.STAKING_POOLS) && typeof infra.findStakingPool === 'function') {
        return infra;
      }
      if (_stakingPoolsOverride && Array.isArray(_stakingPoolsOverride.STAKING_POOLS)) {
        return _stakingPoolsOverride;
      }
      if (opts && typeof opts.getStakingPoolsInfra === 'function') {
        const provided = opts.getStakingPoolsInfra();
        if (provided && Array.isArray(provided.STAKING_POOLS)) return provided;
      }
      return { STAKING_POOLS: [], findStakingPool: () => null };
    }
    // 质押/理财池静态表（21 个池 + 图标）的唯一实现在 Infra：`src/infra/staking-pools.mjs`（Earn 加载时合入）。
    const _stakingPoolsInfra = {
      get STAKING_POOLS() { return resolveStakingPoolsInfra().STAKING_POOLS; },
      findStakingPool: (poolId) => {
        const src = resolveStakingPoolsInfra();
        return typeof src.findStakingPool === 'function' ? src.findStakingPool(poolId) : null;
      }
    };
    const _solFeeAtaCache = {};

    let _rpcPoolRegistry = null;
    function getRpcPoolRegistry() {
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
          getEvmChain: (key) => EVM_CHAINS[key],
          evmCooldownStore: _evmRpcCooldownUntil
        });
      }
      return _rpcPoolRegistry;
    }
    const getSolanaRpcPool = () => getRpcPoolRegistry().getSolanaRpcPool();
    const getNearRpcPool = () => getRpcPoolRegistry().getNearRpcPool();
    const getEvmRpcPool = (chainKey) => getRpcPoolRegistry().getEvmRpcPool(chainKey);

    function translateInfraRequestError(err, infra) {
      return getChainsShared().translateInfraRequestError(err, infra, t);
    }

    function getCryptoEngine() {
      return getDomainPort('crypto') || (opts && opts.crypto) || infraCrypto;
    }

    function getTokenRegistry() {
      return getDomainPort('tokens') || (opts && opts.tokens) || TOKEN_REGISTRY;
    }

    function getEthersLib() {
      const portGetEthers = getDomainPort('getEthers');
      const portEthers = getDomainPort('ethers');
      const injected =
        (opts && typeof opts.getEthers === 'function' && opts.getEthers()) ||
        (opts && opts.ethers) ||
        (typeof portGetEthers === 'function' && portGetEthers()) ||
        portEthers ||
        (opts && opts.ports && typeof opts.ports.getEthers === 'function' && opts.ports.getEthers()) ||
        (opts && opts.ports && opts.ports.ethers) ||
        null;
      return (
        injected ||
        (typeof window !== 'undefined' && window.ethers) ||
        (typeof globalThis !== 'undefined' && globalThis.ethers) ||
        null
      );
    }

    function getConfiguredLang() {
      const statePort = getDomainPort('state');
      const lang =
        (statePort && (statePort.lang || statePort.currentLang)) ||
        (typeof globalThis !== 'undefined' && globalThis.state && globalThis.state.currentLang) ||
        null;
      if (!lang) return null;
      return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    function t(zh, en) {
      return getConfiguredLang() === 'en' ? en : zh;
    }

    function toUserFriendlyError(err, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.') {
      return getChainsShared().toUserFriendlyError(err, fallbackZh, fallbackEn, { lang: getConfiguredLang() || 'zh' });
    }

    function createBridgeDispatcher(readBridge, mod, warnMsg, errCode, errPrefix) {
      let cached = null;
      let warned = false;
      return (name, args) => {
        if (!cached) {
          cached = readBridge() || mod;
          if (!cached && !warned) {
            warned = true;
            console.warn(warnMsg);
          }
        }
        const fn = cached && cached[name];
        if (typeof fn !== 'function') {
          const err = new Error(`${errPrefix}: ${name}`);
          err.code = errCode;
          throw err;
        }
        return fn(...args);
      };
    }

    function requireAmountsPort(methodName) {
      const mod = getDomainPort('amounts');
      if (mod && (!methodName || typeof mod[methodName] === 'function')) return mod;
      const err = new Error(methodName ? `AMOUNTS_PORT_REQUIRED:${methodName}` : 'AMOUNTS_PORT_REQUIRED');
      err.code = 'AMOUNTS_PORT_REQUIRED';
      throw err;
    }
    const amountsMathCall = (name, args) => requireAmountsPort(name)[name](...args);
    const toBaseUnits = (amountInput, decimals) => requireAmountsPort('toBaseUnits').toBaseUnits(amountInput, decimals);
    const fromBaseUnits = (baseStr, decimals) => requireAmountsPort('fromBaseUnits').fromBaseUnits(baseStr, decimals);

    const chainsBytesCall = createBridgeDispatcher(
      () => null,
      chainsBytesModule,
      '[chains] Chains bytes bridge unavailable; encoding helpers will throw',
      'CHAINS_BYTES_UNAVAILABLE',
      'Chains bytes bridge missing'
    );
    const base58Encode = (bytes) => chainsBytesCall('base58Encode', [bytes]);
    const base58Decode = (str) => chainsBytesCall('base58Decode', [str]);
    const bytesToBase64 = (bytes) => chainsBytesCall('bytesToBase64', [bytes]);
    const base64ToBytes = (b64) => chainsBytesCall('base64ToBytes', [b64]);
    const bytesToHex = (bytes) => chainsBytesCall('bytesToHex', [bytes]);
    const hexToBytes = (hexStr) => chainsBytesCall('hexToBytes', [hexStr]);
    const concatUint8Arrays = (arrs) => chainsBytesCall('concatBytes', [arrs]);
    const decodeCompactU16 = (bytes, offset) => chainsBytesCall('decodeCompactU16', [bytes, offset]);
    const encodeCompactU16 = (n) => chainsBytesCall('encodeCompactU16', [n]);
    const encodeU32LE = (n) => chainsBytesCall('encodeU32LE', [n]);
    const encodeU64LE = (n) => chainsBytesCall('encodeU64LE', [n]);
    const encodeU128LE = (n) => chainsBytesCall('encodeU128LE', [n]);
    const encodeBorshString = (str) => chainsBytesCall('encodeBorshString', [str]);
    const sha256BytesAsync = (data) => chainsBytesCall('sha256BytesAsync', [data]);

    async function deriveMpcEvmAddressAsync(nearAccountId, path = 'ethereum-1') {
      return getChainsShared().deriveMpcEvmAddress({
        nearAccountId,
        path,
        cryptoEngine: getCryptoEngine(),
        translate: t
      });
    }
    async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
      return getChainsShared().fetchJsonWithTimeout({
        url,
        options,
        timeoutMs,
        infra: getInfra(),
        translate: t
      });
    }

    let _fastNearFtFetcher = null;
    async function fetchFastNearAccountFt(acct, timeoutMs = 4000) {
      if (!_fastNearFtFetcher) {
        _fastNearFtFetcher = getChainsShared().createFastNearFtFetcher({
          getInfra,
          fetchJson: fetchJsonWithTimeout
        });
      }
      return _fastNearFtFetcher(acct, timeoutMs);
    }

    async function runWithConcurrency(items, limit, worker) {
      return getChainsShared().runWithConcurrency(items, limit, worker, getInfra());
    }

    async function discoverNearAccountsByPublicKeyAsync(publicKeyStr) {
      return getChainsShared().discoverNearAccountsByPublicKey({
        publicKeyStr,
        fetchJson: fetchJsonWithTimeout
      });
    }

    async function fetchNearAccountStakingPositionsAsync(nearAccountId) {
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

    async function fetchSolanaAccountStakingPositionsAsync(solAddress) {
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

    async function ensureWalletSigningKeysAsync(wallet) {
      return getChainsShared().ensureWalletSigningKeys({
        wallet,
        cryptoEngine: getCryptoEngine(),
        translate: t
      });
    }

    const _amountsBridge = null;
    const _amountsWarned = false;
    function getAmountsBridge() {
      return requireAmountsPort();
    }

    function resolveWalletChainBalance(wallet, chain) {
      const mod = requireAmountsPort('resolveWalletChainBalance');
      return mod.resolveWalletChainBalance(wallet, chain, { aliases: GAS_CHAIN_ALIASES });
    }

    function validateSufficientChainBalance(opts = {}) {
      const mod = requireAmountsPort('validateSufficientChainBalance');
      return mod.validateSufficientChainBalance(opts, {
        aliases: GAS_CHAIN_ALIASES,
        gasReserve: getNativeGasReserve,
        translate: t,
        lang: getConfiguredLang()
      });
    }
  const _rtExports = { root, getInfra, getChainsShared, getDomainPort, requireLegacyModule, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, SOLANA_RPC_ENDPOINTS, EVM_CHAINS, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT, STAKING_POOLS, NEXUS_ENDPOINTS, _nearRpc429Until, _solRpcCooldownUntil, _aggCooldownUntil, _evmRpcCooldownUntil, shouldCooldownRpcError, _quoteRunner, withQuoteCacheAndDedup, resolveWalletEvmSender, NEAR_EXPLORER_TX, _sharedInit, SOLSCAN_TX, JUPITER_BASE_URL, JUPITER_API_URL, JUPITER_API_FALLBACK_URLS, RAYDIUM_API_URL, OPENOCEAN_API_URL, SPL_TOKEN_PROGRAM_ID, SPL_TOKEN_2022_PROGRAM_ID, WSOL_MINT, DEFAULT_SOL_FEE_RECIPIENT, DEFAULT_EVM_FEE_RECEIVER, NATIVE_EVM_SENTINEL, ZERO_ADDRESS, V1_SIGNER_ROOT_PK_BASE58, DEFAULT_TIMEOUT_MS, _evmRegistry, _evmRegistryWarned, getEvmRegistry, createConfigLazyTable, _gasBuffersCache, GAS_CHAIN_ALIASES, getNativeGasReserve, _stakingPoolsInfra, setStakingPoolsModule, _solFeeAtaCache, _rpcPoolRegistry, getRpcPoolRegistry, getSolanaRpcPool, getNearRpcPool, getEvmRpcPool, translateInfraRequestError, getCryptoEngine, getTokenRegistry, getEthersLib, getConfiguredLang, t, toUserFriendlyError, createBridgeDispatcher, amountsMathCall, toBaseUnits, fromBaseUnits, chainsBytesCall, base58Encode, base58Decode, bytesToBase64, base64ToBytes, bytesToHex, hexToBytes, concatUint8Arrays, decodeCompactU16, encodeCompactU16, encodeU32LE, encodeU64LE, encodeU128LE, encodeBorshString, sha256BytesAsync, deriveMpcEvmAddressAsync, fetchJsonWithTimeout, _fastNearFtFetcher, fetchFastNearAccountFt, runWithConcurrency, discoverNearAccountsByPublicKeyAsync, fetchNearAccountStakingPositionsAsync, fetchSolanaAccountStakingPositionsAsync, ensureWalletSigningKeysAsync, _amountsBridge, _amountsWarned, getAmountsBridge, resolveWalletChainBalance, validateSufficientChainBalance };
  return _rtExports;
}
