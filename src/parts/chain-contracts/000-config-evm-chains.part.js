// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/chain-contracts/*.part.js. Edit the parts, then run npm run build.
(function (root) {
  'use strict';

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

  // 传输层「是否冷却该节点」的唯一实现在 Infra（src/infra/rpc-pool.mjs 的 shouldCooldownHttpError）：
  // 本分片不再自带第二份 401/403/408/410/429/5xx 判定。Infra 缺失时节点池本身已不可用，
  // 这里不伪造判定（返回 false，不冷却），由调用方的失败路径显式报错。
  function shouldCooldownRpcError(err) {
    const infra = getInfra();
    const judge = infra && infra.shouldCooldownHttpError;
    return typeof judge === 'function' ? judge(err) : false;
  }

  // 单飞 + 成功缓存：去重器（createSingleFlight）与冷却表都在 Infra，本分片只保留「成功报价才缓存」
  // 的业务规则（失败/降级结果不缓存，避免 10s 内无法重试）。
  const _quoteCacheMap = new Map();
  let _quoteDedup = null;
  function getQuoteDedup() {
    if (!_quoteDedup) {
      const infra = getInfra();
      _quoteDedup = infra && typeof infra.createSingleFlight === 'function'
        ? infra.createSingleFlight({ ttlMs: 0, maxEntries: 80 })
        : null;
    }
    return _quoteDedup;
  }

  async function withQuoteCacheAndDedup(cacheKey, ttlMs, fn) {
    const fetchRef = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    const key = String(cacheKey);
    const hit = _quoteCacheMap.get(key);
    if (hit && hit.fetchRef === fetchRef && Date.now() - hit.ts < ttlMs) {
      return { ...hit.val };
    }
    const dedup = getQuoteDedup();
    const promise = dedup ? dedup.run(key, fn, { scope: fetchRef }) : Promise.resolve().then(fn);
    const val = await promise;
    if (val && (val.ok || val.outAmount)) {
      _quoteCacheMap.set(key, { ts: Date.now(), fetchRef, val });
      if (_quoteCacheMap.size > 80) _quoteCacheMap.delete(_quoteCacheMap.keys().next().value);
    }
    return val;
  }

  function resolveWalletEvmSender(wallet, ethersLib = null) {
    if (!wallet) return '';
    if (wallet.evmPrivateKey) {
      const lib = ethersLib || getEthersLib();
      if (lib && typeof lib.Wallet === 'function') {
        try {
          return new lib.Wallet(wallet.evmPrivateKey).address;
        } catch (_) {}
      }
      if (wallet.evmAddress) return wallet.evmAddress;
    }
    return wallet.mpcEvmAddress || wallet.evmAddress || '';
  }
  const NEAR_EXPLORER_TX = 'https://nearblocks.io/txns/';
  const SOLANA_RPC_ENDPOINTS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
  if (typeof window !== 'undefined' &&
      typeof location !== 'undefined' &&
      /^https?:$/i.test(location.protocol || '') &&
      (location.hostname === '127.0.0.1' || location.hostname === 'localhost') &&
      !(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform())) {
    SOLANA_RPC_ENDPOINTS.unshift(`${location.origin}/solana-rpc`);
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

  // ==================== C2-EVM-CONFIG-01：EVM 链注册表唯一实现在 Chains ====================
  // 唯一实现：src/chains/evm/registry.mjs（纯数据：chainId / RPC / 浏览器 URL / 聚合器 slug / gas 预留）。
  // 旧分片曾自带 11 条链的字面量副本，已删除；本分片只保留 lazy 代理与常量委托。
  // 浏览器取 globalThis.NearCAExecution.evm（Domain 出口发布），Node 旧测试用 safeRequire 加载真实模块。
  // 分片是经典脚本且先于 framework-ui.js 执行，因此 EVM_CHAINS 用 lazy 代理按需读表：
  // 注册表不可用时读到 undefined（调用方按「不支持的 EVM 链」显式失败），绝不回退到内置表或伪造链参数。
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

  /**
   * 只读 lazy 表：每次访问都取当前值（注册表可能在 framework-ui.js 之后才发布），
   * 键枚举 / 展开 / hasOwnProperty / JSON 行为与普通冻结对象一致。
   */
  function createLazyTable(read) {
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

  const EVM_CHAINS = createLazyTable(() => {
    const registry = getEvmRegistry();
    return registry ? registry.EVM_CHAINS : null;
  });

  // 非 EVM 链的 Gas 预留（EVM 链的 gasReserve 只在注册表里，这里按需合并，禁止两份数字漂移）。
  // 注册表不可用时只剩非 EVM 项：EVM 预留读到 0，由上层余额校验显式失败，绝不用默认值伪装真实值。
  const NON_EVM_GAS_BUFFERS = { near: 0.002, sol: 0.002, btc: 0.00005, prl: 0.003 };
  let _gasBuffersCache = null;
  function readGasBuffers() {
    if (_gasBuffersCache) return _gasBuffersCache;
    const registry = getEvmRegistry();
    const evm = registry ? registry.EVM_CHAINS : null;
    const merged = Object.assign({}, NON_EVM_GAS_BUFFERS);
    if (!evm) return merged;
    for (const key of Object.keys(evm)) {
      const reserve = registry.getEvmChainGasReserve(key);
      if (typeof reserve === 'number') merged[key] = reserve;
    }
    _gasBuffersCache = Object.freeze(merged);
    return _gasBuffersCache;
  }
  const DEFAULT_GAS_BUFFERS = createLazyTable(readGasBuffers);

  const GAS_CHAIN_ALIASES = Object.assign(Object.create(null), {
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
  });

  function getNativeGasReserve(chainKey) {
    const raw = String(chainKey || '').trim().toLowerCase();
    const key = Object.prototype.hasOwnProperty.call(GAS_CHAIN_ALIASES, raw) ? GAS_CHAIN_ALIASES[raw] : raw;
    const value = DEFAULT_GAS_BUFFERS[key];
    return typeof value === 'number' ? value : 0;
  }

