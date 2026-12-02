(function (root) {
  'use strict';
  // 薄壳（C-SHELL 收口）：端点常量 + 惰性宿主入口；实现见 src/domain/swap/intents-runtime.mjs。
  const NEXUS_ENDPOINTS = (root && root.NEXUS_ENDPOINTS) || (root ? (root.NEXUS_ENDPOINTS = {}) : {});
  const NEAR_RPC_URL = 'https://rpc.mainnet.near.org';
  const FASTNEAR_RPC_URL = 'https://free.rpc.fastnear.com';
  const NEAR_RPC_ENDPOINTS = NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS || (NEXUS_ENDPOINTS.NEAR_RPC_ENDPOINTS = [FASTNEAR_RPC_URL, 'https://near.drpc.org', NEAR_RPC_URL]);
  const FASTNEAR_API_URL = 'https://api.fastnear.com';
  const ONECLICK_API_URL = 'https://1click.chaindefuser.com/v0';
  const SOLVER_RELAY_URL = 'https://solver-relay-v2.chaindefuser.com/rpc';
  const INTENTS_CONTRACT_ID = 'intents.near';
  const DEFAULT_REFERRAL_ACCOUNT = 'zhic49280.near';
  const APP_FEE_CONFIG = { SWAP_CROSS_CHAIN_BPS: 25, SWAP_SAME_CHAIN_BPS: 0, SEND_CROSS_CHAIN_BPS: 25, CONFIDENTIAL_MIN_FEE_USD: 0.01 };
  const DEFAULT_TIMEOUT_MS = 8000;
  const JUPITER_BASE_URL = (root && root.NEXUS_JUPITER_BASE_URL) || NEXUS_ENDPOINTS.JUPITER_BASE_URL || (NEXUS_ENDPOINTS.JUPITER_BASE_URL = 'https://lite-api.jup.ag');
  function safeRequire(relPath) {
    try { return typeof require === 'function' ? require(relPath) : null; } catch (_) { return null; }
  }
  function getInfra() { return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js'); }
  const _intentsConsts = { NEXUS_ENDPOINTS, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS };
  let _intentsHostsCache = null;
  function intentsHosts() {
    if (!_intentsHostsCache) {
      const mod = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || safeRequire('./domain/swap/intents-hosts.mjs');
      if (!mod || typeof mod.createIntentsHosts !== 'function') {
        throw new Error('NearIntents hosts unavailable (src/domain/swap/intents-hosts.mjs); run npm run build');
      }
      _intentsHostsCache = mod.createIntentsHosts({ root, safeRequire, getInfra, consts: _intentsConsts });
    }
    return _intentsHostsCache;
  }
  const toBaseUnits = (...args) => intentsHosts().rt.toBaseUnits(...args);
  const fromBaseUnits = (...args) => intentsHosts().rt.fromBaseUnits(...args);
  const fetchNearNativeBalance = (...args) => intentsHosts().rt.fetchNearNativeBalance(...args);
  const fetchLiveDefuseTokenPrices = (...args) => intentsHosts().rt.fetchLiveDefuseTokenPrices(...args);
  const seedLivePricesCache = (...args) => intentsHosts().rt.seedLivePricesCache(...args);
