// Domain 层 · 旧分片 src/parts/near-intents/000 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts、同层 Domain 与会话内静态 import 的模块，不 import UI/旧全局。

import * as intentsAmountsModule from './amounts.ts';
import * as intentsConstantsModule from './intents-constants.ts';
import * as intentsTokensUtilsModule from './intents-tokens-utils.ts';
import * as intentsTokensMetaModule from './intents-tokens-meta.ts';
import * as intentsOneClickClientModule from './intents-oneclick-client.ts';
import * as intentsPrlClientModule from './intents-prl-client.ts';
import * as intentsRelayPublishModule from './intents-relay-publish.ts';
import * as refDexQuotesModule from '../../chains/near/ref-dex-quotes.ts';
import type { HostBag, HostFn } from './intents-host-types.ts';

/** 共享实现表（键为客户端请求的模块别名，值为模块命名空间）。 */
const SHARED_IMPLEMENTATIONS: Record<string, Record<string, unknown>> = {
  nearRefDex: refDexQuotesModule
};
const INTENTS_CLIENT_MODULES: Record<string, Record<string, unknown>> = {
  './domain/swap/intents-oneclick-client.mjs': intentsOneClickClientModule,
  './domain/swap/intents-prl-client.ts': intentsPrlClientModule,
  './domain/swap/intents-relay-publish.mjs': intentsRelayPublishModule,
  './domain/swap/intents-constants.mjs': intentsConstantsModule,
  './domain/swap/intents-tokens-meta.mjs': intentsTokensMetaModule,
  './domain/swap/intents-tokens-utils.ts': intentsTokensUtilsModule
};

export function registerIntentsRuntimeModules({ shared = null, clients = null }: { shared?: Record<string, unknown> | null; clients?: Record<string, unknown> | null } = {}): void {
  if (shared && typeof shared === 'object') Object.assign(SHARED_IMPLEMENTATIONS, shared);
  if (clients && typeof clients === 'object') Object.assign(INTENTS_CLIENT_MODULES, clients);
}

/** 运行时装配入参（宿主、状态根与各层取用端口）。 */
export interface IntentsRuntimeOpts {
  root?: Record<string, unknown>;
  getInfra?: () => Record<string, unknown> | null;
  getCrypto?: () => unknown;
  getTokens?: () => unknown;
  getContracts?: () => unknown;
  getState?: () => Record<string, unknown> | null;
  getLang?: () => unknown;
  getChainsShared?: () => unknown;
  consts?: Record<string, unknown>;
  requireLegacyModule?: (...args: unknown[]) => unknown;
  [field: string]: unknown;
}

