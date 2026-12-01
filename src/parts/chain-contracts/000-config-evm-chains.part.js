// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/chain-contracts/*.part.js. Edit the parts, then run npm run build.
(function (root) {
  'use strict';

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try {
      return require(relPath);
    } catch (_) {
      return null;
    }
  }

  function getInfra() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js');
  }

  let _chainsSharedBridge = null;
  function getChainsShared() {
    if (_chainsSharedBridge) return _chainsSharedBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.chainsShared) || null;
    _chainsSharedBridge = bridge || safeRequire('./chains/shared/index.mjs');
    return _chainsSharedBridge;
  }

  const NEXUS_ENDPOINTS = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
  const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
  const NEAR_RPC_ENDPOINTS = NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS || (NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS = [
    'https://free.rpc.fastnear.com',
    'https://near.drpc.org',
    NEAR_RPC_URL
  ]);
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
  const SOLANA_RPC_ENDPOINTS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
  const _sharedInit = getChainsShared();
  if (_sharedInit && typeof _sharedInit.appendLocalSolanaProxyEndpoint === 'function') {
    _sharedInit.appendLocalSolanaProxyEndpoint(SOLANA_RPC_ENDPOINTS);
  }
  const SOLSCAN_TX = 'https://solscan.io/tx/';
  const JUPITER_BASE_URL = (root && root.NEXUS_JUPITER_BASE_URL) || NEXUS_ENDPOINTS.JUPITER_BASE_URL || (NEXUS_ENDPOINTS.JUPITER_BASE_URL = 'https://lite-api.jup.ag');
  const JUPITER_API_URL = `${JUPITER_BASE_URL}/swap/v1`;
  const JUPITER_API_FALLBACK_URLS = Array.from(new Set([JUPITER_API_URL, 'https://lite-api.jup.ag/swap/v1']));
  const RAYDIUM_API_URL = 'https://transaction-v1.raydium.io';
  const OPENOCEAN_API_URL = 'https://open-api.openocean.finance/v4';
  const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
  const SPL_TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
  const WSOL_MINT = 'So11111111111111111111111111111111111111112';
  const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
  const DEFAULT_SOL_FEE_RECIPIENT = 'ANB4P6mVYUMVuznmt6zkkctB6kjzrQydXG34ZqJqSYGD';
  const DEFAULT_EVM_FEE_RECEIVER = '0x00dCBFDe63933Dc710Dd804dE58602d267BCCE34';
  const NATIVE_EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
  const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
  const V1_SIGNER_CONTRACT = 'v1.signer';
  const V1_SIGNER_ROOT_PK_BASE58 = '3tFRbMqmoa6AAALMrEFAYCEoHcqKxeW38YptwowBVBtXK1vo36HDbUWuR6EZmoK4JcH6HDkNMGGqP1ouV7VZUWya';
  const DEFAULT_TIMEOUT_MS = 10000;

  let _evmRegistry = null;
  let _evmRegistryWarned = false;
  function getEvmRegistry() {
    if (_evmRegistry) return _evmRegistry;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.evm) || null;
    const mod = bridge && bridge.EVM_CHAINS ? bridge : safeRequire('./chains/evm/registry.mjs');
    if (!mod || !mod.EVM_CHAINS) {
      if (!_evmRegistryWarned) {
        _evmRegistryWarned = true;
        console.warn('[legacy] EVM chain registry unavailable (NearCAExecution.evm / src/chains/evm/registry.mjs)');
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

  const EVM_CHAINS = createConfigLazyTable(() => {
    const registry = getEvmRegistry();
    return registry ? registry.EVM_CHAINS : null;
  });

  let _gasBuffersCache = null;
  const DEFAULT_GAS_BUFFERS = createConfigLazyTable(() => {
    if (_gasBuffersCache) return _gasBuffersCache;
    const registry = getEvmRegistry();
    const shared = getChainsShared();
    const merged = shared ? shared.readMergedGasBuffers(() => registry) : null;
    if (registry && registry.EVM_CHAINS && merged) _gasBuffersCache = merged;
    return merged;
  });

  const GAS_CHAIN_ALIASES = createConfigLazyTable(() => {
    const shared = getChainsShared();
    return shared ? shared.GAS_CHAIN_ALIASES : null;
  });

  function getNativeGasReserve(chainKey) {
    return getChainsShared().resolveNativeGasReserve(chainKey, DEFAULT_GAS_BUFFERS, GAS_CHAIN_ALIASES);
  }
