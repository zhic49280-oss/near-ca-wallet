// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/near-intents/*.part.js. Edit the parts, then run npm run build.
(function (root) {
  'use strict';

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
  const _rpc429Until = root.__nearRpc429Until || (root.__nearRpc429Until = Object.create(null));
  const _quoteCache = new Map();
  const _quoteInFlight = new Map();
  let _cachedDefuseTokens = [];

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try { return require(relPath); } catch (_) { return null; }
  }

  const _intentsClientCache = Object.create(null);
  function requireNearIntentsClient(propName, relPath) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (bridge && bridge[propName] !== undefined) return bridge;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && fw[propName] !== undefined) return fw;
    if (_intentsClientCache[relPath] && _intentsClientCache[relPath][propName] !== undefined) return _intentsClientCache[relPath];
    const mod = safeRequire(relPath);
    if (mod && mod[propName] !== undefined) return (_intentsClientCache[relPath] = mod);
    throw new Error(`NearIntents client unavailable (${relPath} -> ${propName}); run npm run build`);
  }

  function getInfra() { return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js'); }
  function getCryptoEngine() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCACrypto) || (typeof window !== 'undefined' && window.NearCACrypto) || (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.crypto) || safeRequire('./crypto-engine.js');
  }
  function getTokenRegistry() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCATokens) || (typeof window !== 'undefined' && window.NearCATokens) || (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.tokens) || safeRequire('./token-registry.js');
  }
  function getContractsEngine() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) || (typeof window !== 'undefined' && window.NearCAContracts) || (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.contracts) || safeRequire('./chain-contracts.js');
  }
  function getContractsHelper() { return getContractsEngine(); }

  function getLang() {
    const lang = (typeof globalThis !== 'undefined' && globalThis.NearCAState && globalThis.NearCAState.lang) || (typeof globalThis !== 'undefined' && globalThis.state && globalThis.state.currentLang) || 'en';
    return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }
  function t(zh, en) { return getLang() === 'zh' ? zh : en; }
  function createNearAbortError() {
    const e = new Error(t('请求已取消', 'Request aborted'));
    e.name = 'AbortError';
    return e;
  }
  function translateInfraRequestError(err, infra) {
    if (err && infra) {
      if (err.code === infra.ERR_TIMEOUT) { const e = new Error(t('网络请求超时', 'Request timeout')); e.name = 'AbortError'; return e; }
      if (err.code === infra.ERR_ABORTED) return createNearAbortError();
    }
    return err;
  }

  function utf8ToBase64(str) { return requireNearIntentsClient('utf8ToBase64', './domain/swap/intents-constants.mjs').utf8ToBase64(str); }
  function getNetworkLabels() { return requireNearIntentsClient('INTENTS_NETWORK_LABELS', './domain/swap/intents-constants.mjs').INTENTS_NETWORK_LABELS; }

  let _amountsDomainCache;
  function getAmountsDomain() {
    if (_amountsDomainCache !== undefined) return _amountsDomainCache;
    const hasAll = (m) => m && typeof m.toBaseUnits === 'function' && typeof m.fromBaseUnits === 'function' && typeof m.normalizeDecimalInput === 'function';
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (hasAll(bridge)) return (_amountsDomainCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (hasAll(fw) && fw.toBaseUnits !== toBaseUnits) return (_amountsDomainCache = fw);
    const mod = safeRequire('./domain/swap/amounts.mjs');
    if (hasAll(mod)) return (_amountsDomainCache = mod);
    return null;
  }
  function requireAmountsDomain() {
    const domain = getAmountsDomain();
    if (!domain) throw new Error('Amount converter unavailable (src/domain/swap/amounts.mjs missing); run npm run build');
    return domain;
  }
  function requireDecimalsDomain() {
    const domain = getAmountsDomain();
    if (domain && typeof domain.resolveAssetDecimals === 'function') return domain;
    const mod = safeRequire('./domain/swap/amounts.mjs');
    if (mod && typeof mod.resolveAssetDecimals === 'function') return mod;
    throw new Error('Asset decimals resolver unavailable (src/domain/swap/amounts.mjs missing); run npm run build');
  }
  function normalizeDecimalInput(value) { return requireAmountsDomain().normalizeDecimalInput(value); }
  function toBaseUnits(amountInput, decimals) { return requireAmountsDomain().toBaseUnits(amountInput, decimals); }
  function fromBaseUnits(baseStr, decimals) { return requireAmountsDomain().fromBaseUnits(baseStr, decimals); }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const infra = getInfra();
    if (!infra) throw new Error('fetch API unavailable');
    try { return await infra.requestJson(url, options, timeoutMs); }
    catch (err) { throw translateInfraRequestError(err, infra); }
  }

  function resolveTokenDecimals(assetId, blockchainHint = '') {
    const registry = getTokenRegistry();
    return requireDecimalsDomain().resolveAssetDecimals(assetId, blockchainHint, {
      lookup: registry ? (registry.findTokenByAssetId || registry.getTokenByAssetId) : null,
      collections: registry ? [
        registry.UNIFIED_CORE_TOKENS, registry.ALL_DEFUSE_TOKENS, registry.CORE_TOKENS,
        registry.PEARL_DEFUSE_TOKEN ? [registry.PEARL_DEFUSE_TOKEN] : null,
        ...(registry.DEX_CHAIN_TOKENS ? Object.values(registry.DEX_CHAIN_TOKENS) : [])
      ] : [],
      cachedTokens: _cachedDefuseTokens,
      nearUsdcAssetId: NEAR_USDC_ASSET_ID
    });
  }

  function isUnknownNearAccountError(rpcError) {
    const infra = getInfra();
    return requireNearIntentsClient('isUnknownNearAccountError', './domain/swap/intents-tokens-utils.mjs').isUnknownNearAccountError(rpcError, infra);
  }

  let _nearRpcClient = null;
  async function nearRpcQueryWithFallback(payloadObj, timeoutMs = 4500, signal = null) {
    if (!_nearRpcClient) {
      _nearRpcClient = requireNearIntentsClient('createNearRpcClient', './domain/swap/intents-tokens-utils.mjs').createNearRpcClient({
        endpoints: NEAR_RPC_ENDPOINTS,
        cooldownStore: _rpc429Until,
        getInfra,
        fetchJson: (url, opts, ms) => fetchJsonWithTimeout(url, opts, ms),
        makeAbortError: createNearAbortError
      });
    }
    try {
      return await _nearRpcClient.queryWithFallback(payloadObj, timeoutMs, signal);
    } catch (err) {
      throw translateInfraRequestError(err, getInfra());
    }
  }

  async function fetchNearNativeBalance(nearAccountId) {
    return requireNearIntentsClient('fetchNearNativeBalanceClient', './domain/swap/intents-tokens-utils.mjs').fetchNearNativeBalanceClient({
      nearAccountId,
      nearRpcQuery: nearRpcQueryWithFallback,
      isUnknownNearAccount: isUnknownNearAccountError,
      fromBaseUnits
    });
  }

  let _priceServiceCache = null;
  let _priceInfraWarned = false;
  function warnPriceInfraFallback() {
    if (_priceInfraWarned) return;
    _priceInfraWarned = true;
    console.warn('[prices] Infra price service unavailable; returning no prices (UI shows --)');
  }
  function getPriceService() {
    if (_priceServiceCache) return _priceServiceCache;
    const infra = getInfra();
    if (!infra || typeof infra.createPriceService !== 'function') return null;
    _priceServiceCache = infra.createPriceService({
      requestJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options, timeoutMs),
      getRegistry: () => getTokenRegistry(),
      normalizeDefuseToken: (item) => normalizeDefuseToken(item),
      fetchNearFtMetadataIcons: (tokens, sanitize) => fetchNearFtMetadataIcons(tokens, sanitize),
      fromBaseUnits: (raw, decimals) => fromBaseUnits(raw, decimals),
      constants: {
        oneClickApiUrl: ONECLICK_API_URL,
        jupiterBaseUrl: JUPITER_BASE_URL,
        solDexscreenMints: SOL_DEXSCREENER_MINTS,
        arcUsdcContract: ARC_USDC_CONTRACT,
        evmNativeSentinelLower: EVM_NATIVE_SENTINEL_LOWER,
        deadSymbolRegex: DEAD_ONECLICK_SYMBOL_REGEX,
        networkLabels: getNetworkLabels()
      },
      storage: typeof localStorage !== 'undefined' ? localStorage : null,
      fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
      now: () => Date.now()
    });
    return _priceServiceCache;
  }
  function seedLivePricesCache(cachedData, maybeTs = null) {
    const service = getPriceService();
    if (!service) { warnPriceInfraFallback(); return; }
    service.seedCache(cachedData, maybeTs);
    const catalog = service.getCatalog();
    if (Array.isArray(catalog)) _cachedDefuseTokens = catalog;
  }
  async function fetchLiveDefuseTokenPrices(opts = {}) {
    const service = getPriceService();
    if (!service) { warnPriceInfraFallback(); return null; }
    const list = await service.fetchLiveTokenPrices(opts);
    if (Array.isArray(list) && list.length > 0) _cachedDefuseTokens = list;
    return list;
  }