export function createIntentsRuntime(opts: IntentsRuntimeOpts = {}, peers: HostBag) {
  const { root, getInfra, getCrypto, getTokens, getContracts, getState, getLang: getLangPort, getChainsShared, consts, requireLegacyModule } = (opts || {}) as Required<Pick<IntentsRuntimeOpts, 'root' | 'getInfra'>> & IntentsRuntimeOpts;
  const { NEXUS_ENDPOINTS, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS, NEAR_USDC_ASSET_ID, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX, ARC_USDC_CONTRACT } = consts || {};
  const normalizeDefuseToken = (...args: unknown[]) => peers.normalizeDefuseToken(...args);
  const fetchNearFtMetadataIcons = (...args: unknown[]) => peers.fetchNearFtMetadataIcons(...args);
    const _nearSharedCache: Record<string, Record<string, unknown>> = Object.create(null) as Record<string, Record<string, unknown>>;
    const _nearSharedWarned: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    function getSharedImplementation(name: string, relPath: string): Record<string, unknown> | null {
      if (_nearSharedCache[name]) return _nearSharedCache[name];
      const mod = SHARED_IMPLEMENTATIONS[name] || null;
      if (mod) { _nearSharedCache[name] = mod; return mod; }
      if (!_nearSharedWarned[name]) {
        _nearSharedWarned[name] = true;
        console.warn(`[legacy] ${name} unavailable (${relPath}); NEAR swap quotes fail explicitly`);
      }
      return null;
    }

    function lazilyDelegatedTable(read: () => Record<string, unknown> | null) {
      const empty: Record<string, unknown> = Object.freeze({});
      return new Proxy({} as Record<string, unknown>, {
        get: (_t, key: string) => (read() || empty)[key],
        has: (_t, key: string) => key in (read() || empty),
        ownKeys: () => Reflect.ownKeys(read() || empty),
        getOwnPropertyDescriptor: (_t, key: string) => {
          const table = read() || empty;
          if (!Object.prototype.hasOwnProperty.call(table, key)) return undefined;
          return { value: table[key], enumerable: true, configurable: true, writable: false };
        }
      });
    }

    function getCachedDefuseTokens() { return _cachedDefuseTokens; }


    const _rpc429Until: Record<string, unknown> = root.__nearRpc429Until || (root.__nearRpc429Until = Object.create(null));
    const _quoteCache = new Map();
    const _quoteInFlight = new Map();
    let _cachedDefuseTokens: unknown[] = [];

    const _intentsClientCache: Record<string, Record<string, unknown>> = Object.create(null) as Record<string, Record<string, unknown>>;
    function requireNearIntentsClient(propName: string, relPath: string): Record<string, unknown> {
      if (_intentsClientCache[relPath] && _intentsClientCache[relPath][propName] !== undefined) return _intentsClientCache[relPath];
      const mod = INTENTS_CLIENT_MODULES[relPath] || null;
      if (mod && mod[propName] !== undefined) return (_intentsClientCache[relPath] = mod);
      throw new Error(`NearIntents client unavailable (${relPath} -> ${propName}); run npm run build`);
    }

    function getCryptoEngine(): Record<string, unknown> | null {
      if (typeof getCrypto === 'function') return (getCrypto() || null) as Record<string, unknown> | null;
      const infra = getInfra();
      return ((infra && infra.crypto) || null) as Record<string, unknown> | null;
    }
    function getTokenRegistry(): Record<string, unknown> | null {
      return typeof getTokens === 'function' ? ((getTokens() || null) as Record<string, unknown> | null) : null;
    }
    function getContractsEngine(): Record<string, unknown> | null {
      return typeof getContracts === 'function' ? ((getContracts() || null) as Record<string, unknown> | null) : null;
    }
    function getContractsHelper(): Record<string, unknown> | null { return getContractsEngine(); }

    function getLang(): string {
      if (typeof getLangPort === 'function') {
        const v = getLangPort();
        if (v) return String(v).toLowerCase().startsWith('zh') ? 'zh' : 'en';
      }
      const st: Record<string, unknown> | null = typeof getState === 'function' ? getState() : null;
      const globalState = (globalThis as unknown as { state?: { currentLang?: unknown } }).state;
      const lang = (st && (st.lang || st.currentLang))
        || (typeof globalThis !== 'undefined' && globalState && globalState.currentLang)
        || 'en';
      return String(lang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }
    function t(zh: string, en: string): string { return getLang() === 'zh' ? zh : en; }
    function createNearAbortError(): Error {
      const e = new Error(t('请求已取消', 'Request aborted'));
      e.name = 'AbortError';
      return e;
    }
    function translateInfraRequestError(err: unknown, infra: Record<string, unknown> | null): unknown {
      if (err && infra) {
        const code = (err as { code?: unknown }).code;
        if (code === infra.ERR_TIMEOUT) { const e = new Error(t('网络请求超时', 'Request timeout')); e.name = 'AbortError'; return e; }
        if (code === infra.ERR_ABORTED) return createNearAbortError();
      }
      return err;
    }

    function utf8ToBase64(str: unknown): unknown { return (requireNearIntentsClient('utf8ToBase64', './domain/swap/intents-constants.mjs').utf8ToBase64 as HostFn)(str); }
    function getNetworkLabels(): unknown { return requireNearIntentsClient('INTENTS_NETWORK_LABELS', './domain/swap/intents-constants.mjs').INTENTS_NETWORK_LABELS; }

    let _amountsDomainCache: Record<string, HostFn> | null | undefined;
    function getAmountsDomain(): Record<string, HostFn> | null {
      if (_amountsDomainCache !== undefined) return _amountsDomainCache;
      const hasAll = (m: Record<string, unknown>) => m && typeof m.toBaseUnits === 'function' && typeof m.fromBaseUnits === 'function' && typeof m.normalizeDecimalInput === 'function';
      const mod = intentsAmountsModule as unknown as Record<string, HostFn>;
      if (hasAll(mod)) return (_amountsDomainCache = mod);
      return null;
    }
    function requireAmountsDomain(): Record<string, HostFn> {
      const domain = getAmountsDomain();
      if (!domain) throw new Error('Amount converter unavailable (src/domain/swap/amounts.mjs missing); run npm run build');
      return domain;
    }
    function requireDecimalsDomain(): Record<string, HostFn> {
      const domain = getAmountsDomain();
      if (domain && typeof domain.resolveAssetDecimals === 'function') return domain;
      const mod = intentsAmountsModule as unknown as Record<string, unknown>;
      if (mod && typeof mod.resolveAssetDecimals === 'function') return mod as unknown as Record<string, HostFn>;
      throw new Error('Asset decimals resolver unavailable (src/domain/swap/amounts.mjs missing); run npm run build');
    }
    function normalizeDecimalInput(value: unknown) { return requireAmountsDomain().normalizeDecimalInput(value); }
    function toBaseUnits(amountInput: unknown, decimals: unknown) { return requireAmountsDomain().toBaseUnits(amountInput, decimals); }
    function fromBaseUnits(baseStr: unknown, decimals: unknown) { return requireAmountsDomain().fromBaseUnits(baseStr, decimals); }

    async function fetchJsonWithTimeout(url: unknown, options: unknown = {}, timeoutMs: unknown = DEFAULT_TIMEOUT_MS) {
      const infra = getInfra() as Record<string, HostFn> | null;
      if (!infra) throw new Error('fetch API unavailable');
      try { return await (infra.requestJson as HostFn)(url, options, timeoutMs); }
      catch (err) { throw translateInfraRequestError(err, infra as unknown as Record<string, unknown>); }
    }

    function resolveTokenDecimals(assetId: unknown, blockchainHint: string = '') {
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

    function isUnknownNearAccountError(rpcError: unknown) {
      const infra = getInfra();
      return (requireNearIntentsClient('isUnknownNearAccountError', './domain/swap/intents-tokens-utils.ts').isUnknownNearAccountError as HostFn)(rpcError, infra);
    }

    let _nearRpcClient: Record<string, HostFn> | null = null;
    async function nearRpcQueryWithFallback(payloadObj: unknown, timeoutMs: unknown = 4500, signal: unknown = null) {
      if (!_nearRpcClient) {
        _nearRpcClient = (requireNearIntentsClient('createNearRpcClient', './domain/swap/intents-tokens-utils.ts').createNearRpcClient as HostFn)({
          endpoints: NEAR_RPC_ENDPOINTS,
          cooldownStore: _rpc429Until,
          getInfra,
          fetchJson: (url: unknown, opts: unknown, ms: unknown) => fetchJsonWithTimeout(url, opts, ms),
          makeAbortError: createNearAbortError
        }) as Record<string, HostFn>;
      }
      try {
        return await (_nearRpcClient!.queryWithFallback as HostFn)(payloadObj, timeoutMs, signal);
      } catch (err) {
        throw translateInfraRequestError(err, getInfra());
      }
    }

    async function fetchNearNativeBalance(nearAccountId: unknown) {
      return (requireNearIntentsClient('fetchNearNativeBalanceClient', './domain/swap/intents-tokens-utils.ts').fetchNearNativeBalanceClient as HostFn)({
        nearAccountId,
        nearRpcQuery: nearRpcQueryWithFallback,
        isUnknownNearAccount: isUnknownNearAccountError,
        fromBaseUnits
      });
    }

    let _priceServiceCache: Record<string, HostFn> | null = null;
    let _priceInfraWarned = false;
    function warnPriceInfraFallback() {
      if (_priceInfraWarned) return;
      _priceInfraWarned = true;
      console.warn('[prices] Infra price service unavailable; returning no prices (UI shows --)');
    }
    function getPriceService(): Record<string, HostFn> | null {
      if (_priceServiceCache) return _priceServiceCache;
      const infra = getInfra() as Record<string, HostFn> | null;
      if (!infra || typeof infra.createPriceService !== 'function') return null;
      _priceServiceCache = (infra.createPriceService as HostFn)({
        requestJson: (url: unknown, options: unknown, timeoutMs: unknown) => fetchJsonWithTimeout(url, options, timeoutMs),
        getRegistry: () => getTokenRegistry(),
        normalizeDefuseToken: (item: unknown) => normalizeDefuseToken(item),
        fetchNearFtMetadataIcons: (tokens: unknown, sanitize: unknown) => fetchNearFtMetadataIcons(tokens, sanitize),
        fromBaseUnits: (raw: unknown, decimals: unknown) => fromBaseUnits(raw, decimals),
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
      }) as Record<string, HostFn> | null;
      return _priceServiceCache;
    }
    function seedLivePricesCache(cachedData: unknown, maybeTs: unknown = null) {
      const service = getPriceService();
      if (!service) { warnPriceInfraFallback(); return; }
      (service.seedCache as HostFn)(cachedData, maybeTs);
      const catalog = (service.getCatalog as HostFn)();
      if (Array.isArray(catalog)) _cachedDefuseTokens = catalog;
    }
    async function fetchLiveDefuseTokenPrices(opts: Record<string, unknown> = {}) {
      const service = getPriceService();
      if (!service) { warnPriceInfraFallback(); return null; }
      const list = await (service.fetchLiveTokenPrices as HostFn)(opts);
      if (Array.isArray(list) && list.length > 0) _cachedDefuseTokens = list;
      return list;
    }
  return { root, getInfra, getChainsShared, requireLegacyModule, NEXUS_ENDPOINTS, NEAR_RPC_URL, NEAR_RPC_ENDPOINTS, FASTNEAR_RPC_URL, FASTNEAR_API_URL, ONECLICK_API_URL, SOLVER_RELAY_URL, INTENTS_CONTRACT_ID, DEFAULT_REFERRAL_ACCOUNT, APP_FEE_CONFIG, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS, NEAR_USDC_ASSET_ID, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX, ARC_USDC_CONTRACT, _nearSharedCache, _nearSharedWarned, getSharedImplementation, lazilyDelegatedTable, getCachedDefuseTokens, _rpc429Until, _quoteCache, _quoteInFlight, _cachedDefuseTokens, _intentsClientCache, requireNearIntentsClient, getCryptoEngine, getTokenRegistry, getContractsEngine, getContractsHelper, getLang, t, createNearAbortError, translateInfraRequestError, utf8ToBase64, getNetworkLabels, getAmountsDomain, requireAmountsDomain, requireDecimalsDomain, normalizeDecimalInput, toBaseUnits, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals, isUnknownNearAccountError, _nearRpcClient, nearRpcQueryWithFallback, fetchNearNativeBalance, _priceServiceCache, _priceInfraWarned, warnPriceInfraFallback, getPriceService, seedLivePricesCache, fetchLiveDefuseTokenPrices };
}
