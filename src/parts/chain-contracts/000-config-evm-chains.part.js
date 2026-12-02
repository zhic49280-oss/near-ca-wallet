(function (root) {
  'use strict';
  // 薄壳（C-SHELL 收口）：端点/常量 + 惰性宿主入口；实现见 src/chains/shared/contracts-runtime.mjs。
  function safeRequire(relPath) {
    try { return typeof require === 'function' ? require(relPath) : null; } catch (_) { return null; }
  }
  function getInfra() { return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js'); }
  let _chainsSharedBridge = null;
  function getChainsShared() {
    if (_chainsSharedBridge) return _chainsSharedBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.chainsShared) || null;
    return (_chainsSharedBridge = bridge || safeRequire('./chains/shared/index.mjs'));
  }
  function _requireLegacyModule(relParts) {
    if (typeof require !== 'function' || typeof __dirname !== 'string') return null;
    try { return require(require('path').join(__dirname, ...relParts)); } catch (_) { return null; }
  }
  let _evmRegistry = null;
  function getEvmRegistry() {
    if (_evmRegistry) return _evmRegistry;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.evm) || null;
    const mod = (bridge && bridge.EVM_CHAINS) ? bridge : safeRequire('./chains/evm/registry.mjs');
    return (mod && mod.EVM_CHAINS) ? (_evmRegistry = mod) : null;
  }
  const lazyTable = (read) => new Proxy(Object.create(null), {
    get: (_t, key) => { const table = read(); return table ? table[key] : undefined; },
    has: (_t, key) => Boolean(read() && key in read()),
    ownKeys: () => { const table = read(); return table ? Reflect.ownKeys(table) : []; },
    getOwnPropertyDescriptor: (_t, key) => {
      const table = read();
      if (!table || !Object.prototype.hasOwnProperty.call(table, key)) return undefined;
      return { value: table[key], enumerable: true, configurable: true, writable: false };
    },
    set: () => false, deleteProperty: () => false
  });
  const NEXUS_ENDPOINTS = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
  const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
  const NEAR_RPC_ENDPOINTS = NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS || (NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS = ['https://free.rpc.fastnear.com', 'https://near.drpc.org', NEAR_RPC_URL]);
  const SOLANA_RPC_ENDPOINTS = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
  const EVM_CHAINS = lazyTable(() => { const registry = getEvmRegistry(); return registry ? registry.EVM_CHAINS : null; });
  let _gasBufferTable = null;
  const DEFAULT_GAS_BUFFERS = lazyTable(() => {
    if (_gasBufferTable) return _gasBufferTable;
    const shared = getChainsShared();
    return (_gasBufferTable = shared && typeof shared.readMergedGasBuffers === 'function' ? shared.readMergedGasBuffers(getEvmRegistry) : null);
  });
  const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11'; const V1_SIGNER_CONTRACT = 'v1.signer';
  const _contractConsts = { NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, SOLANA_RPC_ENDPOINTS, EVM_CHAINS, DEFAULT_GAS_BUFFERS, MULTICALL3_ADDRESS, V1_SIGNER_CONTRACT };
  let _contractsHostsCache = null;
  const contractsHosts = () => (_contractsHostsCache || (_contractsHostsCache = getChainsShared().createContractsHosts({
    root, safeRequire, getInfra, getChainsShared, requireLegacyModule: _requireLegacyModule,
    consts: _contractConsts, getApi: () => api
  })));
  const getNativeGasReserve = (...args) => contractsHosts().rt.getNativeGasReserve(...args);
  const resolveWalletEvmSender = (...args) => contractsHosts().rt.resolveWalletEvmSender(...args);
