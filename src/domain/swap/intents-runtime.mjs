// Domain 层 · 旧分片 src/parts/near-intents/000 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 与会话内静态 import 的模块，不 import UI/旧全局。

import * as intentsAmountsModule from './amounts.mjs';
import * as intentsConstantsModule from './intents-constants.mjs';
import * as intentsTokensUtilsModule from './intents-tokens-utils.mjs';
import * as intentsTokensMetaModule from './intents-tokens-meta.mjs';
import * as intentsBridgeClientModule from './intents-bridge-client.mjs';
import * as intentsConfidentialClientModule from './intents-confidential-client.mjs';
import * as intentsOneClickClientModule from './intents-oneclick-client.mjs';
import * as intentsPrlClientModule from './intents-prl-client.mjs';
import * as intentsNearPairClientModule from './intents-near-pair-client.mjs';
import * as intentsRelayClientModule from './intents-relay-client.mjs';
import * as intentsRelayPublishModule from './intents-relay-publish.mjs';
import * as intentsSmartHubClientModule from './intents-smarthub-client.mjs';
import * as nearPairModule from './near-pair.mjs';
import * as nearSmartRouterModule from './near-smart-router.mjs';
import * as refDexModule from '../../chains/near/ref-dex.mjs';

// 模块解析表：迁移前按 src/ 相对路径在运行期 require，同一批模块已改为上面的静态 import；
// 表仍以调用点原本的键名索引（调用点与告警文案逐字不变），值就是静态 import 的同一份命名空间。
const SHARED_IMPLEMENTATIONS = Object.freeze({
  nearPair: nearPairModule,
  nearRefDex: refDexModule,
  nearSmartRouter: nearSmartRouterModule
});
const INTENTS_CLIENT_MODULES = Object.freeze({
  './domain/swap/intents-bridge-client.mjs': intentsBridgeClientModule,
  './domain/swap/intents-confidential-client.mjs': intentsConfidentialClientModule,
  './domain/swap/intents-oneclick-client.mjs': intentsOneClickClientModule,
  './domain/swap/intents-prl-client.mjs': intentsPrlClientModule,
  './domain/swap/intents-near-pair-client.mjs': intentsNearPairClientModule,
  './domain/swap/intents-relay-client.mjs': intentsRelayClientModule,
  './domain/swap/intents-relay-publish.mjs': intentsRelayPublishModule,
  './domain/swap/intents-smarthub-client.mjs': intentsSmartHubClientModule,
  './domain/swap/intents-constants.mjs': intentsConstantsModule,
  './domain/swap/intents-tokens-meta.mjs': intentsTokensMetaModule,
  './domain/swap/intents-tokens-utils.mjs': intentsTokensUtilsModule
});

export function createIntentsRuntime(opts, peers) {
  const { root, getInfra, getChainsShared, consts, requireLegacyModule } = opts || {};
  const { NEXUS_ENDPOINTS, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS, NEAR_USDC_ASSET_ID, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX, ARC_USDC_CONTRACT } = consts || {};
  const normalizeDefuseToken = (...args) => peers.normalizeDefuseToken(...args);
  const fetchNearFtMetadataIcons = (...args) => peers.fetchNearFtMetadataIcons(...args);
    const _nearSharedCache = Object.create(null);
    const _nearSharedWarned = Object.create(null);
    function getSharedImplementation(name, relPath) {
      if (_nearSharedCache[name]) return _nearSharedCache[name];
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[name]) || null;
      const mod = bridge || SHARED_IMPLEMENTATIONS[name] || null;
      if (mod) { _nearSharedCache[name] = mod; return mod; }
      if (!_nearSharedWarned[name]) {
        _nearSharedWarned[name] = true;
        console.warn(`[legacy] ${name} unavailable (${relPath}); NEAR swap quotes fail explicitly`);
      }
      return null;
    }

    function lazilyDelegatedTable(read) {
      const empty = Object.freeze({});
      return new Proxy({}, {
        get: (_t, key) => (read() || empty)[key],
        has: (_t, key) => key in (read() || empty),
        ownKeys: () => Reflect.ownKeys(read() || empty),
        getOwnPropertyDescriptor: (_t, key) => {
          const table = read() || empty;
          if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
          return { value: table[key], enumerable: true, configurable: true, writable: false };
        }
      });
    }

    function getCachedDefuseTokens() { return _cachedDefuseTokens; }


    const _rpc429Until = root.__nearRpc429Until || (root.__nearRpc429Until = Object.create(null));
    const _quoteCache = new Map();
    const _quoteInFlight = new Map();
    let _cachedDefuseTokens = [];

    const _intentsClientCache = Object.create(null);
    function requireNearIntentsClient(propName, relPath) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
      if (bridge && bridge[propName] !== undefined) return bridge;
      const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
      if (fw && fw[propName] !== undefined) return fw;
      if (_intentsClientCache[relPath] && _intentsClientCache[relPath][propName] !== undefined) return _intentsClientCache[relPath];
      const mod = INTENTS_CLIENT_MODULES[relPath] || null;
      if (mod && mod[propName] !== undefined) return (_intentsClientCache[relPath] = mod);
      throw new Error(`NearIntents client unavailable (${relPath} -> ${propName}); run npm run build`);
    }

    function getCryptoEngine() {
      return (typeof globalThis !== 'undefined' && globalThis.NearCACrypto) || (typeof window !== 'undefined' && window.NearCACrypto) || (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.crypto);
    }
    function getTokenRegistry() {
      return (typeof globalThis !== 'undefined' && globalThis.NearCATokens) || (typeof window !== 'undefined' && window.NearCATokens) || (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.tokens);
    }
    function getContractsEngine() {
      return (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) || (typeof window !== 'undefined' && window.NearCAContracts) || (typeof globalThis !== 'undefined' && globalThis.NearCA && globalThis.NearCA.contracts);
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
      const mod = intentsAmountsModule;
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
      const mod = intentsAmountsModule;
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
  return { root, getInfra, getChainsShared, requireLegacyModule, NEXUS_ENDPOINTS, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS, NEAR_USDC_ASSET_ID, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX, ARC_USDC_CONTRACT, _nearSharedCache, _nearSharedWarned, getSharedImplementation, lazilyDelegatedTable, getCachedDefuseTokens, _rpc429Until, _quoteCache, _quoteInFlight, _cachedDefuseTokens, _intentsClientCache, requireNearIntentsClient, getCryptoEngine, getTokenRegistry, getContractsEngine, getContractsHelper, getLang, t, createNearAbortError, translateInfraRequestError, utf8ToBase64, getNetworkLabels, getAmountsDomain, requireAmountsDomain, requireDecimalsDomain, normalizeDecimalInput, toBaseUnits, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals, isUnknownNearAccountError, _nearRpcClient, nearRpcQueryWithFallback, fetchNearNativeBalance, _priceServiceCache, _priceInfraWarned, warnPriceInfraFallback, getPriceService, seedLivePricesCache, fetchLiveDefuseTokenPrices };
}
