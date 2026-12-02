// GENERATED FILE: bundled by scripts/build-infra.js from src/infra/*.mjs. Edit the sources, then run npm run build.
var NearCAInfra = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined") return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/infra/index.mjs
  var index_exports = {};
  __export(index_exports, {
    ACTIVE_SWAP_ORDER_KEY_PREFIX: () => ACTIVE_SWAP_ORDER_KEY_PREFIX,
    ARC_BRIDGE_EVM_CHAINS: () => ARC_BRIDGE_EVM_CHAINS,
    ARC_KYBER_PRICE_TTL_MS: () => ARC_KYBER_PRICE_TTL_MS,
    ARC_USDC_CONTRACT: () => ARC_USDC_CONTRACT,
    AUX_SOFT_CAP_MS: () => AUX_SOFT_CAP_MS,
    AUX_SOURCE_COOLDOWN_MS: () => AUX_SOURCE_COOLDOWN_MS,
    BALANCE_FANOUT_CONCURRENCY: () => BALANCE_FANOUT_CONCURRENCY,
    BASE_USDC_1CLICK_ID: () => BASE_USDC_1CLICK_ID,
    BASE_USDC_EVM: () => BASE_USDC_EVM,
    BRIDGE_ASSETS: () => BRIDGE_ASSETS,
    BRIDGE_PROVIDERS: () => BRIDGE_PROVIDERS,
    CANONICAL_PRICE_SYMBOLS: () => CANONICAL_PRICE_SYMBOLS,
    CHAIN_ALIAS_MAP: () => CHAIN_ALIAS_MAP,
    CHAIN_META: () => CHAIN_META,
    DEAD_ONECLICK_SYMBOL_REGEX: () => DEAD_ONECLICK_SYMBOL_REGEX,
    DEFAULT_NEAR_NEP141_CONTRACTS: () => DEFAULT_NEAR_NEP141_CONTRACTS,
    DEFAULT_SCRIPT_TIMEOUT_MS: () => DEFAULT_SCRIPT_TIMEOUT_MS,
    DEX_CHAIN_TOKENS: () => DEX_CHAIN_TOKENS,
    DYNAMIC_ICON_BY_CONTRACT: () => DYNAMIC_ICON_BY_CONTRACT,
    DYNAMIC_ICON_BY_SYMBOL: () => DYNAMIC_ICON_BY_SYMBOL,
    DYNAMIC_ICON_STORAGE_KEY: () => DYNAMIC_ICON_STORAGE_KEY,
    ERR_ABORTED: () => ERR_ABORTED,
    ERR_NO_FETCH: () => ERR_NO_FETCH,
    ERR_TIMEOUT: () => ERR_TIMEOUT,
    EVM_NATIVE_SENTINEL_LOWER: () => EVM_NATIVE_SENTINEL_LOWER,
    KYBER_CHAIN_MAP: () => KYBER_CHAIN_MAP,
    LEGACY_WALLETS_STORAGE_KEY: () => LEGACY_WALLETS_STORAGE_KEY,
    LEGACY_WALLETS_STORAGE_KEY_V4: () => LEGACY_WALLETS_STORAGE_KEY_V4,
    LIFI_API_URL: () => LIFI_API_URL,
    LIVE_TOKENS_LOGO_MAX_CHARS: () => LIVE_TOKENS_LOGO_MAX_CHARS,
    LIVE_TOKENS_MAX_TOKENS: () => LIVE_TOKENS_MAX_TOKENS,
    LIVE_TOKENS_TTL_MS: () => LIVE_TOKENS_TTL_MS,
    LOCAL_TOKEN_ICON_MAP: () => LOCAL_TOKEN_ICON_MAP,
    LegacyMigrationError: () => LegacyMigrationError,
    MIN_SCRIPT_TIMEOUT_MS: () => MIN_SCRIPT_TIMEOUT_MS,
    NEAR_ASSET_DECIMALS: () => NEAR_ASSET_DECIMALS,
    NEAR_FT_ICON_CACHE_TTL_MS: () => NEAR_FT_ICON_CACHE_TTL_MS,
    NEAR_FT_ICON_DEAD_HOST_RE: () => NEAR_FT_ICON_DEAD_HOST_RE,
    NEAR_FT_ICON_PLACEHOLDER_PREFIX: () => NEAR_FT_ICON_PLACEHOLDER_PREFIX,
    NEAR_FT_ICON_SKIP_CONTRACTS: () => NEAR_FT_ICON_SKIP_CONTRACTS,
    NativeVaultUnavailableError: () => NativeVaultUnavailableError,
    ONECLICK_DEFAULT_TIMEOUT_MS: () => ONECLICK_DEFAULT_TIMEOUT_MS,
    ONECLICK_DRY_TIMEOUT_MS: () => ONECLICK_DRY_TIMEOUT_MS,
    ONECLICK_ENDPOINT_COOLDOWN_MS: () => ONECLICK_ENDPOINT_COOLDOWN_MS,
    ONECLICK_ERROR: () => ONECLICK_ERROR,
    ONECLICK_QUOTE_CACHE_MAX: () => ONECLICK_QUOTE_CACHE_MAX,
    ONECLICK_QUOTE_CACHE_TTL_MS: () => ONECLICK_QUOTE_CACHE_TTL_MS,
    ONECLICK_RETRY_DELAY_MS: () => ONECLICK_RETRY_DELAY_MS,
    ONECLICK_TERMINAL_STATUSES: () => ONECLICK_TERMINAL_STATUSES,
    PERP_FALLBACK_FRESH_MS: () => PERP_FALLBACK_FRESH_MS,
    PERP_FUNDING_TICK_MS: () => PERP_FUNDING_TICK_MS,
    PERP_HL_WS_URL: () => PERP_HL_WS_URL,
    PERP_MARKET_TTL_MS: () => PERP_MARKET_TTL_MS,
    PERP_ORDERBOOK_FALLBACK_MS: () => PERP_ORDERBOOK_FALLBACK_MS,
    PERP_POLL_MS: () => PERP_POLL_MS,
    PERP_WS_OPEN: () => PERP_WS_OPEN,
    PERP_WS_PING_INTERVAL_MS: () => PERP_WS_PING_INTERVAL_MS,
    PERP_WS_RECONNECT_BASE_MS: () => PERP_WS_RECONNECT_BASE_MS,
    PERP_WS_RECONNECT_MAX_EXP: () => PERP_WS_RECONNECT_MAX_EXP,
    PERP_WS_RECONNECT_MAX_MS: () => PERP_WS_RECONNECT_MAX_MS,
    POOL_ICON_ETH: () => POOL_ICON_ETH,
    POOL_ICON_INF: () => POOL_ICON_INF,
    POOL_ICON_JUP: () => POOL_ICON_JUP,
    POOL_ICON_KHYPE: () => POOL_ICON_KHYPE,
    POOL_ICON_LINEAR: () => POOL_ICON_LINEAR,
    POOL_ICON_MSOL: () => POOL_ICON_MSOL,
    POOL_ICON_NEAR: () => POOL_ICON_NEAR,
    POOL_ICON_NEARX: () => POOL_ICON_NEARX,
    POOL_ICON_ORHEA: () => POOL_ICON_ORHEA,
    POOL_ICON_RNEAR: () => POOL_ICON_RNEAR,
    POOL_ICON_STETH: () => POOL_ICON_STETH,
    POOL_ICON_STNEAR: () => POOL_ICON_STNEAR,
    POOL_ICON_SUSDE: () => POOL_ICON_SUSDE,
    POOL_ICON_USDC: () => POOL_ICON_USDC,
    POOL_ICON_USDT: () => POOL_ICON_USDT,
    POOL_ICON_XRHEA: () => POOL_ICON_XRHEA,
    PRICE_CACHE_TTL_MS: () => PRICE_CACHE_TTL_MS,
    PUBLIC_WALLETS_STORAGE_KEY: () => PUBLIC_WALLETS_STORAGE_KEY,
    QTC_OFFICIAL_ICON_URL: () => QTC_OFFICIAL_ICON_URL,
    RELAY_API_URL: () => RELAY_API_URL,
    RETRYABLE_HTTP_STATUSES: () => RETRYABLE_HTTP_STATUSES2,
    SCRIPT_GLOBAL_SENTINELS: () => SCRIPT_GLOBAL_SENTINELS,
    SOL_DEXSCREENER_MINTS: () => SOL_DEXSCREENER_MINTS,
    STAKING_METRICS_TTL_MS: () => STAKING_METRICS_TTL_MS,
    STAKING_POOLS: () => STAKING_POOLS,
    STAKING_POOL_ALIASES: () => STAKING_POOL_ALIASES,
    STALE_LOGO_MARKERS: () => STALE_LOGO_MARKERS,
    STORAGE_KEYS: () => STORAGE_KEYS,
    SWAP_ORDER_TTL_MS: () => SWAP_ORDER_TTL_MS,
    TOKEN_ICON_MAP: () => TOKEN_ICON_MAP,
    TRUSTWALLET_CHAIN_SLUGS: () => TRUSTWALLET_CHAIN_SLUGS,
    UNIFIED_CORE_TOKENS: () => UNIFIED_CORE_TOKENS,
    VAULT_ALG: () => VAULT_ALG,
    VAULT_ENVELOPE_VERSION: () => VAULT_ENVELOPE_VERSION,
    VAULT_IV_BYTES: () => VAULT_IV_BYTES,
    VAULT_KEY_BYTES: () => VAULT_KEY_BYTES,
    VAULT_META_KEY: () => VAULT_META_KEY,
    VAULT_MIGRATION_MARKER_KEY: () => VAULT_MIGRATION_MARKER_KEY,
    VAULT_STORAGE_KEY: () => VAULT_STORAGE_KEY,
    VaultCryptoError: () => VaultCryptoError,
    VaultKeyProviderError: () => VaultKeyProviderError,
    VaultRuntimeError: () => VaultRuntimeError,
    VaultStoreError: () => VaultStoreError,
    WC_SESSION_KEY_PREFIX: () => WC_SESSION_KEY_PREFIX,
    activeSwapOrderKey: () => activeSwapOrderKey,
    applyCatalogPrices: () => applyCatalogPrices,
    applyStakingMetricsToPools: () => applyStakingMetricsToPools,
    buildCatalogIndex: () => buildCatalogIndex,
    buildDepositSubmitPayload: () => buildDepositSubmitPayload,
    buildFastNearPublicKeyUrl: () => buildFastNearPublicKeyUrl,
    buildLifiQuoteRequest: () => buildLifiQuoteRequest,
    buildLiveTokensPayload: () => buildLiveTokensPayload,
    buildPerpCandleResubscribeMessages: () => buildPerpCandleResubscribeMessages,
    buildPerpSubscriptionMessages: () => buildPerpSubscriptionMessages,
    buildQuoteRequestBody: () => buildQuoteRequestBody,
    buildRelayQuoteRequest: () => buildRelayQuoteRequest,
    buildStakingMetricsPayload: () => buildStakingMetricsPayload,
    buildStatusUrl: () => buildStatusUrl,
    buildSwapPairPayload: () => buildSwapPairPayload,
    classifyNearRpcResponse: () => classifyNearRpcResponse,
    classifyQuoteError: () => classifyQuoteError,
    clearPbkdf2Cache: () => clearPbkdf2Cache,
    clearSavedSwapOrderRecord: () => clearSavedSwapOrderRecord,
    collectCatalogTokens: () => collectCatalogTokens,
    computePerpReconnectDelay: () => computePerpReconnectDelay,
    createArcKyberPriceSource: () => createArcKyberPriceSource,
    createBalanceFanout: () => createBalanceFanout,
    createBalanceTimeoutError: () => createBalanceTimeoutError,
    createDappAccountDiscovery: () => createDappAccountDiscovery,
    createDappOriginStore: () => createDappOriginStore,
    createInFlightDeduper: () => createInFlightDeduper,
    createIndexedDbKeyProvider: () => createIndexedDbKeyProvider,
    createJsonRpcCaller: () => createJsonRpcCaller,
    createLazyScriptLoader: () => createLazyScriptLoader,
    createLegacyWalletMigration: () => createLegacyWalletMigration,
    createLocalStorageAdapter: () => createLocalStorageAdapter,
    createLocalStore: () => createLocalStore,
    createMemoryKeyProvider: () => createMemoryKeyProvider,
    createMemoryStorage: () => createMemoryStorage,
    createMemoryStore: () => createMemoryStore,
    createNativeCipher: () => createNativeCipher,
    createNativeDappBridge: () => createNativeDappBridge,
    createOneClickService: () => createOneClickService,
    createPerpLiveSession: () => createPerpLiveSession,
    createPerpRefreshRunner: () => createPerpRefreshRunner,
    createPerpWsFeed: () => createPerpWsFeed,
    createPriceService: () => createPriceService,
    createRpcPool: () => createRpcPool,
    createSheetRegistry: () => createSheetRegistry,
    createSingleFlight: () => createSingleFlight,
    createVaultKeyBytes: () => createVaultKeyBytes,
    createVaultRuntime: () => createVaultRuntime,
    createVaultStore: () => createVaultStore,
    createWcClientLifecycle: () => createWcClientLifecycle,
    createWcModuleBridge: () => createWcModuleBridge,
    createWcSessionWalletStore: () => createWcSessionWalletStore,
    createWebCipher: () => createWebCipher,
    crypto: () => crypto,
    decideOrderPoll: () => decideOrderPoll,
    decryptJson: () => decryptJson,
    encryptJson: () => encryptJson,
    escapeHtml: () => escapeHtml,
    fatal: () => fatal,
    fetchJsonWithTimeout: () => fetchJsonWithTimeout,
    findStakingPool: () => findStakingPool,
    findTokenByAssetId: () => findTokenByAssetId,
    formatMinAmountHuman: () => formatMinAmountHuman,
    generateVaultKey: () => generateVaultKey,
    getAllCoreTokens: () => getAllCoreTokens,
    getChainMeta: () => getChainMeta,
    getDexTokensForChain: () => getDexTokensForChain,
    getFallbackTokenIconSvg: () => getFallbackTokenIconSvg,
    getLocalFallbackIconUrl: () => getLocalFallbackIconUrl,
    getNativeVaultPlugin: () => getNativeVaultPlugin,
    getPearlIconSvg: () => getPearlIconSvg,
    getSupportedChains: () => getSupportedChains,
    hasScriptGlobalSentinel: () => hasScriptGlobalSentinel,
    hasWalletConnectSessions: () => hasWalletConnectSessions,
    hydrateRegistryPrices: () => hydrateRegistryPrices,
    importVaultKey: () => importVaultKey,
    isAuxSourceCooling: () => isAuxSourceCooling,
    isDeterministicNearRpcError: () => isDeterministicNearRpcError,
    isExcludedAutoNearContract: () => isExcludedAutoNearContract,
    isPlainObject: () => isPlainObject,
    isPriceCacheFresh: () => isPriceCacheFresh,
    isRejectedNearFtIcon: () => isRejectedNearFtIcon,
    isStaleLocalSvgLogo: () => isStaleLocalSvgLogo,
    isSwapOrderExpired: () => isSwapOrderExpired,
    isTerminalOrderStatus: () => isTerminalOrderStatus,
    isUnknownNearAccountError: () => isUnknownNearAccountError,
    isValidBridgeEvmAddress: () => isValidBridgeEvmAddress,
    isVaultEnvelope: () => isVaultEnvelope,
    listBridgeProviders: () => listBridgeProviders,
    listStakingPoolIds: () => listStakingPoolIds,
    loadActiveSwapOrderRecord: () => loadActiveSwapOrderRecord,
    loadWcQrModule: () => loadWcQrModule,
    loadWcSdk: () => loadWcSdk,
    makeChainBadgeSvg: () => makeChainBadgeSvg,
    makeLocalIcon: () => makeLocalIcon,
    mapWithConcurrency: () => mapWithConcurrency,
    markAuxSourceCool: () => markAuxSourceCool,
    mergeArcDexPrices: () => mergeArcDexPrices,
    mergeNearFtIconResults: () => mergeNearFtIconResults,
    normalizeBridgeAddresses: () => normalizeBridgeAddresses,
    normalizeNep141ContractsInput: () => normalizeNep141ContractsInput,
    normalizeOrderStatus: () => normalizeOrderStatus,
    normalizePerpBaseSymbol: () => normalizePerpBaseSymbol,
    normalizeQuoteParams: () => normalizeQuoteParams,
    normalizeTokenRecord: () => normalizeTokenRecord,
    parseCoinGeckoMarkets: () => parseCoinGeckoMarkets,
    parseHyperliquidMidPrice: () => parseHyperliquidMidPrice,
    parseJson: () => parseJson,
    parseKyberCatalog: () => parseKyberCatalog,
    parseLifiArcCatalog: () => parseLifiArcCatalog,
    parseLifiQuoteResponse: () => parseLifiQuoteResponse,
    parsePrlscanPrice: () => parsePrlscanPrice,
    parseRefIconCatalog: () => parseRefIconCatalog,
    parseRefPriceCatalog: () => parseRefPriceCatalog,
    parseRelayQuoteResponse: () => parseRelayQuoteResponse,
    parseWalletPayload: () => parseWalletPayload,
    parseXStockCatalog: () => parseXStockCatalog,
    pickBestPairPrices: () => pickBestPairPrices,
    planNearFtIconLookups: () => planNearFtIconLookups,
    planNearWrapRetry: () => planNearWrapRetry,
    planSheetOpen: () => planSheetOpen,
    priceLookupSymbol: () => priceLookupSymbol,
    pruneLegacyContactsBlob: () => pruneLegacyContactsBlob,
    pruneLegacyWalletBlob: () => pruneLegacyWalletBlob,
    raceWithGraceWindow: () => raceWithGraceWindow,
    readContactsSnapshot: () => readContactsSnapshot,
    readFavoriteTokenIds: () => readFavoriteTokenIds,
    readJson: () => readJson,
    readLiveTokensCache: () => readLiveTokensCache,
    readStakingMetricsCache: () => readStakingMetricsCache,
    readSwapPair: () => readSwapPair,
    readWalletSnapshot: () => readWalletSnapshot,
    readWcSdk: () => readWcSdk,
    rebuildTokenIndexes: () => rebuildTokenIndexes,
    registerDynamicTokenIcons: () => registerDynamicTokenIcons,
    renderTokenIconWithBadge: () => renderTokenIconWithBadge,
    requestJson: () => requestJson,
    requestedWalletIdOf: () => requestedWalletIdOf,
    resolveDappStorage: () => resolveDappStorage,
    resolveLocalBundledLogo: () => resolveLocalBundledLogo,
    resolveScriptTimeoutMs: () => resolveScriptTimeoutMs,
    resolveTokenIcon: () => resolveTokenIcon,
    resolveTokenLogo: () => resolveTokenLogo,
    resolveWcMetadata: () => resolveWcMetadata,
    retry: () => retry,
    safeGet: () => safeGet,
    safeRemove: () => safeRemove,
    safeSet: () => safeSet,
    sanitizeHttpImageUrl: () => sanitizeHttpImageUrl,
    sanitizeImageUrl: () => sanitizeImageUrl,
    saveActiveSwapOrderRecord: () => saveActiveSwapOrderRecord,
    scriptSrcBase: () => scriptSrcBase,
    selectCatalogBase: () => selectCatalogBase,
    selectWalletRaw: () => selectWalletRaw,
    setLiveDefuseTokens: () => setLiveDefuseTokens,
    settleFetch: () => settleFetch,
    settleWithSoftCap: () => settleWithSoftCap,
    shouldCooldownHttpError: () => shouldCooldownHttpError,
    shouldLockSheetScroll: () => shouldLockSheetScroll,
    shouldSkipCatalogItem: () => shouldSkipCatalogItem,
    splitPublicWalletState: () => splitPublicWalletState,
    success: () => success,
    syncPricesToStaticCatalogs: () => syncPricesToStaticCatalogs,
    toStore: () => toStore,
    walletRecordsOf: () => walletRecordsOf,
    wcWithTimeout: () => wcWithTimeout,
    writeContactsPayload: () => writeContactsPayload,
    writeFavoriteTokenIds: () => writeFavoriteTokenIds,
    writeJson: () => writeJson,
    writeLiveTokensCache: () => writeLiveTokensCache,
    writePlaintextWalletPayload: () => writePlaintextWalletPayload,
    writeStakingMetricsCache: () => writeStakingMetricsCache,
    writeSwapPair: () => writeSwapPair,
    writeVaultWalletSplit: () => writeVaultWalletSplit
  });

  // src/infra/cache.mjs
  function createInFlightDeduper({
    makeAbortError = () => {
      const err = new Error("Request aborted");
      err.name = "AbortError";
      return err;
    },
    createAbortController = () => typeof AbortController !== "undefined" ? new AbortController() : null
  } = {}) {
    const inflight = /* @__PURE__ */ new Map();
    function run(key, factory, { signal = null } = {}) {
      if (typeof factory !== "function") throw new Error("INFLIGHT_FACTORY_REQUIRED");
      if (signal && signal.aborted) return Promise.reject(makeAbortError());
      let entry = inflight.get(key);
      if (!entry) {
        const ctrl = createAbortController();
        let source;
        try {
          source = Promise.resolve(factory(ctrl ? ctrl.signal : null));
        } catch (err) {
          source = Promise.reject(err);
        }
        const promise = source.finally(() => {
          if (inflight.get(key) === entry) inflight.delete(key);
        });
        entry = { promise, ctrl, waiters: 0 };
        inflight.set(key, entry);
      }
      entry.waiters += 1;
      if (!signal) {
        return entry.promise.finally(() => {
          entry.waiters = Math.max(0, entry.waiters - 1);
        });
      }
      return new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          try {
            signal.removeEventListener("abort", onAbort);
          } catch (_) {
          }
        };
        const finish = () => {
          entry.waiters = Math.max(0, entry.waiters - 1);
          cleanup();
        };
        function onAbort() {
          if (settled) return;
          settled = true;
          finish();
          if (entry.waiters === 0 && entry.ctrl && !entry.ctrl.signal.aborted) {
            try {
              entry.ctrl.abort();
            } catch (_) {
            }
          }
          reject(makeAbortError());
        }
        signal.addEventListener("abort", onAbort, { once: true });
        entry.promise.then(
          (value) => {
            if (settled) return;
            settled = true;
            finish();
            resolve(value);
          },
          (err) => {
            if (settled) return;
            settled = true;
            finish();
            reject(err);
          }
        );
      });
    }
    return {
      run,
      size: () => inflight.size,
      clear: () => inflight.clear()
    };
  }

  // src/infra/http.mjs
  var ERR_ABORTED = "ABORTED";
  var ERR_TIMEOUT = "TIMEOUT";
  var ERR_NO_FETCH = "NO_FETCH";
  function makeError(code, message) {
    const err = new Error(message);
    err.name = code === ERR_NO_FETCH ? "Error" : "AbortError";
    err.code = code;
    return err;
  }
  function isAbortLike(err) {
    return !!err && (err.name === "AbortError" || String(err.message || "").includes("abort"));
  }
  async function requestJson(url, options = {}, timeoutMs = 1e4, deps = {}) {
    const fetchFn = deps.fetch || (typeof globalThis !== "undefined" ? globalThis.fetch : null);
    if (!fetchFn) throw makeError(ERR_NO_FETCH, "fetch API unavailable");
    const extSignal = options && options.signal ? options.signal : null;
    if (extSignal && extSignal.aborted) throw makeError(ERR_ABORTED, "Request aborted");
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    let onExtAbort = null;
    if (extSignal) {
      onExtAbort = () => controller.abort();
      extSignal.addEventListener("abort", onExtAbort, { once: true });
    }
    try {
      const { signal: _ignored, headers, ...rest } = options || {};
      const res = await fetchFn(url, {
        ...rest,
        signal: controller.signal,
        headers: { Accept: "application/json", ...headers || {} }
      });
      const rawText = typeof res.text === "function" ? await res.text() : "";
      let data = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch (_) {
          data = null;
        }
      } else if (typeof res.json === "function") {
        data = await res.json().catch(() => null);
      }
      return {
        ok: !!res.ok,
        status: res.status || 0,
        statusText: res.statusText || "",
        data,
        rawText
      };
    } catch (err) {
      if (isAbortLike(err)) {
        throw makeError(timedOut ? ERR_TIMEOUT : ERR_ABORTED, timedOut ? "Request timeout" : "Request aborted");
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (extSignal && onExtAbort) {
        try {
          extSignal.removeEventListener("abort", onExtAbort);
        } catch (_) {
        }
      }
    }
  }

  // src/infra/near-rpc-errors.mjs
  var RETRYABLE_HTTP_STATUSES = Object.freeze([401, 403, 408, 410, 429]);
  function isUnknownNearAccountError(rpcError) {
    if (!rpcError) return false;
    const causeName = rpcError.cause && rpcError.cause.name ? String(rpcError.cause.name) : "";
    if (causeName === "UNKNOWN_ACCOUNT") return true;
    let serialized = "";
    try {
      serialized = JSON.stringify(rpcError);
    } catch (_) {
      serialized = String(rpcError);
    }
    return serialized.includes("UNKNOWN_ACCOUNT") || serialized.includes("does not exist while viewing");
  }
  function isDeterministicNearRpcError(rpcError) {
    if (!rpcError) return false;
    if (isUnknownNearAccountError(rpcError)) return true;
    let serialized = "";
    try {
      serialized = JSON.stringify(rpcError);
    } catch (_) {
      serialized = String(rpcError);
    }
    return /MethodNotFound|ExecutionError|ContractExecutionError|AccountDoesNotExist|HostError/i.test(serialized);
  }
  function classifyNearRpcResponse(resp) {
    if (resp && (RETRYABLE_HTTP_STATUSES.includes(resp.status) || resp.status >= 500)) {
      return { action: "retry", cooldownMs: 9e4, reason: "http_retryable" };
    }
    if (!resp || !resp.ok || !resp.data) {
      return { action: "retry", cooldownMs: resp && !resp.ok ? 3e4 : 0, reason: "transport_or_empty" };
    }
    if (resp.data.error) {
      if (isDeterministicNearRpcError(resp.data.error)) {
        return { action: "success", cooldownMs: 0, reason: "deterministic_error" };
      }
      return { action: "retry", cooldownMs: 3e4, reason: "rpc_error_retryable" };
    }
    return { action: "success", cooldownMs: 0, reason: "ok" };
  }

  // src/infra/rpc-pool.mjs
  var success = (value) => ({ type: "success", value });
  var retry = (cooldownMs, error) => ({ type: "retry", cooldownMs, error });
  var fatal = (error) => ({ type: "fatal", error });
  var RETRYABLE_HTTP_STATUSES2 = Object.freeze([401, 403, 408, 410, 429]);
  function shouldCooldownHttpError(err) {
    if (!err) return true;
    if (err.name === "AbortError") return true;
    const status = Number(err.status || 0);
    if (!status) return true;
    return RETRYABLE_HTTP_STATUSES2.includes(status) || status >= 500;
  }
  function abortError() {
    const err = new Error("Request aborted");
    err.name = "AbortError";
    err.code = "ABORTED";
    return err;
  }
  function createRpcPool({
    endpoints,
    defaultCooldownMs = 9e4,
    now = () => Date.now(),
    shouldCooldown = () => true,
    cooldownStore = null
  }) {
    const readList = typeof endpoints === "function" ? endpoints : () => endpoints;
    const initial = readList();
    if (!Array.isArray(initial) || initial.length === 0) {
      throw new Error("createRpcPool: endpoints must be a non-empty array");
    }
    const coolUntil = cooldownStore && typeof cooldownStore === "object" ? cooldownStore : {};
    function getEndpoints() {
      const cur = readList();
      return Array.isArray(cur) ? cur.slice() : [];
    }
    const isCooling = (url) => (coolUntil[url] || 0) > now();
    function allCooling() {
      const list = getEndpoints();
      return list.length > 0 && list.every((u) => isCooling(u));
    }
    function order() {
      const list = getEndpoints();
      const active = list.filter((u) => !isCooling(u));
      return active.length > 0 ? active : list;
    }
    function cooldown(url, ms = defaultCooldownMs) {
      coolUntil[url] = now() + (Number.isFinite(ms) ? ms : defaultCooldownMs);
    }
    async function runSequential(urls, attempt, signal, lastErrorRef) {
      for (const url of urls) {
        if (signal && signal.aborted) throw abortError();
        let outcome;
        try {
          outcome = await attempt(url, signal || void 0);
        } catch (err) {
          if (signal && signal.aborted) throw abortError();
          if (shouldCooldown(err)) cooldown(url, defaultCooldownMs);
          lastErrorRef.error = err;
          continue;
        }
        if (outcome && outcome.type === "success") return { done: true, value: outcome.value };
        if (outcome && outcome.type === "fatal") {
          throw outcome.error || new Error("Fatal RPC error");
        }
        if (outcome && outcome.type === "retry") {
          cooldown(url, outcome.cooldownMs);
          if (outcome.error) lastErrorRef.error = outcome.error;
          continue;
        }
        throw new Error("RPC attempt must return success(), retry(), or fatal()");
      }
      return { done: false, value: void 0 };
    }
    async function run(attempt, { signal, hedgeDelayMs = 0, preferFirstAlone = null } = {}) {
      let candidates = order();
      if (candidates.length === 0) throw new Error("All RPC endpoints failed");
      const lastErrorRef = { error: null };
      if (typeof preferFirstAlone === "function" && preferFirstAlone(candidates[0])) {
        const firstRes = await runSequential([candidates[0]], attempt, signal, lastErrorRef);
        if (firstRes.done) return firstRes.value;
        candidates = candidates.slice(1);
      }
      if (hedgeDelayMs > 0 && candidates.length >= 2) {
        if (signal && signal.aborted) throw abortError();
        const raceCtrl = new AbortController();
        let onExtAbort = null;
        if (signal) {
          onExtAbort = () => raceCtrl.abort();
          signal.addEventListener("abort", onExtAbort, { once: true });
        }
        let raceSettled = false;
        let hedgeTimer = null;
        const execLeg = async (url) => {
          let outcome;
          try {
            outcome = await attempt(url, raceCtrl.signal);
          } catch (err) {
            if (signal && signal.aborted) throw abortError();
            if (!raceSettled && shouldCooldown(err)) cooldown(url, defaultCooldownMs);
            if (!raceSettled) lastErrorRef.error = err;
            throw err;
          }
          if (outcome && outcome.type === "success") {
            raceSettled = true;
            if (!raceCtrl.signal.aborted) raceCtrl.abort();
            return { kind: "success", value: outcome.value };
          }
          if (outcome && outcome.type === "fatal") {
            raceSettled = true;
            if (!raceCtrl.signal.aborted) raceCtrl.abort();
            return { kind: "fatal", error: outcome.error || new Error("Fatal RPC error") };
          }
          if (outcome && outcome.type === "retry") {
            if (!raceSettled) {
              cooldown(url, outcome.cooldownMs);
              if (outcome.error) lastErrorRef.error = outcome.error;
            }
            throw outcome.error || new Error("RPC retry");
          }
          const progErr = new Error("RPC attempt must return success(), retry(), or fatal()");
          progErr.__programmingError = true;
          throw progErr;
        };
        const p0 = execLeg(candidates[0]);
        let triggerBackup = null;
        const p1 = new Promise((resolve, reject) => {
          let started = false;
          triggerBackup = () => {
            if (started) return;
            started = true;
            if (hedgeTimer) {
              clearTimeout(hedgeTimer);
              hedgeTimer = null;
            }
            if (raceSettled || raceCtrl.signal.aborted) {
              reject(abortError());
              return;
            }
            execLeg(candidates[1]).then(resolve, reject);
          };
          hedgeTimer = setTimeout(triggerBackup, hedgeDelayMs);
          p0.catch(() => triggerBackup());
        });
        p1.catch(() => {
        });
        try {
          const winner = await Promise.any([p0, p1]);
          if (winner.kind === "fatal") throw winner.error;
          return winner.value;
        } catch (err) {
          if (signal && signal.aborted) throw abortError();
          if (err && Array.isArray(err.errors)) {
            const prog = err.errors.find((e) => e && e.__programmingError);
            if (prog) throw prog;
          } else {
            throw err;
          }
        } finally {
          raceSettled = true;
          if (hedgeTimer) {
            clearTimeout(hedgeTimer);
            hedgeTimer = null;
          }
          if (!raceCtrl.signal.aborted) raceCtrl.abort();
          if (triggerBackup) triggerBackup();
          if (signal && onExtAbort) {
            try {
              signal.removeEventListener("abort", onExtAbort);
            } catch (_) {
            }
          }
        }
        candidates = candidates.slice(2);
      }
      const seqRes = await runSequential(candidates, attempt, signal, lastErrorRef);
      if (seqRes.done) return seqRes.value;
      throw lastErrorRef.error || new Error("All RPC endpoints failed");
    }
    return {
      order,
      cooldown,
      isCooling,
      allCooling,
      run,
      get endpoints() {
        return getEndpoints();
      }
    };
  }
  function createJsonRpcCaller({
    endpoints,
    send,
    defaultCooldownMs = 9e4,
    cooldownStore = null,
    classifyError = null,
    hedgeDelayMs = 0,
    preferFirstAlone = null,
    now = () => Date.now(),
    shouldCooldown = shouldCooldownHttpError,
    requestId = 1
  }) {
    if (typeof send !== "function") throw new Error("createJsonRpcCaller: send must be a function");
    const pool = createRpcPool({ endpoints, defaultCooldownMs, now, shouldCooldown, cooldownStore });
    const classify = typeof classifyError === "function" ? classifyError : () => "retry";
    async function call(method, params, timeoutMs, options = {}) {
      const body = JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params });
      const hedge = typeof hedgeDelayMs === "function" ? Number(hedgeDelayMs(method)) || 0 : hedgeDelayMs;
      return pool.run(
        async (url, signal) => {
          const res = await send(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal }, timeoutMs);
          if (res && !res.error && res.result !== void 0) return success(res.result);
          const rpcError = res ? res.error : null;
          const message = rpcError && rpcError.message || JSON.stringify(rpcError || "RPC error");
          const err = new Error(message);
          err.method = method;
          if (rpcError) err.rpcError = rpcError;
          if (classify({ error: rpcError, message, method }) === "fatal") return fatal(err);
          return retry(defaultCooldownMs, err);
        },
        { signal: options.signal, hedgeDelayMs: hedge, preferFirstAlone }
      );
    }
    return { pool, call };
  }
  async function mapWithConcurrency(items, limit, worker) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return [];
    const width = Math.max(1, Math.min(Math.floor(Number(limit) || 1), list.length));
    const results = new Array(list.length);
    let cursor = 0;
    const runners = Array.from({ length: width }, async () => {
      for (; ; ) {
        const index = cursor;
        cursor += 1;
        if (index >= list.length) return;
        results[index] = await worker(list[index], index);
      }
    });
    await Promise.all(runners);
    return results;
  }
  function createSingleFlight({ ttlMs = 0, maxEntries = 100, now = () => Date.now() } = {}) {
    const entries = /* @__PURE__ */ new Map();
    const inflight = /* @__PURE__ */ new Map();
    const ttl = Number(ttlMs) > 0 ? Number(ttlMs) : 0;
    const cap = Number(maxEntries) > 0 ? Math.floor(Number(maxEntries)) : 100;
    const isFresh = (entry, scope) => Boolean(entry) && entry.scope === scope && ttl > 0 && now() - entry.ts < ttl;
    async function run(key, loader, { scope = null } = {}) {
      if (typeof loader !== "function") throw new Error("createSingleFlight: loader must be a function");
      const cacheKey = String(key);
      const hit = entries.get(cacheKey);
      if (isFresh(hit, scope)) return hit.value;
      const active = inflight.get(cacheKey);
      if (active && active.scope === scope) return active.promise;
      const promise = Promise.resolve().then(loader).then((value) => {
        if (ttl > 0) {
          entries.set(cacheKey, { ts: now(), scope, value });
          if (entries.size > cap) entries.delete(entries.keys().next().value);
        }
        return value;
      }).finally(() => {
        const current = inflight.get(cacheKey);
        if (current && current.promise === promise) inflight.delete(cacheKey);
      });
      inflight.set(cacheKey, { scope, promise });
      return promise;
    }
    return {
      run,
      clear() {
        entries.clear();
        inflight.clear();
      },
      get size() {
        return entries.size;
      }
    };
  }
  async function raceWithGraceWindow(promises, isValidFn = (v) => Boolean(v), graceMs = 600, maxWaitMs = 8e3, abortCtrl = null) {
    const list = Array.isArray(promises) ? promises : [];
    if (list.length === 0) return [];
    return new Promise((resolve) => {
      const results = new Array(list.length).fill(null);
      let remaining = list.length;
      let done = false;
      let graceTimer = null;
      let globalTimer = null;
      const finish = () => {
        if (done) return;
        done = true;
        if (graceTimer) clearTimeout(graceTimer);
        if (globalTimer) clearTimeout(globalTimer);
        if (abortCtrl && abortCtrl.signal && !abortCtrl.signal.aborted) {
          try {
            abortCtrl.abort();
          } catch (_) {
          }
        }
        resolve(results);
      };
      if (maxWaitMs > 0) globalTimer = setTimeout(finish, maxWaitMs);
      list.forEach((p, idx) => {
        Promise.resolve(p).then((val) => {
          results[idx] = { status: "fulfilled", value: val };
          if (!done && isValidFn(val) && !graceTimer && remaining > 1) graceTimer = setTimeout(finish, graceMs);
        }).catch((err) => {
          results[idx] = { status: "rejected", reason: err };
        }).finally(() => {
          remaining -= 1;
          if (remaining <= 0) finish();
        });
      });
    });
  }

  // src/infra/balance-fanout.mjs
  var BALANCE_FANOUT_CONCURRENCY = 4;
  function createBalanceTimeoutError(timeoutMs = 0) {
    const err = new Error(`balance fetch timed out after ${Number(timeoutMs) || 0}ms`);
    err.code = "TIMEOUT";
    return err;
  }
  async function settleFetch(promiseLike) {
    try {
      return { ok: true, value: await promiseLike };
    } catch (error) {
      return { ok: false, error };
    }
  }
  function keyOf(target, index) {
    if (!target) return `target:${index}`;
    if (typeof target === "string") return target;
    return String(target.key || target.id || target.chain || `target:${index}`);
  }
  function createBalanceFanout({
    concurrency = BALANCE_FANOUT_CONCURRENCY,
    singleFlightTtlMs = 0,
    maxEntries = 200,
    now = () => Date.now()
  } = {}) {
    const width = Math.max(1, Math.floor(Number(concurrency) || 1));
    const flight = createSingleFlight({ ttlMs: singleFlightTtlMs, maxEntries, now });
    return {
      concurrency: width,
      async run(targets, worker) {
        const list = Array.isArray(targets) ? targets : [];
        if (typeof worker !== "function") throw new TypeError("createBalanceFanout.run: worker must be a function");
        return mapWithConcurrency(
          list,
          width,
          (target, index) => flight.run(keyOf(target, index), () => worker(target, index), {
            scope: target && typeof target === "object" && "scope" in target ? target.scope : null
          })
        );
      },
      runOne(key, loader, options) {
        return flight.run(key, loader, options);
      },
      clear() {
        flight.clear();
      },
      get size() {
        return flight.size;
      }
    };
  }

  // src/infra/prices-catalog.mjs
  var CANONICAL_PRICE_SYMBOLS = /* @__PURE__ */ new Set([
    "NEAR",
    "WNEAR",
    "ETH",
    "WETH",
    "BTC",
    "WBTC",
    "BTCB",
    "CBBTC",
    "CIRBTC",
    "SOL",
    "WSOL",
    "BNB",
    "WBNB",
    "USDC",
    "USDT",
    "USDBC",
    "WUSDC",
    "EURC",
    "DAI",
    "USYC",
    "PRL",
    "HYPE",
    "WHYPE",
    "TRX",
    "XRP",
    "DOGE",
    "SUI",
    "TON",
    "APT",
    "AVAX",
    "POL",
    "ARB",
    "OP"
  ]);
  var KYBER_CHAIN_MAP = { 5042: "arc", 1: "eth", 8453: "base", 42161: "arb", 56: "bsc", 999: "hype" };
  function sanitizeHttpImageUrl(url) {
    const text = String(url === void 0 || url === null ? "" : url).trim();
    return /^https?:\/\/[^\s"'<>]+$/i.test(text) ? text : "";
  }
  function shouldSkipCatalogItem(item, deadSymbolRegex) {
    if (!item || !item.assetId) return true;
    const rawSymbol = String(item.symbol || "").trim();
    if (/DEPRECATED|TESTNEBULA/i.test(`${rawSymbol} ${item.assetId || ""} ${item.name || ""}`)) return true;
    if (deadSymbolRegex && deadSymbolRegex.test(rawSymbol)) return true;
    return false;
  }
  function canonicalSymbolOf(token) {
    return String(token && token.symbol || "").trim().replace(/^\$/, "").toUpperCase();
  }
  function chainContractKey(token, sentinelLower) {
    const chain = String(token && token.blockchain || "").trim().toLowerCase();
    const contract = String(token && token.contractAddress || "").trim().toLowerCase();
    if (!chain || !contract || contract === sentinelLower) return "";
    return `${chain}:${contract}`;
  }
  function buildCatalogIndex(list, { canonicalSymbols = CANONICAL_PRICE_SYMBOLS, sentinelLower = "" } = {}) {
    const byAssetId = /* @__PURE__ */ new Map();
    const byChainContract = /* @__PURE__ */ new Map();
    const byCanonicalSymbol = /* @__PURE__ */ new Map();
    for (const token of Array.isArray(list) ? list : []) {
      if (!token || !token.assetId) continue;
      byAssetId.set(String(token.assetId).toLowerCase(), token);
      const ccKey = chainContractKey(token, sentinelLower);
      if (ccKey && !byChainContract.has(ccKey)) byChainContract.set(ccKey, token);
      const symbol = canonicalSymbolOf(token);
      if (canonicalSymbols.has(symbol) && token.price !== null && token.price > 0 && !byCanonicalSymbol.has(symbol)) {
        byCanonicalSymbol.set(symbol, token);
      }
    }
    return { byAssetId, byChainContract, byCanonicalSymbol };
  }
  function pickBestPairPrices(pairs) {
    const priceByAddress = /* @__PURE__ */ new Map();
    if (!Array.isArray(pairs)) return priceByAddress;
    const bestLiquidity = /* @__PURE__ */ new Map();
    for (const pair of pairs) {
      const address = String(pair && pair.baseToken && pair.baseToken.address || "").trim().toLowerCase();
      const priceUsd = Number(pair && pair.priceUsd);
      const liquidityUsd = Number(pair && pair.liquidity && pair.liquidity.usd || 0);
      if (!address || !Number.isFinite(priceUsd) || priceUsd <= 0) continue;
      if (liquidityUsd >= (bestLiquidity.get(address) ?? -1)) {
        bestLiquidity.set(address, liquidityUsd);
        priceByAddress.set(address, priceUsd);
      }
    }
    return priceByAddress;
  }
  function parsePrlscanPrice(data) {
    if (!data || data.price_usd === void 0) return null;
    const price = Number(data.price_usd);
    return Number.isFinite(price) && price > 0 ? price : null;
  }
  function parseHyperliquidMidPrice(data, symbol = "HYPE") {
    if (!data || data[symbol] === void 0) return null;
    const price = Number(data[symbol]);
    return Number.isFinite(price) && price > 0 ? price : null;
  }
  function parseXStockCatalog(list) {
    const byMint = /* @__PURE__ */ Object.create(null);
    const bySymbol = /* @__PURE__ */ Object.create(null);
    const icons = /* @__PURE__ */ Object.create(null);
    if (!Array.isArray(list)) return { byMint, bySymbol, icons };
    for (const item of list) {
      if (!item || !item.id) continue;
      const mint = String(item.id).trim().toLowerCase();
      const symbol = String(item.symbol || "").trim().toUpperCase();
      const price = Number(item.usdPrice);
      if (Number.isFinite(price) && price > 0) {
        byMint[mint] = price;
        if (symbol) bySymbol[symbol] = price;
      }
      if (item.icon && symbol) icons[symbol] = String(item.icon).trim();
    }
    return { byMint, bySymbol, icons };
  }
  function parseRefIconCatalog(data, sanitize = sanitizeHttpImageUrl) {
    const byContract = /* @__PURE__ */ Object.create(null);
    const bySymbol = /* @__PURE__ */ Object.create(null);
    if (!data || typeof data !== "object" || Array.isArray(data)) return { byContract, bySymbol };
    for (const [contractId, info] of Object.entries(data)) {
      if (!info || typeof info !== "object") continue;
      const icon = sanitize(info.icon);
      if (!icon || /ref-new-1\.s3\.amazonaws\.com/i.test(icon)) continue;
      const id = String(contractId).trim().toLowerCase();
      if (id && !byContract[id]) byContract[id] = icon;
      const symbol = canonicalSymbolOf(info);
      if (symbol && !bySymbol[symbol]) bySymbol[symbol] = icon;
    }
    return { byContract, bySymbol };
  }
  function parseRefPriceCatalog(data) {
    const byContract = /* @__PURE__ */ Object.create(null);
    if (!data || typeof data !== "object") return byContract;
    for (const [contractId, info] of Object.entries(data)) {
      const price = Number(info && info.price);
      if (contractId && Number.isFinite(price) && price > 0) {
        byContract[String(contractId).trim().toLowerCase()] = price;
      }
    }
    return byContract;
  }
  function parseCoinGeckoMarkets(list, sanitize = sanitizeHttpImageUrl) {
    const imageById = /* @__PURE__ */ Object.create(null);
    const imageBySymbol = /* @__PURE__ */ Object.create(null);
    const priceBySymbol = /* @__PURE__ */ Object.create(null);
    if (!Array.isArray(list)) return { imageById, imageBySymbol, priceBySymbol };
    for (const coin of list) {
      if (!coin || typeof coin !== "object") continue;
      const symbol = canonicalSymbolOf(coin);
      const price = Number(coin.current_price);
      if (symbol && Number.isFinite(price) && price > 0 && !priceBySymbol[symbol]) priceBySymbol[symbol] = price;
      const image = sanitize(coin.image);
      if (!image) continue;
      const coinId = String(coin.id || "").trim().toLowerCase();
      if (coinId && !imageById[coinId]) imageById[coinId] = image;
      if (symbol && !imageBySymbol[symbol]) imageBySymbol[symbol] = image;
    }
    return { imageById, imageBySymbol, priceBySymbol };
  }
  function parseKyberCatalog(rawTokens, {
    chainMap = KYBER_CHAIN_MAP,
    sanitize = sanitizeHttpImageUrl,
    sentinelLower = "",
    deadSymbolRegex = null,
    networkLabels = {},
    resolveLocalLogo = null,
    registry = null
  } = {}) {
    const iconBySymbol = /* @__PURE__ */ Object.create(null);
    const iconByContract = /* @__PURE__ */ Object.create(null);
    const arcLogoByContract = /* @__PURE__ */ Object.create(null);
    const discoveryTokens = [];
    if (!Array.isArray(rawTokens)) return { iconBySymbol, iconByContract, arcLogoByContract, discoveryTokens };
    for (const raw of rawTokens) {
      if (!raw || !raw.address || !raw.symbol) continue;
      const chain = chainMap[Number(raw.chainId)];
      if (!chain) continue;
      const symbol = String(raw.symbol).trim();
      if (!symbol || chain === "arc" && /^ARC$/i.test(symbol)) continue;
      if (/DEPRECATED|TESTNEBULA/i.test(`${symbol} ${raw.name || ""}`)) continue;
      if (deadSymbolRegex && deadSymbolRegex.test(symbol)) continue;
      const addressLower = String(raw.address).trim().toLowerCase();
      const symbolUpper = symbol.replace(/^\$/, "").toUpperCase();
      const logo = sanitize(raw.logoURI);
      if (logo) {
        if (!iconByContract[addressLower] && addressLower !== sentinelLower) iconByContract[addressLower] = logo;
        if (symbolUpper && !iconBySymbol[symbolUpper]) iconBySymbol[symbolUpper] = logo;
        if (chain === "arc" && !arcLogoByContract[addressLower]) arcLogoByContract[addressLower] = logo;
      }
      discoveryTokens.push({
        symbol,
        name: String(raw.name || symbol).trim(),
        blockchain: chain,
        assetId: `${chain}:${addressLower}`,
        decimals: typeof raw.decimals === "number" ? raw.decimals : 18,
        contractAddress: String(raw.address).trim(),
        coingeckoId: null,
        price: null,
        priceUpdatedAt: null,
        networkName: chain === "arc" ? "Arc Network" : networkLabels[chain] || chain.toUpperCase(),
        logoURI: (resolveLocalLogo ? resolveLocalLogo({ symbol }, registry) : "") || logo || ""
      });
    }
    return { iconBySymbol, iconByContract, arcLogoByContract, discoveryTokens };
  }
  function parseLifiArcCatalog(list, {
    sanitize = sanitizeHttpImageUrl,
    sentinelLower = "",
    resolveLocalLogo = null,
    registry = null
  } = {}) {
    const priceByContract = /* @__PURE__ */ Object.create(null);
    const logoByContract = /* @__PURE__ */ Object.create(null);
    const discoveryTokens = [];
    if (!Array.isArray(list)) return { priceByContract, logoByContract, discoveryTokens };
    for (const raw of list) {
      if (!raw || !raw.address || !raw.symbol) continue;
      const address = String(raw.address).trim();
      const addressLower = address.toLowerCase();
      const symbol = String(raw.symbol).trim();
      const name = String(raw.name || symbol).trim();
      if (/^ARC$/i.test(symbol) || addressLower === sentinelLower) continue;
      const priceUsd = Number(raw.priceUSD);
      const hasPrice = Number.isFinite(priceUsd) && priceUsd > 0;
      if (hasPrice) priceByContract[addressLower] = priceUsd;
      const logo = sanitize(raw.logoURI);
      if (logo && !logoByContract[addressLower]) logoByContract[addressLower] = logo;
      const decimals = Number(raw.decimals);
      discoveryTokens.push({
        symbol,
        name,
        blockchain: "arc",
        assetId: `arc:${addressLower}`,
        decimals: Number.isFinite(decimals) && decimals >= 0 ? decimals : 18,
        contractAddress: address,
        coingeckoId: null,
        price: hasPrice ? priceUsd : null,
        priceUpdatedAt: null,
        networkName: "Arc Network",
        logoURI: (resolveLocalLogo ? resolveLocalLogo({ symbol }, registry) : "") || logo || ""
      });
    }
    return { priceByContract, logoByContract, discoveryTokens };
  }
  function mergeArcDexPrices(priceByContract, pairs) {
    if (!Array.isArray(pairs)) return priceByContract;
    const bestLiquidity = /* @__PURE__ */ Object.create(null);
    for (const pair of pairs) {
      const address = String(pair && pair.baseToken && pair.baseToken.address || "").trim().toLowerCase();
      const priceUsd = Number(pair && pair.priceUsd);
      const liquidityUsd = Number(pair && pair.liquidity && pair.liquidity.usd || 0);
      if (!address || !Number.isFinite(priceUsd) || priceUsd <= 0) continue;
      if (liquidityUsd >= (bestLiquidity[address] ?? -1)) {
        bestLiquidity[address] = liquidityUsd;
        priceByContract[address] = priceUsd;
      }
    }
    return priceByContract;
  }
  function resolveLocalBundledLogo(token, registry) {
    const localMap = registry && registry.LOCAL_TOKEN_ICON_MAP;
    if (!token || !localMap) return "";
    const rawTrim = String(token.symbol || "").trim().replace(/^\$/, "");
    const symbolUpper = rawTrim.toUpperCase();
    if (!symbolUpper) return "";
    const colonIndex = rawTrim.indexOf(":");
    const dexPrefix = colonIndex > 0 ? rawTrim.slice(0, colonIndex).toUpperCase() : "";
    let base = colonIndex >= 0 ? rawTrim.slice(colonIndex + 1).toUpperCase() : symbolUpper;
    base = base.replace(/-(USDC|PERP|USD)$/, "");
    if (base === "PEARL") base = "PRL";
    else if (/^1000000[A-Z0-9]{2,}$/.test(base)) base = base.slice(7);
    else if (/^1000[A-Z0-9]{2,}$/.test(base)) base = base.slice(4);
    else if (/^K[A-Z0-9]{3,}$/.test(base)) base = base.slice(1);
    const exactMap = registry.TOKEN_ICON_MAP && registry.TOKEN_ICON_MAP[symbolUpper];
    if (Boolean(typeof exactMap === "string" && exactMap.startsWith("data:image/"))) return exactMap;
    const dexKey = dexPrefix && base ? `${dexPrefix}:${base}` : "";
    return localMap[symbolUpper] || (dexKey ? localMap[dexKey] : "") || (base ? localMap[base] || localMap[`${base}X`] : "") || localMap[`${symbolUpper}X`] || "";
  }
  function resolveTokenLogo(token, {
    registry = null,
    nearFtIcons = { byContract: {}, bySymbol: {} },
    refIcons = { byContract: {}, bySymbol: {} },
    cgImages = { imageById: {}, imageBySymbol: {} },
    sanitize = sanitizeHttpImageUrl
  } = {}) {
    if (!token) return "";
    const symbolRaw = String(token.symbol || "").trim().toUpperCase();
    const symbol = symbolRaw.replace(/^\$/, "");
    const iconMapUrl = registry && registry.TOKEN_ICON_MAP ? sanitize(registry.TOKEN_ICON_MAP[symbol] || registry.TOKEN_ICON_MAP[symbolRaw]) : "";
    if (iconMapUrl && iconMapUrl.startsWith("data:image/")) return iconMapUrl;
    const localBundled = resolveLocalBundledLogo(token, registry);
    if (localBundled) return localBundled;
    const existing = sanitize(token.logoURI);
    if (existing) return existing;
    const contractLower = String(token.contractAddress || "").trim().toLowerCase();
    const coingeckoId = String(token.coingeckoId || "").trim().toLowerCase();
    return iconMapUrl || (contractLower ? nearFtIcons.byContract[contractLower] : "") || nearFtIcons.bySymbol[symbol] || (contractLower ? refIcons.byContract[contractLower] : "") || refIcons.bySymbol[symbol] || (coingeckoId ? cgImages.imageById[coingeckoId] : "") || cgImages.imageBySymbol[symbol] || "";
  }
  function priceLookupSymbol(token) {
    const chain = String(token && token.blockchain || "").trim().toLowerCase();
    const symbol = canonicalSymbolOf(token);
    if (chain === "arc" && symbol === "WUSDC") return "USDC";
    if (chain === "arc" && symbol === "CIRBTC") return "BTC";
    if (symbol === "WBNB") return "BNB";
    if (symbol === "BTCB" || symbol === "CBBTC" || symbol === "CIRBTC") return "BTC";
    if (symbol === "USDBC" || symbol === "WUSDC") return "USDC";
    if (symbol === "WETH") return "ETH";
    return symbol;
  }
  function hydrateRegistryPrices(tokens, { indexes, aux, sentinelLower = "", canonicalSymbols = CANONICAL_PRICE_SYMBOLS, resolveLogo = null } = {}) {
    const updated = /* @__PURE__ */ new Set();
    const auxSafe = aux || {};
    for (const token of Array.isArray(tokens) ? tokens : []) {
      if (!token || !token.assetId) continue;
      const assetLower = String(token.assetId).toLowerCase();
      const chain = String(token.blockchain || "").trim().toLowerCase();
      const contractLower = String(token.contractAddress || "").trim().toLowerCase();
      const ccKey = chain && contractLower && contractLower !== sentinelLower ? `${chain}:${contractLower}` : "";
      const symbolUpper = String(token.symbol || "").trim().replace(/^\$/, "").toUpperCase();
      const lookupSymbol = priceLookupSymbol(token);
      let live = indexes.byAssetId.get(assetLower) || (ccKey ? indexes.byChainContract.get(ccKey) : null) || (canonicalSymbols.has(lookupSymbol) ? indexes.byCanonicalSymbol.get(lookupSymbol) : null) || null;
      if (live && (live.price === null || !(live.price > 0)) && canonicalSymbols.has(lookupSymbol)) {
        const symbolFallback = indexes.byCanonicalSymbol.get(lookupSymbol);
        if (symbolFallback && symbolFallback.price > 0) live = symbolFallback;
      }
      if (live) {
        if (live.price !== null && live.price > 0) {
          token.price = live.price;
          token.priceUpdatedAt = live.priceUpdatedAt || null;
          updated.add(token);
        }
        if (live.contractAddress && !token.contractAddress) token.contractAddress = live.contractAddress;
        if (live.coingeckoId && !token.coingeckoId) token.coingeckoId = live.coingeckoId;
        if (typeof live.decimals === "number" && typeof token.decimals !== "number") token.decimals = live.decimals;
        if (live.logoURI && !token.logoURI) token.logoURI = live.logoURI;
      }
      const refPriceByContract = auxSafe.refPriceByContract || {};
      if (chain === "near" && !updated.has(token) && contractLower && refPriceByContract[contractLower] > 0) {
        token.price = refPriceByContract[contractLower];
        updated.add(token);
      }
      if (resolveLogo) {
        const logo = resolveLogo(token);
        if (logo) token.logoURI = logo;
      }
      const dexPriceByMint = auxSafe.dexPriceByMint;
      if (chain === "sol" && dexPriceByMint) {
        const dsPrice = dexPriceByMint.get(contractLower) || dexPriceByMint.get(assetLower);
        if (dsPrice > 0 && !updated.has(token)) {
          token.price = dsPrice;
          updated.add(token);
        }
      }
      const jup = auxSafe.jup || { byMint: {}, bySymbol: {}, icons: {} };
      if (chain === "sol") {
        const xStockPrice = jup.byMint[contractLower] || jup.byMint[assetLower] || jup.bySymbol[symbolUpper];
        if (xStockPrice > 0 && !updated.has(token)) {
          token.price = xStockPrice;
          updated.add(token);
        }
      }
      if (!token.logoURI && jup.icons[symbolUpper]) token.logoURI = sanitizeHttpImageUrl(jup.icons[symbolUpper]);
      if (symbolUpper === "PRL" && auxSafe.prlPrice > 0 && !updated.has(token)) {
        token.price = auxSafe.prlPrice;
        updated.add(token);
      }
      if ((symbolUpper === "HYPE" || symbolUpper === "WHYPE") && auxSafe.hypePrice > 0 && !updated.has(token)) {
        token.price = auxSafe.hypePrice;
        updated.add(token);
      }
      if (!updated.has(token) && canonicalSymbols.has(lookupSymbol)) {
        const aliasLive = indexes.byCanonicalSymbol.get(lookupSymbol);
        const cgHit = auxSafe.cg && (auxSafe.cg.priceBySymbol[symbolUpper] || auxSafe.cg.priceBySymbol[lookupSymbol]) || null;
        if (aliasLive && aliasLive.price > 0) {
          token.price = aliasLive.price;
          updated.add(token);
        } else if (cgHit > 0) {
          token.price = cgHit;
          updated.add(token);
        }
      }
      if (chain === "arc") {
        const arcPrice = (auxSafe.arcPrices || {})[contractLower];
        if (arcPrice > 0 && !updated.has(token)) {
          token.price = arcPrice;
          updated.add(token);
        }
        if (!token.logoURI && (auxSafe.arcLogos || {})[contractLower]) token.logoURI = auxSafe.arcLogos[contractLower];
      }
      if (token.price === void 0) token.price = null;
    }
    return { updated };
  }

  // src/infra/prices-arc.mjs
  var ARC_KYBER_PRICE_TTL_MS = 6e5;
  function createArcKyberPriceSource({
    requestJson: requestJson2,
    now = () => Date.now(),
    fromBaseUnits,
    arcUsdcContract = "",
    ttlMs = ARC_KYBER_PRICE_TTL_MS,
    cache = /* @__PURE__ */ new Map()
  } = {}) {
    if (typeof requestJson2 !== "function") throw new Error("ARC_PRICE_REQUEST_JSON_REQUIRED");
    function buildFactory({ tokens: remainingArcTokens, updated, fetchRef: curFetch }) {
      if (!fromBaseUnits || !Array.isArray(remainingArcTokens) || remainingArcTokens.length === 0) return null;
      const arcByAddr = /* @__PURE__ */ new Map();
      for (const token of remainingArcTokens) {
        const addrLower = String(token.contractAddress || "").trim().toLowerCase();
        if (!addrLower) continue;
        const cached = cache.get(addrLower);
        if (cached && cached.fetchRef === curFetch && now() - cached.ts < ttlMs) {
          if (cached.price > 0 && !updated.has(token)) {
            token.price = cached.price;
            updated.add(token);
          }
          continue;
        }
        if (!arcByAddr.has(addrLower)) arcByAddr.set(addrLower, []);
        arcByAddr.get(addrLower).push(token);
      }
      const entries = Array.from(arcByAddr.entries());
      if (entries.length === 0) return null;
      return async (sig) => {
        let index = 0;
        const worker = async () => {
          while (index < entries.length && !(sig && sig.aborted)) {
            const [addrLower, group] = entries[index++];
            const sample = group[0];
            try {
              const res = await requestJson2(
                `https://aggregator-api.kyberswap.com/arc/api/v1/routes?tokenIn=${arcUsdcContract}&tokenOut=${encodeURIComponent(sample.contractAddress)}&amountIn=10000000`,
                { signal: sig, headers: { "x-client-id": "nexus-wallet" } },
                1600
              );
              const summary = res && res.ok && res.data && res.data.code === 0 && res.data.data && res.data.data.routeSummary ? res.data.data.routeSummary : null;
              if (!summary || !summary.amountOut) continue;
              const decimals = typeof sample.decimals === "number" ? sample.decimals : 18;
              const outHuman = Number(fromBaseUnits(String(summary.amountOut), decimals));
              const inUsd = Number(summary.amountInUsd || 10);
              if (!Number.isFinite(outHuman) || outHuman <= 0 || !Number.isFinite(inUsd) || inUsd <= 0) continue;
              const unitPrice = inUsd / outHuman;
              cache.set(addrLower, { price: unitPrice, ts: now(), fetchRef: curFetch });
              for (const token of group) {
                if (!updated.has(token)) {
                  token.price = unitPrice;
                  updated.add(token);
                }
              }
            } catch (_) {
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(4, entries.length) }, worker));
      };
    }
    return { buildFactory, cache };
  }

  // src/infra/prices.mjs
  var PRICE_CACHE_TTL_MS = 9e4;
  var AUX_SOFT_CAP_MS = 4500;
  var AUX_SOURCE_COOLDOWN_MS = 18e4;
  var NEAR_FT_ICON_CACHE_TTL_MS = 6 * 3600 * 1e3;
  function isPriceCacheFresh(cache, { fetchRef = null, now = Date.now(), ttlMs = PRICE_CACHE_TTL_MS } = {}) {
    if (!cache || !Array.isArray(cache.list) || cache.list.length === 0) return false;
    if (cache.fetchRef !== fetchRef) return false;
    const age = now - Number(cache.ts || 0);
    return age >= 0 && age < ttlMs;
  }
  function isAuxSourceCooling(cooldown, name, { fetchRef = null, now = Date.now() } = {}) {
    const entry = cooldown && cooldown[name];
    return Boolean(entry && entry.fetchRef === fetchRef && entry.until > now);
  }
  function markAuxSourceCool(cooldown, name, ms = AUX_SOURCE_COOLDOWN_MS, { fetchRef = null, now = Date.now() } = {}) {
    if (!cooldown || !name) return cooldown;
    cooldown[name] = { until: now + ms, fetchRef };
    return cooldown;
  }
  function settleWithSoftCap(factories, capMs = AUX_SOFT_CAP_MS, { AbortControllerImpl = globalThis.AbortController, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout } = {}) {
    const controller = AbortControllerImpl ? new AbortControllerImpl() : null;
    const signal = controller ? controller.signal : void 0;
    let timer = null;
    const capPromise = new Promise((resolve) => {
      timer = setTimeoutImpl(() => {
        if (controller && !signal.aborted) {
          try {
            controller.abort();
          } catch (_) {
          }
        }
        resolve("CAP_TIMEOUT");
      }, capMs);
    });
    const wrapped = (Array.isArray(factories) ? factories : []).map(
      (make) => Promise.race([
        Promise.resolve().then(() => make(signal)).then((value) => ({ status: "fulfilled", value })).catch((reason) => ({ status: "rejected", reason })),
        capPromise.then(() => ({ status: "fulfilled", value: null }))
      ])
    );
    return Promise.all(wrapped).finally(() => {
      if (timer) clearTimeoutImpl(timer);
      if (controller && !signal.aborted) {
        try {
          controller.abort();
        } catch (_) {
        }
      }
    });
  }
  function selectCatalogBase({ oneClickOk = false, oneClickData = null, lastCatalog = [], coreTokens = [] } = {}) {
    if (oneClickOk && Array.isArray(oneClickData)) return oneClickData;
    if (Array.isArray(lastCatalog) && lastCatalog.length > 0) return lastCatalog;
    return Array.isArray(coreTokens) ? coreTokens : [];
  }
  function emptyIcons() {
    return { byContract: /* @__PURE__ */ Object.create(null), bySymbol: /* @__PURE__ */ Object.create(null) };
  }
  function createPriceService(deps = {}) {
    if (typeof deps.requestJson !== "function") throw new Error("PRICES_REQUEST_JSON_REQUIRED");
    if (typeof deps.getRegistry !== "function") throw new Error("PRICES_REGISTRY_REQUIRED");
    if (typeof deps.normalizeDefuseToken !== "function") throw new Error("PRICES_NORMALIZE_TOKEN_REQUIRED");
    const constants = deps.constants || {};
    const deadSymbolRegex = constants.deadSymbolRegex || null;
    const sentinelLower = String(constants.evmNativeSentinelLower || "").toLowerCase();
    const arcUsdcContract = String(constants.arcUsdcContract || "").toLowerCase();
    const networkLabels = constants.networkLabels || {};
    const now = typeof deps.now === "function" ? deps.now : () => Date.now();
    const fetchRef = typeof deps.fetchRef === "function" ? deps.fetchRef : () => null;
    const storage = deps.storage || null;
    const fromBaseUnits = typeof deps.fromBaseUnits === "function" ? deps.fromBaseUnits : null;
    const arcSource = createArcKyberPriceSource({
      requestJson: (url, options, timeoutMs) => deps.requestJson(url, options, timeoutMs),
      now,
      fromBaseUnits,
      arcUsdcContract: constants.arcUsdcContract || "",
      ttlMs: ARC_KYBER_PRICE_TTL_MS
    });
    const state = {
      cache: { ts: 0, list: null, fetchRef: null },
      inFlight: null,
      cooldown: /* @__PURE__ */ Object.create(null),
      ftIconStarted: false,
      lastCatalog: []
    };
    const getRegistry = () => deps.getRegistry() || null;
    const requestJson2 = (url, options, timeoutMs) => deps.requestJson(url, options, timeoutMs);
    const sanitizeImg = () => {
      const registry = getRegistry();
      return registry && typeof registry.sanitizeImageUrl === "function" ? registry.sanitizeImageUrl : sanitizeHttpImageUrl;
    };
    function seedCache(cachedData, maybeTs = null) {
      if (!cachedData) return;
      const list = Array.isArray(cachedData) ? cachedData : Array.isArray(cachedData.list) ? cachedData.list : null;
      if (!Array.isArray(list) || list.length === 0) return;
      const ts = maybeTs !== null && Number(maybeTs) > 0 ? Number(maybeTs) : !Array.isArray(cachedData) && Number(cachedData.ts) > 0 ? Number(cachedData.ts) : now();
      const registry = getRegistry();
      if (registry && registry.LOCAL_TOKEN_ICON_MAP) {
        for (const item of list) {
          if (!item) continue;
          const curLogo = typeof item.logoURI === "string" ? item.logoURI.trim() : "";
          if (!curLogo || !/^https?:\/\//i.test(curLogo)) continue;
          const localLogo = resolveLocalBundledLogo(item, registry);
          if (localLogo) item.logoURI = localLogo;
        }
      }
      state.cache = { ts, list, fetchRef: fetchRef() };
      state.lastCatalog = list;
      if (registry) publishCatalog(registry, list);
    }
    function publishCatalog(registry, list) {
      if (!registry) return;
      if (typeof registry.setLiveDefuseTokens === "function") {
        try {
          registry.setLiveDefuseTokens(list);
        } catch (_) {
        }
      } else {
        registry.LIVE_DEFUSE_TOKENS = list;
      }
    }
    function readFtIconCache() {
      if (!storage) return null;
      try {
        const raw = storage.getItem("near_ca_near_ft_icons_v1");
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ts && now() - parsed.ts < NEAR_FT_ICON_CACHE_TTL_MS && parsed.data) return parsed.data;
        return null;
      } catch (_) {
        return null;
      }
    }
    function writeFtIconCache(icons) {
      if (!storage) return;
      try {
        storage.setItem("near_ca_near_ft_icons_v1", JSON.stringify({ ts: now(), data: icons }));
      } catch (_) {
      }
    }
    function auxFetcher(name, url, reqOpts, sig, timeoutMs, coolFailMs, coolErrMs) {
      const ref = fetchRef();
      if (!url || isAuxSourceCooling(state.cooldown, name, { fetchRef: ref, now: now() })) return Promise.resolve(null);
      return requestJson2(url, { ...reqOpts, signal: sig }, timeoutMs).then((res) => {
        if ((!res || !res.ok) && !(sig && sig.aborted)) markAuxSourceCool(state.cooldown, name, coolFailMs, { fetchRef: ref, now: now() });
        return res;
      }).catch(() => {
        if (!(sig && sig.aborted)) markAuxSourceCool(state.cooldown, name, coolErrMs, { fetchRef: ref, now: now() });
        return null;
      });
    }
    function buildAuxFactories(ctx) {
      const { sig, arcAddrsForDex } = ctx;
      const ref = fetchRef();
      const cool = (name) => isAuxSourceCooling(state.cooldown, name, { fetchRef: ref, now: now() });
      const arcDexUrl = arcAddrsForDex.length > 0 ? `https://api.dexscreener.com/latest/dex/tokens/${arcAddrsForDex.join(",")}` : null;
      return [
        (s) => auxFetcher("dex_sol", `https://api.dexscreener.com/latest/dex/tokens/${(constants.solDexscreenMints || []).join(",")}`, {}, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("prlscan", "https://api.prlscan.com/v1/market/prl", {}, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("hyperliquid", "https://api.hyperliquid.xyz/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "allMids" }) }, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("ref_list", "https://indexer.ref.finance/list-token", {}, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("coingecko", "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&per_page=250&page=1", {}, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("jup_xstock", `${constants.jupiterBaseUrl}/tokens/v2/search?query=xStock`, {}, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("kyber_tokens", "https://ks-setting.kyberswap.com/api/v1/tokens?chainIds=5042,1,8453,42161,56,999&page=1&pageSize=100&isWhitelisted=true", {}, s, 4200, 45e3, 6e4),
        (s) => auxFetcher("lifi_arc", "https://li.quest/v1/tokens?chains=5042", {}, s, 4200, 45e3, 6e4),
        async (s) => {
          if (!cool("ref_price_idx")) {
            const a = await requestJson2("https://indexer.ref.finance/list-token-price", { signal: s }, 4200).catch(() => null);
            if (a && a.ok && a.data) return a;
            if (!(s && s.aborted)) markAuxSourceCool(state.cooldown, "ref_price_idx", 2e4, { fetchRef: ref, now: now() });
          }
          if (s && s.aborted) return null;
          if (!cool("ref_price_api")) {
            const b = await requestJson2("https://api.ref.finance/list-token-price", { signal: s }, 4200).catch(() => null);
            if (b && b.ok && b.data) return b;
            if (!(s && s.aborted)) markAuxSourceCool(state.cooldown, "ref_price_api", 2e4, { fetchRef: ref, now: now() });
          }
          return null;
        },
        arcDexUrl ? (s) => auxFetcher("dex_arc", arcDexUrl, {}, s, 4200, 45e3, 6e4) : () => Promise.resolve(null)
      ];
    }
    function applyFastUpdate(resp, opts, ctx) {
      const { registry, curFetch } = ctx;
      if (!(resp && resp.ok && Array.isArray(resp.data)) || !opts || typeof opts.onFastUpdate !== "function") return;
      const fastList = [];
      for (const rawItem of resp.data) {
        if (shouldSkipCatalogItem(rawItem, deadSymbolRegex)) continue;
        fastList.push(deps.normalizeDefuseToken(rawItem));
      }
      const indexes = buildCatalogIndex(fastList, { canonicalSymbols: CANONICAL_PRICE_SYMBOLS, sentinelLower });
      if (registry) {
        const coreTokens = Array.isArray(registry.UNIFIED_CORE_TOKENS) ? registry.UNIFIED_CORE_TOKENS : [];
        for (const token of coreTokens) {
          if (!token || !token.assetId) continue;
          const assetLower = String(token.assetId).toLowerCase();
          const ccKey = tokenCcKey(token, sentinelLower);
          const lookupSymbol = priceLookupSymbol(token);
          const live = indexes.byAssetId.get(assetLower) || (ccKey ? indexes.byChainContract.get(ccKey) : null) || (CANONICAL_PRICE_SYMBOLS.has(lookupSymbol) ? indexes.byCanonicalSymbol.get(lookupSymbol) : null) || null;
          if (live && live.price !== null && live.price > 0) {
            token.price = live.price;
            token.priceUpdatedAt = live.priceUpdatedAt || null;
          }
        }
        publishCatalog(registry, fastList);
      }
      state.lastCatalog = fastList;
      state.cache = { ts: now(), list: fastList, fetchRef: curFetch };
      try {
        opts.onFastUpdate(fastList);
      } catch (_) {
      }
    }
    function tokenCcKey(token, sentinel) {
      const chain = String(token && token.blockchain || "").trim().toLowerCase();
      const contract = String(token && token.contractAddress || "").trim().toLowerCase();
      if (!chain || !contract || contract === sentinel) return "";
      return `${chain}:${contract}`;
    }
    function parseAuxResults(auxResults, sanitize, registry) {
      const [dexRes, prlRes, hlRes, refListRes, cgRes, xStockRes, kyberTokRes, arcscanTokRes, refPriceRes, arcDexRes] = auxResults || [];
      const fulfilled = (r) => r && r.status === "fulfilled" && r.value && r.value.ok ? r.value.data : null;
      const dexPriceByMint = pickBestPairPrices(fulfilled(dexRes) && fulfilled(dexRes).pairs);
      const prlPrice = parsePrlscanPrice(fulfilled(prlRes));
      const hypePrice = parseHyperliquidMidPrice(fulfilled(hlRes));
      const refIcons = parseRefIconCatalog(fulfilled(refListRes), sanitize);
      const cg = parseCoinGeckoMarkets(fulfilled(cgRes), sanitize);
      const jup = parseXStockCatalog(fulfilled(xStockRes));
      const refPriceByContract = parseRefPriceCatalog(fulfilled(refPriceRes));
      const kyberData = okPayload(kyberTokRes);
      const kyberRaw = kyberData && kyberData.data ? kyberData.data.tokens : null;
      const kyber = parseKyberCatalog(kyberRaw, {
        chainMap: KYBER_CHAIN_MAP,
        sanitize,
        sentinelLower,
        deadSymbolRegex,
        networkLabels,
        resolveLocalLogo: resolveLocalBundledLogo,
        registry
      });
      const lifiData = fulfilled(arcscanTokRes);
      const lifiRaw = lifiData && lifiData.tokens ? lifiData.tokens["5042"] : null;
      const lifi = parseLifiArcCatalog(lifiRaw, { sanitize, sentinelLower, resolveLocalLogo: resolveLocalBundledLogo, registry });
      const arcPrices = lifi.priceByContract;
      const arcDexData = fulfilled(arcDexRes);
      mergeArcDexPrices(arcPrices, arcDexData && arcDexData.pairs);
      return {
        dexPriceByMint,
        prlPrice,
        hypePrice,
        refIcons,
        cg,
        jup,
        refPriceByContract,
        kyber,
        lifi,
        arcPrices,
        arcLogos: kyber.arcLogoByContract,
        auxOk: (auxResults || []).some((r) => r && r.status === "fulfilled" && r.value && r.value.ok)
      };
    }
    function okPayload(res) {
      return res && res.status === "fulfilled" && res.value && res.value.ok ? res.value.data : null;
    }
    async function runFetch(opts) {
      const registry = getRegistry();
      const curFetch = fetchRef();
      const sanitize = sanitizeImg();
      const registryEarly = registry;
      const arcAddrsForDex = (registryEarly && registryEarly.DEX_CHAIN_TOKENS && registryEarly.DEX_CHAIN_TOKENS.arc || []).map((t) => String(t && t.contractAddress || "").trim()).filter((a) => a && a.toLowerCase() !== arcUsdcContract && a.toLowerCase() !== sentinelLower);
      const oneClickPromise = requestJson2(`${constants.oneClickApiUrl}/tokens`, {}, 5e3).catch(() => null);
      const auxFactories = buildAuxFactories({ sig: void 0, arcAddrsForDex });
      const auxPromise = settleWithSoftCap(auxFactories, AUX_SOFT_CAP_MS);
      const resp = await oneClickPromise;
      const oneClickOk = Boolean(resp && resp.ok && Array.isArray(resp.data));
      applyFastUpdate(resp, opts, { registry: registryEarly, curFetch });
      const auxResults = await auxPromise;
      const aux = parseAuxResults(auxResults, sanitize, registryEarly);
      if (!oneClickOk && !aux.auxOk && state.lastCatalog.length === 0) return null;
      const coreTokens = registryEarly && Array.isArray(registryEarly.UNIFIED_CORE_TOKENS) ? registryEarly.UNIFIED_CORE_TOKENS : [];
      const rawBaseList = selectCatalogBase({
        oneClickOk,
        oneClickData: resp && resp.data,
        lastCatalog: state.lastCatalog,
        coreTokens
      });
      const normalizedList = [];
      const seenKeys = /* @__PURE__ */ new Set();
      for (const rawItem of rawBaseList) {
        if (shouldSkipCatalogItem(rawItem, deadSymbolRegex)) continue;
        const norm = oneClickOk ? deps.normalizeDefuseToken(rawItem) : { ...rawItem };
        normalizedList.push(norm);
        seenKeys.add(`${norm.blockchain}:${String(norm.contractAddress || norm.assetId).toLowerCase()}`);
      }
      const indexes = buildCatalogIndex(normalizedList, { canonicalSymbols: CANONICAL_PRICE_SYMBOLS, sentinelLower });
      const nearFtIcons = await resolveNearFtIcons(registryEarly, normalizedList, sanitize);
      const iconCtx = {
        registry: registryEarly,
        nearFtIcons,
        refIcons: aux.refIcons,
        cgImages: aux.cg,
        sanitize
      };
      const resolveLogo = (token) => resolveTokenLogo(token, iconCtx);
      const extraTokens = [...aux.kyber.discoveryTokens, ...aux.lifi.discoveryTokens];
      const extraList = [];
      for (const extra of extraTokens) {
        const key = `${extra.blockchain}:${String(extra.contractAddress || extra.assetId).toLowerCase()}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const ccKey = tokenCcKey(extra, sentinelLower);
        const liveRef = (ccKey ? indexes.byChainContract.get(ccKey) : null) || (CANONICAL_PRICE_SYMBOLS.has(String(extra.symbol).replace(/^\$/, "").toUpperCase()) ? indexes.byCanonicalSymbol.get(String(extra.symbol).replace(/^\$/, "").toUpperCase()) : null);
        if (extra.price === null && liveRef && liveRef.price > 0) {
          extra.price = liveRef.price;
          extra.priceUpdatedAt = liveRef.priceUpdatedAt || null;
        }
        if (extra.blockchain === "arc" && !(extra.price > 0)) {
          const arcPrice = aux.arcPrices[String(extra.contractAddress || "").toLowerCase()];
          if (arcPrice > 0) extra.price = arcPrice;
        }
        if (!extra.logoURI && extra.blockchain === "arc") {
          const arcLogo = aux.arcLogos[String(extra.contractAddress || "").toLowerCase()];
          if (arcLogo) extra.logoURI = arcLogo;
        }
        extraList.push(extra);
      }
      normalizedList.push(...extraList);
      for (const token of normalizedList) {
        const logo = resolveLogo(token);
        if (logo) token.logoURI = logo;
      }
      state.lastCatalog = normalizedList;
      if (registryEarly) {
        if (typeof registryEarly.registerDynamicTokenIcons === "function") {
          registryEarly.registerDynamicTokenIcons(
            { ...aux.cg.imageBySymbol, ...aux.refIcons.bySymbol, ...aux.kyber.iconBySymbol, ...nearFtIcons.bySymbol, ...aux.jup.icons },
            { ...aux.refIcons.byContract, ...aux.kyber.iconByContract, ...nearFtIcons.byContract }
          );
        }
        const dexGroups = registryEarly.DEX_CHAIN_TOKENS && typeof registryEarly.DEX_CHAIN_TOKENS === "object" ? Object.values(registryEarly.DEX_CHAIN_TOKENS) : [];
        const allTargetTokens = [...coreTokens];
        for (const group of dexGroups) if (Array.isArray(group)) allTargetTokens.push(...group);
        const { updated } = hydrateRegistryPrices(allTargetTokens, {
          indexes,
          aux,
          sentinelLower,
          canonicalSymbols: CANONICAL_PRICE_SYMBOLS,
          resolveLogo
        });
        if (registryEarly.PEARL_DEFUSE_TOKEN && registryEarly.PEARL_DEFUSE_TOKEN.assetId) {
          const livePrl = indexes.byAssetId.get(String(registryEarly.PEARL_DEFUSE_TOKEN.assetId).toLowerCase()) || indexes.byCanonicalSymbol.get("PRL");
          if (livePrl && livePrl.price > 0) {
            registryEarly.PEARL_DEFUSE_TOKEN.price = livePrl.price;
            registryEarly.PEARL_DEFUSE_TOKEN.priceUpdatedAt = livePrl.priceUpdatedAt;
          } else if (aux.prlPrice > 0) {
            registryEarly.PEARL_DEFUSE_TOKEN.price = aux.prlPrice;
          }
        }
        publishCatalog(registryEarly, normalizedList);
        const fallbackFactories = [];
        const remainingDexTokens = allTargetTokens.filter(
          (t) => t && t.blockchain !== "arc" && t.contractAddress && t.contractAddress.toLowerCase() !== sentinelLower && !updated.has(t)
        );
        if (remainingDexTokens.length > 0) {
          const uniqueAddrs = Array.from(new Set(remainingDexTokens.map((t) => String(t.contractAddress).trim())));
          for (let i = 0; i < uniqueAddrs.length; i += 25) {
            const chunk = uniqueAddrs.slice(i, i + 25);
            fallbackFactories.push(
              (sig) => requestJson2(`https://api.dexscreener.com/latest/dex/tokens/${chunk.join(",")}`, { signal: sig }, 3200).then((dsResp) => {
                const prices = pickBestPairPrices(dsResp && dsResp.ok && dsResp.data && dsResp.data.pairs);
                for (const token of remainingDexTokens) {
                  const addrLower = String(token.contractAddress || "").trim().toLowerCase();
                  const found = prices.get(addrLower);
                  if (found > 0 && !updated.has(token)) {
                    token.price = found;
                    updated.add(token);
                  }
                }
                return dsResp;
              }).catch(() => null)
            );
          }
        }
        const remainingArcTokens = allTargetTokens.filter(
          (t) => t && t.blockchain === "arc" && t.contractAddress && t.contractAddress.toLowerCase() !== arcUsdcContract && t.contractAddress.toLowerCase() !== sentinelLower && !updated.has(t)
        );
        const arcFactory = arcSource.buildFactory({ tokens: remainingArcTokens, updated, fetchRef: curFetch });
        if (arcFactory) fallbackFactories.push(arcFactory);
        if (fallbackFactories.length > 0) await settleWithSoftCap(fallbackFactories, 3500);
      }
      state.cache = { ts: now(), list: normalizedList, fetchRef: curFetch };
      return normalizedList;
    }
    async function resolveNearFtIcons(registry, normalizedList, sanitize) {
      const cached = readFtIconCache();
      if (cached) return cached;
      if (state.ftIconStarted || typeof deps.fetchNearFtMetadataIcons !== "function") return emptyIcons();
      state.ftIconStarted = true;
      const curated = registry && registry.DEX_CHAIN_TOKENS && Array.isArray(registry.DEX_CHAIN_TOKENS.near) ? registry.DEX_CHAIN_TOKENS.near : [];
      const nearTokens = [
        ...curated.filter((item) => item && item.blockchain === "near" && item.contractAddress),
        ...normalizedList.filter((item) => item && item.blockchain === "near" && item.contractAddress)
      ];
      const promise = deps.fetchNearFtMetadataIcons(nearTokens, sanitize).then((icons) => {
        const hasAny = icons && (Object.keys(icons.byContract || {}).length > 0 || Object.keys(icons.bySymbol || {}).length > 0);
        if (hasAny) {
          if (registry && typeof registry.registerDynamicTokenIcons === "function") {
            registry.registerDynamicTokenIcons(icons.bySymbol || {}, icons.byContract || {});
          }
          for (const token of normalizedList) {
            if (!token || token.logoURI) continue;
            const chain = String(token.blockchain || "").toLowerCase();
            const contract = String(token.contractAddress || "").toLowerCase();
            const symbol = String(token.symbol || "").trim().replace(/^\$/, "").toUpperCase();
            const hit = chain === "near" && contract && icons.byContract && icons.byContract[contract] || symbol && icons.bySymbol && icons.bySymbol[symbol];
            if (hit) token.logoURI = hit;
          }
          writeFtIconCache(icons);
        }
        return icons;
      }).catch(() => null).finally(() => {
        state.ftIconStarted = false;
      });
      let timer = null;
      const fast = await Promise.race([
        promise,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), 500);
        })
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
      return fast || emptyIcons();
    }
    async function fetchLiveTokenPrices(opts = {}) {
      const curFetch = fetchRef();
      if (opts && opts.useCache === true && isPriceCacheFresh(state.cache, { fetchRef: curFetch, now: now() })) {
        return state.cache.list;
      }
      if (state.inFlight && state.inFlight.fetchRef === curFetch) return state.inFlight.promise;
      const promise = runFetch(opts).catch(() => null).finally(() => {
        if (state.inFlight && state.inFlight.promise === promise) state.inFlight = null;
      });
      state.inFlight = { fetchRef: curFetch, promise };
      return promise;
    }
    return {
      fetchLiveTokenPrices,
      seedCache,
      getCatalog: () => state.lastCatalog.slice(),
      getCache: () => state.cache,
      isSourceCooling: (name) => isAuxSourceCooling(state.cooldown, name, { fetchRef: fetchRef(), now: now() }),
      reset: () => {
        state.cache = { ts: 0, list: null, fetchRef: null };
        state.inFlight = null;
        state.cooldown = /* @__PURE__ */ Object.create(null);
        state.arcKyberPriceCache = /* @__PURE__ */ new Map();
        state.ftIconStarted = false;
        state.lastCatalog = [];
      }
    };
  }

  // src/infra/oneclick.mjs
  var ONECLICK_QUOTE_CACHE_TTL_MS = 1e4;
  var ONECLICK_DRY_TIMEOUT_MS = 7e3;
  var ONECLICK_DEFAULT_TIMEOUT_MS = 8e3;
  var ONECLICK_QUOTE_CACHE_MAX = 100;
  var ONECLICK_RETRY_DELAY_MS = 300;
  var ONECLICK_ENDPOINT_COOLDOWN_MS = 6e4;
  var ONECLICK_ERROR = Object.freeze({
    ABORTED: "ONECLICK_ABORTED",
    NETWORK: "ONECLICK_NETWORK_ERROR",
    RATE_LIMITED: "ONECLICK_RATE_LIMITED",
    FORBIDDEN: "ONECLICK_FORBIDDEN",
    UPSTREAM: "ONECLICK_UPSTREAM_ERROR",
    REJECTED: "ONECLICK_QUOTE_REJECTED",
    AMOUNT_TOO_LOW: "ONECLICK_AMOUNT_TOO_LOW",
    NEAR_WRAP_RETRY: "ONECLICK_NEAR_WRAP_RETRY",
    MISSING_PARAM: "ONECLICK_MISSING_PARAM"
  });
  var MIN_AMOUNT_PATTERN = /Amount is too low for bridge,\s*try at least\s*(\d+)/i;
  var NEAR_WRAP_RETRY_PATTERN = /recipient is not valid|refundTo is not valid|No liquidity available/i;
  function toBps(value, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(0, Math.round(num));
  }
  function normalizeQuoteParams(params = {}, { resolveAssetId = null, defaultReferral = "", nowMs = Date.now() } = {}) {
    const resolve = typeof resolveAssetId === "function" ? resolveAssetId : (asset) => String(asset || "");
    const originAsset = resolve(params.originAsset, params.originBlockchain || "");
    const destinationAsset = resolve(params.destinationAsset, params.destinationBlockchain || "");
    const depositType = params.depositType === "INTENTS" ? "INTENTS" : "ORIGIN_CHAIN";
    const refundType = params.refundType || (depositType === "INTENTS" ? "INTENTS" : "ORIGIN_CHAIN");
    const recipientType = params.recipientType || "DESTINATION_CHAIN";
    const refundTo = params.refundTo || params.recipient || "";
    const referral = params.referral || defaultReferral || "";
    const feeBps = toBps(params.appFeeBps, 25);
    const slippageBps = Number(params.slippageBps) || 100;
    const isDry = Boolean(params.dry);
    const deadlineIso = params.deadlineIso || new Date(nowMs + 15 * 60 * 1e3).toISOString();
    const cacheKey = isDry ? `oc:${originAsset}|${destinationAsset}|${params.amountRaw}|${slippageBps}|${depositType}|${recipientType}|${params.recipient}|${refundTo}|${feeBps}` : "";
    return {
      originAsset,
      destinationAsset,
      depositType,
      refundType,
      refundTo,
      recipientType,
      recipient: params.recipient,
      referral,
      feeBps,
      slippageBps,
      isDry,
      deadlineIso,
      cacheKey
    };
  }
  function buildQuoteRequestBody(normalized, amountRaw) {
    const body = {
      dry: Boolean(normalized.isDry),
      swapType: "EXACT_INPUT",
      slippageTolerance: normalized.slippageBps || 100,
      originAsset: normalized.originAsset,
      depositType: normalized.depositType,
      destinationAsset: normalized.destinationAsset,
      amount: String(amountRaw),
      refundTo: normalized.refundTo,
      refundType: normalized.refundType,
      recipient: normalized.recipient,
      recipientType: normalized.recipientType || "DESTINATION_CHAIN",
      deadline: normalized.deadlineIso,
      referral: normalized.referral
    };
    if (normalized.feeBps > 0 && normalized.referral) {
      body.appFees = [{ recipient: normalized.referral, fee: normalized.feeBps }];
    }
    return body;
  }
  function errorMessageOf(payload, status, statusText) {
    if (payload && (payload.message || payload.error)) {
      const raw = payload.message || payload.error;
      return typeof raw === "string" ? raw : JSON.stringify(raw);
    }
    if (status) return `HTTP ${status}: ${statusText || "Quote failed"}`;
    return "Quote unavailable";
  }
  function classifyQuoteError({ status = 0, statusText = "", payload = null, aborted = false } = {}) {
    if (aborted) return { code: ONECLICK_ERROR.ABORTED, retryable: false, minAmountRaw: null };
    const message = errorMessageOf(payload, status, statusText);
    const minMatch = String(message).match(MIN_AMOUNT_PATTERN);
    if (minMatch) return { code: ONECLICK_ERROR.AMOUNT_TOO_LOW, retryable: false, minAmountRaw: minMatch[1], message };
    if (!status) return { code: ONECLICK_ERROR.NETWORK, retryable: true, minAmountRaw: null, message };
    if (status === 429) return { code: ONECLICK_ERROR.RATE_LIMITED, retryable: true, minAmountRaw: null, message };
    if (status === 403) return { code: ONECLICK_ERROR.FORBIDDEN, retryable: false, minAmountRaw: null, message };
    if (status >= 500) return { code: ONECLICK_ERROR.UPSTREAM, retryable: true, minAmountRaw: null, message };
    return { code: ONECLICK_ERROR.REJECTED, retryable: false, minAmountRaw: null, message };
  }
  function planNearWrapRetry({ classification = null, destinationAsset = "", recipient = "", refundTo = "", nearAccountId = "" } = {}) {
    if (!classification || classification.code !== ONECLICK_ERROR.REJECTED) return null;
    if (!NEAR_WRAP_RETRY_PATTERN.test(String(classification.message || ""))) return null;
    const isNearAddress = (value) => /\.near$/i.test(String(value || "").trim()) || /^[0-9a-f]{64}$/i.test(String(value || "").trim());
    const nearAccount = nearAccountId || (isNearAddress(recipient) ? recipient : "") || (isNearAddress(refundTo) ? refundTo : "");
    if (!nearAccount) return null;
    if (!String(destinationAsset).startsWith("nep141:")) return null;
    if (String(destinationAsset).startsWith("1cs_v1:near:")) return null;
    return { destinationAsset: `1cs_v1:near:${destinationAsset}`, recipient: nearAccount, recipientType: "DESTINATION_CHAIN" };
  }
  function formatMinAmountHuman(minAmountRaw, decimals, fromBaseUnits) {
    if (!minAmountRaw || typeof fromBaseUnits !== "function") return null;
    const human = fromBaseUnits(String(minAmountRaw), decimals);
    const num = Number(human);
    if (!Number.isFinite(num) || num <= 0) return human;
    return num >= 1e-6 && num < 1e12 ? String(Number(num.toPrecision(6))) : human;
  }
  var ONECLICK_TERMINAL_STATUSES = Object.freeze(["SUCCESS", "COMPLETED", "FAILED", "REFUNDED", "EXPIRED"]);
  function normalizeOrderStatus(raw) {
    const status = String(raw === void 0 || raw === null ? "" : raw).trim().toUpperCase();
    return status || "PENDING";
  }
  function isTerminalOrderStatus(status) {
    return ONECLICK_TERMINAL_STATUSES.includes(normalizeOrderStatus(status));
  }
  function decideOrderPoll({ status = "PENDING", elapsedMs = 0, intervalMs = 3e3, maxWaitMs = 18e4 } = {}) {
    const normalized = normalizeOrderStatus(status);
    if (isTerminalOrderStatus(normalized)) {
      return { status: normalized, terminal: true, shouldPoll: false, nextDelayMs: 0, reason: "terminal" };
    }
    if (elapsedMs >= maxWaitMs) {
      return { status: normalized, terminal: false, shouldPoll: false, nextDelayMs: 0, reason: "timeout" };
    }
    return { status: normalized, terminal: false, shouldPoll: true, nextDelayMs: intervalMs, reason: "pending" };
  }
  function buildStatusUrl(apiBaseUrl, depositAddress) {
    return `${String(apiBaseUrl || "").replace(/\/$/, "")}/status?depositAddress=${encodeURIComponent(String(depositAddress || "").trim())}`;
  }
  function buildDepositSubmitPayload({ depositAddress, txHash, nearSenderAccount } = {}) {
    const payload = { depositAddress: String(depositAddress || "").trim(), txHash: String(txHash || "").trim() };
    if (nearSenderAccount) payload.nearSenderAccount = String(nearSenderAccount).trim();
    return payload;
  }
  function emptyQuoteResult(feeBps, error, extra = {}) {
    return {
      ok: false,
      quote: null,
      depositAddress: null,
      memo: null,
      amountOut: null,
      amountOutFormatted: null,
      amountInUsd: null,
      amountOutUsd: null,
      serviceFeeBps: feeBps,
      error,
      ...extra
    };
  }
  function createOneClickService(deps = {}) {
    if (typeof deps.requestJson !== "function") throw new Error("ONECLICK_REQUEST_JSON_REQUIRED");
    const apiBaseUrl = String(deps.apiBaseUrl || "").replace(/\/$/, "");
    const now = typeof deps.now === "function" ? deps.now : () => Date.now();
    const fetchRef = typeof deps.fetchRef === "function" ? deps.fetchRef : () => null;
    const sleep = typeof deps.sleep === "function" ? deps.sleep : (ms) => new Promise((r) => setTimeout(r, ms));
    const maxAttempts = Math.max(1, Number(deps.maxAttempts) || 2);
    const quoteTtlMs = Number(deps.quoteTtlMs) || ONECLICK_QUOTE_CACHE_TTL_MS;
    const cacheMax = Number(deps.cacheMax) || ONECLICK_QUOTE_CACHE_MAX;
    const quoteCache = /* @__PURE__ */ new Map();
    const quoteInFlight = /* @__PURE__ */ new Map();
    const endpointCooldown = /* @__PURE__ */ Object.create(null);
    function endpointCooling(pathKey) {
      const entry = endpointCooldown[pathKey];
      return Boolean(entry && entry.until > now());
    }
    function coolEndpoint(pathKey, status) {
      if (!shouldCooldownHttpError({ status }) || !RETRYABLE_HTTP_STATUSES2.includes(status)) return;
      endpointCooldown[pathKey] = { until: now() + ONECLICK_ENDPOINT_COOLDOWN_MS, status };
    }
    async function postJson(pathKey, url, body, { signal = null, timeoutMs = ONECLICK_DEFAULT_TIMEOUT_MS } = {}) {
      let lastErr = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (signal && signal.aborted) {
          return { ok: false, status: 0, statusText: "", data: null, aborted: true };
        }
        try {
          const resp = await deps.requestJson(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: signal || void 0
          }, timeoutMs);
          if (resp && resp.ok) return resp;
          coolEndpoint(pathKey, resp && resp.status);
          const retryable = classifyQuoteError({ status: resp ? resp.status : 0 }).retryable;
          lastErr = resp;
          if (!retryable || attempt === maxAttempts) return resp;
          await sleep(ONECLICK_RETRY_DELAY_MS * attempt);
        } catch (err) {
          lastErr = err;
          if (signal && signal.aborted) return { ok: false, status: 0, statusText: "", data: null, aborted: true };
          if (attempt === maxAttempts) throw err;
          await sleep(ONECLICK_RETRY_DELAY_MS * attempt);
        }
      }
      return lastErr;
    }
    function normalizeQuoteResponse(resp, feeBps, originAsset) {
      const json = resp && resp.data;
      if (resp && resp.ok && json && json.quote) {
        const quote2 = json.quote;
        return {
          ok: true,
          quote: quote2,
          depositAddress: json.depositAddress || quote2.depositAddress || null,
          memo: json.memo || quote2.depositMemo || null,
          amountOut: quote2.amountOut !== void 0 ? String(quote2.amountOut) : null,
          amountOutFormatted: quote2.amountOutFormatted !== void 0 ? String(quote2.amountOutFormatted) : null,
          amountInUsd: quote2.amountInUsd !== void 0 ? String(quote2.amountInUsd) : null,
          amountOutUsd: quote2.amountOutUsd !== void 0 ? String(quote2.amountOutUsd) : null,
          serviceFeeBps: feeBps,
          error: null
        };
      }
      const classification = classifyQuoteError({
        status: resp ? resp.status : 0,
        statusText: resp ? resp.statusText : "",
        payload: json,
        aborted: Boolean(resp && resp.aborted)
      });
      const minHuman = classification.minAmountRaw ? formatMinAmountHuman(classification.minAmountRaw, resolveDecimals(deps, originAsset), deps.fromBaseUnits) : null;
      return emptyQuoteResult(feeBps, classification.message, {
        status: resp ? resp.status : 0,
        aborted: Boolean(resp && resp.aborted),
        errorCode: classification.code,
        minAmountRaw: classification.minAmountRaw || null,
        minAmountHuman: minHuman
      });
    }
    function resolveDecimals(d, originAsset) {
      return typeof d.resolveTokenDecimals === "function" ? d.resolveTokenDecimals(originAsset) : 0;
    }
    async function requestQuote(normalized, amountRaw, { signal = null } = {}) {
      const body = buildQuoteRequestBody(normalized, amountRaw);
      const resp = await postJson("quote", `${apiBaseUrl}/quote`, body, {
        signal: normalized.isDry ? null : signal,
        timeoutMs: normalized.isDry ? ONECLICK_DRY_TIMEOUT_MS : ONECLICK_DEFAULT_TIMEOUT_MS
      });
      return { resp, body };
    }
    async function runQuote(normalized, params, amountRaw, signal) {
      const first = await requestQuote(normalized, amountRaw, { signal });
      const firstResult = normalizeQuoteResponse(first.resp, normalized.feeBps, normalized.originAsset);
      if (firstResult.ok || firstResult.aborted || signal && signal.aborted) return firstResult;
      if (normalized.isDry) {
        const retryPlan = planNearWrapRetry({
          classification: { code: firstResult.errorCode, message: firstResult.error },
          destinationAsset: params.destinationAsset,
          recipient: params.recipient,
          refundTo: normalized.refundTo,
          nearAccountId: params.nearAccountId
        });
        if (retryPlan) {
          const retryNormalized = { ...normalized, ...retryPlan };
          const retry2 = await requestQuote(retryNormalized, amountRaw, { signal });
          const retryResult = normalizeQuoteResponse(retry2.resp, normalized.feeBps, normalized.originAsset);
          if (retryResult.ok || signal && signal.aborted) return retryResult;
        }
      }
      return firstResult;
    }
    async function quote(params = {}) {
      const normalized = normalizeQuoteParams(params, {
        resolveAssetId: deps.resolveAssetId,
        defaultReferral: deps.defaultReferral,
        nowMs: now()
      });
      const signal = params.signal || null;
      const amountRaw = params.amountRaw;
      if (signal && signal.aborted) {
        return emptyQuoteResult(normalized.feeBps, "Request aborted", { errorCode: ONECLICK_ERROR.ABORTED, aborted: true });
      }
      if (!normalized.isDry) return runQuote(normalized, params, amountRaw, signal);
      const cacheKey = normalized.cacheKey;
      const cached = quoteCache.get(cacheKey);
      if (cached && cached.fetchRef === fetchRef() && now() - cached.ts < quoteTtlMs) return { ...cached.val };
      const inFlight = quoteInFlight.get(cacheKey);
      if (inFlight && inFlight.fetchRef === fetchRef()) {
        if (!signal) return { ...await inFlight.promise };
        return Promise.race([inFlight.promise, abortResult(signal, normalized.feeBps)]);
      }
      const promise = runQuote(normalized, params, amountRaw, null).then((result) => {
        if (result && result.ok) {
          quoteCache.set(cacheKey, { ts: now(), val: result, fetchRef: fetchRef() });
          if (quoteCache.size > cacheMax) quoteCache.delete(quoteCache.keys().next().value);
        }
        return result;
      }).finally(() => {
        const current = quoteInFlight.get(cacheKey);
        if (current && current.promise === promise) quoteInFlight.delete(cacheKey);
      });
      quoteInFlight.set(cacheKey, { promise, fetchRef: fetchRef() });
      if (!signal) return promise;
      return Promise.race([promise, abortResult(signal, normalized.feeBps)]);
    }
    function abortResult(signal, feeBps) {
      return new Promise((resolve) => {
        const onAbort = () => resolve(emptyQuoteResult(feeBps, "Request aborted", {
          errorCode: ONECLICK_ERROR.ABORTED,
          aborted: true
        }));
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    async function fetchStatus(depositAddress) {
      const addr = String(depositAddress || "").trim();
      if (!addr) {
        return { ok: false, status: null, depositAddress: "", data: null, error: "Missing depositAddress", errorCode: ONECLICK_ERROR.MISSING_PARAM };
      }
      try {
        const resp = await deps.requestJson(buildStatusUrl(apiBaseUrl, addr), {}, ONECLICK_DEFAULT_TIMEOUT_MS);
        if (!resp || !resp.ok || !resp.data) {
          const classification = classifyQuoteError({ status: resp ? resp.status : 0, statusText: resp ? resp.statusText : "", payload: resp && resp.data });
          return { ok: false, status: null, depositAddress: addr, data: resp ? resp.data : null, error: classification.message, errorCode: classification.code };
        }
        const status = normalizeOrderStatus(resp.data.status || resp.data.state);
        return { ok: true, status, depositAddress: addr, data: resp.data, error: null, errorCode: null };
      } catch (err) {
        return {
          ok: false,
          status: null,
          depositAddress: addr,
          data: null,
          error: err && err.message ? err.message : "Status fetch failed",
          errorCode: ONECLICK_ERROR.NETWORK
        };
      }
    }
    async function submitDeposit({ depositAddress, txHash, nearSenderAccount } = {}) {
      const payload = buildDepositSubmitPayload({ depositAddress, txHash, nearSenderAccount });
      if (!payload.depositAddress || !payload.txHash) {
        return { ok: false, data: null, error: "Missing depositAddress or txHash", errorCode: ONECLICK_ERROR.MISSING_PARAM };
      }
      try {
        const resp = await postJson("deposit_submit", `${apiBaseUrl}/deposit/submit`, payload, { timeoutMs: ONECLICK_DEFAULT_TIMEOUT_MS });
        if (!resp || !resp.ok) {
          const classification = classifyQuoteError({ status: resp ? resp.status : 0, statusText: resp ? resp.statusText : "", payload: resp && resp.data });
          return { ok: false, data: resp ? resp.data : null, error: classification.message, errorCode: classification.code };
        }
        return { ok: true, data: resp.data, error: null, errorCode: null };
      } catch (err) {
        return {
          ok: false,
          data: null,
          error: err && err.message ? err.message : "Deposit submit failed",
          errorCode: ONECLICK_ERROR.NETWORK
        };
      }
    }
    return {
      quote,
      fetchStatus,
      submitDeposit,
      isEndpointCooling: endpointCooling,
      reset: () => {
        quoteCache.clear();
        quoteInFlight.clear();
        for (const key of Object.keys(endpointCooldown)) delete endpointCooldown[key];
      }
    };
  }

  // src/infra/token-catalog.mjs
  var DEFAULT_NEAR_NEP141_CONTRACTS = Object.freeze({
    "prl.omft.near": 8,
    "qtc.omft.near": 12,
    "usdt.tether-token.near": 6,
    "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1": 6,
    "eth.omft.near": 18,
    "sol.omft.near": 9,
    "btc.omft.near": 8,
    "token.rhealab.near": 18,
    "lst.rhealab.near": 24,
    "xtoken.rhealab.near": 18,
    "otoken.rhealab.near": 18,
    "meta-pool.near": 24,
    "linear-protocol.near": 24,
    "v2-nearx.stader-labs.near": 24
  });
  var NEAR_ASSET_DECIMALS = Object.freeze({
    "nep141:wrap.near": 24,
    "nep141:usdt.tether-token.near": 6,
    "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1": 6,
    "nep141:prl.omft.near": 8,
    "1cs_v1:near:nep141:prl.omft.near": 8,
    "nep141:qtc.omft.near": 12,
    "1cs_v1:near:nep141:qtc.omft.near": 12
  });
  var NEAR_FT_ICON_SKIP_CONTRACTS = Object.freeze([
    "wrap.near",
    "eth.bridge.near",
    "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1",
    "usdt.tether-token.near",
    "prl.omft.near",
    "qtc.omft.near"
  ]);
  var NEAR_FT_ICON_PLACEHOLDER_PREFIX = "R0lGODlhAQABAIAAAAAAAP";
  var NEAR_FT_ICON_DEAD_HOST_RE = /ref-new-1\.s3\.amazonaws\.com/i;
  var SOL_DEXSCREENER_MINTS = Object.freeze([
    "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
    "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
    "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R",
    "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE",
    "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
    "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL",
    "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So",
    "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5",
    "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN",
    "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof",
    "hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux",
    "KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS",
    "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7",
    "Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs",
    "85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ"
  ]);
  var EVM_NATIVE_SENTINEL_LOWER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
  var DEAD_ONECLICK_SYMBOL_REGEX = /^(SSC1_PIT|FOGO|TITN|INX|ADI|VVV|TLO|FMS|TMU|NZHIPU|STJACK|STRKBTC|KV-GTSOLB|GTUSDCP|SPARKUSDC|MWUSDC|LAUSDC|SUSDC|STEAKUSDC|USAD|USDCX|HEMIBTC)$/i;
  var NEAR_AUTO_EXCLUDED_CONTRACT_RE = /^(shadow|receipt|lp-|farm-|lockup)/i;
  var NEAR_AUTO_EXCLUDED_NAME_RE = /DEPRECATED|TESTNEBULA/i;
  var NEAR_AUTO_EXCLUDED_EXACT = Object.freeze(["aa-harvest-moon.near"]);
  var defaultResolveDecimals = () => 18;
  function isExcludedAutoNearContract(contractId) {
    const cid = String(contractId || "").trim().toLowerCase();
    if (!cid) return true;
    if (NEAR_AUTO_EXCLUDED_EXACT.includes(cid)) return true;
    if (NEAR_AUTO_EXCLUDED_NAME_RE.test(cid)) return true;
    if (NEAR_AUTO_EXCLUDED_CONTRACT_RE.test(cid)) return true;
    return false;
  }
  function normalizeNep141ContractsInput(contractsMap, resolveDecimals = defaultResolveDecimals) {
    const resolve = typeof resolveDecimals === "function" ? resolveDecimals : defaultResolveDecimals;
    if (!contractsMap) return { ...DEFAULT_NEAR_NEP141_CONTRACTS };
    if (Array.isArray(contractsMap)) {
      const out = {};
      for (const item of contractsMap) {
        if (typeof item === "string" && item.trim()) {
          const cid = item.trim();
          out[cid] = DEFAULT_NEAR_NEP141_CONTRACTS[cid] !== void 0 ? DEFAULT_NEAR_NEP141_CONTRACTS[cid] : resolve(`nep141:${cid}`);
        } else if (item && item.contractId) {
          out[String(item.contractId).trim()] = typeof item.decimals === "number" ? item.decimals : 18;
        }
      }
      return out;
    }
    if (typeof contractsMap === "object") {
      const out = {};
      for (const [k, v] of Object.entries(contractsMap)) {
        if (!k) continue;
        if (typeof v === "string" && v.trim()) {
          const cid = v.trim();
          const dec = DEFAULT_NEAR_NEP141_CONTRACTS[cid] !== void 0 ? DEFAULT_NEAR_NEP141_CONTRACTS[cid] : resolve(`nep141:${cid}`);
          out[cid] = dec;
        } else {
          out[String(k).trim()] = typeof v === "number" ? v : Number(v) || 18;
        }
      }
      return out;
    }
    return { ...DEFAULT_NEAR_NEP141_CONTRACTS };
  }
  function isRejectedNearFtIcon(rawIcon) {
    const icon = String(rawIcon === void 0 || rawIcon === null ? "" : rawIcon).trim();
    if (!icon) return true;
    if (icon.includes(NEAR_FT_ICON_PLACEHOLDER_PREFIX)) return true;
    if (NEAR_FT_ICON_DEAD_HOST_RE.test(icon)) return true;
    return false;
  }
  function toCachedIconGetter(cachedIcons) {
    if (!cachedIcons) return () => void 0;
    if (typeof cachedIcons.get === "function") return (cidLower) => cachedIcons.get(cidLower);
    return (cidLower) => Object.prototype.hasOwnProperty.call(cachedIcons, cidLower) ? cachedIcons[cidLower] : void 0;
  }
  function planNearFtIconLookups(nearTokens, options = {}) {
    const skipList = Array.isArray(options.skipContracts) ? options.skipContracts : NEAR_FT_ICON_SKIP_CONTRACTS;
    const skip = new Set(skipList.map((c) => String(c).toLowerCase()));
    const getCached = toCachedIconGetter(options.cachedIcons);
    const maxPending = Number.isInteger(options.maxPending) && options.maxPending >= 0 ? options.maxPending : 24;
    const byContract = /* @__PURE__ */ Object.create(null);
    const bySymbol = /* @__PURE__ */ Object.create(null);
    const pending = [];
    const seenCids = /* @__PURE__ */ new Set();
    for (const tok of Array.isArray(nearTokens) ? nearTokens : []) {
      if (!tok || !tok.contractAddress) continue;
      const cid = String(tok.contractAddress).trim();
      const cidLower = cid.toLowerCase();
      const symUpper = String(tok.symbol || "").trim().replace(/^\$/, "").toUpperCase();
      if (!cid || skip.has(cidLower) || seenCids.has(cidLower)) continue;
      seenCids.add(cidLower);
      const cached = getCached(cidLower);
      if (cached) {
        byContract[cidLower] = cached;
        if (symUpper && !bySymbol[symUpper]) bySymbol[symUpper] = cached;
        continue;
      }
      if (pending.length < maxPending) pending.push({ cid, cidLower, symUpper });
    }
    return { byContract, bySymbol, pending };
  }
  function mergeNearFtIconResults(plan, resolvedIcons) {
    const target = plan && plan.byContract ? plan : { byContract: /* @__PURE__ */ Object.create(null), bySymbol: /* @__PURE__ */ Object.create(null) };
    for (const item of Array.isArray(resolvedIcons) ? resolvedIcons : []) {
      if (!item || !item.cidLower || !item.icon) continue;
      target.byContract[item.cidLower] = item.icon;
      const symUpper = String(item.symUpper || "");
      if (symUpper && !target.bySymbol[symUpper]) target.bySymbol[symUpper] = item.icon;
    }
    return { byContract: target.byContract, bySymbol: target.bySymbol };
  }
  function normalizeTokenRecord(item, options = {}) {
    const src = item && typeof item === "object" ? item : {};
    const labels = options.networkLabels && typeof options.networkLabels === "object" ? options.networkLabels : {};
    const bc = String(src.blockchain || "").toLowerCase();
    let netLabel = labels[bc] || bc.toUpperCase();
    if (bc === "hypercore") {
      if (String(src.assetId || "").includes(":hip1:")) netLabel = "Hyperliquid (Spot)";
      else if (String(src.assetId || "").includes(":erc20:")) netLabel = "Hyperliquid (HyperEVM)";
    }
    const parsedPrice = src.price !== null && src.price !== void 0 ? Number(src.price) : NaN;
    const price = Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : null;
    return {
      symbol: src.symbol || "TOKEN",
      name: src.name || src.symbol || "Token",
      blockchain: bc,
      assetId: src.assetId,
      decimals: typeof src.decimals === "number" ? src.decimals : Number(src.decimals) || 18,
      contractAddress: src.contractAddress || null,
      coingeckoId: src.coingeckoId || null,
      price,
      priceUpdatedAt: src.priceUpdatedAt || null,
      networkName: netLabel
    };
  }

  // src/infra/token-icon-map.mjs
  var QTC_OFFICIAL_ICON_URL = "assets/icons/QTC.webp";
  var ICON_NEAR_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2300EC97'/%3E%3Cpath d='M21.4 9.2l-3.9 5.8c-.3.4.2.9.6.5l3.8-3.1c.1-.1.3 0 .3.2v7.2c0 .2-.2.3-.3.1l-9.9-11.8c-.5-.6-1.2-.9-2-.9h-.6c-1.4 0-2.5 1.1-2.5 2.5v12.8c0 1.4 1.1 2.5 2.5 2.5.9 0 1.7-.5 2.2-1.2l3.9-5.8c.3-.4-.2-.9-.6-.5l-3.8 3.1c-.1.1-.3 0-.3-.2v-7.2c0-.2.2-.3.3-.1l9.9 11.8c.5.6 1.2.9 2 .9h.6c1.4 0 2.5-1.1 2.5-2.5V10.5c0-1.4-1.1-2.5-2.5-2.5-.9 0-1.7.5-2.2 1.2z' fill='%23000'/%3E%3C/svg%3E";
  var ICON_ETH_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23627EEA'/%3E%3Cpath d='M16.4 5v8.2l6.9 3.1L16.4 5z' fill='%23fff' fill-opacity='.6'/%3E%3Cpath d='M16.4 5L9.5 16.3l6.9-3.1V5z' fill='%23fff'/%3E%3Cpath d='M16.4 21.5V27l6.9-9.6-6.9 4.1z' fill='%23fff' fill-opacity='.6'/%3E%3Cpath d='M16.4 27v-5.5l-6.9-4.1L16.4 27z' fill='%23fff'/%3E%3Cpath d='M16.4 20.2l6.9-4-6.9-3v7z' fill='%23fff' fill-opacity='.2'/%3E%3Cpath d='M9.5 16.2l6.9 4v-7l-6.9 3z' fill='%23fff' fill-opacity='.6'/%3E%3C/svg%3E";
  var ICON_STETH_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2300A3FF'/%3E%3Cpath d='M16 6l-5.5 8.5L16 17.8l5.5-3.3L16 6z' fill='%23fff'/%3E%3Cpath d='M16 19.3l-6.2-3.7c-1 2.2-.3 5.2 1.7 7.1 2.5 2.3 6.5 2.3 9 0 2-1.9 2.7-4.9 1.7-7.1L16 19.3z' fill='%23fff' fill-opacity='.85'/%3E%3C/svg%3E";
  var ICON_SUSDE_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23111827'/%3E%3Ccircle cx='16' cy='16' r='14.5' fill='none' stroke='%2338BDF8' stroke-width='1.5'/%3E%3Cpath d='M10 11h12v2.4H12.8v1.8h7.4v2.2h-7.4v1.8H22V21.5H10V11z' fill='%23fff'/%3E%3C/svg%3E";
  var ICON_KHYPE_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23072723'/%3E%3Cpath d='M22 16c0 3.3-1.8 5.2-3.8 5.2-1.7 0-2.5-1.3-3.2-2.7-.5-1-.9-1.7-1.6-1.7-.9 0-1.4 1.1-1.4 2.6 0 1.4.4 2.4.4 2.4H9.6s-.6-1.1-.6-3c0-3.1 1.6-5.6 4.1-5.6 1.8 0 2.6 1.3 3.2 2.6.5 1 .9 1.8 1.7 1.8.9 0 1.4-1 1.4-2.4 0-1.3-.4-2.2-.4-2.2h2.7s.3 1.1.3 3z' fill='%2397FCE4'/%3E%3C/svg%3E";
  var ICON_JUP_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='jg' x1='0' y1='0' x2='32' y2='32' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%23C7F284'/%3E%3Cstop offset='1' stop-color='%2300BEF0'/%3E%3C/linearGradient%3E%3C/defs%3E%3Ccircle cx='16' cy='16' r='16' fill='%230D1B2A'/%3E%3Cpath d='M8.5 12.5c4.5-3.2 10.5-3.2 15 0M7.2 16.5c5.4-3.3 12.2-3.3 17.6 0M9.2 20.5c4-2.4 9.6-2.4 13.6 0' stroke='url(%23jg)' stroke-width='2.4' stroke-linecap='round' fill='none'/%3E%3C/svg%3E";
  var ICON_MSOL_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23183B37'/%3E%3Cpath d='M9 21V11l7 6.5L23 11v10' stroke='%2343D9A3' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E";
  var ICON_INF_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%231E1B4B'/%3E%3Cpath d='M11.5 19.5c-2 0-3.5-1.5-3.5-3.5s1.5-3.5 3.5-3.5c2.2 0 4.5 3.5 4.5 3.5s2.3-3.5 4.5-3.5c2 0 3.5 1.5 3.5 3.5s-1.5 3.5-3.5 3.5c-2.2 0-4.5-3.5-4.5-3.5s-2.3 3.5-4.5 3.5z' stroke='%23A78BFA' stroke-width='2.4' fill='none'/%3E%3C/svg%3E";
  var ICON_USDT_DATA = "data:image/svg+xml;utf8,%3Csvg width='111' height='90' viewBox='0 0 111 90' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M24.4825 0.862305H88.0496C89.5663 0.862305 90.9675 1.64827 91.7239 2.92338L110.244 34.1419C111.204 35.7609 110.919 37.8043 109.549 39.1171L58.5729 87.9703C56.9216 89.5528 54.2652 89.5528 52.6139 87.9703L1.70699 39.1831C0.305262 37.8398 0.0427812 35.7367 1.07354 34.1077L20.8696 2.82322C21.6406 1.60483 23.0087 0.862305 24.4825 0.862305ZM79.8419 14.8003V23.5597H61.7343V29.6329C74.4518 30.2819 83.9934 32.9475 84.0642 36.1425L84.0638 42.803C83.993 45.998 74.4518 48.6635 61.7343 49.3125V64.2168H49.7105V49.3125C36.9929 48.6635 27.4513 45.998 27.3805 42.803L27.381 36.1425C27.4517 32.9475 36.9929 30.2819 49.7105 29.6329V23.5597H31.6028V14.8003H79.8419ZM55.7224 44.7367C69.2943 44.7367 80.6382 42.4827 83.4143 39.4727C81.0601 36.9202 72.5448 34.9114 61.7343 34.3597V40.7183C59.7966 40.8172 57.7852 40.8693 55.7224 40.8693C53.6595 40.8693 51.6481 40.8172 49.7105 40.7183V34.3597C38.8999 34.9114 30.3846 36.9202 28.0304 39.4727C30.8066 42.4827 42.1504 44.7367 55.7224 44.7367Z' fill='%23009393'/%3E%3C/svg%3E";
  var ICON_USDC_DATA = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Ccircle cx='128' cy='128' r='128' fill='%232775CA'/%3E%3Cpath fill='%23FFFFFF' d='M104,217c0,3-2.4,4.7-5.2,3.8C60,208.4,32,172.2,32,129.3c0-42.8,28-79.1,66.8-91.5c2.9-0.9,5.2,0.8,5.2,3.8v7.5c0,2-1.5,4.3-3.4,5C69.9,65.4,48,94.9,48,129.3c0,34.5,21.9,63.9,52.6,75.1c1.9,0.7,3.4,3,3.4,5V217z'/%3E%3Cpath fill='%23FFFFFF' d='M136,189.3c0,2.2-1.8,4-4,4h-8c-2.2,0-4-1.8-4-4v-12.6c-17.5-2.4-26-12.1-28.3-25.5c-0.4-2.3,1.4-4.3,3.7-4.3h9.1c1.9,0,3.5,1.4,3.9,3.2c1.7,7.9,6.3,14,20.3,14c10.3,0,17.7-5.8,17.7-14.4c0-8.6-4.3-11.9-19.5-14.4c-22.4-3-33-9.8-33-27.3c0-13.5,10.3-24.1,26.1-26.3V69.3c0-2.2,1.8-4,4-4h8c2.2,0,4,1.8,4,4v12.7c12.9,2.3,21.1,9.6,23.8,21.8c0.5,2.3-1.3,4.4-3.7,4.4h-8.4c-1.8,0-3.3-1.2-3.8-2.9c-2.3-7.7-7.8-11.1-17.4-11.1c-10.6,0-16.1,5.1-16.1,12.3c0,7.6,3.1,11.4,19.4,13.7c22,3,33.4,9.3,33.4,28c0,14.2-10.6,25.7-27.1,28.3V189.3z'/%3E%3Cpath fill='%23FFFFFF' d='M157.2,220.8c-2.9,0.9-5.2-0.8-5.2-3.8v-7.5c0-2.2,1.3-4.3,3.4-5c30.6-11.2,52.6-40.7,52.6-75.1c0-34.5-21.9-63.9-52.6-75.1c-1.9-0.7-3.4-3-3.4-5v-7.5c0-3,2.4-4.7,5.2-3.8C196,50.2,224,86.5,224,129.3C224,172.2,196,208.4,157.2,220.8z'/%3E%3C/svg%3E";
  var ICON_RNEAR_DATA = "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzIwMjE2XzIyNzQpIj4KPGNpcmNsZSBjeD0iMTYiIGN5PSIxNiIgcj0iMTUuNSIgZmlsbD0iYmxhY2siIHN0cm9rZT0iIzRDNEM0QyIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTEwLjY1NTEgMTEuOTg3MlYyMC4wOTY4TDE0LjY3MTcgMTYuOTk4NEwxNS4wNzMzIDE3LjM2MjFMMTEuNzA1MiAyMi4yNTk5QzEwLjQ1MzcgMjMuNDQ1MiA4LjI0NTEyIDIyLjY0MzIgOC4yNDUxMiAyMS4wMDM1VjEwLjk5MDhDOC4yNDUxMiA5LjI5NDg4IDEwLjU4MyA4LjUyMjM3IDExLjc4OTYgOS44MTk2M0wyMS4wOTgzIDE5LjgyNzdWMTIuMDUwOUwxNy40ODMzIDE0LjgxNjVMMTcuMDgxNyAxNC40NTI5TDE5Ljk0NjUgOS44ODA5MkMyMS4xNDIyIDguNTU5NjMgMjMuNTA4MiA5LjMyNTE0IDIzLjUwODIgMTEuMDMzM1YyMC44MjQxQzIzLjUwODIgMjIuNTIwMSAyMS4xNzA0IDIzLjI5MjYgMTkuOTYzNyAyMS45OTUzTDEwLjY1NTEgMTEuOTg3MloiIGZpbGw9IiMwMEY3QTUiLz4KPC9nPgo8ZGVmcz4KPGNsaXBQYXRoIGlkPSJjbGlwMF8yMDIxNl8yMjc0Ij4KPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiBmaWxsPSJ3aGl0ZSIvPgo8L2NsaXBQYXRoPgo8L2RlZnM+Cjwvc3ZnPgo=";
  var ICON_RHEA_DATA = "data:image/png;base64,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";
  var ICON_XRHEA_DATA = "data:image/png;base64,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";
  var ICON_ORHEA_DATA = "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIHZpZXdCb3g9IjAgMCAyMCAyMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzIxNDcyXzc0MjIpIj4KPHBhdGggZD0iTTEwIDAuMzQ5NjA5QzE1LjMyOTYgMC4zNDk2MDkgMTkuNjUwNCA0LjY3MDQ1IDE5LjY1MDQgMTBDMTkuNjUwNCAxNS4zMjk1IDE1LjMyOTYgMTkuNjUwNCAxMCAxOS42NTA0QzQuNjcwNDUgMTkuNjUwNCAwLjM0OTYwOSAxNS4zMjk1IDAuMzQ5NjA5IDEwQzAuMzQ5NjA5IDQuNjcwNDYgNC42NzA0NSAwLjM0OTYyMiAxMCAwLjM0OTYwOVoiIGZpbGw9IiMwOTEyMUEiIHN0cm9rZT0iIzRDNEM0QyIgc3Ryb2tlLXdpZHRoPSIwLjciLz4KPHBhdGggZD0iTTEwLjEwNjQgMTUuNDYwOUwxMS4zODY3IDE2LjUyNjRMMTEuMDUzNyAxNi44MTI1TDEwLjA3ODEgMTUuNDk5TDkuMTAzNTIgMTYuODEyNUw4Ljc3MDUxIDE2LjUyNjRMMTAuMDQ5OCAxNS40NjA5TDkuOTU3MDMgMTUuMzM1OUwxMC4wNzgxIDE1LjQzNjVMMTAuMjAwMiAxNS4zMzU5TDEwLjEwNjQgMTUuNDYwOVpNNy41MzIyMyAxMy40MzE2QzguOTQzMjMgMTMuODEyNiA5LjcwOTM5IDE0LjgyODYgOS45MTYwMiAxNS4yODkxQzkuODkxNDUgMTUuMjg0MyA5Ljg2NzIzIDE1LjI3NjkgOS44NDI3NyAxNS4yNzE1QzguODg4NTEgMTUuOTkyNyA3LjQxMTc0IDE2LjA4NDQgNi44OTE2IDE1LjgxNTRDNy45MDg3NCAxNS4xNDM1IDguOTYwNjcgMTUuMTAyMyA5LjU2MTUyIDE1LjE5MzRDOC41MjkwMSAxNC44NDkxIDcuNjYwNzQgMTMuOTQ1MiA3LjUzMjIzIDEzLjQzMTZaTTEyLjYyODkgMTMuNDMxNkMxMi41MDAxIDEzLjk0NjQgMTEuNjI3NSAxNC44NTI4IDEwLjU5MTggMTUuMTk1M0MxMS4xOTAxIDE1LjEwMTQgMTIuMjUwOSAxNS4xMzggMTMuMjc2NCAxNS44MTU0QzEyLjc1NTkgMTYuMDg0NiAxMS4yNzc0IDE1Ljk5MjkgMTAuMzIzMiAxNS4yNzA1QzEwLjI5NzEgMTUuMjc2NCAxMC4yNzE0IDE1LjI4NCAxMC4yNDUxIDE1LjI4OTFDMTAuNDUxOSAxNC44Mjg2IDExLjIxOCAxMy44MTI2IDEyLjYyODkgMTMuNDMxNlpNMTEuNzE2OCAxNC44NDQ3QzEyLjAzNDkgMTQuNjgwNSAxMy4wODE4IDE0LjQyMTYgMTMuODkyNiAxNC45Mjc3QzEzLjU2MDkgMTUuMTgxNiAxMi40NzM0IDE1LjIzOSAxMS43MTY4IDE0Ljg0NDdaTTUuOTQxNDEgMTQuOTA3MkM2LjgwOTk0IDE0LjM2NDkgNy45MzE5MiAxNC42NDE1IDguMjcyNDYgMTQuODE3NEM3LjQ2MjE3IDE1LjIzOTggNi4yOTY5MyAxNS4xNzkxIDUuOTQxNDEgMTQuOTA3MlpNMy45MDYyNSAxMy44MzVDNC4zMzQzOCAxMy42NjE3IDUuODM2NDMgMTMuMzc1NiA2Ljk0NTMxIDE0LjM1MTZDNi42NTIyOCAxNC41Mzg2IDQuNzA3MjcgMTQuNTQgMy45MDYyNSAxMy44MzVaTTEzLjIxNDggMTQuMzUxNkMxNC4zMjM3IDEzLjM3NTYgMTUuODI1NyAxMy42NjE3IDE2LjI1MzkgMTMuODM1QzE1LjQ1MjUgMTQuNTQgMTMuNTA2OSAxNC41Mzg3IDEzLjIxNDggMTQuMzUxNlpNNS44MTkzNCAxMS43Njc2QzYuMjMyOTEgMTEuOTc0NCA3LjQzOTM4IDEyLjkxMDkgNy40Mzk0NSAxNC4zODY3QzcuMTA1MyAxNC4yOTA3IDUuODE5NDggMTIuODM0MSA1LjgxOTM0IDExLjc2NzZaTTE0LjM1MTYgMTEuNzY3NkMxNC4zNTE0IDEyLjgzNDQgMTMuMDY0MiAxNC4yOTE1IDEyLjczMDUgMTQuMzg2N0MxMi43MzA1IDEyLjkxMDUgMTMuOTM4MyAxMS45NzQxIDE0LjM1MTYgMTEuNzY3NlpNMy45MDYyNSAxMi4xMjIxQzQuMzY4MTMgMTIuMTE3NCA1Ljg3MDcgMTIuNDAwMiA2LjU0NDkyIDEzLjcxMzlDNi4yMDQwOCAxMy43ODA5IDQuMzkzNDIgMTMuMDcxMiAzLjkwNjI1IDEyLjEyMjFaTTE2LjI1MzkgMTIuMTIyMUMxNS43NjY1IDEzLjA3MTMgMTMuOTU1NiAxMy43ODEyIDEzLjYxNTIgMTMuNzEzOUMxNC4yODkzIDEyLjQwMDEgMTUuNzkxOCAxMi4xMTc1IDE2LjI1MzkgMTIuMTIyMVpNNC45NjI4OSAxMC4yODcxQzUuMzAyOTkgMTAuNzAyNiA1LjYwOTY1IDExLjQzMjMgNS4yMTA5NCAxMi4zNDY3QzUuMDI5OTUgMTIuMTk3NyA0LjY3NDg0IDEwLjk0ODEgNC45NjI4OSAxMC4yODcxWk0xNS4yNDggMTAuMzk0NUMxNS41MTY2IDExLjAxMTUgMTUuMTg0NSAxMi4xNzc0IDE1LjAxNTYgMTIuMzE2NEMxNC42NDM2IDExLjQ2MjkgMTQuOTMwNSAxMC43ODIyIDE1LjI0OCAxMC4zOTQ1Wk0yLjk2ODc1IDEwLjM3MTFDMy42MzgwNyAxMC40NzYzIDQuNTQwNjcgMTAuOTA1NiA0LjkzNDU3IDEyLjEwMDZDNC42Mzg5NSAxMi4xMTIzIDMuMzAyMjEgMTEuNTI4NSAyLjk2ODc1IDEwLjM3MTFaTTE3LjIwNyAxMC4zNzExQzE2Ljg3MzYgMTEuNTI4NSAxNS41MzY3IDEyLjExMjQgMTUuMjQxMiAxMi4xMDA2QzE1LjYzNTEgMTAuOTA1NiAxNi41Mzc3IDEwLjQ3NjMgMTcuMjA3IDEwLjM3MTFaTTMuMzMzMDEgOC43Mjc1NEMzLjkzNzYyIDkuMDMzMDYgNC42NjQ0NiA5LjcxODQyIDQuNjcxODggMTAuOTc2NkM0LjM4NzAzIDEwLjg5NzEgMy4yOTQ0OSA5LjkzMTM1IDMuMzMzMDEgOC43Mjc1NFpNMTYuODI0MiA4LjcyNzU0QzE2Ljg2MjcgOS45MzA3NiAxNS43NzE4IDEwLjg5NjIgMTUuNDg2MyAxMC45NzY2QzE1LjQ5MzcgOS43MTg1MyAxNi4yMTk2IDkuMDMzMSAxNi44MjQyIDguNzI3NTRaTTUuNTQ5OCA3Ljc2MzY3QzUuNjk1MzcgOC40MjQ3NiA1LjYyMzk0IDkuNDIwMTEgNC42NTMzMiAxMC4yMjE3QzQuNTM0OTQgOS45NTAzIDQuNTkyNTkgOC40OTUxNCA1LjU0OTggNy43NjM2N1pNMTQuNjA3NCA3Ljc2MzY3QzE1LjU2NDQgOC40OTUxIDE1LjYyMjIgOS45NTAxMyAxNS41MDM5IDEwLjIyMTdDMTQuNTMzMiA5LjQyMDEgMTQuNDYxOSA4LjQyNDc4IDE0LjYwNzQgNy43NjM2N1pNMy4zODM3OSA2LjkwOTE4QzMuOTE3MzYgNy4zMjYzNyA0LjU3NjU4IDguMDU0NSA0LjMzODg3IDkuMjkwMDRDNC4wNzQ2MSA5LjE1NjE2IDMuMTExOTMgOC4wODIwMSAzLjM4Mzc5IDYuOTA5MThaTTE2Ljc3NzMgNi45MDkxOEMxNy4wNDk0IDguMDgyNDUgMTYuMDg2MiA5LjE1NjcgMTUuODIyMyA5LjI5MDA0QzE1LjU4NDcgOC4wNTQ3OSAxNi4yNDM4IDcuMzI2NDEgMTYuNzc3MyA2LjkwOTE4Wk0xNS41NTc2IDYuMTg5NDVDMTYuMTQ5MyA2Ljk0MzE4IDE1LjgxNzEgOC4wNDE2NyAxNS42NzE5IDguMjI2NTZDMTUuMjI3NSA3LjQ0NjY5IDE1LjQxNzYgNi42NTA4OSAxNS41NTc2IDYuMTg5NDVaTTQuNjEyMyA2LjE3NDhDNC43NTI4MiA2LjYzODEgNC45NDIwMiA3LjQzNjEyIDQuNDk2MDkgOC4yMTg3NUM0LjM1MDE3IDguMDMxODEgNC4wMTg3NyA2LjkzMDgyIDQuNjEyMyA2LjE3NDhaTTYuODkyNTggNi4wNTU2NkM2LjYyNDk1IDYuNTk5ODMgNi4xMTU0NSA3LjQ5MzIxIDUuMDM3MTEgNy44MjkxQzUuMDYyOTQgNy41MzQwMSA1LjcwMTg4IDYuMjQxMTYgNi44OTI1OCA2LjA1NTY2Wk0xMy4yNzY0IDYuMDU1NjZDMTQuNDY2OCA2LjI0MTQyIDE1LjEwNSA3LjUzNCAxNS4xMzA5IDcuODI5MUMxNC4wNTI2IDcuNDkzMjEgMTMuNTQ0IDYuNTk5ODQgMTMuMjc2NCA2LjA1NTY2Wk01LjU0Njg4IDQuMzM4ODdDNS44NTg5OCA0Ljg2MTgyIDUuODU5MzIgNi4wNTIxNyA1LjE0NDUzIDYuOTU3MDNDNC45NzQwNyA2LjcxNTQ2IDQuNzU1NzkgNS4yNDc0OCA1LjU0Njg4IDQuMzM4ODdaTTE0LjYxMTMgNC4zMzg4N0MxNS40MDI0IDUuMjQ3NDYgMTUuMTg0MSA2LjcxNTM3IDE1LjAxMzcgNi45NTcwM0MxNC4yOTg5IDYuMDUyMTYgMTQuMjk5MiA0Ljg2MTgyIDE0LjYxMTMgNC4zMzg4N1pNNy4yNDQxNCA0LjEzOTY1QzcuMjg0MDcgNC43NDcyOSA2Ljc0MjAzIDUuODA3OSA1LjY5MzM2IDYuMjg5MDZDNS42NTE0IDUuOTk2NTggNi4xMjU4MiA0LjU4OTU1IDcuMjQ0MTQgNC4xMzk2NVpNMTIuOTIxOSA0LjEzOTY1QzE0LjA0IDQuNTg5NjcgMTQuNTE0NiA1Ljk5NjYgMTQuNDcyNyA2LjI4OTA2QzEzLjQyNCA1LjgwNzg5IDEyLjg4MTkgNC43NDcyOSAxMi45MjE5IDQuMTM5NjVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNOC42NjM5MSA2LjQ5MDUyTDguNTI3MjkgNi45Mzg2N0w5LjIxMjEyIDYuOTEwNjRMOS4yNzQzIDYuNjk3OUM5LjI3MTU2IDYuNTgzMzYgOS4xMjMzMSA2LjAyNTEyIDkuMDk4OTEgNS45MzM5NkM5LjA5ODU4IDUuOTMwNTYgOS4wOTc1NSA1LjkyNjE0IDkuMDk1NTMgNS45MjA1MkM4Ljk3NDg3IDYuMDA5NjcgOC42NjM5MSA2LjQ5MDUyIDguNjYzOTEgNi40OTA1MloiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGQ9Ik04LjQ2MDY1IDcuMzY2MDdMOC4xNTQ0MiA4LjM1NTk4TDguNjg1MzIgOS4zOTQ4N0w5LjQ3ODE3IDkuNDYwMTVMOS44NDc0NCA4Ljk2MTk5TDkuODQwMTMgOC4zODg5NUw5LjU0MTEzIDcuNTQwNTlMOC40NjA2NSA3LjM2NjA3WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZD0iTTcuMDg0OTUgOC4yMTYxN0w3LjIwNzUxIDguMDc4MjhMNy4zMDg0NCA4LjQyNDUxTDcuNDQyNTEgOC43OTk2M0w3LjM4MDUxIDguODk1MTNMNi45NTIyNiA5LjAzODUzTDYuODIzNTggOC44NTUwM0w3LjA4NDk1IDguMjE2MTdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNNi45NzA1NyAxMC4zMTUzTDYuNzg4MDkgOS40NzM4Nkw3Ljg5NzAzIDkuMTcxOTNMOC42OTM1OCAxMC4zMDc5TDcuODk3MDMgMTEuMTc5Mkw2Ljk3MDU3IDEwLjMxNTNaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNMTAuNjQwNiA2LjA4MzQzTDEwLjc1MTIgNS44MzQ5NkwxMS4zMjEyIDYuNjQ3ODJMMTEuMjY4OCA2LjcwMjYxTDEwLjc4MjIgNi44NTM5N0wxMC42NjIzIDYuNTgxNDdMMTAuNjQwNiA2LjA4MzQzWiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZD0iTTEwLjMxMDkgOC4zOTU1NUwxMC41Njg1IDcuMjYwMDlMMTEuNDI5OCA3LjEyNzc0TDEyLjAwMzkgOC4xMDg4NEwxMS43NDE0IDkuMTc2NDJMMTEuMzQwMiA5LjQ1NzIyTDEwLjcwNzkgOS4yODY2OEwxMC4zMTA5IDguMzk1NTVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNNy45MjkxIDExLjc3N0w4Ljg5NDIgMTAuOTQ1Nkw5Ljg1OTI2IDkuODMwNTZMMTEuMDIyNyAxMC4xOTM0TDExLjc2OTggMTEuMjU4OUwxMi41NDg3IDEyLjQ1ODZMMTEuOTU2NyAxMi45NDMzTDEwLjIwMTcgMTMuMzExM0w3Ljk3MDIgMTIuODY4Nkw3LjcyOTA3IDEyLjIwMDdMNy45MjkxIDExLjc3N1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGQ9Ik0xMi45MjYzIDcuODA1NjRMMTIuODcxMyA4LjEyOTMyTDEyLjgzMzIgOC40MDA0NkwxMy4zMzk5IDguNjIxNDJMMTMuNDAyNSA4LjE5NTA4TDEzLjEwMzIgNy44ODU1NEwxMi45MjYzIDcuODA1NjRaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNMTIuNDg5MyA4LjkzMTMyTDExLjYxNTYgMTAuMTkzM0wxMi4zMzQ3IDExLjE3OTJMMTIuNzI2NiAxMS4yMDVMMTMuNDAyNCA5Ljg3ODA5TDEzLjE4ODIgOS4yNjA2MkwxMi40ODkzIDguOTMxMzJaIiBmaWxsPSJ3aGl0ZSIvPgo8L2c+CjxkZWZzPgo8Y2xpcFBhdGggaWQ9ImNsaXAwXzIxNDcyXzc0MjIiPgo8cmVjdCB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIGZpbGw9IndoaXRlIi8+CjwvY2xpcFBhdGg+CjwvZGVmcz4KPC9zdmc+Cg==";
  var ICON_STNEAR_DATA = "data:image/svg+xml;utf8,%3csvg width='96' height='96' viewBox='0 0 96 96' fill='none' xmlns='http://www.w3.org/2000/svg'%3e%3crect width='96' height='96' rx='48' fill='white'/%3e%3cpath fill-rule='evenodd' clip-rule='evenodd' d='M48.0006 20L41.2575 26.7431L48.0006 33.4862L54.7437 26.7431L48.0006 20ZM37.281 30.7188L30.7144 37.2853L47.9998 54.5707L65.2851 37.2853L58.7186 30.7188L47.9998 41.4376L37.281 30.7188ZM26.7384 41.261L19.9953 48.0041L47.9995 76.0083L76.0037 48.0041L69.2606 41.2611L47.9995 62.5221L26.7384 41.261Z' fill='%23231B51'/%3e%3c/svg%3e";
  var ICON_LINEAR_DATA = "data:image/svg+xml;utf8,%3Csvg width='40' height='40' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M30.74 28.78c.21-.36.32-.78.32-1.21v-6.33c0-.24-.06-.46-.17-.66-.12-.21-.28-.38-.48-.49l-16.86-9.77c-.35-.2-.73-.31-1.13-.32-.64 0-1.24.26-1.69.72-.45.45-.7 1.07-.71 1.71v6.39c0 .24.06.47.18.67.11.21.28.37.48.48l16.82 9.71c.36.22.77.32 1.19.32.41 0 .82-.12 1.19-.33.36-.21.66-.52.86-.89zm.32-16.27c0-.42-.1-.84-.29-1.21-.2-.38-.49-.7-.85-.93-.36-.22-.78-.34-1.21-.34-.42 0-.84.12-1.21.34l-4.97 2.81c-.04.02-.08.07-.1.12-.03.04-.04.1-.04.14 0 .06.01.11.04.16.02.04.06.08.1.1l8.05 4.62c.05.02.1.04.15.04.05 0 .1-.02.15-.05.04-.02.08-.06.11-.11.02-.04.04-.1.03-.15l.04-5.54zM10.05 27.5c-.01.43.08.86.28 1.23.2.38.49.7.85.93.36.22.78.34 1.2.34.42 0 .83-.12 1.2-.34l4.92-2.85c.04-.02.08-.06.1-.11.03-.04.05-.1.05-.15 0-.05-.02-.11-.05-.15-.02-.05-.06-.09-.1-.12l-8.05-4.6c-.05-.03-.09-.04-.15-.04-.05 0-.1.01-.15.04-.05.02-.08.07-.11.12-.02.04-.04.09-.04.14l.05 5.56z' fill='url(%23paint0_linear_186_370)'/%3E%3Cdefs%3E%3ClinearGradient id='paint0_linear_186_370' x1='11.135' y1='11.152' x2='30.145' y2='30.457' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%231BB3CC'/%3E%3Cstop offset='1' stop-color='%23824ACC'/%3E%3C/linearGradient%3E%3C/defs%3E%3C/svg%3E";
  var ICON_NEARX_DATA = "data:image/svg+xml;utf8,%3Csvg width='24' height='24' viewBox='0 0 24 24' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M24 12C24 18.6274 18.6274 24 12 24C5.37258 24 0 18.6274 0 12C0 5.37258 5.37258 0 12 0C18.6274 0 24 5.37258 24 12ZM17.1421 21.3847L21.3848 17.1421L19.3669 15.1243C18.5576 17.0302 17.0303 18.5576 15.1243 19.3669L17.1421 21.3847ZM9.4329 19.5792C7.45318 18.9089 5.82112 17.4847 4.87847 15.6484L3.24263 17.2842L7.48527 21.5269L9.4329 19.5792ZM4.63307 8.87568C5.4424 6.96973 6.96977 5.44237 8.87573 4.63305L7.24263 2.99995L2.99999 7.24259L4.63307 8.87568ZM15.6484 4.87847L17.3848 3.14209L21.6274 7.38473L19.5792 9.4329C18.9089 7.45318 17.4847 5.82112 15.6484 4.87847Z' fill='%232FA8AF'/%3E%3Cpath d='M8.00119 11.9921C8.00119 11.0268 8.00119 10.0615 8.00119 9.09612C8.00119 8.50505 8.16497 8.1743 8.56285 8.05781C8.97778 7.93628 9.40619 7.97917 9.79565 8.45228C11.3533 10.3447 12.9343 12.218 14.5092 14.0959C14.5692 14.1676 14.6117 14.3122 14.734 14.2626C14.8496 14.2157 14.7858 14.0805 14.786 13.9878C14.7904 12.6326 14.7898 11.2774 14.7868 9.92226C14.7868 9.83668 14.838 9.7162 14.7271 9.67372C14.6401 9.64029 14.5824 9.74185 14.522 9.79358C14.0492 10.1981 13.5804 10.6073 13.1088 11.0133C13.0208 11.089 12.9332 11.2118 12.8002 11.1012C12.6657 10.9894 12.7696 10.8872 12.8364 10.7881C13.3547 10.0186 13.8728 9.24898 14.3909 8.47919C14.6656 8.07085 15.0079 7.92282 15.4056 8.04141C15.786 8.15475 15.9986 8.48592 15.9992 8.97668C16.0007 10.0905 15.9996 11.2045 15.9996 12.3183C15.9996 13.2094 16.0003 14.1005 15.9994 14.9916C15.999 15.4826 15.8137 15.798 15.4512 15.9324C15.0256 16.0901 14.5767 15.9683 14.2734 15.6058C12.6823 13.705 11.0924 11.8029 9.50198 9.90144C9.46029 9.85161 9.42303 9.7961 9.37377 9.75489C9.28998 9.68487 9.21967 9.68108 9.21314 9.81797C9.20999 9.88273 9.21188 9.94791 9.21188 10.0129C9.21188 11.3496 9.21062 12.6862 9.2142 14.0227C9.21441 14.1186 9.15609 14.2557 9.26114 14.3038C9.38093 14.3587 9.45061 14.2178 9.52998 14.1503C9.98259 13.7651 10.4291 13.3728 10.8805 12.9859C10.9729 12.9066 11.0626 12.7651 11.208 12.8973C11.3402 13.0176 11.2213 13.1196 11.159 13.2127C10.6323 13.9989 10.1032 14.7837 9.57145 15.5663C9.32788 15.9248 8.9881 16.056 8.61085 15.9488C8.23739 15.8428 8.00498 15.5246 8.00287 15.0827C7.99761 14.0523 8.00119 13.022 8.00119 11.9917V11.9921Z' fill='white'/%3E%3C/svg%3E";
  var TOKEN_ICON_MAP = {
    NEAR: ICON_NEAR_DATA,
    WNEAR: ICON_NEAR_DATA,
    BNEAR: ICON_NEAR_DATA,
    RNEAR: ICON_RNEAR_DATA,
    RHEA: ICON_RHEA_DATA,
    XRHEA: ICON_XRHEA_DATA,
    ORHEA: ICON_ORHEA_DATA,
    STNEAR: ICON_STNEAR_DATA,
    LINEAR: ICON_LINEAR_DATA,
    NEARX: ICON_NEARX_DATA,
    ETH: ICON_ETH_DATA,
    WETH: ICON_ETH_DATA,
    AETHWETH: ICON_ETH_DATA,
    STETH: ICON_STETH_DATA,
    WSTETH: "https://coin-images.coingecko.com/coins/images/18834/large/wstETH.png?1696518295",
    BTC: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/bitcoin/info/logo.png",
    WBTC: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599/logo.png",
    CBBTC: "https://assets.coingecko.com/coins/images/40143/standard/cbbtc.webp",
    SOL: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/info/logo.png",
    WSOL: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/info/logo.png",
    JITOSOL: "https://static.datapi.jup.ag/token-icons/86932ec91f48cf380c8b694112b68ec9c18528deecfb82b11a88dadd927c2c6e.webp",
    JUP: ICON_JUP_DATA,
    "STAKED JUP": ICON_JUP_DATA,
    BONK: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/logo.png",
    WIF: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm/logo.png",
    USDT: ICON_USDT_DATA,
    BUSDT: ICON_USDT_DATA,
    USDC: ICON_USDC_DATA,
    BUSDC: ICON_USDC_DATA,
    USDG: "https://assets.coingecko.com/coins/images/51281/standard/GDN_USDG_Token_200x200.png",
    USDE: ICON_SUSDE_DATA,
    DAI: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x6B175474E89094C44Da98b954EedeAC495271d0F/logo.png",
    BNB: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/smartchain/info/logo.png",
    WBNB: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/smartchain/info/logo.png",
    CAKE: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/smartchain/assets/0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82/logo.png",
    ARB: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/arbitrum/assets/0x912CE59144191C1204E64559FE8253a0e49E6548/logo.png",
    OP: "https://coin-images.coingecko.com/coins/images/25244/large/Token.png?1774456081",
    BASE: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/info/logo.png",
    ARC: "https://raw.githubusercontent.com/ulyanas/frontend-configs/add-usdc-eurc-latest-token-icons/configs/network-icons/arc-dark.svg",
    UNI: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984/logo.png",
    AERO: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/assets/0x940181a94A35A4569E4529A3CDfB74e38FD98631/logo.png",
    HYPE: "https://assets.coingecko.com/coins/images/50882/standard/hyperliquid.jpg",
    WHYPE: "https://assets.coingecko.com/coins/images/50882/standard/hyperliquid.jpg",
    PONS: "https://storage.googleapis.com/ks-setting-1d682dca/99cb6fd9-ad94-4b7c-a722-d445a9b9ceef1784090007449.jpg",
    TRX: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/tron/info/logo.png",
    XRP: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ripple/info/logo.png",
    DOGE: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/doge/info/logo.png",
    SUI: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/sui/info/logo.png",
    TON: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ton/info/logo.png",
    APT: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/aptos/info/logo.png",
    CASHCAT: "https://coin-images.coingecko.com/coins/images/102174280/large/cashcat-logo.jpg?1782922765",
    QTC: QTC_OFFICIAL_ICON_URL,
    XAUT: "https://coin-images.coingecko.com/coins/images/10481/large/logo.png?1774627372",
    BOME: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82/logo.png",
    GNO: "https://coin-images.coingecko.com/coins/images/662/large/logo_square_simple_300px.png?1696501854",
    COW: "https://coin-images.coingecko.com/coins/images/24384/large/CoW-token_logo.png?1719524382",
    SAFE: "https://coin-images.coingecko.com/coins/images/27032/large/Artboard_1_copy_8circle-1.png?1696526084",
    AAVE: "https://coin-images.coingecko.com/coins/images/12645/large/aave-token-round.png?1720472354",
    LINK: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x514910771AF9Ca656af840dff83E8264EcF986CA/logo.png",
    STRK: "https://coin-images.coingecko.com/coins/images/26433/large/starknet.png?1696525507",
    BERA: "https://coin-images.coingecko.com/coins/images/25235/large/BERA.png?1738822008",
    OKB: "https://coin-images.coingecko.com/coins/images/4463/large/WeChat_Image_20220118095654.png?1696505053",
    POL: "https://coin-images.coingecko.com/coins/images/32440/large/pol.png?1759114181",
    KAITO: "https://coin-images.coingecko.com/coins/images/54411/large/Qm4DW488_400x400.jpg?1739552780",
    GRAM: "https://coin-images.coingecko.com/coins/images/17980/large/Gram_Circular_Badge.png?1781524778",
    AVAX: "https://coin-images.coingecko.com/coins/images/12559/large/Avalanche_Circle_RedWhite_Trans.png?1696512369",
    XLM: "https://coin-images.coingecko.com/coins/images/100/large/fmpFRHHQ_400x400.jpg?1735231350",
    ADA: "https://coin-images.coingecko.com/coins/images/975/large/cardano.png?1696502090",
    LTC: "https://coin-images.coingecko.com/coins/images/2/large/litecoin.png?1696501400",
    SPX: "https://coin-images.coingecko.com/coins/images/31401/large/centeredcoin_%281%29.png?1737048493",
    BCH: "https://coin-images.coingecko.com/coins/images/780/large/bitcoin-cash-circle.png?1696501932",
    SHIB: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE/logo.png",
    PEPE: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x6982508145454Ce325dDbE47a25d4ec3d2311933/logo.png",
    PENGU: "https://coin-images.coingecko.com/coins/images/52622/large/PUDGY_PENGUINS_PENGU_PFP.png?1733809110",
    ALEO: "https://coin-images.coingecko.com/coins/images/27916/large/secondary-icon-dark.png?1726770428",
    DASH: "https://coin-images.coingecko.com/coins/images/19/large/dash-logo.png?1696501423",
    BRETT: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/assets/0x532f27101965dd16442E59d40670FaF5eBB142E4/logo.png",
    GMX: "https://coin-images.coingecko.com/coins/images/18323/large/arbit.png?1696517814",
    MOG: "https://coin-images.coingecko.com/coins/images/31059/large/MOG_LOGO_200x200.png?1696529893",
    MOVE: "https://coin-images.coingecko.com/coins/images/39345/large/movement-testnet-token.png?1721878759",
    EURC: "https://storage.googleapis.com/ks-setting-1d682dca/3cb13e14-b165-4305-a272-d4fa03ca58051789468881141.png",
    WUSDC: ICON_USDC_DATA,
    XYUSDC: ICON_USDC_DATA,
    USYC: ICON_USDC_DATA,
    CIRBTC: "https://storage.googleapis.com/ks-setting-1d682dca/0ec4d0f8-8eee-4c73-a496-9582ee163b4f1789469942218.png",
    RAY: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R/logo.png",
    ORCA: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE/logo.png",
    PYTH: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3/logo.png",
    JTO: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL/logo.png",
    TRUMP: "https://assets.coingecko.com/coins/images/53746/standard/trump.png",
    FARTCOIN: "https://assets.coingecko.com/coins/images/50891/standard/fart.jpg",
    POPCAT: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr/logo.png",
    MEW: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5/logo.png",
    RENDER: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof/logo.png",
    HNT: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux/logo.png",
    MSOL: ICON_MSOL_DATA,
    KMNO: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS/logo.png",
    DRIFT: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7/logo.png",
    GRASS: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs/logo.png",
    W: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/assets/85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ/logo.png",
    VIRTUAL: "https://assets.coingecko.com/coins/images/34057/standard/LOGOMARK.png",
    DEGEN: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/assets/0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed/logo.png",
    PENDLE: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x808507121B80c02388fAd14726482e061B8da827/logo.png",
    FDUSD: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/smartchain/assets/0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409/logo.png",
    BTCB: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/smartchain/assets/0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c/logo.png",
    LDO: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32/logo.png",
    CRV: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xD533a949740bb3306d119CC777fa900bA034cd52/logo.png",
    MKR: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2/logo.png",
    ENS: "https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72/logo.png",
    MORPHO: "https://assets.coingecko.com/coins/images/29837/standard/Morpho-token-icon.png",
    NVDAX: "https://static.datapi.jup.ag/token-icons/5550a81a36c9cce2af5d8b738bcf665c7b4da250a4652dd025107a5d6f0b9458.webp",
    TSLAX: "https://static.datapi.jup.ag/token-icons/e1d90902b191d70826c331e81dee1c19bf7d8884e436626153ff09397c36d278.webp",
    AAPLX: "https://xstocks-metadata.backed.fi/logos/tokens/AAPLx.png",
    MSFTX: "https://static.datapi.jup.ag/token-icons/01cc89d2a92ce9845c11e410e1b21614cc211f65239934b3c54d95cf06a84910.webp",
    GOOGLX: "https://static.datapi.jup.ag/token-icons/12d3b57880ed15dda32a5f89564aa9adf6e30f5dd8a44d1a645b3dc00f7e45be.webp",
    AMZNX: "https://xstocks-metadata.backed.fi/logos/tokens/AMZNx.png",
    METAX: "https://static.datapi.jup.ag/token-icons/a636a567e1cfdaa487635e36e24467d111a7bdd6f072b41eb41bea784088e9ab.webp",
    SPYX: "https://static.datapi.jup.ag/token-icons/4d04cfdd8396f0c9274d49f135a458b7d4726cc098e3fc69bb3b4124eb24a2f2.webp",
    QQQX: "https://xstocks-metadata.backed.fi/logos/tokens/QQQx.png",
    MSTRX: "https://static.datapi.jup.ag/token-icons/80e0f9b2b1a97b8aee2ce90f161e9c9557f9afdb81abc86e2d543197e996d470.webp",
    COINX: "https://xstocks-metadata.backed.fi/logos/tokens/COINx.png",
    PLTRX: "https://xstocks-metadata.backed.fi/logos/tokens/PLTRx.png",
    HOODX: "https://static.datapi.jup.ag/token-icons/35dabd90c89a9488aa7ba2f75c9d674e30c54f6c3934e4ac1c593070c3bcda1b.webp",
    CRCLX: "https://static.datapi.jup.ag/token-icons/9dd17a6ce597b2622a41682672f1db6b9bd78c462405d5d19f2ecf7ca821e9cc.webp",
    GLDX: "https://static.datapi.jup.ag/token-icons/4b57f2ddf52a0b96ed41fa9678f5540a6f08ca0aa81e735a884c8106e7ea8add.webp",
    SPCXX: "https://static.datapi.jup.ag/token-icons/408050c7fcb89ee19487cf7b549476b645151a6bb777dc925bba09fb49eb69e1.webp",
    NVDA: "https://static.datapi.jup.ag/token-icons/5550a81a36c9cce2af5d8b738bcf665c7b4da250a4652dd025107a5d6f0b9458.webp",
    TSLA: "https://static.datapi.jup.ag/token-icons/e1d90902b191d70826c331e81dee1c19bf7d8884e436626153ff09397c36d278.webp",
    AAPL: "https://xstocks-metadata.backed.fi/logos/tokens/AAPLx.png",
    MSFT: "https://static.datapi.jup.ag/token-icons/01cc89d2a92ce9845c11e410e1b21614cc211f65239934b3c54d95cf06a84910.webp",
    GOOGL: "https://static.datapi.jup.ag/token-icons/12d3b57880ed15dda32a5f89564aa9adf6e30f5dd8a44d1a645b3dc00f7e45be.webp",
    AMZN: "https://xstocks-metadata.backed.fi/logos/tokens/AMZNx.png",
    META: "https://static.datapi.jup.ag/token-icons/a636a567e1cfdaa487635e36e24467d111a7bdd6f072b41eb41bea784088e9ab.webp",
    SPY: "https://static.datapi.jup.ag/token-icons/4d04cfdd8396f0c9274d49f135a458b7d4726cc098e3fc69bb3b4124eb24a2f2.webp",
    USA500: "https://static.datapi.jup.ag/token-icons/4d04cfdd8396f0c9274d49f135a458b7d4726cc098e3fc69bb3b4124eb24a2f2.webp",
    US500: "https://static.datapi.jup.ag/token-icons/4d04cfdd8396f0c9274d49f135a458b7d4726cc098e3fc69bb3b4124eb24a2f2.webp",
    QQQ: "https://xstocks-metadata.backed.fi/logos/tokens/QQQx.png",
    XYZ100: "https://xstocks-metadata.backed.fi/logos/tokens/QQQx.png",
    MSTR: "https://static.datapi.jup.ag/token-icons/80e0f9b2b1a97b8aee2ce90f161e9c9557f9afdb81abc86e2d543197e996d470.webp",
    COIN: "https://xstocks-metadata.backed.fi/logos/tokens/COINx.png",
    PLTR: "https://xstocks-metadata.backed.fi/logos/tokens/PLTRx.png",
    HOOD: "https://static.datapi.jup.ag/token-icons/35dabd90c89a9488aa7ba2f75c9d674e30c54f6c3934e4ac1c593070c3bcda1b.webp",
    CRCL: "https://static.datapi.jup.ag/token-icons/9dd17a6ce597b2622a41682672f1db6b9bd78c462405d5d19f2ecf7ca821e9cc.webp",
    GLD: "https://static.datapi.jup.ag/token-icons/4b57f2ddf52a0b96ed41fa9678f5540a6f08ca0aa81e735a884c8106e7ea8add.webp",
    GOLD: "https://static.datapi.jup.ag/token-icons/4b57f2ddf52a0b96ed41fa9678f5540a6f08ca0aa81e735a884c8106e7ea8add.webp",
    SPCX: "https://static.datapi.jup.ag/token-icons/408050c7fcb89ee19487cf7b549476b645151a6bb777dc925bba09fb49eb69e1.webp",
    SPACEX: "https://static.datapi.jup.ag/token-icons/408050c7fcb89ee19487cf7b549476b645151a6bb777dc925bba09fb49eb69e1.webp",
    SP500: "https://app.hyperliquid.xyz/coins/xyz:SP500.svg",
    SKHX: "https://app.hyperliquid.xyz/coins/xyz:SKHX.svg",
    SOXL: "https://app.hyperliquid.xyz/coins/xyz:SOXL.svg",
    MU: "https://app.hyperliquid.xyz/coins/xyz:MU.svg",
    CL: "https://app.hyperliquid.xyz/coins/xyz:CL.svg",
    BRENTOIL: "https://app.hyperliquid.xyz/coins/xyz:BRENTOIL.svg",
    SILVER: "https://app.hyperliquid.xyz/coins/xyz:SILVER.svg",
    PLATINUM: "https://app.hyperliquid.xyz/coins/xyz:PLATINUM.svg",
    PALLADIUM: "https://app.hyperliquid.xyz/coins/xyz:PALLADIUM.svg",
    ANT: "https://app.hyperliquid.xyz/coins/xyz:ANT.svg",
    AMD: "https://app.hyperliquid.xyz/coins/xyz:AMD.svg",
    INTC: "https://app.hyperliquid.xyz/coins/xyz:INTC.svg",
    ORCL: "https://app.hyperliquid.xyz/coins/xyz:ORCL.svg",
    NFLX: "https://app.hyperliquid.xyz/coins/xyz:NFLX.svg",
    COST: "https://app.hyperliquid.xyz/coins/xyz:COST.svg",
    LLY: "https://app.hyperliquid.xyz/coins/xyz:LLY.svg",
    TSM: "https://app.hyperliquid.xyz/coins/xyz:TSM.svg",
    BABA: "https://app.hyperliquid.xyz/coins/xyz:BABA.svg",
    RIVN: "https://app.hyperliquid.xyz/coins/xyz:RIVN.svg",
    GME: "https://app.hyperliquid.xyz/coins/xyz:GME.svg",
    ASML: "https://app.hyperliquid.xyz/coins/xyz:ASML.svg",
    CRWD: "https://app.hyperliquid.xyz/coins/xyz:CRWD.svg",
    SMH: "https://app.hyperliquid.xyz/coins/xyz:SMH.svg",
    NET: "https://app.hyperliquid.xyz/coins/xyz:NET.svg",
    RDDT: "https://app.hyperliquid.xyz/coins/xyz:RDDT.svg",
    CVX: "https://app.hyperliquid.xyz/coins/xyz:CVX.svg",
    TLT: "https://app.hyperliquid.xyz/coins/xyz:TLT.svg",
    LRCX: "https://app.hyperliquid.xyz/coins/xyz:LRCX.svg",
    UMC: "https://app.hyperliquid.xyz/coins/xyz:UMC.svg",
    GLW: "https://app.hyperliquid.xyz/coins/xyz:GLW.svg",
    ICE: "https://app.hyperliquid.xyz/coins/xyz:ICE.svg",
    ZM: "https://app.hyperliquid.xyz/coins/xyz:ZM.svg",
    DKNG: "https://app.hyperliquid.xyz/coins/xyz:DKNG.svg",
    HIMS: "https://app.hyperliquid.xyz/coins/xyz:HIMS.svg",
    BX: "https://app.hyperliquid.xyz/coins/xyz:BX.svg",
    DELL: "https://app.hyperliquid.xyz/coins/xyz:DELL.svg",
    IBM: "https://app.hyperliquid.xyz/coins/xyz:IBM.svg",
    NOW: "https://app.hyperliquid.xyz/coins/xyz:NOW.svg",
    WDC: "https://app.hyperliquid.xyz/coins/xyz:WDC.svg",
    NOK: "https://app.hyperliquid.xyz/coins/xyz:NOK.svg",
    AMAT: "https://app.hyperliquid.xyz/coins/xyz:AMAT.svg",
    MRVL: "https://app.hyperliquid.xyz/coins/xyz:MRVL.svg",
    SNDK: "https://app.hyperliquid.xyz/coins/xyz:SNDK.svg",
    NBIS: "https://app.hyperliquid.xyz/coins/xyz:NBIS.svg",
    EWY: "https://app.hyperliquid.xyz/coins/xyz:EWY.svg",
    EWJ: "https://app.hyperliquid.xyz/coins/xyz:EWJ.svg",
    EWZ: "https://app.hyperliquid.xyz/coins/xyz:EWZ.svg",
    XLE: "https://app.hyperliquid.xyz/coins/xyz:XLE.svg",
    JPY: "https://app.hyperliquid.xyz/coins/xyz:JPY.svg",
    EUR: "https://app.hyperliquid.xyz/coins/xyz:EUR.svg",
    GBP: "https://app.hyperliquid.xyz/coins/xyz:GBP.svg",
    KR200: "https://app.hyperliquid.xyz/coins/xyz:KR200.svg",
    JP225: "https://app.hyperliquid.xyz/coins/xyz:JP225.svg",
    NIFTY: "https://app.hyperliquid.xyz/coins/xyz:NIFTY.svg",
    SOFTBANK: "https://app.hyperliquid.xyz/coins/xyz:SOFTBANK.svg",
    HYUNDAI: "https://app.hyperliquid.xyz/coins/xyz:HYUNDAI.svg",
    KIOXIA: "https://app.hyperliquid.xyz/coins/xyz:KIOXIA.svg",
    SMSN: "https://app.hyperliquid.xyz/coins/xyz:SMSN.svg",
    USAR: "https://app.hyperliquid.xyz/coins/xyz:USAR.svg",
    CRWV: "https://app.hyperliquid.xyz/coins/xyz:CRWV.svg",
    LITE: "https://app.hyperliquid.xyz/coins/xyz:LITE.svg",
    RKLB: "https://app.hyperliquid.xyz/coins/xyz:RKLB.svg",
    DRAM: "https://app.hyperliquid.xyz/coins/xyz:DRAM.svg",
    CBRS: "https://app.hyperliquid.xyz/coins/xyz:CBRS.svg",
    MINIMAX: "https://app.hyperliquid.xyz/coins/xyz:MINIMAX.svg",
    BB: "https://app.hyperliquid.xyz/coins/xyz:BB.svg",
    ZHIPU: "https://app.hyperliquid.xyz/coins/xyz:ZHIPU.svg",
    STRC: "https://app.hyperliquid.xyz/coins/xyz:STRC.svg",
    SKHY: "https://app.hyperliquid.xyz/coins/xyz:SKHY.svg",
    CXMT: "https://app.hyperliquid.xyz/coins/xyz:CXMT.svg",
    GEV: "https://app.hyperliquid.xyz/coins/xyz:GEV.svg",
    KORU: "https://app.hyperliquid.xyz/coins/xyz:KORU.svg",
    UNITREE: "https://app.hyperliquid.xyz/coins/xyz:UNITREE.svg",
    LYTE: "https://app.hyperliquid.xyz/coins/xyz:LYTE.svg",
    NCLD: "https://app.hyperliquid.xyz/coins/xyz:NCLD.svg",
    MAGS: "https://app.hyperliquid.xyz/coins/xyz:MAGS.svg",
    IREN: "https://app.hyperliquid.xyz/coins/xyz:IREN.svg",
    AAOI: "https://app.hyperliquid.xyz/coins/xyz:AAOI.svg",
    BMNR: "https://app.hyperliquid.xyz/coins/xyz:BMNR.svg",
    SNXX: "https://app.hyperliquid.xyz/coins/xyz:SNXX.svg",
    HO: "https://app.hyperliquid.xyz/coins/xyz:HO.svg",
    OURA: "https://app.hyperliquid.xyz/coins/xyz:OURA.svg",
    CAMBRICON: "https://app.hyperliquid.xyz/coins/xyz:CAMBRICON.svg",
    TWST: "https://app.hyperliquid.xyz/coins/xyz:TWST.svg",
    RELIANCE: "https://app.hyperliquid.xyz/coins/xyz:RELIANCE.svg",
    JIO: "https://app.hyperliquid.xyz/coins/xyz:JIO.svg",
    OAI: "https://app.hyperliquid.xyz/coins/io:OAI.svg",
    ANTH: "https://app.hyperliquid.xyz/coins/io:ANTH.svg",
    GPRO: "https://app.hyperliquid.xyz/coins/io:GPRO.svg",
    TOTAL2: "https://app.hyperliquid.xyz/coins/para:TOTAL2.svg",
    OTHERS: "https://app.hyperliquid.xyz/coins/para:OTHERS.svg",
    BTCD: "https://app.hyperliquid.xyz/coins/para:BTCD.svg",
    COHR: "https://app.hyperliquid.xyz/coins/para:COHR.svg",
    CRDO: "https://app.hyperliquid.xyz/coins/para:CRDO.svg",
    STX: "https://app.hyperliquid.xyz/coins/para:STX.svg",
    VST: "https://app.hyperliquid.xyz/coins/para:VST.svg",
    TER: "https://app.hyperliquid.xyz/coins/para:TER.svg",
    CIEN: "https://app.hyperliquid.xyz/coins/para:CIEN.svg",
    QCOM: "https://assets.parqet.com/logos/symbol/QCOM?format=png",
    PANW: "https://assets.parqet.com/logos/symbol/PANW?format=png",
    AVGO: "https://assets.parqet.com/logos/symbol/AVGO?format=png",
    TTWO: "https://assets.parqet.com/logos/symbol/TTWO?format=png",
    CIFR: "https://assets.parqet.com/logos/symbol/CIFR?format=png",
    IGV: "https://assets.parqet.com/logos/symbol/IGV?format=png",
    IONQ: "https://assets.parqet.com/logos/symbol/IONQ?format=png",
    SMCI: "https://assets.parqet.com/logos/symbol/SMCI?format=png",
    MRNA: "https://assets.parqet.com/logos/symbol/MRNA?format=png",
    URNM: "https://assets.parqet.com/logos/symbol/URNM?format=png",
    BE: "https://assets.parqet.com/logos/symbol/BE?format=png",
    ARM: "https://assets.parqet.com/logos/symbol/ARM?format=png",
    EBAY: "https://assets.parqet.com/logos/symbol/EBAY?format=png",
    MELI: "https://assets.parqet.com/logos/symbol/MELI?format=png",
    GDX: "https://assets.parqet.com/logos/symbol/GDX?format=png",
    EWT: "https://assets.parqet.com/logos/symbol/EWT?format=png",
    XBI: "https://assets.parqet.com/logos/symbol/XBI?format=png",
    DRV: "https://assets.parqet.com/logos/symbol/DRV?format=png",
    JUPSOL: "https://static.datapi.jup.ag/token-icons/f65f73e25b3eadcdd65ac25be847bf9d2766822164fb118b37bb3824ee3cb69b.webp",
    INF: ICON_INF_DATA,
    SUSDE: ICON_SUSDE_DATA,
    KHYPE: ICON_KHYPE_DATA,
    STEAKUSDC: ICON_USDC_DATA,
    ABASUSDC: ICON_USDC_DATA,
    AETHUSDC: ICON_USDC_DATA,
    AARBUSDCN: ICON_USDC_DATA
  };

  // src/infra/token-icon-local-map.mjs
  var LOCAL_TOKEN_ICON_MAP = {
    "2Z": "assets/icons/2Z.svg",
    "AAOI": "assets/icons/AAOI.svg",
    "AAPL": "assets/icons/AAPL.png",
    "AAPLX": "assets/icons/AAPL.png",
    "AAVE": "assets/icons/AAVE.png",
    "ACE": "assets/icons/ACE.svg",
    "ADA": "assets/icons/ADA.png",
    "AERO": "assets/icons/AERO.png",
    "ALEO": "assets/icons/ALEO.png",
    "AMAT": "assets/icons/AMAT.svg",
    "AMD": "assets/icons/AMD.svg",
    "AMZN": "assets/icons/AMZN.png",
    "AMZNX": "assets/icons/AMZN.png",
    "ANT": "assets/icons/ANT.svg",
    "ANTH": "assets/icons/ANTH.svg",
    "APT": "assets/icons/APT.png",
    "ARB": "assets/icons/ARB.png",
    "ARC": "assets/icons/ARC.svg",
    "ARM": "assets/icons/ARM.png",
    "ASML": "assets/icons/ASML.svg",
    "ASTER": "assets/icons/ASTER.svg",
    "AVAX": "assets/icons/AVAX.png",
    "AVGO": "assets/icons/AVGO.png",
    "BABA": "assets/icons/BABA.svg",
    "BASE": "assets/icons/BASE.png",
    "BB": "assets/icons/BB.svg",
    "BCH": "assets/icons/BCH.png",
    "BE": "assets/icons/BE.png",
    "BERA": "assets/icons/BERA.png",
    "BLUR": "assets/icons/BLUR.svg",
    "BMNR": "assets/icons/BMNR.svg",
    "BNB": "assets/icons/BNB.png",
    "BOME": "assets/icons/BOME.png",
    "BONK": "assets/icons/BONK.png",
    "BRENTOIL": "assets/icons/BRENTOIL.svg",
    "BRETT": "assets/icons/BRETT.png",
    "BTC": "assets/icons/BTC.png",
    "BTCB": "assets/icons/BTCB.png",
    "BTCD": "assets/icons/BTCD.svg",
    "BX": "assets/icons/BX.svg",
    "CAKE": "assets/icons/CAKE.png",
    "CAMBRICON": "assets/icons/CAMBRICON.svg",
    "CASHCAT": "assets/icons/CASHCAT.jpg",
    "CBBTC": "assets/icons/CBBTC.webp",
    "CBRS": "assets/icons/CBRS.svg",
    "CC": "assets/icons/CC.svg",
    "CHIP": "assets/icons/CHIP.svg",
    "CIEN": "assets/icons/CIEN.svg",
    "CIFR": "assets/icons/CIFR.png",
    "CIRBTC": "assets/icons/CIRBTC.png",
    "CL": "assets/icons/CL.svg",
    "COHR": "assets/icons/COHR.svg",
    "COIN": "assets/icons/COIN.png",
    "COINX": "assets/icons/COIN.png",
    "COST": "assets/icons/COST.svg",
    "COW": "assets/icons/COW.png",
    "CRCL": "assets/icons/CRCL.webp",
    "CRCLX": "assets/icons/CRCL.webp",
    "CRDO": "assets/icons/CRDO.svg",
    "CRV": "assets/icons/CRV.png",
    "CRWD": "assets/icons/CRWD.svg",
    "CRWV": "assets/icons/CRWV.svg",
    "CVX": "assets/icons/CVX.svg",
    "CXMT": "assets/icons/CXMT.svg",
    "DAI": "assets/icons/DAI.png",
    "DASH": "assets/icons/DASH.png",
    "DEGEN": "assets/icons/DEGEN.png",
    "DELL": "assets/icons/DELL.svg",
    "DKNG": "assets/icons/DKNG.svg",
    "DOGE": "assets/icons/DOGE.png",
    "DOT": "assets/icons/DOT.svg",
    "DRAM": "assets/icons/DRAM.svg",
    "DRIFT": "assets/icons/DRIFT.png",
    "DRV": "assets/icons/DRV.png",
    "EBAY": "assets/icons/EBAY.png",
    "ENA": "assets/icons/ENA.svg",
    "ENS": "assets/icons/ENS.png",
    "ETC": "assets/icons/ETC.svg",
    "ETHFI": "assets/icons/ETHFI.svg",
    "EUR": "assets/icons/EUR.svg",
    "EURC": "assets/icons/EURC.png",
    "EWJ": "assets/icons/EWJ.svg",
    "EWT": "assets/icons/EWT.png",
    "EWY": "assets/icons/EWY.svg",
    "EWZ": "assets/icons/EWZ.svg",
    "FARTCOIN": "assets/icons/FARTCOIN.jpg",
    "FDUSD": "assets/icons/FDUSD.png",
    "FET": "assets/icons/FET.svg",
    "FIL": "assets/icons/FIL.svg",
    "GBP": "assets/icons/GBP.svg",
    "GDX": "assets/icons/GDX.png",
    "GEV": "assets/icons/GEV.svg",
    "GLD": "assets/icons/GLD.webp",
    "GLDX": "assets/icons/GLD.webp",
    "GLW": "assets/icons/GLW.svg",
    "GME": "assets/icons/GME.svg",
    "GMX": "assets/icons/GMX.png",
    "GNO": "assets/icons/GNO.png",
    "GOLD": "assets/icons/GLD.webp",
    "GOOGL": "assets/icons/GOOGL.webp",
    "GOOGLX": "assets/icons/GOOGL.webp",
    "GPRO": "assets/icons/GPRO.svg",
    "GRAM": "assets/icons/GRAM.png",
    "GRASS": "assets/icons/GRASS.png",
    "HBAR": "assets/icons/HBAR.svg",
    "HIMS": "assets/icons/HIMS.svg",
    "HNT": "assets/icons/HNT.png",
    "HO": "assets/icons/HO.svg",
    "HOOD": "assets/icons/HOOD.webp",
    "HOODX": "assets/icons/HOOD.webp",
    "HYPE": "assets/icons/HYPE.jpg",
    "HYUNDAI": "assets/icons/HYUNDAI.svg",
    "IBM": "assets/icons/IBM.svg",
    "ICE": "assets/icons/ICE.svg",
    "ICP": "assets/icons/ICP.svg",
    "IGV": "assets/icons/IGV.png",
    "IMX": "assets/icons/IMX.svg",
    "INIT": "assets/icons/INIT.svg",
    "INJ": "assets/icons/INJ.svg",
    "INTC": "assets/icons/INTC.svg",
    "IONQ": "assets/icons/IONQ.png",
    "IREN": "assets/icons/IREN.svg",
    "JIO": "assets/icons/JIO.svg",
    "JITOSOL": "assets/icons/JITOSOL.webp",
    "JP225": "assets/icons/JP225.svg",
    "JPY": "assets/icons/JPY.svg",
    "JTO": "assets/icons/JTO.png",
    "JUPSOL": "assets/icons/JUPSOL.webp",
    "KAITO": "assets/icons/KAITO.jpg",
    "KIOXIA": "assets/icons/KIOXIA.svg",
    "KMNO": "assets/icons/KMNO.png",
    "KORU": "assets/icons/KORU.svg",
    "KR200": "assets/icons/KR200.svg",
    "LDO": "assets/icons/LDO.png",
    "LINK": "assets/icons/LINK.png",
    "LIT": "assets/icons/LIT.svg",
    "LITE": "assets/icons/LITE.svg",
    "LLY": "assets/icons/LLY.svg",
    "LRCX": "assets/icons/LRCX.svg",
    "LTC": "assets/icons/LTC.png",
    "LYTE": "assets/icons/LYTE.svg",
    "MAGS": "assets/icons/MAGS.svg",
    "MEGA": "assets/icons/MEGA.svg",
    "MELI": "assets/icons/MELI.png",
    "META": "assets/icons/META.webp",
    "METAX": "assets/icons/META.webp",
    "MEW": "assets/icons/MEW.png",
    "MINIMAX": "assets/icons/MINIMAX.svg",
    "MKR": "assets/icons/MKR.png",
    "MNT": "assets/icons/MNT.svg",
    "MOG": "assets/icons/MOG.png",
    "MON": "assets/icons/MON.svg",
    "MORPHO": "assets/icons/MORPHO.png",
    "MOVE": "assets/icons/MOVE.png",
    "MRNA": "assets/icons/MRNA.png",
    "MRVL": "assets/icons/MRVL.svg",
    "MSFT": "assets/icons/MSFT.webp",
    "MSFTX": "assets/icons/MSFT.webp",
    "MSTR": "assets/icons/MSTR.webp",
    "MSTRX": "assets/icons/MSTR.webp",
    "MU": "assets/icons/MU.svg",
    "NBIS": "assets/icons/NBIS.svg",
    "NCLD": "assets/icons/NCLD.svg",
    "NET": "assets/icons/NET.svg",
    "NFLX": "assets/icons/NFLX.svg",
    "NIFTY": "assets/icons/NIFTY.svg",
    "NOK": "assets/icons/NOK.svg",
    "NOW": "assets/icons/NOW.svg",
    "NVDA": "assets/icons/NVDA.webp",
    "NVDAX": "assets/icons/NVDA.webp",
    "OAI": "assets/icons/OAI.svg",
    "OKB": "assets/icons/OKB.png",
    "ONDO": "assets/icons/ONDO.svg",
    "OP": "assets/icons/OP.png",
    "ORCA": "assets/icons/ORCA.png",
    "ORCL": "assets/icons/ORCL.svg",
    "OTHERS": "assets/icons/OTHERS.svg",
    "OURA": "assets/icons/OURA.svg",
    "PALLADIUM": "assets/icons/PALLADIUM.svg",
    "PANW": "assets/icons/PANW.png",
    "PAXG": "assets/icons/PAXG.svg",
    "PENDLE": "assets/icons/PENDLE.png",
    "PENGU": "assets/icons/PENGU.png",
    "PEPE": "assets/icons/PEPE.png",
    "PLATINUM": "assets/icons/PLATINUM.svg",
    "PLTR": "assets/icons/PLTR.png",
    "PLTRX": "assets/icons/PLTR.png",
    "POL": "assets/icons/POL.png",
    "PONS": "assets/icons/PONS.avif",
    "POPCAT": "assets/icons/POPCAT.png",
    "PUMP": "assets/icons/PUMP.svg",
    "PURR": "assets/icons/PURR.svg",
    "PYTH": "assets/icons/PYTH.png",
    "QCOM": "assets/icons/QCOM.png",
    "QQQ": "assets/icons/QQQ.png",
    "QQQX": "assets/icons/QQQ.png",
    "QTC": "assets/icons/QTC.webp",
    "RAY": "assets/icons/RAY.png",
    "RDDT": "assets/icons/RDDT.svg",
    "RELIANCE": "assets/icons/RELIANCE.svg",
    "RENDER": "assets/icons/RENDER.png",
    "RIVN": "assets/icons/RIVN.svg",
    "RKLB": "assets/icons/RKLB.svg",
    "SAFE": "assets/icons/SAFE.png",
    "SHIB": "assets/icons/SHIB.png",
    "SILVER": "assets/icons/SILVER.svg",
    "SKHX": "assets/icons/SKHX.svg",
    "SKHY": "assets/icons/SKHY.svg",
    "SKY": "assets/icons/SKY.svg",
    "SMCI": "assets/icons/SMCI.png",
    "SMH": "assets/icons/SMH.svg",
    "SMSN": "assets/icons/SMSN.svg",
    "SNDK": "assets/icons/SNDK.svg",
    "SNXX": "assets/icons/SNXX.svg",
    "SOFTBANK": "assets/icons/SOFTBANK.svg",
    "SOL": "assets/icons/SOL.png",
    "SOPH": "assets/icons/SOPH.svg",
    "SOXL": "assets/icons/SOXL.svg",
    "SP500": "assets/icons/SP500.svg",
    "SPACEX": "assets/icons/SPACEX.webp",
    "SPCX": "assets/icons/SPACEX.webp",
    "SPCXX": "assets/icons/SPACEX.webp",
    "SPX": "assets/icons/SPX.png",
    "SPY": "assets/icons/SPY.webp",
    "SPYX": "assets/icons/SPY.webp",
    "STBL": "assets/icons/STBL.svg",
    "STRC": "assets/icons/STRC.svg",
    "STRK": "assets/icons/STRK.png",
    "STX": "assets/icons/STX.svg",
    "SUI": "assets/icons/SUI.png",
    "TAO": "assets/icons/TAO.svg",
    "TER": "assets/icons/TER.svg",
    "TIA": "assets/icons/TIA.svg",
    "TLT": "assets/icons/TLT.svg",
    "TON": "assets/icons/TON.png",
    "TOTAL2": "assets/icons/TOTAL2.svg",
    "TRUMP": "assets/icons/TRUMP.png",
    "TRX": "assets/icons/TRX.png",
    "TSLA": "assets/icons/TSLA.webp",
    "TSLAX": "assets/icons/TSLA.webp",
    "TSM": "assets/icons/TSM.svg",
    "TTWO": "assets/icons/TTWO.png",
    "TWST": "assets/icons/TWST.svg",
    "UMC": "assets/icons/UMC.svg",
    "UNI": "assets/icons/UNI.png",
    "UNITREE": "assets/icons/UNITREE.svg",
    "URNM": "assets/icons/URNM.png",
    "US500": "assets/icons/SPY.webp",
    "USA500": "assets/icons/SPY.webp",
    "USAR": "assets/icons/USAR.svg",
    "USDG": "assets/icons/USDG.png",
    "USELESS": "assets/icons/USELESS.svg",
    "VIRTUAL": "assets/icons/VIRTUAL.png",
    "VST": "assets/icons/VST.svg",
    "VVV": "assets/icons/VVV.svg",
    "W": "assets/icons/W.png",
    "WBNB": "assets/icons/BNB.png",
    "WBTC": "assets/icons/WBTC.png",
    "WDC": "assets/icons/WDC.svg",
    "WHYPE": "assets/icons/HYPE.jpg",
    "WIF": "assets/icons/WIF.png",
    "WLD": "assets/icons/WLD.svg",
    "WLFI": "assets/icons/WLFI.svg",
    "WSOL": "assets/icons/SOL.png",
    "WSTETH": "assets/icons/WSTETH.png",
    "XAUT": "assets/icons/XAUT.png",
    "XBI": "assets/icons/XBI.png",
    "XLE": "assets/icons/XLE.svg",
    "XLM": "assets/icons/XLM.jpg",
    "XMR": "assets/icons/XMR.svg",
    "XPL": "assets/icons/XPL.svg",
    "XRP": "assets/icons/XRP.png",
    "XTEN": "assets/icons/XTEN.svg",
    "XYZ:KSTR": "assets/icons/XYZ_KSTR.png",
    "XYZ:QNT": "assets/icons/XYZ_QNT.svg",
    "XYZ:SHAZ": "assets/icons/XYZ_SHAZ.svg",
    "XYZ100": "assets/icons/QQQ.png",
    "ZEC": "assets/icons/ZEC.svg",
    "ZHIPU": "assets/icons/ZHIPU.svg",
    "ZM": "assets/icons/ZM.svg",
    "ZRO": "assets/icons/ZRO.svg"
  };

  // src/infra/token-icon-utils.mjs
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function sanitizeImageUrl(url) {
    const clean = String(url || "").trim();
    if (!clean) return "";
    if (/^https?:\/\/(?:[^/]*\.)?mitte\.gg(?:[/:?#]|$)/i.test(clean)) return "";
    if (/^https?:\/\/[^\s"'<>]+$/i.test(clean)) return clean;
    if (/^(?:\.\/)?assets\/icons\/[A-Za-z0-9._-]+\.(?:svg|png|webp|jpg|jpeg|avif)(?:\?v=[A-Za-z0-9._-]+)?$/i.test(clean) && !clean.includes("..")) {
      return clean;
    }
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(clean)) {
      const compact = clean.replace(/\s+/g, "");
      if (compact.includes("R0lGODlhAQABAIAAAAAAAP")) return "";
      if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=_-]+$/i.test(compact)) {
        if (/^data:image\/svg\+xml;base64,/i.test(compact)) {
          try {
            const b64 = compact.slice(compact.indexOf(",") + 1);
            const decoded = typeof atob === "function" ? atob(b64) : typeof Buffer !== "undefined" ? Buffer.from(b64, "base64").toString("utf8") : "";
            if (/<script|\bon\w+\s*=|javascript:|<iframe|<object|<foreignObject/i.test(decoded)) return "";
          } catch (_) {
            return "";
          }
        }
        return compact;
      }
      return "";
    }
    if (/^data:image\/svg\+xml[;,]/i.test(clean)) {
      let decoded = clean;
      try {
        decoded = decodeURIComponent(clean);
      } catch (_) {
      }
      const xssRe = /<script|\bon\w+\s*=|javascript:|<iframe|<object|<foreignObject/i;
      if (xssRe.test(clean) || xssRe.test(decoded)) return "";
      const commaIdx = clean.indexOf(",");
      if (commaIdx < 0) return "";
      const body = clean.slice(commaIdx + 1).trim();
      if (!body) return "";
      if (/[<>"'#\r\n]/.test(body)) {
        const safeBody = body.replace(/[\r\n]+/g, " ").replace(/"/g, "%22").replace(/'/g, "%27").replace(/</g, "%3C").replace(/>/g, "%3E").replace(/#/g, "%23");
        return `data:image/svg+xml;utf8,${safeBody}`;
      }
      return `data:image/svg+xml;utf8,${body}`;
    }
    return "";
  }
  var DYNAMIC_ICON_STORAGE_KEY = "near_ca_dynamic_icons_v1";
  var DYNAMIC_ICON_BY_SYMBOL = /* @__PURE__ */ Object.create(null);
  var DYNAMIC_ICON_BY_CONTRACT = /* @__PURE__ */ Object.create(null);
  function hydrateDynamicTokenIconsFromStorage() {
    try {
      if (typeof localStorage === "undefined" || !localStorage || typeof localStorage.getItem !== "function") return;
      const raw = localStorage.getItem(DYNAMIC_ICON_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.bySymbol === "object") {
        for (const [sym, url] of Object.entries(parsed.bySymbol)) {
          const cleanSym = String(sym || "").trim().replace(/^\$/, "").toUpperCase();
          const safe = sanitizeImageUrl(url);
          if (cleanSym && safe && safe.length <= 32768) {
            DYNAMIC_ICON_BY_SYMBOL[cleanSym] = safe;
          }
        }
      }
      if (parsed && typeof parsed.byContract === "object") {
        for (const [cid, url] of Object.entries(parsed.byContract)) {
          const cleanCid = String(cid || "").trim().toLowerCase();
          const safe = sanitizeImageUrl(url);
          if (cleanCid && safe && safe.length <= 32768) {
            DYNAMIC_ICON_BY_CONTRACT[cleanCid] = safe;
          }
        }
      }
    } catch (_) {
    }
  }
  function persistDynamicTokenIconsToStorage() {
    try {
      if (typeof localStorage === "undefined" || !localStorage || typeof localStorage.setItem !== "function") return;
      const localMap = LOCAL_TOKEN_ICON_MAP;
      const pickCapped = (src, prioritizeUnbundled = false) => {
        const out = {};
        let count = 0;
        const entries = Object.entries(src);
        if (prioritizeUnbundled) {
          for (const [k, v] of entries) {
            if (count >= 120) break;
            if (TOKEN_ICON_MAP[k] || localMap && localMap[k]) continue;
            if (typeof v === "string" && v.length <= 32768) {
              out[k] = v;
              count += 1;
            }
          }
        }
        for (const [k, v] of entries) {
          if (count >= 120) break;
          if (out[k] !== void 0) continue;
          if (prioritizeUnbundled && typeof TOKEN_ICON_MAP[k] === "string" && TOKEN_ICON_MAP[k].startsWith("data:image/")) continue;
          if (typeof v === "string" && v.length <= 32768) {
            out[k] = v;
            count += 1;
          }
        }
        return out;
      };
      localStorage.setItem(DYNAMIC_ICON_STORAGE_KEY, JSON.stringify({
        bySymbol: pickCapped(DYNAMIC_ICON_BY_SYMBOL, true),
        byContract: pickCapped(DYNAMIC_ICON_BY_CONTRACT, false)
      }));
    } catch (_) {
    }
  }
  hydrateDynamicTokenIconsFromStorage();
  function registerDynamicTokenIcons(symbolMap = {}, contractMap = {}) {
    let changed = false;
    if (symbolMap && typeof symbolMap === "object") {
      for (const [sym, url] of Object.entries(symbolMap)) {
        const cleanSym = String(sym || "").trim().replace(/^\$/, "").toUpperCase();
        const staticUrl = TOKEN_ICON_MAP[cleanSym];
        if (typeof staticUrl === "string" && staticUrl.startsWith("data:image/")) continue;
        const safe = sanitizeImageUrl(url);
        if (cleanSym && safe && DYNAMIC_ICON_BY_SYMBOL[cleanSym] !== safe) {
          DYNAMIC_ICON_BY_SYMBOL[cleanSym] = safe;
          changed = true;
        }
      }
    }
    if (contractMap && typeof contractMap === "object") {
      for (const [cid, url] of Object.entries(contractMap)) {
        const cleanCid = String(cid || "").trim().toLowerCase();
        const safe = sanitizeImageUrl(url);
        if (cleanCid && safe && DYNAMIC_ICON_BY_CONTRACT[cleanCid] !== safe) {
          DYNAMIC_ICON_BY_CONTRACT[cleanCid] = safe;
          changed = true;
        }
      }
    }
    if (changed) {
      persistDynamicTokenIconsToStorage();
    }
  }
  function encodeUtf8Base64(str) {
    try {
      if (typeof Buffer !== "undefined" && typeof Buffer.from === "function") {
        return Buffer.from(str, "utf8").toString("base64");
      }
    } catch (_) {
    }
    try {
      if (typeof TextEncoder !== "undefined" && typeof btoa === "function") {
        const bytes = new TextEncoder().encode(str);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
      }
    } catch (_) {
    }
    if (typeof btoa === "function") {
      return btoa(unescape(encodeURIComponent(str)));
    }
    return "";
  }
  function makeCircleIconDataUri(bg, contentHtml, ringColor) {
    const ring = ringColor ? `<circle cx="16" cy="16" r="15" stroke="${ringColor}" stroke-width="1.5" fill="none"/>` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="16" fill="${bg}"/>${ring}${contentHtml}</svg>`;
    const b64 = encodeUtf8Base64(svg);
    return b64 ? `data:image/svg+xml;base64,${b64}` : "";
  }
  var LOCAL_ICON_SPECS = {
    near: ["#00EC97", '<path d="M21.4 9.2l-3.8 5.6c-.3.4.3.9.7.6l3.6-3v7.2c0 .2-.3.3-.4.1L12 8.2a2 2 0 00-1.6-.6H10a2 2 0 00-2 2v12.8a2 2 0 002 2c.7 0 1.4-.4 1.8-1l3.8-5.6c.3-.4-.3-.9-.7-.6l-3.6 3V13c0-.2.3-.3.4-.1l9.5 11.5c.4.5 1 .8 1.6.8h.4a2 2 0 002-2V10.4a2 2 0 00-2-2c-.7 0-1.4.4-1.8.8z" fill="#000"/>'],
    eth: ["#627EEA", '<path d="M16 5.5L9.5 16l6.5 3.9 6.5-3.9L16 5.5zm0 16.4l-6.5-3.9L16 26.5l6.5-8.5-6.5 3.9z" fill="#FFF"/>'],
    weth: ["#1E293B", '<path d="M16 5.5L9.5 16l6.5 3.9 6.5-3.9L16 5.5zm0 16.4l-6.5-3.9L16 26.5l6.5-8.5-6.5 3.9z" fill="#A5B4FC"/>', "#627EEA"],
    btc: ["#F7931A", '<text x="16" y="22.5" text-anchor="middle" fill="#FFF" font-size="18" font-weight="800" font-family="system-ui,sans-serif">\u20BF</text>'],
    wbtc: ["#282828", '<text x="16" y="22.5" text-anchor="middle" fill="#F09242" font-size="18" font-weight="800" font-family="system-ui,sans-serif">\u20BF</text>', "#F09242"],
    sol: ["#141726", '<path d="M9.5 20.5h13l-2 2h-13l2-2zm0-11h13l-2 2h-13l2-2zm11 5.5h-13l2 2h13l-2-2z" fill="#14F195"/>'],
    bnb: ["#F3BA2F", '<path d="M16 7.5l3.5 3.5-3.5 3.5-3.5-3.5L16 7.5zm-6.4 8.5L12 13.6l2.4 2.4L12 18.4 9.6 16zm12.8 0L20 13.6 17.6 16l2.4 2.4L22.4 16zM16 17.5l3.5 3.5-3.5 3.5-3.5-3.5 3.5-3.5z" fill="#FFF"/>'],
    base: ["#0052FF", '<circle cx="16" cy="16" r="8.5" fill="#FFF"/><rect x="7" y="14.5" width="9.5" height="3" fill="#0052FF"/>'],
    arb: ["#213147", '<path d="M16 6l8.4 5v10L16 26l-8.4-5V11L16 6z" stroke="#12AAFF" stroke-width="2.2"/><path d="M12.6 20.8L16 11.2l3.4 9.6" stroke="#FFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'],
    op: ["#FF0420", '<text x="16" y="20.5" text-anchor="middle" fill="#FFF" font-size="12.5" font-weight="900" font-family="system-ui,sans-serif">OP</text>'],
    pol: ["#8247E5", '<path d="M20.4 12.4L16 10l-4.4 2.4v4.8L16 19.6l4.4-2.4v-4.8z" stroke="#FFF" stroke-width="2.4" stroke-linejoin="round"/>'],
    trx: ["#EB0029", '<path d="M9 9.5l14.4 2.5-6.6 11.6L9 9.5z" stroke="#FFF" stroke-width="2" stroke-linejoin="round"/>'],
    sui: ["#4DA2FF", '<path d="M16 6.8c-3.4 4.8-5.4 8-5.4 11.4a5.4 5.4 0 0010.8 0c0-3.4-2-6.6-5.4-11.4z" fill="#FFF"/>'],
    ton: ["#0098EA", '<path d="M9 10.5h14l-7 12.2-7-12.2z" stroke="#FFF" stroke-width="2.2" stroke-linejoin="round"/>'],
    apt: ["#111827", '<path d="M8 12h16M10 16h12M12 20h8" stroke="#FFF" stroke-width="2.2" stroke-linecap="round"/>'],
    doge: ["#C2A633", '<text x="16" y="21.5" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">\xD0</text>'],
    xrp: ["#23292F", '<path d="M9 9.5l7 6.8 7-6.8M9 22.5l7-6.8 7 6.8" stroke="#FFF" stroke-width="2.4" stroke-linecap="round"/>'],
    avax: ["#E84142", '<path d="M16 8l7.6 14.4H8.4L16 8z" fill="#FFF"/>'],
    hype: ["#072723", '<path d="M11.4 10.6c-3 0-5.2 2.4-5.2 5.4s2.2 5.4 5.2 5.4c2.2 0 3.6-1.4 4.6-2.8.8 1.2 1.8 2.2 3.6 2.2 2.4 0 4.2-2 4.2-4.8s-1.8-4.8-4.2-4.8c-1.8 0-2.8 1-3.6 2.2-1-1.4-2.4-2.8-4.6-2.8z" fill="#97FCE4"/>', "#97FCE4"],
    whype: ["#0E1F1D", '<path d="M11.4 10.6c-3 0-5.2 2.4-5.2 5.4s2.2 5.4 5.2 5.4c2.2 0 3.6-1.4 4.6-2.8.8 1.2 1.8 2.2 3.6 2.2 2.4 0 4.2-2 4.2-4.8s-1.8-4.8-4.2-4.8c-1.8 0-2.8 1-3.6 2.2-1-1.4-2.4-2.8-4.6-2.8z" fill="#5EEAD4"/>', "#14B8A6"],
    arc: ["#F8FAFC", '<g transform="translate(6, 5) scale(0.68)"><path fill="#0F172A" d="M1 30c.243-7.345 1.489-14.199 3.57-19.53C7.206 3.72 11.023 0 15.314 0c4.292 0 8.109 3.719 10.745 10.472 1.371 3.512 2.38 7.685 2.978 12.225.054.405.1.817.146 1.229.015.025.024.049.02.068 0 0 .352 2.194.427 6.007h-.04c-.52-.428-6.666-5.256-16.854-3.858a63.94 63.94 0 0 1 .639-5.009l.044-.243c3.995-.12 7.493.343 10.175.952-.01-.064-.018-.13-.03-.193-.55-3.432-1.364-6.575-2.413-9.26-1.714-4.392-3.952-7.12-5.838-7.12-1.885 0-4.123 2.728-5.837 7.12a37.113 37.113 0 0 0-1.132 3.389 50.654 50.654 0 0 0-1.196 5.355c-.474 2.786-.769 5.773-.877 8.868H1V30Z"/></g>', "#CBD5E1"],
    hood: ["#00C805", '<path d="M10 22.4c5.6-2 9.2-6.6 11.4-13.2-4.8 1.8-8.8 5-11.4 10.4v2.8z" fill="#041304"/>'],
    pons: ["#10B981", '<text x="16" y="20.5" text-anchor="middle" fill="#FFF" font-size="10.5" font-weight="800" font-family="system-ui,sans-serif">PONS</text>'],
    gnosis: ["#04795B", '<circle cx="16" cy="16" r="7.5" stroke="#FFF" stroke-width="2"/><circle cx="13" cy="15" r="1.4" fill="#FFF"/><circle cx="19" cy="15" r="1.4" fill="#FFF"/>'],
    qtc: ["#0A0A0A", '<circle cx="15" cy="15" r="7.5" stroke="#F97316" stroke-width="2.6"/><path d="M20.2 20l4.2 4.2" stroke="#F97316" stroke-width="2.6" stroke-linecap="round"/>', "#F97316"],
    usdc: ["#2775CA", '<text x="16" y="22" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">$</text>'],
    usdt: ["#26A17B", '<text x="16" y="22" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">\u20AE</text>'],
    usdbc: ["#2775CA", '<text x="16" y="21.5" text-anchor="middle" fill="#FFF" font-size="15" font-weight="800" font-family="system-ui,sans-serif">$</text>', "#93C5FD"],
    eurc: ["#1D6FD8", '<text x="16" y="22" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">\u20AC</text>'],
    dai: ["#F5AC37", '<path d="M11 10.5h5.5a5.5 5.5 0 010 11H11v-11zm-2 4h14M9 17.5h14" stroke="#FFF" stroke-width="2" stroke-linecap="round"/>'],
    link: ["#2A5ADA", '<path d="M16 7.5L23.5 11.8v8.4L16 24.5l-7.5-4.3v-8.4L16 7.5z" stroke="#FFF" stroke-width="2.4" stroke-linejoin="round"/>'],
    jup: ["#131B2E", '<circle cx="16" cy="16" r="6" fill="#22C55E"/><path d="M8.5 19.5c4.5-2 10.5-4 15-7" stroke="#A7F3D0" stroke-width="2" stroke-linecap="round"/>'],
    rhea: ["#0B1F1A", '<path d="M11 22V10h5.5a3.8 3.8 0 010 7.6H11m5.5 0L21 22" stroke="#10B981" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>', "#10B981"],
    purr: ["#0F172A", '<text x="16" y="20" text-anchor="middle" fill="#97FCE4" font-size="9.5" font-weight="800" font-family="system-ui,sans-serif">PURR</text>', "#97FCE4"]
  };
  var LOCAL_ICON_ALIASES = {
    wnear: "near",
    wsol: "sol",
    wbnb: "bnb",
    cirbtc: "btc",
    wusdc: "usdc",
    xyusdc: "usdc",
    gno: "gnosis"
  };
  var _localIconCache;
  function makeLocalIcon(key) {
    _localIconCache = _localIconCache || {};
    const k = String(key || "").toLowerCase();
    if (_localIconCache[k]) return _localIconCache[k];
    const s = LOCAL_ICON_SPECS[k] || ["#334155", `<text x="16" y="20" text-anchor="middle" fill="#FFF" font-size="11" font-weight="800" font-family="system-ui,sans-serif">${k.slice(0, 4).toUpperCase()}</text>`];
    const uri = makeCircleIconDataUri(s[0], s[1], s[2]);
    _localIconCache[k] = uri;
    return uri;
  }
  function getLocalFallbackIconUrl(symOrKey) {
    const raw = String(symOrKey || "").trim().toLowerCase();
    if (!raw) return "";
    const canonical = LOCAL_ICON_ALIASES[raw] || raw;
    return LOCAL_ICON_SPECS[canonical] ? makeLocalIcon(canonical) : "";
  }
  function makeChainBadgeSvg(bg, fg, glyphHtml) {
    return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="8" fill="${bg}"/>${glyphHtml}</svg>`;
  }
  function normalizePerpBaseSymbol(symUpper) {
    let clean = String(symUpper || "").trim().toUpperCase().replace(/^\$/, "");
    if (!clean) return "";
    if (clean.includes(":")) clean = clean.split(":").slice(1).join(":");
    clean = clean.replace(/-(USDC|PERP|USD)$/, "");
    if (clean === "PEARL") return "PRL";
    if (/^1000000[A-Z0-9]{2,}$/.test(clean)) return clean.slice(7);
    if (/^1000[A-Z0-9]{2,}$/.test(clean)) return clean.slice(4);
    if (/^K[A-Z0-9]{3,}$/.test(clean)) return clean.slice(1);
    return clean;
  }

  // src/infra/token-chains.mjs
  var TRUSTWALLET_CHAIN_SLUGS = {
    eth: "ethereum",
    ethereum: "ethereum",
    bsc: "smartchain",
    smartchain: "smartchain",
    base: "base",
    arb: "arbitrum",
    arbitrum: "arbitrum",
    sol: "solana",
    solana: "solana",
    op: "optimism",
    optimism: "optimism",
    pol: "polygon",
    polygon: "polygon"
  };
  var CHAIN_ALIAS_MAP = {
    near: "near",
    eth: "eth",
    ethereum: "eth",
    sol: "sol",
    solana: "sol",
    base: "base",
    arb: "arb",
    arbitrum: "arb",
    bsc: "bsc",
    bnb: "bsc",
    smartchain: "bsc",
    btc: "btc",
    bitcoin: "btc",
    tron: "tron",
    trx: "tron",
    hype: "hype",
    hyperevm: "hype",
    hypercore: "hype",
    hood: "hood",
    robinhood: "hood",
    arc: "arc",
    arcnetwork: "arc",
    "arc network": "arc",
    prl: "prl",
    pearl: "prl",
    qtc: "qtc",
    quantus: "qtc",
    op: "op",
    optimism: "op",
    pol: "pol",
    polygon: "pol",
    matic: "pol",
    sui: "sui",
    ton: "ton",
    aptos: "apt",
    apt: "apt",
    doge: "doge",
    xrp: "xrp",
    avax: "avax",
    gnosis: "gnosis"
  };
  var CHAIN_META = {
    near: {
      key: "near",
      name: "NEAR Protocol",
      shortName: "NEAR",
      color: "#00EC97",
      textColor: "#000000",
      logoUrl: makeLocalIcon("near"),
      fallbackLogoUrl: makeLocalIcon("near"),
      badgeSvg: makeChainBadgeSvg(
        "#00EC97",
        "#000",
        '<path d="M10.7 4.6L8.8 7.4c-.15.2.15.45.35.3l1.8-1.5v3.6c0 .1-.15.15-.2.05L6 4.1A1 1 0 005.2 3.8H5a1 1 0 00-1 1v6.4a1 1 0 001 1c.35 0 .7-.2.9-.5l1.9-2.8c.15-.2-.15-.45-.35-.3l-1.8 1.5V6.5c0-.1.15-.15.2-.05L10.6 12.2c.2.25.5.4.8.4h.2a1 1 0 001-1V5.2a1 1 0 00-1-1c-.35 0-.7.2-.9.4z" fill="#000"/>'
      )
    },
    eth: {
      key: "eth",
      name: "Ethereum",
      shortName: "ETH",
      color: "#627EEA",
      textColor: "#FFFFFF",
      logoUrl: makeLocalIcon("eth"),
      fallbackLogoUrl: makeLocalIcon("eth"),
      badgeSvg: makeChainBadgeSvg(
        "#627EEA",
        "#FFF",
        '<path d="M8 2.4L4.7 8l3.3 2 3.3-2L8 2.4zm0 8.5L4.7 8.9 8 13.6l3.3-4.7-3.3 2z" fill="#FFF"/>'
      )
    },
    sol: {
      key: "sol",
      name: "Solana",
      shortName: "SOL",
      color: "#9945FF",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/SOL.png",
      fallbackLogoUrl: makeLocalIcon("sol"),
      badgeSvg: makeChainBadgeSvg(
        "#141726",
        "#FFF",
        '<path d="M4.6 10.2h6.6l-.9 1H3.7l.9-1zm0-5.4h6.6l-.9 1H3.7l.9-1zm5.7 2.7H3.7l.9 1h6.6l-.9-1z" fill="#14F195"/>'
      )
    },
    base: {
      key: "base",
      name: "Base",
      shortName: "BASE",
      color: "#0052FF",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/BASE.png",
      fallbackLogoUrl: makeLocalIcon("base"),
      badgeSvg: makeChainBadgeSvg(
        "#0052FF",
        "#FFF",
        '<circle cx="8" cy="8" r="4.3" fill="#FFF"/><rect x="3.5" y="7.2" width="4.8" height="1.6" fill="#0052FF"/>'
      )
    },
    arb: {
      key: "arb",
      name: "Arbitrum",
      shortName: "ARB",
      color: "#12AAFF",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/ARB.png",
      fallbackLogoUrl: makeLocalIcon("arb"),
      badgeSvg: makeChainBadgeSvg(
        "#213147",
        "#FFF",
        '<path d="M8 3l4.2 2.5v5L8 13l-4.2-2.5v-5L8 3z" stroke="#12AAFF" stroke-width="1.3"/><path d="M6.4 10.4L8 5.6l1.6 4.8" stroke="#FFF" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>'
      )
    },
    bsc: {
      key: "bsc",
      name: "BNB Smart Chain",
      shortName: "BSC",
      color: "#F3BA2F",
      textColor: "#000000",
      logoUrl: "assets/icons/BNB.png",
      fallbackLogoUrl: makeLocalIcon("bnb"),
      badgeSvg: makeChainBadgeSvg(
        "#F3BA2F",
        "#FFF",
        '<path d="M8 3.6l1.8 1.8L8 7.2 6.2 5.4 8 3.6zm-3.2 4.4l1.2-1.2L7.2 8 6 9.2 4.8 8zm6.4 0L10 6.8 8.8 8 10 9.2 11.2 8zM8 8.8l1.8 1.8L8 12.4l-1.8-1.8L8 8.8z" fill="#FFF"/>'
      )
    },
    btc: {
      key: "btc",
      name: "Bitcoin",
      shortName: "BTC",
      color: "#F7931A",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/BTC.png",
      fallbackLogoUrl: makeLocalIcon("btc"),
      badgeSvg: makeChainBadgeSvg(
        "#F7931A",
        "#FFF",
        '<text x="8" y="11.2" text-anchor="middle" fill="#FFF" font-size="9.5" font-weight="800" font-family="system-ui,sans-serif">\u20BF</text>'
      )
    },
    tron: {
      key: "tron",
      name: "TRON",
      shortName: "TRX",
      color: "#EB0029",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/TRX.png",
      fallbackLogoUrl: makeLocalIcon("trx"),
      badgeSvg: makeChainBadgeSvg(
        "#EB0029",
        "#FFF",
        '<path d="M4.5 4.6l7.2 1.3-3.3 5.9-3.9-7.2z" stroke="#FFF" stroke-width="1.2" stroke-linejoin="round"/>'
      )
    },
    hype: {
      key: "hype",
      name: "HyperEVM",
      shortName: "HYPE",
      color: "#97FCE4",
      textColor: "#072723",
      logoUrl: "assets/icons/HYPE.jpg",
      fallbackLogoUrl: makeLocalIcon("hype"),
      badgeSvg: makeChainBadgeSvg(
        "#072723",
        "#97FCE4",
        '<path d="M5.7 5.3c-1.5 0-2.6 1.2-2.6 2.7s1.1 2.7 2.6 2.7c1.1 0 1.8-.7 2.3-1.4.4.6.9 1.1 1.8 1.1 1.2 0 2.1-1 2.1-2.4s-.9-2.4-2.1-2.4c-.9 0-1.4.5-1.8 1.1-.5-.7-1.2-1.4-2.3-1.4z" fill="#97FCE4"/>'
      )
    },
    hood: {
      key: "hood",
      name: "Robinhood Chain",
      shortName: "HOOD",
      color: "#00C805",
      textColor: "#000000",
      logoUrl: "assets/icons/HOOD.webp",
      fallbackLogoUrl: makeLocalIcon("hood"),
      badgeSvg: makeChainBadgeSvg(
        "#00C805",
        "#041304",
        '<path d="M5 11.2c2.8-1 4.6-3.3 5.7-6.6-2.4.9-4.4 2.5-5.7 5.2v1.4z" fill="#041304"/>'
      )
    },
    arc: {
      key: "arc",
      name: "Arc Network",
      shortName: "ARC",
      color: "#F8FAFC",
      textColor: "#0F172A",
      logoUrl: "assets/icons/ARC.svg",
      fallbackLogoUrl: makeLocalIcon("arc"),
      badgeSvg: makeChainBadgeSvg(
        "#F8FAFC",
        "#0F172A",
        '<g transform="translate(2.5, 2) scale(0.38)"><path fill="#0F172A" d="M1 30c.243-7.345 1.489-14.199 3.57-19.53C7.206 3.72 11.023 0 15.314 0c4.292 0 8.109 3.719 10.745 10.472 1.371 3.512 2.38 7.685 2.978 12.225.054.405.1.817.146 1.229.015.025.024.049.02.068 0 0 .352 2.194.427 6.007h-.04c-.52-.428-6.666-5.256-16.854-3.858a63.94 63.94 0 0 1 .639-5.009l.044-.243c3.995-.12 7.493.343 10.175.952-.01-.064-.018-.13-.03-.193-.55-3.432-1.364-6.575-2.413-9.26-1.714-4.392-3.952-7.12-5.838-7.12-1.885 0-4.123 2.728-5.837 7.12a37.113 37.113 0 0 0-1.132 3.389 50.654 50.654 0 0 0-1.196 5.355c-.474 2.786-.769 5.773-.877 8.868H1V30Z"/></g>'
      )
    },
    prl: {
      key: "prl",
      name: "Pearl Network",
      shortName: "PRL",
      color: "#38BDF8",
      textColor: "#0B0F19",
      logoUrl: "",
      badgeSvg: makeChainBadgeSvg(
        "#0F172A",
        "#E0F2FE",
        '<circle cx="8" cy="8" r="4.5" fill="#E0F2FE"/><circle cx="6.6" cy="6.6" r="1.4" fill="#FFFFFF"/>'
      )
    },
    op: {
      key: "op",
      name: "Optimism",
      shortName: "OP",
      color: "#FF0420",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/OP.png",
      fallbackLogoUrl: makeLocalIcon("op"),
      badgeSvg: makeChainBadgeSvg(
        "#FF0420",
        "#FFF",
        '<text x="8" y="10.4" text-anchor="middle" fill="#FFF" font-size="6.5" font-weight="900" font-family="system-ui,sans-serif">OP</text>'
      )
    },
    pol: {
      key: "pol",
      name: "Polygon",
      shortName: "POL",
      color: "#8247E5",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/POL.png",
      fallbackLogoUrl: makeLocalIcon("pol"),
      badgeSvg: makeChainBadgeSvg(
        "#8247E5",
        "#FFF",
        '<path d="M10.2 6.2L8 5 5.8 6.2v2.4L8 9.8l2.2-1.2V6.2z" stroke="#FFF" stroke-width="1.3"/>'
      )
    },
    sui: {
      key: "sui",
      name: "Sui",
      shortName: "SUI",
      color: "#4DA2FF",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/SUI.png",
      fallbackLogoUrl: makeLocalIcon("sui"),
      badgeSvg: makeChainBadgeSvg(
        "#4DA2FF",
        "#FFF",
        '<path d="M8 3.4C6.3 5.8 5.3 7.4 5.3 9.1a2.7 2.7 0 005.4 0c0-1.7-1-3.3-2.7-5.7z" fill="#FFF"/>'
      )
    },
    ton: {
      key: "ton",
      name: "TON",
      shortName: "TON",
      color: "#0098EA",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/TON.png",
      fallbackLogoUrl: makeLocalIcon("ton"),
      badgeSvg: makeChainBadgeSvg(
        "#0098EA",
        "#FFF",
        '<path d="M4.5 5.2h7L8 11.4 4.5 5.2z" stroke="#FFF" stroke-width="1.2" stroke-linejoin="round"/>'
      )
    },
    apt: {
      key: "apt",
      name: "Aptos",
      shortName: "APT",
      color: "#111827",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/APT.png",
      fallbackLogoUrl: makeLocalIcon("apt"),
      badgeSvg: makeChainBadgeSvg(
        "#111827",
        "#FFF",
        '<path d="M4 6h8M5 8h6M6 10h4" stroke="#FFF" stroke-width="1.2" stroke-linecap="round"/>'
      )
    },
    doge: {
      key: "doge",
      name: "Dogecoin",
      shortName: "DOGE",
      color: "#C2A633",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/DOGE.png",
      fallbackLogoUrl: makeLocalIcon("doge"),
      badgeSvg: makeChainBadgeSvg(
        "#C2A633",
        "#FFF",
        '<text x="8" y="10.8" text-anchor="middle" fill="#FFF" font-size="8.5" font-weight="800" font-family="system-ui,sans-serif">\xD0</text>'
      )
    },
    xrp: {
      key: "xrp",
      name: "XRP Ledger",
      shortName: "XRP",
      color: "#23292F",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/XRP.png",
      fallbackLogoUrl: makeLocalIcon("xrp"),
      badgeSvg: makeChainBadgeSvg(
        "#23292F",
        "#FFF",
        '<path d="M4.5 4.8L8 8.2l3.5-3.4M4.5 11.2L8 7.8l3.5 3.4" stroke="#FFF" stroke-width="1.3" stroke-linecap="round"/>'
      )
    },
    avax: {
      key: "avax",
      name: "Avalanche",
      shortName: "AVAX",
      color: "#E84142",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/AVAX.png",
      fallbackLogoUrl: makeLocalIcon("avax"),
      badgeSvg: makeChainBadgeSvg(
        "#E84142",
        "#FFF",
        '<path d="M8 4l3.8 7.2H4.2L8 4z" fill="#FFF"/>'
      )
    },
    gnosis: {
      key: "gnosis",
      name: "Gnosis Chain",
      shortName: "GNO",
      color: "#04795B",
      textColor: "#FFFFFF",
      logoUrl: "assets/icons/GNO.png",
      fallbackLogoUrl: makeLocalIcon("gnosis"),
      badgeSvg: makeChainBadgeSvg(
        "#04795B",
        "#FFF",
        '<circle cx="8" cy="8" r="4" stroke="#FFF" stroke-width="1.3"/><circle cx="6.5" cy="7.5" r="0.8" fill="#FFF"/><circle cx="9.5" cy="7.5" r="0.8" fill="#FFF"/>'
      )
    },
    qtc: {
      key: "qtc",
      name: "Quantus Network",
      shortName: "QTC",
      color: "#F97316",
      textColor: "#FFFFFF",
      logoUrl: QTC_OFFICIAL_ICON_URL,
      fallbackLogoUrl: makeLocalIcon("qtc"),
      badgeSvg: makeChainBadgeSvg(
        "#0A0A0A",
        "#F97316",
        '<circle cx="8" cy="7.8" r="4.2" stroke="#F97316" stroke-width="1.8"/><path d="M10.2 10l2.2 2.2" stroke="#F97316" stroke-width="1.8" stroke-linecap="round"/>'
      )
    }
  };
  function getChainMeta(chainKey) {
    const raw = String(chainKey || "").trim().toLowerCase();
    const canonical = CHAIN_ALIAS_MAP[raw] || raw;
    if (CHAIN_META[canonical]) {
      return CHAIN_META[canonical];
    }
    const label = (canonical || "NET").toUpperCase().slice(0, 4);
    return {
      key: canonical || "unknown",
      name: label,
      shortName: label,
      color: "#334155",
      textColor: "#FFFFFF",
      logoUrl: "",
      badgeSvg: makeChainBadgeSvg(
        "#334155",
        "#FFF",
        `<text x="8" y="10.2" text-anchor="middle" fill="#FFF" font-size="5.5" font-weight="800" font-family="system-ui,sans-serif">${escapeHtml(label.slice(0, 3))}</text>`
      )
    };
  }
  function getSupportedChains() {
    return ["near", "eth", "sol", "base", "arb", "bsc", "btc", "tron", "hype", "hood", "arc", "prl", "qtc"].map((k) => CHAIN_META[k]);
  }

  // src/infra/token-icons.mjs
  var _svgUid = 0;
  function getPearlIconSvg(size = 36) {
    const uid = ++_svgUid;
    const s = Number(size) || 36;
    return `<svg width="${s}" height="${s}" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="rounded-full flex-shrink-0">
      <defs>
        <radialGradient id="prlShell_${uid}" cx="35%" cy="28%" r="72%" fx="30%" fy="24%">
          <stop offset="0%" stop-color="#FFFFFF"/>
          <stop offset="32%" stop-color="#E0F7FA"/>
          <stop offset="65%" stop-color="#C7D2FE"/>
          <stop offset="88%" stop-color="#67E8F9"/>
          <stop offset="100%" stop-color="#0E7490"/>
        </radialGradient>
        <linearGradient id="prlRim_${uid}" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#A5F3FC" stop-opacity="0.9"/>
          <stop offset="50%" stop-color="#E9D5FF" stop-opacity="0.7"/>
          <stop offset="100%" stop-color="#22D3EE" stop-opacity="0.9"/>
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="17.2" fill="url(#prlShell_${uid})" stroke="url(#prlRim_${uid})" stroke-width="1.5"/>
      <ellipse cx="12.5" cy="10.8" rx="5.2" ry="2.7" transform="rotate(-24 12.5 10.8)" fill="#FFFFFF" fill-opacity="0.72"/>
      <circle cx="9.2" cy="14.5" r="1.3" fill="#FFFFFF" fill-opacity="0.65"/>
      <path d="M13.6 10.8C10.5 10.8 8.4 13.1 8.4 16C8.4 18.9 10.5 21.2 13.6 21.2V10.8Z" fill="#0F172A" fill-opacity="0.88"/>
      <path fill-rule="evenodd" clip-rule="evenodd" d="M15.4 10.8H20.6C24 10.8 26.2 12.9 26.2 16C26.2 19.1 24 21.2 20.6 21.2H18.4V24.6H20.6V26.2H13.6V24.6H15.4V10.8ZM18.4 12.8V19.2H20.4C22.3 19.2 23.4 18 23.4 16C23.4 14 22.3 12.8 20.4 12.8H18.4Z" fill="#0F172A" fill-opacity="0.88"/>
    </svg>`;
  }
  function getFallbackTokenIconSvg(symbol, blockchain = "", size = 36) {
    const cleanBase = normalizePerpBaseSymbol(symbol) || String(symbol || "?").trim().toUpperCase().replace(/^\$/, "");
    const sym = cleanBase;
    const s = Number(size) || 36;
    if (sym === "PRL") return getPearlIconSvg(s);
    const meta = getChainMeta(blockchain);
    const bgMap = {
      USDT: "#26A17B",
      USDC: "#2775CA",
      BTC: "#F7931A",
      CBBTC: "#0052FF",
      ETH: "#627EEA",
      WETH: "#627EEA",
      SOL: "#141726",
      NEAR: "#00EC97",
      WNEAR: "#00EC97",
      BNB: "#F3BA2F",
      DAI: "#F5AC37",
      TRX: "#EB0029",
      ARB: "#12AAFF",
      HYPE: "#072723",
      PONS: "#10B981",
      USDG: "#16A34A",
      USDE: "#1E293B"
    };
    const bg = bgMap[sym] || meta.color || "#334155";
    const textColor = sym === "NEAR" || sym === "WNEAR" || sym === "BNB" ? "#000000" : sym === "HYPE" ? "#97FCE4" : "#FFFFFF";
    const letters = cleanBase.slice(0, 4) || "?";
    const label = escapeHtml(letters);
    const fontSize = label.length >= 4 ? 8.5 : label.length === 3 ? 10 : 12;
    return `<svg width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" class="rounded-full flex-shrink-0"><circle cx="16" cy="16" r="16" fill="${bg}"/><text x="16" y="19.5" text-anchor="middle" fill="${textColor}" font-size="${fontSize}" font-weight="800" font-family="system-ui,-apple-system,sans-serif">${label}</text></svg>`;
  }
  function formatContractForTrustWallet(twChain, contractAddress) {
    const addr = String(contractAddress || "").trim();
    if (!addr) return "";
    if (twChain === "solana") return addr;
    if (/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      const cryptoMod = typeof globalThis !== "undefined" && globalThis.NearCACrypto ? globalThis.NearCACrypto : null;
      if (cryptoMod && typeof cryptoMod.eip55ChecksumAddress === "function") {
        try {
          return cryptoMod.eip55ChecksumAddress(addr);
        } catch (_) {
        }
      }
      return addr;
    }
    return "";
  }
  function resolveTokenIcon({ symbol, blockchain, logoURI, contractAddress } = {}) {
    const rawTrim = String(symbol || "").trim().replace(/^\$/, "");
    const colonIdx = rawTrim.indexOf(":");
    const dexPrefix = colonIdx > 0 ? rawTrim.slice(0, colonIdx).toLowerCase() : "";
    const symUpper = rawTrim.toUpperCase();
    const symClean = symUpper;
    const symBase = normalizePerpBaseSymbol(symClean);
    const symLower = (symBase || symClean).toLowerCase();
    const contractLower = String(contractAddress || "").trim().toLowerCase();
    const chainKey = getChainMeta(blockchain).key;
    if (symClean === "PRL" || symBase === "PRL") {
      return { primaryUrl: "", fallbackUrl: "", secondFallbackUrl: "", isPearlSvg: true };
    }
    const explicitUrl = sanitizeImageUrl(logoURI);
    const exactMappedUrl = TOKEN_ICON_MAP[symUpper] || TOKEN_ICON_MAP[symClean] || (contractLower ? DYNAMIC_ICON_BY_CONTRACT[contractLower] : "") || DYNAMIC_ICON_BY_SYMBOL[symUpper] || DYNAMIC_ICON_BY_SYMBOL[symClean] || "";
    const hasExactInline = Boolean(exactMappedUrl && exactMappedUrl.startsWith("data:image/"));
    const localMap = LOCAL_TOKEN_ICON_MAP;
    const dexSymKey = dexPrefix && symBase ? `${dexPrefix.toUpperCase()}:${symBase}` : "";
    const localBundledUrl = localMap ? localMap[symUpper] || localMap[symClean] || (dexSymKey ? localMap[dexSymKey] : "") || (!hasExactInline && symBase ? localMap[symBase] || localMap[`${symBase}X`] : "") || (!hasExactInline ? localMap[`${symClean}X`] || "" : "") || "" : "";
    const mappedUrl = exactMappedUrl || (symBase && symBase !== symClean ? TOKEN_ICON_MAP[symBase] || TOKEN_ICON_MAP[`${symBase}X`] || DYNAMIC_ICON_BY_SYMBOL[symBase] || "" : "") || (!symBase || symBase === symClean ? TOKEN_ICON_MAP[`${symClean}X`] || "" : "") || "";
    const localFallback = getLocalFallbackIconUrl(symClean) || getLocalFallbackIconUrl(symUpper) || (symBase && symBase !== symClean ? getLocalFallbackIconUrl(symBase) : "");
    const isStaleGeneratedSvg = Boolean(
      explicitUrl && explicitUrl.startsWith("data:image/svg+xml") && (localBundledUrl || mappedUrl && /^https?:\/\//i.test(mappedUrl)) && (explicitUrl === localFallback || explicitUrl.includes("dmlld0JveD0iMCAwIDMyIDMyIg") || explicitUrl.includes('viewBox="0 0 32 32"'))
    );
    const hasPreferredBundled = Boolean(
      localBundledUrl && (!explicitUrl || isStaleGeneratedSvg || explicitUrl === mappedUrl)
    );
    const preferredOrder = hasPreferredBundled ? [localBundledUrl, mappedUrl, explicitUrl] : isStaleGeneratedSvg ? [mappedUrl, explicitUrl] : [explicitUrl, localBundledUrl, mappedUrl];
    const unique = [];
    for (const u of preferredOrder) {
      if (u && !unique.includes(u)) unique.push(u);
    }
    if (unique.length < 3) {
      let contractTwUrl = "";
      const twChain = TRUSTWALLET_CHAIN_SLUGS[chainKey] || TRUSTWALLET_CHAIN_SLUGS[String(blockchain || "").toLowerCase()];
      if (twChain && contractAddress) {
        const formattedAddr = formatContractForTrustWallet(twChain, contractAddress);
        if (formattedAddr) {
          contractTwUrl = `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${twChain}/assets/${formattedAddr}/logo.png`;
        }
      }
      const hlDexUrl = dexPrefix && symBase ? `https://app.hyperliquid.xyz/coins/${dexPrefix}:${symBase}.svg` : "";
      const hlXyzUrl = dexPrefix && dexPrefix !== "xyz" && symBase ? `https://app.hyperliquid.xyz/coins/xyz:${symBase}.svg` : "";
      const hlBareUrl = !dexPrefix && chainKey === "hype" && symBase ? `https://app.hyperliquid.xyz/coins/${symBase}.svg` : "";
      const parqetUrl = dexPrefix && symBase && /^[A-Z0-9.-]+$/.test(symBase) ? `https://assets.parqet.com/logos/symbol/${symBase}?format=png` : "";
      const ccIconsUrl = !dexPrefix && symLower && /^[a-z0-9]+$/.test(symLower) ? `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${symLower}.png` : "";
      for (const u of [contractTwUrl, hlDexUrl, hlXyzUrl, hlBareUrl, parqetUrl, ccIconsUrl, localFallback]) {
        if (u && !unique.includes(u)) unique.push(u);
      }
    }
    const primaryUrl = unique[0] || "";
    const fallbackUrl = unique[1] || "";
    const secondFallbackUrl = unique[2] || "";
    return {
      primaryUrl,
      fallbackUrl,
      secondFallbackUrl,
      isPearlSvg: false
    };
  }
  function renderTokenIconWithBadge(token = {}, size = 36, showChainBadge = true) {
    const opts = typeof token === "string" ? { symbol: token } : token || {};
    const symbol = opts.symbol || "?";
    const blockchain = opts.blockchain || opts.chain || "";
    const s = Number(size) || 36;
    const { primaryUrl, fallbackUrl, secondFallbackUrl, isPearlSvg } = resolveTokenIcon({
      symbol,
      blockchain,
      logoURI: opts.logoURI || opts.iconUrl || "",
      contractAddress: opts.contractAddress || ""
    });
    const fallbackSvg = getFallbackTokenIconSvg(symbol, blockchain, s);
    let iconInner;
    if (isPearlSvg) {
      iconInner = getPearlIconSvg(s);
    } else if (primaryUrl) {
      const safeAlt = escapeHtml(String(symbol).toUpperCase());
      const safeFb = escapeHtml(fallbackUrl);
      const safeFb2 = escapeHtml(secondFallbackUrl || "");
      const hiddenFallbackSvg = fallbackSvg.replace("<svg ", '<svg style="display:none" ');
      iconInner = `<img src="${escapeHtml(primaryUrl)}" alt="${safeAlt}" data-fb="${safeFb}" data-fb2="${safeFb2}" width="${s}" height="${s}" decoding="async" loading="lazy" style="width:${s}px;height:${s}px" class="rounded-full object-cover flex-shrink-0 bg-white/[0.06] token-img-fb" />${hiddenFallbackSvg}`;
    } else {
      iconInner = fallbackSvg;
    }
    const meta = blockchain ? getChainMeta(blockchain) : null;
    const badgeHtml = showChainBadge && meta && meta.key !== "unknown" ? `<span title="${escapeHtml(meta.name)}" class="absolute -bottom-0.5 -right-0.5 w-[14px] h-[14px] rounded-full overflow-hidden ring-2 ring-[#0B0F19] bg-[#0B0F19] flex items-center justify-center shadow-sm">${meta.badgeSvg}</span>` : "";
    return `<span class="relative inline-flex items-center justify-center flex-shrink-0" style="width:${s}px;height:${s}px"><span class="w-full h-full rounded-full overflow-hidden inline-flex items-center justify-center">${iconInner}</span>${badgeHtml}</span>`;
  }

  // src/infra/token-catalog-core.mjs
  var UNIFIED_CORE_TOKENS = [
    {
      symbol: "NEAR",
      name: "NEAR Protocol",
      blockchain: "near",
      assetId: "nep141:wrap.near",
      contractAddress: "wrap.near",
      decimals: 24,
      networkName: "NEAR Protocol",
      price: null
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      blockchain: "near",
      assetId: "nep141:usdt.tether-token.near",
      contractAddress: "usdt.tether-token.near",
      decimals: 6,
      networkName: "NEAR Protocol",
      price: null
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      blockchain: "near",
      assetId: "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1",
      contractAddress: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1",
      decimals: 6,
      networkName: "NEAR Protocol",
      price: null
    },
    {
      symbol: "PRL",
      name: "Pearl Network",
      blockchain: "prl",
      assetId: "nep141:prl.omft.near",
      contractAddress: "prl.omft.near",
      decimals: 8,
      networkName: "Pearl Network",
      price: null
    },
    {
      symbol: "ETH",
      name: "Ethereum",
      blockchain: "eth",
      assetId: "nep141:eth.omft.near",
      contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
      decimals: 18,
      networkName: "Ethereum",
      price: null
    },
    {
      symbol: "WETH",
      name: "Wrapped Ether",
      blockchain: "eth",
      assetId: "nep141:eth-0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2.omft.near",
      contractAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      decimals: 18,
      networkName: "Ethereum",
      price: null
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      blockchain: "eth",
      assetId: "nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near",
      contractAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
      decimals: 6,
      networkName: "Ethereum",
      price: null
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      blockchain: "eth",
      assetId: "nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near",
      contractAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      decimals: 6,
      networkName: "Ethereum",
      price: null
    },
    {
      symbol: "DAI",
      name: "Dai Stablecoin",
      blockchain: "eth",
      assetId: "nep141:eth-0x6b175474e89094c44da98b954eedeac495271d0f.omft.near",
      contractAddress: "0x6B175474E89094C44Da98b954EedeAC495271d0F",
      decimals: 18,
      networkName: "Ethereum",
      price: null
    },
    {
      symbol: "cbBTC",
      name: "Coinbase Wrapped BTC",
      blockchain: "eth",
      assetId: "nep141:eth-0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf.omft.near",
      contractAddress: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
      decimals: 8,
      networkName: "Ethereum",
      price: null
    },
    {
      symbol: "SOL",
      name: "Solana",
      blockchain: "sol",
      assetId: "nep141:sol.omft.near",
      contractAddress: "So11111111111111111111111111111111111111112",
      decimals: 9,
      networkName: "Solana",
      price: null
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      blockchain: "sol",
      assetId: "nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near",
      contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      decimals: 6,
      networkName: "Solana",
      price: null
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      blockchain: "sol",
      assetId: "nep141:sol-c800a4bd850783ccb82c2b2c7e84175443606352.omft.near",
      contractAddress: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
      decimals: 6,
      networkName: "Solana",
      price: null
    },
    {
      symbol: "BTC",
      name: "Bitcoin",
      blockchain: "btc",
      assetId: "nep141:btc.omft.near",
      contractAddress: "",
      decimals: 8,
      networkName: "Bitcoin",
      price: null
    },
    {
      symbol: "ETH",
      name: "Ethereum",
      blockchain: "base",
      assetId: "nep141:base.omft.near",
      contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
      decimals: 18,
      networkName: "Base",
      price: null
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      blockchain: "base",
      assetId: "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near",
      contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      decimals: 6,
      networkName: "Base",
      price: null
    },
    {
      symbol: "cbBTC",
      name: "Coinbase Wrapped BTC",
      blockchain: "base",
      assetId: "nep141:base-0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf.omft.near",
      contractAddress: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf",
      decimals: 8,
      networkName: "Base",
      price: null
    },
    {
      symbol: "ETH",
      name: "Ethereum",
      blockchain: "arb",
      assetId: "nep141:arb.omft.near",
      contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
      decimals: 18,
      networkName: "Arbitrum",
      price: null
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      blockchain: "arb",
      assetId: "nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near",
      contractAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      decimals: 6,
      networkName: "Arbitrum",
      price: null
    },
    {
      symbol: "ARB",
      name: "Arbitrum",
      blockchain: "arb",
      assetId: "nep141:arb-0x912ce59144191c1204e64559fe8253a0e49e6548.omft.near",
      contractAddress: "0x912CE59144191C1204E64559FE8253a0e49E6548",
      decimals: 18,
      networkName: "Arbitrum",
      price: null
    },
    {
      symbol: "BNB",
      name: "BNB",
      blockchain: "bsc",
      assetId: "nep141:bnb.omdep.near",
      contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
      decimals: 18,
      networkName: "BNB Smart Chain",
      price: null
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      blockchain: "bsc",
      assetId: "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near",
      contractAddress: "0x55d398326f99059fF775485246999027B3197955",
      decimals: 18,
      networkName: "BNB Smart Chain",
      price: null
    },
    {
      symbol: "USDC",
      name: "USD Coin",
      blockchain: "bsc",
      assetId: "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near",
      contractAddress: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
      decimals: 18,
      networkName: "BNB Smart Chain",
      price: null
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      blockchain: "tron",
      assetId: "nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near",
      contractAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
      decimals: 6,
      networkName: "TRON (TRC20)",
      price: null
    },
    {
      symbol: "TRX",
      name: "TRON",
      blockchain: "tron",
      assetId: "nep141:tron.omft.near",
      contractAddress: "",
      decimals: 6,
      networkName: "TRON",
      price: null
    },
    {
      symbol: "ETH",
      name: "Ethereum",
      blockchain: "hood",
      assetId: "nep141:hood.omft.near",
      contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
      decimals: 18,
      networkName: "Robinhood Chain",
      price: null
    },
    {
      symbol: "PONS",
      name: "Pons",
      blockchain: "hood",
      assetId: "nep141:hood-0x39dbed3a2bd333467115de45665cc57f813c4571.omft.near",
      contractAddress: "0x39dBED3a2bd333467115dE45665cC57F813C4571",
      decimals: 18,
      networkName: "Robinhood Chain",
      price: null
    },
    {
      symbol: "USDG",
      name: "Global Dollar",
      blockchain: "hood",
      assetId: "nep141:hood-0x5fc5360d0400a0fd4f2af552add042d716f1d168.omft.near",
      contractAddress: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
      decimals: 6,
      networkName: "Robinhood Chain",
      price: null
    },
    {
      symbol: "CASHCAT",
      name: "Cash Cat",
      blockchain: "hood",
      assetId: "nep141:hood-0x020bfc650a365f8bb26819deaabf3e21291018b4.omft.near",
      contractAddress: "0x020bfc650a365f8bb26819deaabf3e21291018b4",
      decimals: 18,
      networkName: "Robinhood Chain",
      price: null
    },
    {
      symbol: "USDe",
      name: "Ethena USDe",
      blockchain: "hood",
      assetId: "nep141:hood-0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34.omft.near",
      contractAddress: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34",
      decimals: 18,
      networkName: "Robinhood Chain",
      price: null
    },
    {
      symbol: "XRP",
      name: "XRP",
      blockchain: "xrp",
      assetId: "nep141:xrp.omft.near",
      contractAddress: "",
      decimals: 6,
      networkName: "XRP Ledger",
      price: null
    },
    {
      symbol: "DOGE",
      name: "Dogecoin",
      blockchain: "doge",
      assetId: "nep141:doge.omft.near",
      contractAddress: "",
      decimals: 8,
      networkName: "Dogecoin",
      price: null
    },
    {
      symbol: "SUI",
      name: "Sui",
      blockchain: "sui",
      assetId: "nep141:sui.omft.near",
      contractAddress: "",
      decimals: 9,
      networkName: "Sui",
      price: null
    },
    {
      symbol: "APT",
      name: "Aptos",
      blockchain: "aptos",
      assetId: "nep141:aptos.omft.near",
      contractAddress: "",
      decimals: 8,
      networkName: "Aptos",
      price: null
    },
    {
      symbol: "USDT",
      name: "Tether USD",
      blockchain: "ton",
      assetId: "nep245:v2_1.omni.hot.tg:1117_3tsdfyziyc7EJbP2aULWSKU4toBaAcN4FdTgfm5W1mC4ouR",
      contractAddress: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs",
      decimals: 6,
      networkName: "TON",
      price: null
    }
  ];

  // src/infra/token-catalog-dex.mjs
  var DEX_CHAIN_TOKENS = {
    near: [
      { symbol: "PRL", name: "Pearl Network (NEAR)", blockchain: "near", assetId: "1cs_v1:near:nep141:prl.omft.near", contractAddress: "prl.omft.near", decimals: 8, networkName: "NEAR Protocol", price: null },
      { symbol: "QTC", name: "Quantus (NEAR)", blockchain: "near", assetId: "1cs_v1:near:nep141:qtc.omft.near", contractAddress: "qtc.omft.near", decimals: 12, networkName: "NEAR Protocol", price: null },
      { symbol: "NEAR", name: "NEAR Protocol", blockchain: "near", assetId: "nep141:wrap.near", contractAddress: "wrap.near", decimals: 24, networkName: "NEAR Protocol", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "near", assetId: "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1", contractAddress: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1", decimals: 6, networkName: "NEAR Protocol", price: null },
      { symbol: "USDT", name: "Tether USD", blockchain: "near", assetId: "nep141:usdt.tether-token.near", contractAddress: "usdt.tether-token.near", decimals: 6, networkName: "NEAR Protocol", price: null },
      { symbol: "RHEA", name: "Rhea Finance", blockchain: "near", assetId: "1cs_v1:near:nep141:token.rhealab.near", contractAddress: "token.rhealab.near", decimals: 18, networkName: "NEAR Protocol", price: null },
      { symbol: "rNEAR", name: "Rhea Staked NEAR", blockchain: "near", assetId: "1cs_v1:near:nep141:lst.rhealab.near", contractAddress: "lst.rhealab.near", decimals: 24, networkName: "NEAR Protocol", price: null },
      { symbol: "xRHEA", name: "Staked RHEA (xRHEA)", blockchain: "near", assetId: "1cs_v1:near:nep141:xtoken.rhealab.near", contractAddress: "xtoken.rhealab.near", decimals: 18, networkName: "NEAR Protocol", price: null },
      { symbol: "oRHEA", name: "Option RHEA (oRHEA)", blockchain: "near", assetId: "1cs_v1:near:nep141:otoken.rhealab.near", contractAddress: "otoken.rhealab.near", decimals: 18, networkName: "NEAR Protocol", price: null },
      { symbol: "stNEAR", name: "Meta Pool Staked NEAR", blockchain: "near", assetId: "nep141:meta-pool.near", contractAddress: "meta-pool.near", decimals: 24, networkName: "NEAR Protocol", price: null },
      { symbol: "LiNEAR", name: "LiNEAR Staked NEAR", blockchain: "near", assetId: "nep141:linear-protocol.near", contractAddress: "linear-protocol.near", decimals: 24, networkName: "NEAR Protocol", price: null },
      { symbol: "NearX", name: "Stader NearX", blockchain: "near", assetId: "nep141:v2-nearx.stader-labs.near", contractAddress: "v2-nearx.stader-labs.near", decimals: 24, networkName: "NEAR Protocol", price: null }
    ],
    sol: [
      { symbol: "SOL", name: "Solana", blockchain: "sol", assetId: "So11111111111111111111111111111111111111112", contractAddress: "So11111111111111111111111111111111111111112", decimals: 9, networkName: "Solana", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "sol", assetId: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", contractAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6, networkName: "Solana", price: null },
      { symbol: "USDT", name: "Tether USD", blockchain: "sol", assetId: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", contractAddress: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6, networkName: "Solana", price: null },
      { symbol: "JUP", name: "Jupiter", blockchain: "sol", assetId: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", contractAddress: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", decimals: 6, networkName: "Solana", price: null },
      { symbol: "JitoSOL", name: "Jito Staked SOL", blockchain: "sol", assetId: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", contractAddress: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", decimals: 9, networkName: "Solana", price: null },
      { symbol: "jupSOL", name: "Jupiter Staked SOL", blockchain: "sol", assetId: "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v", contractAddress: "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v", decimals: 9, networkName: "Solana", price: null },
      { symbol: "INF", name: "Sanctum Infinity", blockchain: "sol", assetId: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm", contractAddress: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm", decimals: 9, networkName: "Solana", price: null },
      { symbol: "mSOL", name: "Marinade Staked SOL", blockchain: "sol", assetId: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", contractAddress: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", decimals: 9, networkName: "Solana", price: null },
      { symbol: "RAY", name: "Raydium", blockchain: "sol", assetId: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", contractAddress: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", decimals: 6, networkName: "Solana", price: null },
      { symbol: "ORCA", name: "Orca", blockchain: "sol", assetId: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE", contractAddress: "orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE", decimals: 6, networkName: "Solana", price: null },
      { symbol: "PYTH", name: "Pyth Network", blockchain: "sol", assetId: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", contractAddress: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", decimals: 6, networkName: "Solana", price: null },
      { symbol: "JTO", name: "Jito", blockchain: "sol", assetId: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", contractAddress: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", decimals: 9, networkName: "Solana", price: null },
      { symbol: "BONK", name: "Bonk", blockchain: "sol", assetId: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", contractAddress: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", decimals: 5, networkName: "Solana", price: null },
      { symbol: "WIF", name: "dogwifhat", blockchain: "sol", assetId: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", contractAddress: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", decimals: 6, networkName: "Solana", price: null },
      { symbol: "POPCAT", name: "Popcat", blockchain: "sol", assetId: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", contractAddress: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", decimals: 9, networkName: "Solana", price: null },
      { symbol: "MEW", name: "cat in a dogs world", blockchain: "sol", assetId: "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5", contractAddress: "MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5", decimals: 5, networkName: "Solana", price: null },
      { symbol: "FARTCOIN", name: "Fartcoin", blockchain: "sol", assetId: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", contractAddress: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump", decimals: 6, networkName: "Solana", price: null },
      { symbol: "TRUMP", name: "OFFICIAL TRUMP", blockchain: "sol", assetId: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", contractAddress: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN", decimals: 6, networkName: "Solana", price: null },
      { symbol: "RENDER", name: "Render Token", blockchain: "sol", assetId: "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof", contractAddress: "rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof", decimals: 8, networkName: "Solana", price: null },
      { symbol: "HNT", name: "Helium", blockchain: "sol", assetId: "hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux", contractAddress: "hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux", decimals: 8, networkName: "Solana", price: null },
      { symbol: "KMNO", name: "Kamino", blockchain: "sol", assetId: "KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS", contractAddress: "KMNo3nJsBXfcpJTVhZcXLW7RmTwTt4GVFE7suUBo9sS", decimals: 6, networkName: "Solana", price: null },
      { symbol: "DRIFT", name: "Drift", blockchain: "sol", assetId: "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7", contractAddress: "DriFtupJYLTosbwoN8koMbEYSx54aFAVLddWsbksjwg7", decimals: 6, networkName: "Solana", price: null },
      { symbol: "GRASS", name: "Grass", blockchain: "sol", assetId: "Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs", contractAddress: "Grass7B4RdKfBCjTKgSqnXkqjwiGvQyFbuSCUJr3XXjs", decimals: 9, networkName: "Solana", price: null },
      { symbol: "W", name: "Wormhole", blockchain: "sol", assetId: "85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ", contractAddress: "85VBFQZC9TZkfaptBWjvUw7YbZjy52A6mjtPGjstQAmQ", decimals: 6, networkName: "Solana", price: null },
      { symbol: "NVDAx", name: "NVIDIA xStock", blockchain: "sol", category: "xstock", assetId: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", contractAddress: "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.NVDAX, price: null },
      { symbol: "TSLAx", name: "Tesla xStock", blockchain: "sol", category: "xstock", assetId: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", contractAddress: "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.TSLAX, price: null },
      { symbol: "AAPLx", name: "Apple xStock", blockchain: "sol", category: "xstock", assetId: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp", contractAddress: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.AAPLX, price: null },
      { symbol: "MSFTx", name: "Microsoft xStock", blockchain: "sol", category: "xstock", assetId: "XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX", contractAddress: "XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.MSFTX, price: null },
      { symbol: "GOOGLx", name: "Alphabet xStock", blockchain: "sol", category: "xstock", assetId: "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN", contractAddress: "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.GOOGLX, price: null },
      { symbol: "AMZNx", name: "Amazon xStock", blockchain: "sol", category: "xstock", assetId: "Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg", contractAddress: "Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.AMZNX, price: null },
      { symbol: "METAx", name: "Meta xStock", blockchain: "sol", category: "xstock", assetId: "Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu", contractAddress: "Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.METAX, price: null },
      { symbol: "SPYx", name: "S&P 500 xStock", blockchain: "sol", category: "xstock", assetId: "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W", contractAddress: "XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.SPYX, price: null },
      { symbol: "QQQx", name: "Nasdaq xStock", blockchain: "sol", category: "xstock", assetId: "Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ", contractAddress: "Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.QQQX, price: null },
      { symbol: "MSTRx", name: "MicroStrategy xStock", blockchain: "sol", category: "xstock", assetId: "XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ", contractAddress: "XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.MSTRX, price: null },
      { symbol: "COINx", name: "Coinbase xStock", blockchain: "sol", category: "xstock", assetId: "Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu", contractAddress: "Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.COINX, price: null },
      { symbol: "PLTRx", name: "Palantir xStock", blockchain: "sol", category: "xstock", assetId: "XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4", contractAddress: "XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.PLTRX, price: null },
      { symbol: "HOODx", name: "Robinhood xStock", blockchain: "sol", category: "xstock", assetId: "XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg", contractAddress: "XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.HOODX, price: null },
      { symbol: "CRCLx", name: "Circle xStock", blockchain: "sol", category: "xstock", assetId: "XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1", contractAddress: "XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.CRCLX, price: null },
      { symbol: "GLDx", name: "Gold xStock", blockchain: "sol", category: "xstock", assetId: "Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re", contractAddress: "Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.GLDX, price: null },
      { symbol: "SPCXx", name: "SpaceX xStock", blockchain: "sol", category: "xstock", assetId: "Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8", contractAddress: "Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8", decimals: 8, networkName: "Solana (xStocks)", logoURI: TOKEN_ICON_MAP.SPCXX, price: null }
    ],
    eth: [
      { symbol: "ETH", name: "Ethereum", blockchain: "eth", assetId: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "eth", assetId: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", contractAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6, networkName: "Ethereum", price: null },
      { symbol: "USDT", name: "Tether USD", blockchain: "eth", assetId: "0xdAC17F958D2ee523a2206206994597C13D831ec7", contractAddress: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6, networkName: "Ethereum", price: null },
      { symbol: "WETH", name: "Wrapped Ether", blockchain: "eth", assetId: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", contractAddress: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "WBTC", name: "Wrapped BTC", blockchain: "eth", assetId: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", contractAddress: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", decimals: 8, networkName: "Ethereum", price: null },
      { symbol: "stETH", name: "Lido Staked ETH", blockchain: "eth", assetId: "0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84", contractAddress: "0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "UNI", name: "Uniswap", blockchain: "eth", assetId: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", contractAddress: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "LINK", name: "Chainlink", blockchain: "eth", assetId: "0x514910771AF9Ca656af840dff83E8264EcF986CA", contractAddress: "0x514910771AF9Ca656af840dff83E8264EcF986CA", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "AAVE", name: "Aave", blockchain: "eth", assetId: "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", contractAddress: "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "PEPE", name: "Pepe", blockchain: "eth", assetId: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", contractAddress: "0x6982508145454Ce325dDbE47a25d4ec3d2311933", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "LDO", name: "Lido DAO", blockchain: "eth", assetId: "0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32", contractAddress: "0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "PENDLE", name: "Pendle", blockchain: "eth", assetId: "0x808507121B80c02388fAd14726482e061B8da827", contractAddress: "0x808507121B80c02388fAd14726482e061B8da827", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "CRV", name: "Curve DAO", blockchain: "eth", assetId: "0xD533a949740bb3306d119CC777fa900bA034cd52", contractAddress: "0xD533a949740bb3306d119CC777fa900bA034cd52", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "MKR", name: "Maker", blockchain: "eth", assetId: "0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2", contractAddress: "0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "ENS", name: "Ethereum Name Service", blockchain: "eth", assetId: "0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72", contractAddress: "0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "DAI", name: "Dai Stablecoin", blockchain: "eth", assetId: "0x6B175474E89094C44Da98b954EedeAC495271d0F", contractAddress: "0x6B175474E89094C44Da98b954EedeAC495271d0F", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "cbBTC", name: "Coinbase Wrapped BTC", blockchain: "eth", assetId: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", contractAddress: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8, networkName: "Ethereum", price: null },
      { symbol: "USDe", name: "Ethena USDe", blockchain: "eth", assetId: "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3", contractAddress: "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3", decimals: 18, networkName: "Ethereum", price: null },
      { symbol: "sUSDe", name: "Staked USDe", blockchain: "eth", assetId: "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497", contractAddress: "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497", decimals: 18, networkName: "Ethereum", price: null }
    ],
    base: [
      { symbol: "ETH", name: "Ethereum", blockchain: "base", assetId: "base:native:eth", contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, networkName: "Base", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "base", assetId: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", contractAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6, networkName: "Base", price: null },
      { symbol: "EURC", name: "Euro Coin", blockchain: "base", assetId: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", contractAddress: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", decimals: 6, networkName: "Base", price: null },
      { symbol: "WETH", name: "Wrapped Ether", blockchain: "base", assetId: "0x4200000000000000000000000000000000000006", contractAddress: "0x4200000000000000000000000000000000000006", decimals: 18, networkName: "Base", price: null },
      { symbol: "cbBTC", name: "Coinbase Wrapped BTC", blockchain: "base", assetId: "base:cbBTC", contractAddress: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", decimals: 8, networkName: "Base", price: null },
      { symbol: "AERO", name: "Aerodrome", blockchain: "base", assetId: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", contractAddress: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", decimals: 18, networkName: "Base", price: null },
      { symbol: "VIRTUAL", name: "Virtuals Protocol", blockchain: "base", assetId: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", contractAddress: "0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b", decimals: 18, networkName: "Base", price: null },
      { symbol: "DEGEN", name: "Degen", blockchain: "base", assetId: "0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed", contractAddress: "0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed", decimals: 18, networkName: "Base", price: null },
      { symbol: "BRETT", name: "Brett", blockchain: "base", assetId: "0x532f27101965dd16442E59d40670FaF5eBB142E4", contractAddress: "0x532f27101965dd16442E59d40670FaF5eBB142E4", decimals: 18, networkName: "Base", price: null },
      { symbol: "MORPHO", name: "Morpho", blockchain: "base", assetId: "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", contractAddress: "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842", decimals: 18, networkName: "Base", price: null },
      { symbol: "USDbC", name: "USD Base Coin", blockchain: "base", assetId: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", contractAddress: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", decimals: 6, networkName: "Base", price: null },
      { symbol: "DAI", name: "Dai Stablecoin", blockchain: "base", assetId: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", contractAddress: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb", decimals: 18, networkName: "Base", price: null }
    ],
    arb: [
      { symbol: "ETH", name: "Ethereum", blockchain: "arb", assetId: "arb:native:eth", contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "arb", assetId: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", contractAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6, networkName: "Arbitrum", price: null },
      { symbol: "USDT", name: "Tether USD", blockchain: "arb", assetId: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", contractAddress: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6, networkName: "Arbitrum", price: null },
      { symbol: "ARB", name: "Arbitrum", blockchain: "arb", assetId: "0x912CE59144191C1204E64559FE8253a0e49E6548", contractAddress: "0x912CE59144191C1204E64559FE8253a0e49E6548", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "WETH", name: "Wrapped Ether", blockchain: "arb", assetId: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", contractAddress: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "WBTC", name: "Wrapped BTC", blockchain: "arb", assetId: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", contractAddress: "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", decimals: 8, networkName: "Arbitrum", price: null },
      { symbol: "GMX", name: "GMX", blockchain: "arb", assetId: "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a", contractAddress: "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "PENDLE", name: "Pendle", blockchain: "arb", assetId: "0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8", contractAddress: "0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "LINK", name: "Chainlink", blockchain: "arb", assetId: "0xf97f4df75117a78c1A5a0DBb814Af92458539FB4", contractAddress: "0xf97f4df75117a78c1A5a0DBb814Af92458539FB4", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "UNI", name: "Uniswap", blockchain: "arb", assetId: "0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0", contractAddress: "0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "DAI", name: "Dai Stablecoin", blockchain: "arb", assetId: "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1", contractAddress: "0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1", decimals: 18, networkName: "Arbitrum", price: null },
      { symbol: "wstETH", name: "Wrapped stETH", blockchain: "arb", assetId: "0x5979D7b546E38E414F7E9822514be443A4800529", contractAddress: "0x5979D7b546E38E414F7E9822514be443A4800529", decimals: 18, networkName: "Arbitrum", price: null }
    ],
    bsc: [
      { symbol: "BNB", name: "BNB", blockchain: "bsc", assetId: "bsc:native:bnb", contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "USDT", name: "Tether USD", blockchain: "bsc", assetId: "0x55d398326f99059fF775485246999027B3197955", contractAddress: "0x55d398326f99059fF775485246999027B3197955", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "bsc", assetId: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", contractAddress: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "FDUSD", name: "First Digital USD", blockchain: "bsc", assetId: "0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409", contractAddress: "0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "CAKE", name: "PancakeSwap", blockchain: "bsc", assetId: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", contractAddress: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "BTCB", name: "Bitcoin BEP20", blockchain: "bsc", assetId: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", contractAddress: "0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "ETH", name: "Ethereum Token", blockchain: "bsc", assetId: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8", contractAddress: "0x2170Ed0880ac9A755fd29B2688956BD959F933F8", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "WBNB", name: "Wrapped BNB", blockchain: "bsc", assetId: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", contractAddress: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "SOL", name: "Wrapped SOL (BSC)", blockchain: "bsc", assetId: "0x570A5D26f7765Ecb712C0924E4De545B89fD43dF", contractAddress: "0x570A5D26f7765Ecb712C0924E4De545B89fD43dF", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "XRP", name: "XRP Token (BSC)", blockchain: "bsc", assetId: "0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE", contractAddress: "0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE", decimals: 18, networkName: "BNB Smart Chain", price: null },
      { symbol: "DOGE", name: "Dogecoin (BSC)", blockchain: "bsc", assetId: "0xbA2aE424d960c26247Dd6c32edC70B295c744C43", contractAddress: "0xbA2aE424d960c26247Dd6c32edC70B295c744C43", decimals: 8, networkName: "BNB Smart Chain", price: null },
      { symbol: "LINK", name: "Chainlink (BSC)", blockchain: "bsc", assetId: "0xf8a0bf9Cf54bb92f17374D9e9a326e6a511a1D2B", contractAddress: "0xf8a0bf9Cf54bb92f17374D9e9a326e6a511a1D2B", decimals: 18, networkName: "BNB Smart Chain", price: null }
    ],
    hype: [
      { symbol: "HYPE", name: "HYPE (HyperEVM)", blockchain: "hype", assetId: "hype:native:hype", contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, networkName: "HyperEVM", price: null },
      { symbol: "WHYPE", name: "Wrapped HYPE", blockchain: "hype", assetId: "0x5555555555555555555555555555555555555555", contractAddress: "0x5555555555555555555555555555555555555555", decimals: 18, networkName: "HyperEVM", price: null },
      { symbol: "USDC", name: "USD Coin", blockchain: "hype", assetId: "0xb88339CB7199b77E23DB6E890353E22632Ba630f", contractAddress: "0xb88339CB7199b77E23DB6E890353E22632Ba630f", decimals: 6, networkName: "HyperEVM", price: null },
      { symbol: "USDe", name: "Ethena USDe", blockchain: "hype", assetId: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34", contractAddress: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34", decimals: 18, networkName: "HyperEVM", price: null },
      { symbol: "kHYPE", name: "Kinetiq Staked HYPE", blockchain: "hype", assetId: "0xfD739d4e423301CE9385c1fb8850539D657C296D", contractAddress: "0xfD739d4e423301CE9385c1fb8850539D657C296D", decimals: 18, networkName: "HyperEVM", price: null },
      { symbol: "PURR", name: "Purr", blockchain: "hype", assetId: "0x9b498C3c8A0b8CD8BA1D9851d40D186F1872b44E", contractAddress: "0x9b498C3c8A0b8CD8BA1D9851d40D186F1872b44E", decimals: 18, networkName: "HyperEVM", price: null }
    ],
    hood: [
      { symbol: "ETH", name: "ETH (Robinhood)", blockchain: "hood", assetId: "hood:native:eth", contractAddress: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, networkName: "Robinhood Chain", price: null },
      { symbol: "PONS", name: "Pons", blockchain: "hood", assetId: "0x39dBED3a2bd333467115dE45665cC57F813C4571", contractAddress: "0x39dBED3a2bd333467115dE45665cC57F813C4571", decimals: 18, networkName: "Robinhood Chain", price: null },
      { symbol: "USDG", name: "Global Dollar", blockchain: "hood", assetId: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", contractAddress: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, networkName: "Robinhood Chain", price: null },
      { symbol: "CASHCAT", name: "Cash Cat", blockchain: "hood", assetId: "0x020bfc650a365f8bb26819deaabf3e21291018b4", contractAddress: "0x020bfc650a365f8bb26819deaabf3e21291018b4", decimals: 18, networkName: "Robinhood Chain", price: null },
      { symbol: "WETH", name: "Wrapped Ether", blockchain: "hood", assetId: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73", contractAddress: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73", decimals: 18, networkName: "Robinhood Chain", price: null },
      { symbol: "USDe", name: "Ethena USDe", blockchain: "hood", assetId: "hood:USDe", contractAddress: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34", contractAddressChecksum: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34", decimals: 18, networkName: "Robinhood Chain", price: null },
      { symbol: "cbBTC", name: "Coinbase Wrapped BTC", blockchain: "hood", assetId: "0xcec185eb182c47d1ba1efc84e6959e18cd620be4", contractAddress: "0xcec185eb182c47d1ba1efc84e6959e18cd620be4", decimals: 8, networkName: "Robinhood Chain", price: null }
    ],
    arc: [
      { symbol: "USDC", name: "USD Coin (Arc Native Gas)", blockchain: "arc", assetId: "arc:0x3600000000000000000000000000000000000000", contractAddress: "0x3600000000000000000000000000000000000000", decimals: 6, networkName: "Arc Network", price: null },
      { symbol: "EURC", name: "Euro Coin (Circle)", blockchain: "arc", assetId: "arc:0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", contractAddress: "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", decimals: 6, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/3cb13e14-b165-4305-a272-d4fa03ca58051789468881141.png", price: null },
      { symbol: "cirBTC", name: "Circle Wrapped Bitcoin", blockchain: "arc", assetId: "arc:0x171a4217b86a807a64eb94757db6849fb4bdbaa0", contractAddress: "0x171a4217b86a807a64eb94757db6849fb4bdbaa0", decimals: 8, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/0ec4d0f8-8eee-4c73-a496-9582ee163b4f1789469942218.png", price: null },
      { symbol: "WETH", name: "Wrapped Ether (Arc)", blockchain: "arc", assetId: "arc:0x128cc466b61f542da60c70e3aa11c10e19b84edb", contractAddress: "0x128cC466B61f542da60c70e3aA11c10e19B84EDB", decimals: 18, networkName: "Arc Network", price: null },
      { symbol: "CRCL", name: "Circle Internet Group \u2022 Arc", blockchain: "arc", assetId: "arc:0x2ba0f44bdfc17fba30eda9cdbecb908ca45b043b", contractAddress: "0x2ba0f44bdfc17fba30eda9cdbecb908ca45b043b", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/247b9047-7b4b-4d49-a76b-222cca81da221789554277062.jpg", price: null },
      { symbol: "steakUSDC", name: "Steakhouse Prime USDC", blockchain: "arc", assetId: "arc:0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298", contractAddress: "0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298", decimals: 18, networkName: "Arc Network", price: null },
      { symbol: "AF", name: "Arcflow", blockchain: "arc", assetId: "arc:0x75d658f8101fbe6dc217fbba7e20a0312af5fa2e", contractAddress: "0x75d658f8101fbe6dc217fbba7e20a0312af5fa2e", decimals: 18, networkName: "Arc Network", logoURI: "https://coin-images.coingecko.com/coins/images/102178819/large/flow.jpg?1790407099", price: null },
      { symbol: "ARCMAN", name: "Arc-man", blockchain: "arc", assetId: "arc:0x5849fd68a097b3ee7d87ce88a0fcbb76857648ff", contractAddress: "0x5849fd68a097b3ee7d87ce88a0fcbb76857648ff", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/ac551882-4fce-4fbf-a029-a834f988175d1790237560158.jpg", price: null },
      { symbol: "ARCOON", name: "Arcoon", blockchain: "arc", assetId: "arc:0x4621a0baa0b5d97aae77704cf2a84dabe78a4fed", contractAddress: "0x4621a0baa0b5d97aae77704cf2a84dabe78a4fed", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/97b87e78-ba43-4a0b-b4af-f9becc43cb921793085332110.jpg", price: null },
      { symbol: "ARGUS", name: "Argus", blockchain: "arc", assetId: "arc:0xece5ca8bf9220718e5727754026757512212cb3c", contractAddress: "0xece5ca8bf9220718e5727754026757512212cb3c", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/40fa2d83-404f-41a0-bdaf-0d76a4929ff41789532423899.jpg", price: null },
      { symbol: "ASTOCK", name: "ArcStocks", blockchain: "arc", assetId: "arc:0x4c9b47dbd5933aa4574b2c27f82419e4dbbd0222", contractAddress: "0x4c9b47dbd5933aa4574b2c27f82419e4dbbd0222", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/39fe8e2d-5219-4a95-828b-702f8bfe938a1790137134871.jpg", price: null },
      { symbol: "TOLLY", name: "Tolly", blockchain: "arc", assetId: "arc:0xbc43ce8dec648ea298c4275559b81d6261c90b67", contractAddress: "0xbc43ce8dec648ea298c4275559b81d6261c90b67", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/2c3fc4ac-ffc0-481d-8f22-6cbf03f3093a1789532377125.jpg", price: null },
      { symbol: "FAZE", name: "Faze", blockchain: "arc", assetId: "arc:0x394d38f807ee0027a182216f5e67a15ae441fa2e", contractAddress: "0x394d38f807ee0027a182216f5e67a15ae441fa2e", decimals: 18, networkName: "Arc Network", logoURI: "https://s2.coinmarketcap.com/static/img/coins/64x64/42345.png", price: null },
      { symbol: "KAIRO", name: "Kairo", blockchain: "arc", assetId: "arc:0x3ead4e80e9e5bc0e01682d7ee74c4881b040d3ea", contractAddress: "0x3ead4e80e9e5bc0e01682d7ee74c4881b040d3ea", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/68e325d5-cd4f-460e-ac86-e7b8d7f948741789554613087.jpg", price: null },
      { symbol: "LONG", name: "LONG", blockchain: "arc", assetId: "arc:0x2164bb17a2d38c1b5170e987b2c0416df1efc752", contractAddress: "0x2164bb17a2d38c1b5170e987b2c0416df1efc752", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/2b139c52-f887-4e96-b351-82062e3cbaac1789532445302.jpg", price: null },
      { symbol: "oBrain", name: "oBrain", blockchain: "arc", assetId: "arc:0x28f986a61e078795639f239675582a12b4cf7f01", contractAddress: "0x28f986a61e078795639f239675582a12b4cf7f01", decimals: 18, networkName: "Arc Network", logoURI: "https://coin-images.coingecko.com/coins/images/102178559/large/1000020833.jpg?1789978080", price: null },
      { symbol: "MALA", name: "Malachite", blockchain: "arc", assetId: "arc:0x4f7dc89dc44ad08c20d9680d2ee9cfad69bfda55", contractAddress: "0x4f7dc89dc44ad08c20d9680d2ee9cfad69bfda55", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/73e47fb4-0c87-45c7-a7d0-649d08e3c5131789704863682.jpg", price: null },
      { symbol: "DUKE", name: "The Duke of Arc", blockchain: "arc", assetId: "arc:0x41358defd0dedc90528b3f1835715e907b686e6a", contractAddress: "0x41358defd0dedc90528b3f1835715e907b686e6a", decimals: 18, networkName: "Arc Network", logoURI: "https://storage.googleapis.com/ks-setting-1d682dca/6d05fda0-71c8-46ee-b74f-f0c1256188d81789704701735.jpg", price: null },
      { symbol: "ARCUS", name: "Arcus Network", blockchain: "arc", assetId: "arc:0xb7c934ff18730c24e6113bb4bc5a68feef16fd29", contractAddress: "0xb7c934ff18730c24e6113bb4bc5a68feef16fd29", decimals: 18, networkName: "Arc Network", logoURI: "https://coin-images.coingecko.com/coins/images/102178538/large/8zcl45cyifee1l43r937gdp2gf1d.?1789888138", price: null }
    ]
  };

  // src/infra/token-catalog-index.mjs
  var _liveDefuseTokens = [];
  var _byAssetId = /* @__PURE__ */ new Map();
  var _byChainAssetId = /* @__PURE__ */ new Map();
  var _byChainContract = /* @__PURE__ */ new Map();
  var _bySymbol = /* @__PURE__ */ new Map();
  function _indexToken(tok) {
    if (!tok || !tok.assetId) return;
    const chain = getChainMeta(tok.blockchain || "").key;
    const aid = String(tok.assetId).trim().toLowerCase();
    const contract = tok.contractAddress ? String(tok.contractAddress).trim().toLowerCase() : "";
    const sym = tok.symbol ? String(tok.symbol).trim().toLowerCase() : "";
    if (!_byAssetId.has(aid)) _byAssetId.set(aid, tok);
    if (chain) {
      const caKey = `${chain}|${aid}`;
      if (!_byChainAssetId.has(caKey)) _byChainAssetId.set(caKey, tok);
      if (contract) {
        const ccKey = `${chain}|${contract}`;
        if (!_byChainContract.has(ccKey)) _byChainContract.set(ccKey, tok);
      }
    }
    if (sym && !_bySymbol.has(sym)) _bySymbol.set(sym, tok);
  }
  function rebuildTokenIndexes() {
    _byAssetId.clear();
    _byChainAssetId.clear();
    _byChainContract.clear();
    _bySymbol.clear();
    for (const t of _liveDefuseTokens) _indexToken(t);
    for (const t of UNIFIED_CORE_TOKENS) _indexToken(t);
    for (const list of Object.values(DEX_CHAIN_TOKENS)) {
      if (Array.isArray(list)) {
        for (const t of list) _indexToken(t);
      }
    }
  }
  var _CANON_PRICE_SYM_MAP = {
    WNEAR: "NEAR",
    WETH: "ETH",
    WBTC: "BTC",
    BTCB: "BTC",
    CBBTC: "BTC",
    CIRBTC: "BTC",
    WSOL: "SOL",
    WBNB: "BNB",
    WHYPE: "HYPE",
    USDBC: "USDC",
    WUSDC: "USDC",
    WMATIC: "POL",
    MATIC: "POL",
    WAVAX: "AVAX"
  };
  function syncPricesToStaticCatalogs(liveList) {
    if (!Array.isArray(liveList) || liveList.length === 0) return;
    const byAsset = /* @__PURE__ */ new Map();
    const byChainContract = /* @__PURE__ */ new Map();
    const byExactSym = /* @__PURE__ */ new Map();
    const byCanonSym = /* @__PURE__ */ new Map();
    for (const item of liveList) {
      if (!item || typeof item !== "object") continue;
      const aid = String(item.assetId || "").trim().toLowerCase();
      const chainKey = getChainMeta(item.blockchain || "").key;
      const contract = String(item.contractAddress || "").trim().toLowerCase();
      const sym = String(item.symbol || "").trim().toUpperCase().replace(/^\$/, "");
      const hasPrice = typeof item.price === "number" && Number.isFinite(item.price) && item.price > 0;
      if (aid && !byAsset.has(aid)) byAsset.set(aid, item);
      if (chainKey && contract && !byChainContract.has(`${chainKey}|${contract}`)) {
        byChainContract.set(`${chainKey}|${contract}`, item);
      }
      if (hasPrice && sym) {
        if (!byExactSym.has(sym)) byExactSym.set(sym, item);
        const canon = _CANON_PRICE_SYM_MAP[sym] || sym;
        if (!byCanonSym.has(canon)) byCanonSym.set(canon, item);
      }
    }
    const applyToToken = (tok) => {
      if (!tok || typeof tok !== "object") return;
      const aid = String(tok.assetId || "").trim().toLowerCase();
      const chainKey = getChainMeta(tok.blockchain || "").key;
      const contract = String(tok.contractAddress || "").trim().toLowerCase();
      const sym = String(tok.symbol || "").trim().toUpperCase().replace(/^\$/, "");
      const canon = _CANON_PRICE_SYM_MAP[sym] || sym;
      const exactMatch = aid && byAsset.get(aid) || chainKey && contract && byChainContract.get(`${chainKey}|${contract}`) || null;
      const symMatch = sym && byExactSym.get(sym) || canon && byCanonSym.get(canon) || null;
      const match = exactMatch && typeof exactMatch.price === "number" && exactMatch.price > 0 ? exactMatch : symMatch || exactMatch;
      if (!match) return;
      if (typeof match.price === "number" && Number.isFinite(match.price) && match.price > 0) {
        tok.price = match.price;
        if (match.priceUpdatedAt) tok.priceUpdatedAt = match.priceUpdatedAt;
      }
      if (!tok.logoURI && match.logoURI) {
        const safeLogo = sanitizeImageUrl(match.logoURI);
        const isMappedRemote = Boolean(sym && TOKEN_ICON_MAP[sym] && /^https?:\/\//i.test(TOKEN_ICON_MAP[sym]));
        const isGeneratedSvg = Boolean(
          safeLogo && safeLogo.startsWith("data:image/svg+xml") && (isMappedRemote || safeLogo.includes("dmlld0JveD0iMCAwIDMyIDMyIg") || safeLogo.includes('viewBox="0 0 32 32"'))
        );
        if (safeLogo && !isGeneratedSvg) tok.logoURI = safeLogo;
      }
    };
    for (const t of UNIFIED_CORE_TOKENS) applyToToken(t);
    for (const list of Object.values(DEX_CHAIN_TOKENS)) {
      if (Array.isArray(list)) {
        for (const t of list) applyToToken(t);
      }
    }
  }
  function setLiveDefuseTokens(list) {
    _liveDefuseTokens = Array.isArray(list) ? list.filter((t) => t && t.assetId) : [];
    syncPricesToStaticCatalogs(_liveDefuseTokens);
    rebuildTokenIndexes();
  }
  function getAllCoreTokens() {
    return UNIFIED_CORE_TOKENS.map((t) => ({ ...t }));
  }
  function getDexTokensForChain(chainKey = "sol") {
    const meta = getChainMeta(chainKey);
    const list = DEX_CHAIN_TOKENS[meta.key] || DEX_CHAIN_TOKENS[String(chainKey || "").toLowerCase()] || [];
    return list.map((t) => ({ ...t }));
  }
  function findTokenByAssetId(assetId, blockchainOrExtraTokens = [], maybeExtraTokens = []) {
    const id = String(assetId || "").trim();
    if (!id) return null;
    if (!_byAssetId.size) rebuildTokenIndexes();
    const blockchain = typeof blockchainOrExtraTokens === "string" ? getChainMeta(blockchainOrExtraTokens).key : "";
    const extraTokens = Array.isArray(blockchainOrExtraTokens) ? blockchainOrExtraTokens : Array.isArray(maybeExtraTokens) ? maybeExtraTokens : [];
    const lower = id.toLowerCase();
    if (extraTokens.length) {
      if (blockchain) {
        const exactExtra = extraTokens.find(
          (t) => t && String(t.assetId || "").toLowerCase() === lower && getChainMeta(t.blockchain || "").key === blockchain
        );
        if (exactExtra) return exactExtra;
      }
      const foundExtra = extraTokens.find((t) => t && String(t.assetId || "").toLowerCase() === lower);
      if (foundExtra) return foundExtra;
    }
    if (blockchain) {
      const byChainAid = _byChainAssetId.get(`${blockchain}|${lower}`);
      if (byChainAid) return byChainAid;
      const byChainContract = _byChainContract.get(`${blockchain}|${lower}`);
      if (byChainContract) return byChainContract;
    }
    return _byAssetId.get(lower) || null;
  }

  // src/infra/staking-pools.mjs
  var POOL_ICON_NEAR = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2300EC97'/%3E%3Cpath d='M21.4 9.2l-3.9 5.8c-.3.4.2.9.6.5l3.8-3.1c.1-.1.3 0 .3.2v7.2c0 .2-.2.3-.3.1l-9.9-11.8c-.5-.6-1.2-.9-2-.9h-.6c-1.4 0-2.5 1.1-2.5 2.5v12.8c0 1.4 1.1 2.5 2.5 2.5.9 0 1.7-.5 2.2-1.2l3.9-5.8c.3-.4-.2-.9-.6-.5l-3.8 3.1c-.1.1-.3 0-.3-.2v-7.2c0-.2.2-.3.3-.1l9.9 11.8c.5.6 1.2.9 2 .9h.6c1.4 0 2.5-1.1 2.5-2.5V10.5c0-1.4-1.1-2.5-2.5-2.5-.9 0-1.7.5-2.2 1.2z' fill='%23000'/%3E%3C/svg%3E";
  var POOL_ICON_RNEAR = "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzIwMjE2XzIyNzQpIj4KPGNpcmNsZSBjeD0iMTYiIGN5PSIxNiIgcj0iMTUuNSIgZmlsbD0iYmxhY2siIHN0cm9rZT0iIzRDNEM0QyIvPgo8cGF0aCBmaWxsLXJ1bGU9ImV2ZW5vZGQiIGNsaXAtcnVsZT0iZXZlbm9kZCIgZD0iTTEwLjY1NTEgMTEuOTg3MlYyMC4wOTY4TDE0LjY3MTcgMTYuOTk4NEwxNS4wNzMzIDE3LjM2MjFMMTEuNzA1MiAyMi4yNTk5QzEwLjQ1MzcgMjMuNDQ1MiA4LjI0NTEyIDIyLjY0MzIgOC4yNDUxMiAyMS4wMDM1VjEwLjk5MDhDOC4yNDUxMiA5LjI5NDg4IDEwLjU4MyA4LjUyMjM3IDExLjc4OTYgOS44MTk2M0wyMS4wOTgzIDE5LjgyNzdWMTIuMDUwOUwxNy40ODMzIDE0LjgxNjVMMTcuMDgxNyAxNC40NTI5TDE5Ljk0NjUgOS44ODA5MkMyMS4xNDIyIDguNTU5NjMgMjMuNTA4MiA5LjMyNTE0IDIzLjUwODIgMTEuMDMzM1YyMC44MjQxQzIzLjUwODIgMjIuNTIwMSAyMS4xNzA0IDIzLjI5MjYgMTkuOTYzNyAyMS45OTUzTDEwLjY1NTEgMTEuOTg3MloiIGZpbGw9IiMwMEY3QTUiLz4KPC9nPgo8ZGVmcz4KPGNsaXBQYXRoIGlkPSJjbGlwMF8yMDIxNl8yMjc0Ij4KPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiBmaWxsPSJ3aGl0ZSIvPgo8L2NsaXBQYXRoPgo8L2RlZnM+Cjwvc3ZnPgo=";
  var POOL_ICON_XRHEA = "data:image/png;base64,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";
  var POOL_ICON_ORHEA = "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIHZpZXdCb3g9IjAgMCAyMCAyMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPGcgY2xpcC1wYXRoPSJ1cmwoI2NsaXAwXzIxNDcyXzc0MjIpIj4KPHBhdGggZD0iTTEwIDAuMzQ5NjA5QzE1LjMyOTYgMC4zNDk2MDkgMTkuNjUwNCA0LjY3MDQ1IDE5LjY1MDQgMTBDMTkuNjUwNCAxNS4zMjk1IDE1LjMyOTYgMTkuNjUwNCAxMCAxOS42NTA0QzQuNjcwNDUgMTkuNjUwNCAwLjM0OTYwOSAxNS4zMjk1IDAuMzQ5NjA5IDEwQzAuMzQ5NjA5IDQuNjcwNDYgNC42NzA0NSAwLjM0OTYyMiAxMCAwLjM0OTYwOVoiIGZpbGw9IiMwOTEyMUEiIHN0cm9rZT0iIzRDNEM0QyIgc3Ryb2tlLXdpZHRoPSIwLjciLz4KPHBhdGggZD0iTTEwLjEwNjQgMTUuNDYwOUwxMS4zODY3IDE2LjUyNjRMMTEuMDUzNyAxNi44MTI1TDEwLjA3ODEgMTUuNDk5TDkuMTAzNTIgMTYuODEyNUw4Ljc3MDUxIDE2LjUyNjRMMTAuMDQ5OCAxNS40NjA5TDkuOTU3MDMgMTUuMzM1OUwxMC4wNzgxIDE1LjQzNjVMMTAuMjAwMiAxNS4zMzU5TDEwLjEwNjQgMTUuNDYwOVpNNy41MzIyMyAxMy40MzE2QzguOTQzMjMgMTMuODEyNiA5LjcwOTM5IDE0LjgyODYgOS45MTYwMiAxNS4yODkxQzkuODkxNDUgMTUuMjg0MyA5Ljg2NzIzIDE1LjI3NjkgOS44NDI3NyAxNS4yNzE1QzguODg4NTEgMTUuOTkyNyA3LjQxMTc0IDE2LjA4NDQgNi44OTE2IDE1LjgxNTRDNy45MDg3NCAxNS4xNDM1IDguOTYwNjcgMTUuMTAyMyA5LjU2MTUyIDE1LjE5MzRDOC41MjkwMSAxNC44NDkxIDcuNjYwNzQgMTMuOTQ1MiA3LjUzMjIzIDEzLjQzMTZaTTEyLjYyODkgMTMuNDMxNkMxMi41MDAxIDEzLjk0NjQgMTEuNjI3NSAxNC44NTI4IDEwLjU5MTggMTUuMTk1M0MxMS4xOTAxIDE1LjEwMTQgMTIuMjUwOSAxNS4xMzggMTMuMjc2NCAxNS44MTU0QzEyLjc1NTkgMTYuMDg0NiAxMS4yNzc0IDE1Ljk5MjkgMTAuMzIzMiAxNS4yNzA1QzEwLjI5NzEgMTUuMjc2NCAxMC4yNzE0IDE1LjI4NCAxMC4yNDUxIDE1LjI4OTFDMTAuNDUxOSAxNC44Mjg2IDExLjIxOCAxMy44MTI2IDEyLjYyODkgMTMuNDMxNlpNMTEuNzE2OCAxNC44NDQ3QzEyLjAzNDkgMTQuNjgwNSAxMy4wODE4IDE0LjQyMTYgMTMuODkyNiAxNC45Mjc3QzEzLjU2MDkgMTUuMTgxNiAxMi40NzM0IDE1LjIzOSAxMS43MTY4IDE0Ljg0NDdaTTUuOTQxNDEgMTQuOTA3MkM2LjgwOTk0IDE0LjM2NDkgNy45MzE5MiAxNC42NDE1IDguMjcyNDYgMTQuODE3NEM3LjQ2MjE3IDE1LjIzOTggNi4yOTY5MyAxNS4xNzkxIDUuOTQxNDEgMTQuOTA3MlpNMy45MDYyNSAxMy44MzVDNC4zMzQzOCAxMy42NjE3IDUuODM2NDMgMTMuMzc1NiA2Ljk0NTMxIDE0LjM1MTZDNi42NTIyOCAxNC41Mzg2IDQuNzA3MjcgMTQuNTQgMy45MDYyNSAxMy44MzVaTTEzLjIxNDggMTQuMzUxNkMxNC4zMjM3IDEzLjM3NTYgMTUuODI1NyAxMy42NjE3IDE2LjI1MzkgMTMuODM1QzE1LjQ1MjUgMTQuNTQgMTMuNTA2OSAxNC41Mzg3IDEzLjIxNDggMTQuMzUxNlpNNS44MTkzNCAxMS43Njc2QzYuMjMyOTEgMTEuOTc0NCA3LjQzOTM4IDEyLjkxMDkgNy40Mzk0NSAxNC4zODY3QzcuMTA1MyAxNC4yOTA3IDUuODE5NDggMTIuODM0MSA1LjgxOTM0IDExLjc2NzZaTTE0LjM1MTYgMTEuNzY3NkMxNC4zNTE0IDEyLjgzNDQgMTMuMDY0MiAxNC4yOTE1IDEyLjczMDUgMTQuMzg2N0MxMi43MzA1IDEyLjkxMDUgMTMuOTM4MyAxMS45NzQxIDE0LjM1MTYgMTEuNzY3NlpNMy45MDYyNSAxMi4xMjIxQzQuMzY4MTMgMTIuMTE3NCA1Ljg3MDcgMTIuNDAwMiA2LjU0NDkyIDEzLjcxMzlDNi4yMDQwOCAxMy43ODA5IDQuMzkzNDIgMTMuMDcxMiAzLjkwNjI1IDEyLjEyMjFaTTE2LjI1MzkgMTIuMTIyMUMxNS43NjY1IDEzLjA3MTMgMTMuOTU1NiAxMy43ODEyIDEzLjYxNTIgMTMuNzEzOUMxNC4yODkzIDEyLjQwMDEgMTUuNzkxOCAxMi4xMTc1IDE2LjI1MzkgMTIuMTIyMVpNNC45NjI4OSAxMC4yODcxQzUuMzAyOTkgMTAuNzAyNiA1LjYwOTY1IDExLjQzMjMgNS4yMTA5NCAxMi4zNDY3QzUuMDI5OTUgMTIuMTk3NyA0LjY3NDg0IDEwLjk0ODEgNC45NjI4OSAxMC4yODcxWk0xNS4yNDggMTAuMzk0NUMxNS41MTY2IDExLjAxMTUgMTUuMTg0NSAxMi4xNzc0IDE1LjAxNTYgMTIuMzE2NEMxNC42NDM2IDExLjQ2MjkgMTQuOTMwNSAxMC43ODIyIDE1LjI0OCAxMC4zOTQ1Wk0yLjk2ODc1IDEwLjM3MTFDMy42MzgwNyAxMC40NzYzIDQuNTQwNjcgMTAuOTA1NiA0LjkzNDU3IDEyLjEwMDZDNC42Mzg5NSAxMi4xMTIzIDMuMzAyMjEgMTEuNTI4NSAyLjk2ODc1IDEwLjM3MTFaTTE3LjIwNyAxMC4zNzExQzE2Ljg3MzYgMTEuNTI4NSAxNS41MzY3IDEyLjExMjQgMTUuMjQxMiAxMi4xMDA2QzE1LjYzNTEgMTAuOTA1NiAxNi41Mzc3IDEwLjQ3NjMgMTcuMjA3IDEwLjM3MTFaTTMuMzMzMDEgOC43Mjc1NEMzLjkzNzYyIDkuMDMzMDYgNC42NjQ0NiA5LjcxODQyIDQuNjcxODggMTAuOTc2NkM0LjM4NzAzIDEwLjg5NzEgMy4yOTQ0OSA5LjkzMTM1IDMuMzMzMDEgOC43Mjc1NFpNMTYuODI0MiA4LjcyNzU0QzE2Ljg2MjcgOS45MzA3NiAxNS43NzE4IDEwLjg5NjIgMTUuNDg2MyAxMC45NzY2QzE1LjQ5MzcgOS43MTg1MyAxNi4yMTk2IDkuMDMzMSAxNi44MjQyIDguNzI3NTRaTTUuNTQ5OCA3Ljc2MzY3QzUuNjk1MzcgOC40MjQ3NiA1LjYyMzk0IDkuNDIwMTEgNC42NTMzMiAxMC4yMjE3QzQuNTM0OTQgOS45NTAzIDQuNTkyNTkgOC40OTUxNCA1LjU0OTggNy43NjM2N1pNMTQuNjA3NCA3Ljc2MzY3QzE1LjU2NDQgOC40OTUxIDE1LjYyMjIgOS45NTAxMyAxNS41MDM5IDEwLjIyMTdDMTQuNTMzMiA5LjQyMDEgMTQuNDYxOSA4LjQyNDc4IDE0LjYwNzQgNy43NjM2N1pNMy4zODM3OSA2LjkwOTE4QzMuOTE3MzYgNy4zMjYzNyA0LjU3NjU4IDguMDU0NSA0LjMzODg3IDkuMjkwMDRDNC4wNzQ2MSA5LjE1NjE2IDMuMTExOTMgOC4wODIwMSAzLjM4Mzc5IDYuOTA5MThaTTE2Ljc3NzMgNi45MDkxOEMxNy4wNDk0IDguMDgyNDUgMTYuMDg2MiA5LjE1NjcgMTUuODIyMyA5LjI5MDA0QzE1LjU4NDcgOC4wNTQ3OSAxNi4yNDM4IDcuMzI2NDEgMTYuNzc3MyA2LjkwOTE4Wk0xNS41NTc2IDYuMTg5NDVDMTYuMTQ5MyA2Ljk0MzE4IDE1LjgxNzEgOC4wNDE2NyAxNS42NzE5IDguMjI2NTZDMTUuMjI3NSA3LjQ0NjY5IDE1LjQxNzYgNi42NTA4OSAxNS41NTc2IDYuMTg5NDVaTTQuNjEyMyA2LjE3NDhDNC43NTI4MiA2LjYzODEgNC45NDIwMiA3LjQzNjEyIDQuNDk2MDkgOC4yMTg3NUM0LjM1MDE3IDguMDMxODEgNC4wMTg3NyA2LjkzMDgyIDQuNjEyMyA2LjE3NDhaTTYuODkyNTggNi4wNTU2NkM2LjYyNDk1IDYuNTk5ODMgNi4xMTU0NSA3LjQ5MzIxIDUuMDM3MTEgNy44MjkxQzUuMDYyOTQgNy41MzQwMSA1LjcwMTg4IDYuMjQxMTYgNi44OTI1OCA2LjA1NTY2Wk0xMy4yNzY0IDYuMDU1NjZDMTQuNDY2OCA2LjI0MTQyIDE1LjEwNSA3LjUzNCAxNS4xMzA5IDcuODI5MUMxNC4wNTI2IDcuNDkzMjEgMTMuNTQ0IDYuNTk5ODQgMTMuMjc2NCA2LjA1NTY2Wk01LjU0Njg4IDQuMzM4ODdDNS44NTg5OCA0Ljg2MTgyIDUuODU5MzIgNi4wNTIxNyA1LjE0NDUzIDYuOTU3MDNDNC45NzQwNyA2LjcxNTQ2IDQuNzU1NzkgNS4yNDc0OCA1LjU0Njg4IDQuMzM4ODdaTTE0LjYxMTMgNC4zMzg4N0MxNS40MDI0IDUuMjQ3NDYgMTUuMTg0MSA2LjcxNTM3IDE1LjAxMzcgNi45NTcwM0MxNC4yOTg5IDYuMDUyMTYgMTQuMjk5MiA0Ljg2MTgyIDE0LjYxMTMgNC4zMzg4N1pNNy4yNDQxNCA0LjEzOTY1QzcuMjg0MDcgNC43NDcyOSA2Ljc0MjAzIDUuODA3OSA1LjY5MzM2IDYuMjg5MDZDNS42NTE0IDUuOTk2NTggNi4xMjU4MiA0LjU4OTU1IDcuMjQ0MTQgNC4xMzk2NVpNMTIuOTIxOSA0LjEzOTY1QzE0LjA0IDQuNTg5NjcgMTQuNTE0NiA1Ljk5NjYgMTQuNDcyNyA2LjI4OTA2QzEzLjQyNCA1LjgwNzg5IDEyLjg4MTkgNC43NDcyOSAxMi45MjE5IDQuMTM5NjVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNOC42NjM5MSA2LjQ5MDUyTDguNTI3MjkgNi45Mzg2N0w5LjIxMjEyIDYuOTEwNjRMOS4yNzQzIDYuNjk3OUM5LjI3MTU2IDYuNTgzMzYgOS4xMjMzMSA2LjAyNTEyIDkuMDk4OTEgNS45MzM5NkM5LjA5ODU4IDUuOTMwNTYgOS4wOTc1NSA1LjkyNjE0IDkuMDk1NTMgNS45MjA1MkM4Ljk3NDg3IDYuMDA5NjcgOC42NjM5MSA2LjQ5MDUyIDguNjYzOTEgNi40OTA1MloiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGQ9Ik04LjQ2MDY1IDcuMzY2MDdMOC4xNTQ0MiA4LjM1NTk4TDguNjg1MzIgOS4zOTQ4N0w5LjQ3ODE3IDkuNDYwMTVMOS44NDc0NCA4Ljk2MTk5TDkuODQwMTMgOC4zODg5NUw5LjU0MTEzIDcuNTQwNTlMOC40NjA2NSA3LjM2NjA3WiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZD0iTTcuMDg0OTUgOC4yMTYxN0w3LjIwNzUxIDguMDc4MjhMNy4zMDg0NCA4LjQyNDUxTDcuNDQyNTEgOC43OTk2M0w3LjM4MDUxIDguODk1MTNMNi45NTIyNiA5LjAzODUzTDYuODIzNTggOC44NTUwM0w3LjA4NDk1IDguMjE2MTdaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNNi45NzA1NyAxMC4zMTUzTDYuNzg4MDkgOS40NzM4Nkw3Ljg5NzAzIDkuMTcxOTNMOC42OTM1OCAxMC4zMDc5TDcuODk3MDMgMTEuMTc5Mkw2Ljk3MDU3IDEwLjMxNTNaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNMTAuNjQwNiA2LjA4MzQzTDEwLjc1MTIgNS44MzQ5NkwxMS4zMjEyIDYuNjQ3ODJMMTEuMjY4OCA2LjcwMjYxTDEwLjc4MjIgNi44NTM5N0wxMC42NjIzIDYuNTgxNDdMMTAuNjQwNiA2LjA4MzQzWiIgZmlsbD0id2hpdGUiLz4KPHBhdGggZD0iTTEwLjMxMDkgOC4zOTU1NUwxMC41Njg1IDcuMjYwMDlMMTEuNDI5OCA3LjEyNzc0TDEyLjAwMzkgOC4xMDg4NEwxMS43NDE0IDkuMTc2NDJMMTEuMzQwMiA5LjQ1NzIyTDEwLjcwNzkgOS4yODY2OEwxMC4zMTA5IDguMzk1NTVaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNNy45MjkxIDExLjc3N0w4Ljg5NDIgMTAuOTQ1Nkw5Ljg1OTI2IDkuODMwNTZMMTEuMDIyNyAxMC4xOTM0TDExLjc2OTggMTEuMjU4OUwxMi41NDg3IDEyLjQ1ODZMMTEuOTU2NyAxMi45NDMzTDEwLjIwMTcgMTMuMzExM0w3Ljk3MDIgMTIuODY4Nkw3LjcyOTA3IDEyLjIwMDdMNy45MjkxIDExLjc3N1oiIGZpbGw9IndoaXRlIi8+CjxwYXRoIGQ9Ik0xMi45MjYzIDcuODA1NjRMMTIuODcxMyA4LjEyOTMyTDEyLjgzMzIgOC40MDA0NkwxMy4zMzk5IDguNjIxNDJMMTMuNDAyNSA4LjE5NTA4TDEzLjEwMzIgNy44ODU1NEwxMi45MjYzIDcuODA1NjRaIiBmaWxsPSJ3aGl0ZSIvPgo8cGF0aCBkPSJNMTIuNDg5MyA4LjkzMTMyTDExLjYxNTYgMTAuMTkzM0wxMi4zMzQ3IDExLjE3OTJMMTIuNzI2NiAxMS4yMDVMMTMuNDAyNCA5Ljg3ODA5TDEzLjE4ODIgOS4yNjA2MkwxMi40ODkzIDguOTMxMzJaIiBmaWxsPSJ3aGl0ZSIvPgo8L2c+CjxkZWZzPgo8Y2xpcFBhdGggaWQ9ImNsaXAwXzIxNDcyXzc0MjIiPgo8cmVjdCB3aWR0aD0iMjAiIGhlaWdodD0iMjAiIGZpbGw9IndoaXRlIi8+CjwvY2xpcFBhdGg+CjwvZGVmcz4KPC9zdmc+Cg==";
  var POOL_ICON_STNEAR = "data:image/svg+xml;utf8,%3csvg width='96' height='96' viewBox='0 0 96 96' fill='none' xmlns='http://www.w3.org/2000/svg'%3e%3crect width='96' height='96' rx='48' fill='white'/%3e%3cpath fill-rule='evenodd' clip-rule='evenodd' d='M48.0006 20L41.2575 26.7431L48.0006 33.4862L54.7437 26.7431L48.0006 20ZM37.281 30.7188L30.7144 37.2853L47.9998 54.5707L65.2851 37.2853L58.7186 30.7188L47.9998 41.4376L37.281 30.7188ZM26.7384 41.261L19.9953 48.0041L47.9995 76.0083L76.0037 48.0041L69.2606 41.2611L47.9995 62.5221L26.7384 41.261Z' fill='%23231B51'/%3e%3c/svg%3e";
  var POOL_ICON_LINEAR = "data:image/svg+xml;utf8,%3Csvg width='40' height='40' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M30.74 28.78c.21-.36.32-.78.32-1.21v-6.33c0-.24-.06-.46-.17-.66-.12-.21-.28-.38-.48-.49l-16.86-9.77c-.35-.2-.73-.31-1.13-.32-.64 0-1.24.26-1.69.72-.45.45-.7 1.07-.71 1.71v6.39c0 .24.06.47.18.67.11.21.28.37.48.48l16.82 9.71c.36.22.77.32 1.19.32.41 0 .82-.12 1.19-.33.36-.21.66-.52.86-.89zm.32-16.27c0-.42-.1-.84-.29-1.21-.2-.38-.49-.7-.85-.93-.36-.22-.78-.34-1.21-.34-.42 0-.84.12-1.21.34l-4.97 2.81c-.04.02-.08.07-.1.12-.03.04-.04.1-.04.14 0 .06.01.11.04.16.02.04.06.08.1.1l8.05 4.62c.05.02.1.04.15.04.05 0 .1-.02.15-.05.04-.02.08-.06.11-.11.02-.04.04-.1.03-.15l.04-5.54zM10.05 27.5c-.01.43.08.86.28 1.23.2.38.49.7.85.93.36.22.78.34 1.2.34.42 0 .83-.12 1.2-.34l4.92-2.85c.04-.02.08-.06.1-.11.03-.04.05-.1.05-.15 0-.05-.02-.11-.05-.15-.02-.05-.06-.09-.1-.12l-8.05-4.6c-.05-.03-.09-.04-.15-.04-.05 0-.1.01-.15.04-.05.02-.08.07-.11.12-.02.04-.04.09-.04.14l.05 5.56z' fill='url(%23paint0_linear_186_370)'/%3E%3Cdefs%3E%3ClinearGradient id='paint0_linear_186_370' x1='11.135' y1='11.152' x2='30.145' y2='30.457' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%231BB3CC'/%3E%3Cstop offset='1' stop-color='%23824ACC'/%3E%3C/linearGradient%3E%3C/defs%3E%3C/svg%3E";
  var POOL_ICON_NEARX = "data:image/svg+xml;utf8,%3Csvg width='24' height='24' viewBox='0 0 24 24' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M24 12C24 18.6274 18.6274 24 12 24C5.37258 24 0 18.6274 0 12C0 5.37258 5.37258 0 12 0C18.6274 0 24 5.37258 24 12ZM17.1421 21.3847L21.3848 17.1421L19.3669 15.1243C18.5576 17.0302 17.0303 18.5576 15.1243 19.3669L17.1421 21.3847ZM9.4329 19.5792C7.45318 18.9089 5.82112 17.4847 4.87847 15.6484L3.24263 17.2842L7.48527 21.5269L9.4329 19.5792ZM4.63307 8.87568C5.4424 6.96973 6.96977 5.44237 8.87573 4.63305L7.24263 2.99995L2.99999 7.24259L4.63307 8.87568ZM15.6484 4.87847L17.3848 3.14209L21.6274 7.38473L19.5792 9.4329C18.9089 7.45318 17.4847 5.82112 15.6484 4.87847Z' fill='%232FA8AF'/%3E%3Cpath d='M8.00119 11.9921C8.00119 11.0268 8.00119 10.0615 8.00119 9.09612C8.00119 8.50505 8.16497 8.1743 8.56285 8.05781C8.97778 7.93628 9.40619 7.97917 9.79565 8.45228C11.3533 10.3447 12.9343 12.218 14.5092 14.0959C14.5692 14.1676 14.6117 14.3122 14.734 14.2626C14.8496 14.2157 14.7858 14.0805 14.786 13.9878C14.7904 12.6326 14.7898 11.2774 14.7868 9.92226C14.7868 9.83668 14.838 9.7162 14.7271 9.67372C14.6401 9.64029 14.5824 9.74185 14.522 9.79358C14.0492 10.1981 13.5804 10.6073 13.1088 11.0133C13.0208 11.089 12.9332 11.2118 12.8002 11.1012C12.6657 10.9894 12.7696 10.8872 12.8364 10.7881C13.3547 10.0186 13.8728 9.24898 14.3909 8.47919C14.6656 8.07085 15.0079 7.92282 15.4056 8.04141C15.786 8.15475 15.9986 8.48592 15.9992 8.97668C16.0007 10.0905 15.9996 11.2045 15.9996 12.3183C15.9996 13.2094 16.0003 14.1005 15.9994 14.9916C15.999 15.4826 15.8137 15.798 15.4512 15.9324C15.0256 16.0901 14.5767 15.9683 14.2734 15.6058C12.6823 13.705 11.0924 11.8029 9.50198 9.90144C9.46029 9.85161 9.42303 9.7961 9.37377 9.75489C9.28998 9.68487 9.21967 9.68108 9.21314 9.81797C9.20999 9.88273 9.21188 9.94791 9.21188 10.0129C9.21188 11.3496 9.21062 12.6862 9.2142 14.0227C9.21441 14.1186 9.15609 14.2557 9.26114 14.3038C9.38093 14.3587 9.45061 14.2178 9.52998 14.1503C9.98259 13.7651 10.4291 13.3728 10.8805 12.9859C10.9729 12.9066 11.0626 12.7651 11.208 12.8973C11.3402 13.0176 11.2213 13.1196 11.159 13.2127C10.6323 13.9989 10.1032 14.7837 9.57145 15.5663C9.32788 15.9248 8.9881 16.056 8.61085 15.9488C8.23739 15.8428 8.00498 15.5246 8.00287 15.0827C7.99761 14.0523 8.00119 13.022 8.00119 11.9917V11.9921Z' fill='white'/%3E%3C/svg%3E";
  var POOL_ICON_USDT = "data:image/svg+xml;utf8,%3Csvg width='111' height='90' viewBox='0 0 111 90' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill-rule='evenodd' clip-rule='evenodd' d='M24.4825 0.862305H88.0496C89.5663 0.862305 90.9675 1.64827 91.7239 2.92338L110.244 34.1419C111.204 35.7609 110.919 37.8043 109.549 39.1171L58.5729 87.9703C56.9216 89.5528 54.2652 89.5528 52.6139 87.9703L1.70699 39.1831C0.305262 37.8398 0.0427812 35.7367 1.07354 34.1077L20.8696 2.82322C21.6406 1.60483 23.0087 0.862305 24.4825 0.862305ZM79.8419 14.8003V23.5597H61.7343V29.6329C74.4518 30.2819 83.9934 32.9475 84.0642 36.1425L84.0638 42.803C83.993 45.998 74.4518 48.6635 61.7343 49.3125V64.2168H49.7105V49.3125C36.9929 48.6635 27.4513 45.998 27.3805 42.803L27.381 36.1425C27.4517 32.9475 36.9929 30.2819 49.7105 29.6329V23.5597H31.6028V14.8003H79.8419ZM55.7224 44.7367C69.2943 44.7367 80.6382 42.4827 83.4143 39.4727C81.0601 36.9202 72.5448 34.9114 61.7343 34.3597V40.7183C59.7966 40.8172 57.7852 40.8693 55.7224 40.8693C53.6595 40.8693 51.6481 40.8172 49.7105 40.7183V34.3597C38.8999 34.9114 30.3846 36.9202 28.0304 39.4727C30.8066 42.4827 42.1504 44.7367 55.7224 44.7367Z' fill='%23009393'/%3E%3C/svg%3E";
  var POOL_ICON_USDC = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Ccircle cx='128' cy='128' r='128' fill='%232775CA'/%3E%3Cpath fill='%23FFFFFF' d='M104,217c0,3-2.4,4.7-5.2,3.8C60,208.4,32,172.2,32,129.3c0-42.8,28-79.1,66.8-91.5c2.9-0.9,5.2,0.8,5.2,3.8v7.5c0,2-1.5,4.3-3.4,5C69.9,65.4,48,94.9,48,129.3c0,34.5,21.9,63.9,52.6,75.1c1.9,0.7,3.4,3,3.4,5V217z'/%3E%3Cpath fill='%23FFFFFF' d='M136,189.3c0,2.2-1.8,4-4,4h-8c-2.2,0-4-1.8-4-4v-12.6c-17.5-2.4-26-12.1-28.3-25.5c-0.4-2.3,1.4-4.3,3.7-4.3h9.1c1.9,0,3.5,1.4,3.9,3.2c1.7,7.9,6.3,14,20.3,14c10.3,0,17.7-5.8,17.7-14.4c0-8.6-4.3-11.9-19.5-14.4c-22.4-3-33-9.8-33-27.3c0-13.5,10.3-24.1,26.1-26.3V69.3c0-2.2,1.8-4,4-4h8c2.2,0,4,1.8,4,4v12.7c12.9,2.3,21.1,9.6,23.8,21.8c0.5,2.3-1.3,4.4-3.7,4.4h-8.4c-1.8,0-3.3-1.2-3.8-2.9c-2.3-7.7-7.8-11.1-17.4-11.1c-10.6,0-16.1,5.1-16.1,12.3c0,7.6,3.1,11.4,19.4,13.7c22,3,33.4,9.3,33.4,28c0,14.2-10.6,25.7-27.1,28.3V189.3z'/%3E%3Cpath fill='%23FFFFFF' d='M157.2,220.8c-2.9,0.9-5.2-0.8-5.2-3.8v-7.5c0-2.2,1.3-4.3,3.4-5c30.6-11.2,52.6-40.7,52.6-75.1c0-34.5-21.9-63.9-52.6-75.1c-1.9-0.7-3.4-3-3.4-5v-7.5c0-3,2.4-4.7,5.2-3.8C196,50.2,224,86.5,224,129.3C224,172.2,196,208.4,157.2,220.8z'/%3E%3C/svg%3E";
  var POOL_ICON_ETH = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23627EEA'/%3E%3Cpath d='M16.4 5v8.2l6.9 3.1L16.4 5z' fill='%23fff' fill-opacity='.6'/%3E%3Cpath d='M16.4 5L9.5 16.3l6.9-3.1V5z' fill='%23fff'/%3E%3Cpath d='M16.4 21.5V27l6.9-9.6-6.9 4.1z' fill='%23fff' fill-opacity='.6'/%3E%3Cpath d='M16.4 27v-5.5l-6.9-4.1L16.4 27z' fill='%23fff'/%3E%3Cpath d='M16.4 20.2l6.9-4-6.9-3v7z' fill='%23fff' fill-opacity='.2'/%3E%3Cpath d='M9.5 16.2l6.9 4v-7l-6.9 3z' fill='%23fff' fill-opacity='.6'/%3E%3C/svg%3E";
  var POOL_ICON_STETH = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%2300A3FF'/%3E%3Cpath d='M16 6l-5.5 8.5L16 17.8l5.5-3.3L16 6z' fill='%23fff'/%3E%3Cpath d='M16 19.3l-6.2-3.7c-1 2.2-.3 5.2 1.7 7.1 2.5 2.3 6.5 2.3 9 0 2-1.9 2.7-4.9 1.7-7.1L16 19.3z' fill='%23fff' fill-opacity='.85'/%3E%3C/svg%3E";
  var POOL_ICON_SUSDE = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23111827'/%3E%3Ccircle cx='16' cy='16' r='14.5' fill='none' stroke='%2338BDF8' stroke-width='1.5'/%3E%3Cpath d='M10 11h12v2.4H12.8v1.8h7.4v2.2h-7.4v1.8H22V21.5H10V11z' fill='%23fff'/%3E%3C/svg%3E";
  var POOL_ICON_KHYPE = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23072723'/%3E%3Cpath d='M22 16c0 3.3-1.8 5.2-3.8 5.2-1.7 0-2.5-1.3-3.2-2.7-.5-1-.9-1.7-1.6-1.7-.9 0-1.4 1.1-1.4 2.6 0 1.4.4 2.4.4 2.4H9.6s-.6-1.1-.6-3c0-3.1 1.6-5.6 4.1-5.6 1.8 0 2.6 1.3 3.2 2.6.5 1 .9 1.8 1.7 1.8.9 0 1.4-1 1.4-2.4 0-1.3-.4-2.2-.4-2.2h2.7s.3 1.1.3 3z' fill='%2397FCE4'/%3E%3C/svg%3E";
  var POOL_ICON_JUP = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cdefs%3E%3ClinearGradient id='jg' x1='0' y1='0' x2='32' y2='32' gradientUnits='userSpaceOnUse'%3E%3Cstop stop-color='%23C7F284'/%3E%3Cstop offset='1' stop-color='%2300BEF0'/%3E%3C/linearGradient%3E%3C/defs%3E%3Ccircle cx='16' cy='16' r='16' fill='%230D1B2A'/%3E%3Cpath d='M8.5 12.5c4.5-3.2 10.5-3.2 15 0M7.2 16.5c5.4-3.3 12.2-3.3 17.6 0M9.2 20.5c4-2.4 9.6-2.4 13.6 0' stroke='url(%23jg)' stroke-width='2.4' stroke-linecap='round' fill='none'/%3E%3C/svg%3E";
  var POOL_ICON_MSOL = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%23183B37'/%3E%3Cpath d='M9 21V11l7 6.5L23 11v10' stroke='%2343D9A3' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E";
  var POOL_ICON_INF = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='16' fill='%231E1B4B'/%3E%3Cpath d='M11.5 19.5c-2 0-3.5-1.5-3.5-3.5s1.5-3.5 3.5-3.5c2.2 0 4.5 3.5 4.5 3.5s2.3-3.5 4.5-3.5c2 0 3.5 1.5 3.5 3.5s-1.5 3.5-3.5 3.5c-2.2 0-4.5-3.5-4.5-3.5s-2.3 3.5-4.5 3.5z' stroke='%23A78BFA' stroke-width='2.4' fill='none'/%3E%3C/svg%3E";
  var STAKING_POOLS = [
    {
      id: "rhea_rnear",
      name: "Rhea Liquid Staking",
      protocol: "Rhea Liquid Staking",
      category: "staking",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "NEAR",
      outSymbol: "rNEAR",
      icon: POOL_ICON_RNEAR,
      decimals: 24,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "lst.rhealab.near",
      method: "deposit_and_stake",
      featured: true
    },
    {
      id: "rhea_xrhea",
      name: "Rhea xRHEA Staking",
      protocol: "Rhea xRHEA Staking",
      category: "staking",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "RHEA",
      outSymbol: "xRHEA",
      icon: POOL_ICON_XRHEA,
      decimals: 18,
      isTokenStake: true,
      tokenContract: "token.rhealab.near",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "xtoken.rhealab.near",
      method: "ft_transfer_call",
      featured: true
    },
    {
      id: "rhea_orhea_convert",
      name: "Rhea oRHEA Convert",
      protocol: "Rhea oRHEA Convert",
      category: "lending",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "oRHEA",
      outSymbol: "RHEA",
      icon: POOL_ICON_ORHEA,
      decimals: 18,
      isTokenStake: true,
      isLockConvert: true,
      tokenContract: "otoken.rhealab.near",
      lockTiers: null,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "orhea-conv.rhealab.near",
      method: "ft_transfer_call",
      featured: true
    },
    {
      id: "metapool_stnear",
      legacyIds: ["near"],
      name: "Meta Pool",
      protocol: "Meta Pool",
      category: "staking",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "NEAR",
      outSymbol: "stNEAR",
      icon: POOL_ICON_STNEAR,
      decimals: 24,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "meta-pool.near",
      method: "deposit_and_stake",
      featured: true
    },
    {
      id: "linear_near",
      name: "LiNEAR Protocol",
      protocol: "LiNEAR Protocol",
      category: "staking",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "NEAR",
      outSymbol: "LiNEAR",
      icon: POOL_ICON_LINEAR,
      decimals: 24,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "linear-protocol.near",
      method: "deposit_and_stake",
      featured: false
    },
    {
      id: "stader_nearx",
      name: "Stader NearX",
      protocol: "Stader NearX",
      category: "staking",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "NEAR",
      outSymbol: "NearX",
      icon: POOL_ICON_NEARX,
      decimals: 24,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "v2-nearx.stader-labs.near",
      method: "deposit_and_stake",
      featured: false
    },
    {
      id: "burrow_near_wnear",
      name: "Burrow Finance NEAR",
      protocol: "Burrow (Rhea Lend)",
      category: "lending",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "NEAR",
      outSymbol: "bNEAR",
      icon: POOL_ICON_NEAR,
      decimals: 24,
      isBurrowSupply: true,
      isNativeWrapSupply: true,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "contract.main.burrow.near",
      tokenContract: "wrap.near",
      method: "ft_transfer_call",
      featured: false
    },
    {
      id: "burrow_near_usdt",
      name: "Burrow Finance USDT",
      protocol: "Burrow (Rhea Lend)",
      category: "lending",
      chain: "near",
      chainLabel: "NEAR",
      inSymbol: "USDT",
      outSymbol: "bUSDT",
      icon: POOL_ICON_USDT,
      decimals: 6,
      isTokenStake: true,
      isBurrowSupply: true,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "contract.main.burrow.near",
      tokenContract: "usdt.tether-token.near",
      method: "ft_transfer_call",
      featured: false
    },
    {
      id: "jito_sol",
      legacyIds: ["jito"],
      name: "Jito Liquid Staking",
      protocol: "Jito",
      category: "staking",
      chain: "sol",
      chainLabel: "Solana",
      inSymbol: "SOL",
      outSymbol: "JitoSOL",
      icon: "https://static.datapi.jup.ag/token-icons/86932ec91f48cf380c8b694112b68ec9c18528deecfb82b11a88dadd927c2c6e.webp",
      decimals: 9,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      mintOut: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
      contract: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
      featured: true
    },
    {
      id: "jupiter_jup",
      name: "Jupiter DAO Staking",
      protocol: "Jupiter DAO (ASR)",
      category: "staking",
      chain: "sol",
      chainLabel: "Solana",
      inSymbol: "JUP",
      outSymbol: "Staked JUP",
      icon: POOL_ICON_JUP,
      decimals: 6,
      isTokenStake: true,
      isJupiterDao: true,
      tokenContract: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      inputMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      lockerAddress: "CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj",
      featured: true
    },
    {
      id: "jupiter_sol",
      name: "Jupiter Staked SOL",
      protocol: "Jupiter Liquid Staking",
      category: "staking",
      chain: "sol",
      chainLabel: "Solana",
      inSymbol: "SOL",
      outSymbol: "jupSOL",
      icon: "https://static.datapi.jup.ag/token-icons/f65f73e25b3eadcdd65ac25be847bf9d2766822164fb118b37bb3824ee3cb69b.webp",
      decimals: 9,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      mintOut: "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v",
      contract: "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v",
      featured: true
    },
    {
      id: "marinade_msol",
      name: "Marinade Finance",
      protocol: "Marinade",
      category: "staking",
      chain: "sol",
      chainLabel: "Solana",
      inSymbol: "SOL",
      outSymbol: "mSOL",
      icon: POOL_ICON_MSOL,
      decimals: 9,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      mintOut: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So",
      contract: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So",
      featured: false
    },
    {
      id: "sanctum_inf",
      name: "Sanctum Infinity",
      protocol: "Sanctum",
      category: "staking",
      chain: "sol",
      chainLabel: "Solana",
      inSymbol: "SOL",
      outSymbol: "INF",
      icon: POOL_ICON_INF,
      decimals: 9,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      mintOut: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm",
      contract: "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm",
      featured: false
    },
    {
      id: "lido_steth",
      legacyIds: ["lido"],
      name: "Lido Liquid Staking",
      protocol: "Lido",
      category: "staking",
      chain: "eth",
      chainLabel: "Ethereum",
      inSymbol: "ETH",
      outSymbol: "stETH",
      icon: POOL_ICON_STETH,
      decimals: 18,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84",
      method: "submit(address)",
      featured: true
    },
    {
      id: "arc_steak_usdc",
      name: "Steakhouse Prime (Arc)",
      protocol: "Steakhouse Morpho",
      category: "lending",
      chain: "arc",
      chainLabel: "Arc Mainnet",
      inSymbol: "USDC",
      outSymbol: "steakUSDC",
      icon: POOL_ICON_USDC,
      decimals: 6,
      outDecimals: 18,
      tokenContract: "0x3600000000000000000000000000000000000000",
      useNativeOrPrecompile: true,
      isErc4626: true,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298",
      method: "deposit(uint256,address)",
      featured: true
    },
    {
      id: "aave_base_usdc",
      name: "Aave V3 Base USDC",
      protocol: "Aave V3",
      category: "lending",
      chain: "base",
      chainLabel: "Base",
      inSymbol: "USDC",
      outSymbol: "aBasUSDC",
      icon: POOL_ICON_USDC,
      decimals: 6,
      outDecimals: 6,
      isTokenStake: true,
      isAaveV3: true,
      tokenContract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      aTokenAddress: "0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5",
      method: "supply(address,uint256,address,uint16)",
      featured: false
    },
    {
      id: "aave_eth_usdc",
      name: "Aave V3 Ethereum USDC",
      protocol: "Aave V3",
      category: "lending",
      chain: "eth",
      chainLabel: "Ethereum",
      inSymbol: "USDC",
      outSymbol: "aEthUSDC",
      icon: POOL_ICON_USDC,
      decimals: 6,
      outDecimals: 6,
      isTokenStake: true,
      isAaveV3: true,
      tokenContract: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      aTokenAddress: "0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
      method: "supply(address,uint256,address,uint16)",
      featured: false
    },
    {
      id: "aave_arb_usdc",
      name: "Aave V3 Arbitrum USDC",
      protocol: "Aave V3",
      category: "lending",
      chain: "arb",
      chainLabel: "Arbitrum",
      inSymbol: "USDC",
      outSymbol: "aArbUSDCn",
      icon: POOL_ICON_USDC,
      decimals: 6,
      outDecimals: 6,
      isTokenStake: true,
      isAaveV3: true,
      tokenContract: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      aTokenAddress: "0x724dc807b04555b71ed48a6896b6f41593b8c637",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0x794a61358D6845594F94dc1DB02A252b5b4814aD",
      method: "supply(address,uint256,address,uint16)",
      featured: false
    },
    {
      id: "aave_eth_weth",
      name: "Aave V3 Ethereum ETH",
      protocol: "Aave V3",
      category: "lending",
      chain: "eth",
      chainLabel: "Ethereum",
      inSymbol: "ETH",
      outSymbol: "aEthWETH",
      icon: POOL_ICON_ETH,
      decimals: 18,
      outDecimals: 18,
      isTokenStake: true,
      isAaveV3: true,
      isNativeWrapSupply: true,
      useNativeOrPrecompile: true,
      tokenContract: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
      aTokenAddress: "0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2",
      method: "supply(address,uint256,address,uint16)",
      featured: false
    },
    {
      id: "ethena_susde",
      name: "Ethena Staked USDe",
      protocol: "Ethena",
      category: "lending",
      chain: "eth",
      chainLabel: "Ethereum",
      inSymbol: "USDe",
      outSymbol: "sUSDe",
      icon: POOL_ICON_SUSDE,
      decimals: 18,
      outDecimals: 18,
      isTokenStake: true,
      isErc4626: true,
      tokenContract: "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3",
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0x9D39A5DE30e57443BfF2A8307A4256c8797A3497",
      method: "deposit(uint256,address)",
      featured: false
    },
    {
      id: "hyper_khype",
      name: "Kinetiq kHYPE",
      protocol: "Kinetiq",
      category: "staking",
      chain: "hype",
      chainLabel: "HyperEVM",
      inSymbol: "HYPE",
      outSymbol: "kHYPE",
      icon: POOL_ICON_KHYPE,
      decimals: 18,
      isKyberSwapStake: true,
      apy: null,
      rate: null,
      tvlText: null,
      stakersCount: null,
      contract: "0xfD739d4e423301CE9385c1fb8850539D657C296D",
      featured: false
    }
  ];
  var STAKING_POOL_ALIASES = Object.freeze({
    near: "metapool_stnear",
    metapool: "metapool_stnear",
    "meta-pool": "metapool_stnear",
    stnear: "metapool_stnear",
    jito: "jito_sol",
    sol: "jito_sol",
    jitosol: "jito_sol",
    lido: "lido_steth",
    eth: "lido_steth",
    steth: "lido_steth"
  });
  function findStakingPool(poolId, pools = STAKING_POOLS) {
    const key = String(poolId === void 0 || poolId === null ? "" : poolId).toLowerCase().trim();
    if (!key) return null;
    const list = Array.isArray(pools) ? pools : [];
    const aliasId = STAKING_POOL_ALIASES[key];
    if (aliasId) return list.find((p) => p && p.id === aliasId) || null;
    return list.find((p) => p && (p.id === key || Array.isArray(p.legacyIds) && p.legacyIds.includes(key))) || null;
  }
  function listStakingPoolIds(pools = STAKING_POOLS) {
    return (Array.isArray(pools) ? pools : []).map((p) => p && p.id || null).filter(Boolean);
  }

  // src/infra/bridges.mjs
  var RELAY_API_URL = "https://api.relay.link/quote";
  var LIFI_API_URL = "https://li.quest/v1";
  var ARC_USDC_CONTRACT = "0x3600000000000000000000000000000000000000";
  var BASE_USDC_1CLICK_ID = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";
  var BASE_USDC_EVM = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  var ARC_BRIDGE_EVM_CHAINS = Object.freeze({
    eth: 1,
    base: 8453,
    arb: 42161,
    bsc: 56,
    arc: 5042
  });
  var BRIDGE_PROVIDERS = Object.freeze({
    relay: Object.freeze({ id: "relay", label: "Relay", quoteUrl: RELAY_API_URL, method: "POST" }),
    lifi: Object.freeze({ id: "lifi", label: "LI.FI", quoteUrl: LIFI_API_URL, method: "GET" })
  });
  var BRIDGE_ASSETS = Object.freeze({
    "base:usdc": Object.freeze({ chain: "base", symbol: "USDC", evm: BASE_USDC_EVM, intents: BASE_USDC_1CLICK_ID, decimals: 6 }),
    "arc:usdc": Object.freeze({ chain: "arc", symbol: "USDC", evm: ARC_USDC_CONTRACT, intents: null, decimals: 6 })
  });
  var EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
  function isValidBridgeEvmAddress(value) {
    return EVM_ADDRESS_RE.test(String(value || ""));
  }
  function listBridgeProviders() {
    return Object.keys(BRIDGE_PROVIDERS);
  }
  function normalizeBridgeAddresses({ user, recipient } = {}) {
    const validUser = isValidBridgeEvmAddress(user) ? String(user) : "";
    const validRecipient = isValidBridgeEvmAddress(recipient) ? String(recipient) : validUser;
    const from = validUser || validRecipient;
    const to = validRecipient || validUser;
    if (!from) return { ok: false, reason: "INVALID_ADDRESS", from: null, to: null };
    return { ok: true, from, to };
  }
  function buildRelayQuoteRequest({
    user,
    recipient,
    originChainId,
    destinationChainId,
    originCurrency,
    destinationCurrency,
    amount,
    slippageBps = 100
  } = {}) {
    const addresses = normalizeBridgeAddresses({ user, recipient });
    if (!addresses.ok) return { ok: false, reason: addresses.reason, provider: BRIDGE_PROVIDERS.relay };
    const body = {
      user: addresses.from,
      recipient: addresses.to,
      originChainId: Number(originChainId),
      destinationChainId: Number(destinationChainId),
      originCurrency,
      destinationCurrency,
      amount: String(amount),
      tradeType: "EXACT_INPUT"
    };
    if (Number.isFinite(Number(slippageBps)) && Number(slippageBps) > 0) {
      body.slippageTolerance = String(Math.round(Number(slippageBps)));
    }
    return { ok: true, provider: BRIDGE_PROVIDERS.relay, url: BRIDGE_PROVIDERS.relay.quoteUrl, body };
  }
  function buildLifiQuoteRequest({
    fromChain,
    toChain,
    fromToken,
    toToken,
    fromAmount,
    fromAddress,
    toAddress,
    slippageBps = 100
  } = {}) {
    const addresses = normalizeBridgeAddresses({ user: fromAddress, recipient: toAddress });
    if (!addresses.ok) return { ok: false, reason: addresses.reason, provider: BRIDGE_PROVIDERS.lifi };
    const slip = ((Number(slippageBps) || 100) / 1e4).toFixed(4);
    const url = `${BRIDGE_PROVIDERS.lifi.quoteUrl}/quote?fromChain=${encodeURIComponent(fromChain)}&toChain=${encodeURIComponent(toChain)}&fromToken=${encodeURIComponent(fromToken)}&toToken=${encodeURIComponent(toToken)}&fromAmount=${encodeURIComponent(fromAmount)}&fromAddress=${encodeURIComponent(addresses.from)}&toAddress=${encodeURIComponent(addresses.to)}&slippage=${slip}`;
    return { ok: true, provider: BRIDGE_PROVIDERS.lifi, url };
  }
  function httpFailure(provider, resp, label) {
    const data = resp && resp.data || {};
    return { ok: false, error: data.message || `${label} HTTP ${resp && resp.status || "ERR"}` };
  }
  function parseRelayQuoteResponse(resp) {
    const data = resp && resp.data || {};
    const details = data.details || {};
    const outObj = details.currencyOut;
    const inObj = details.currencyIn;
    const outAmount = outObj && outObj.amount !== void 0 && outObj.amount !== null ? String(outObj.amount) : "";
    if (!resp || !resp.ok || !outObj || !/^\d+$/.test(outAmount) || BigInt(outAmount) <= 0n) {
      return httpFailure(BRIDGE_PROVIDERS.relay, resp, "Relay");
    }
    return {
      ok: true,
      provider: "Relay",
      amountOut: outAmount,
      amountOutFormatted: outObj.amountFormatted ? String(outObj.amountFormatted) : null,
      amountInUsd: inObj && inObj.amountUsd ? String(inObj.amountUsd) : null,
      amountOutUsd: outObj.amountUsd ? String(outObj.amountUsd) : null,
      steps: Array.isArray(data.steps) ? data.steps : [],
      details: data.details
    };
  }
  function parseLifiQuoteResponse(resp) {
    const data = resp && resp.data || {};
    const est = data.estimate;
    const toAmount = est && est.toAmount !== void 0 && est.toAmount !== null ? String(est.toAmount) : "";
    if (!resp || !resp.ok || !est || !/^\d+$/.test(toAmount) || BigInt(toAmount) <= 0n) {
      return httpFailure(BRIDGE_PROVIDERS.lifi, resp, "LI.FI");
    }
    return {
      ok: true,
      provider: "LI.FI",
      amountOut: toAmount,
      amountInUsd: est.fromAmountUSD ? String(est.fromAmountUSD) : null,
      amountOutUsd: est.toAmountUSD ? String(est.toAmountUSD) : null,
      transactionRequest: data.transactionRequest || null,
      estimate: est
    };
  }

  // src/infra/storage/keys.mjs
  var STORAGE_KEYS = Object.freeze({
    wallets: "near_ca_wallets_v1",
    legacyWallets: "pearl_user_wallets_v4",
    publicWallets: "near_ca_wallet_public_v1",
    vault: "near_ca_vault_v1",
    contacts: "near_ca_contacts_v1",
    legacyContacts: "pearl_contacts_v1",
    lang: "near_ca_lang_v1",
    favoriteTokens: "near_ca_fav_tokens_v1",
    liveTokens: "near_ca_live_tokens_v1",
    stakingMetrics: "near_ca_staking_metrics_v3",
    perpSnapshot: "near_ca_perp_snapshot_v1",
    perpCandles: "near_ca_perp_candles_v1",
    swapPair: "near_ca_swap_pair_v1",
    activeSwapOrder: "near_ca_active_swap_order_v1",
    wcProjectId: "near_ca_wc_project_id",
    legacyWcProjectId: "pearl_wc_project_id"
  });
  var ACTIVE_SWAP_ORDER_KEY_PREFIX = STORAGE_KEYS.activeSwapOrder;
  function activeSwapOrderKey(walletId2 = "") {
    const wid = String(walletId2 === void 0 || walletId2 === null ? "" : walletId2).trim();
    return wid ? `${ACTIVE_SWAP_ORDER_KEY_PREFIX}_${wid}` : ACTIVE_SWAP_ORDER_KEY_PREFIX;
  }

  // src/infra/storage/local-store.mjs
  var WC_SESSION_KEY_PREFIX = "wc@2:";
  function emptyStore() {
    return {
      get: () => null,
      set: () => false,
      remove: () => false,
      keys: () => [],
      adapter: null
    };
  }
  function buildStore(adapter) {
    if (!adapter || typeof adapter.getItem !== "function") return emptyStore();
    return {
      get(key) {
        try {
          return adapter.getItem(key);
        } catch (_) {
          return null;
        }
      },
      set(key, value) {
        try {
          if (typeof adapter.setItem !== "function") return false;
          const result = adapter.setItem(key, value);
          return result === void 0 ? true : result !== false;
        } catch (_) {
          return false;
        }
      },
      remove(key) {
        try {
          if (typeof adapter.removeItem !== "function") return false;
          adapter.removeItem(key);
          return true;
        } catch (_) {
          return false;
        }
      },
      keys() {
        try {
          if (typeof adapter.length !== "number" || typeof adapter.key !== "function") return [];
          const out = [];
          for (let i = 0; i < adapter.length; i += 1) {
            const key = adapter.key(i);
            if (typeof key === "string") out.push(key);
          }
          return out;
        } catch (_) {
          return [];
        }
      },
      adapter
    };
  }
  function globalAdapter() {
    try {
      if (typeof localStorage !== "undefined" && localStorage && typeof localStorage.getItem === "function") {
        return localStorage;
      }
    } catch (_) {
    }
    return null;
  }
  function createLocalStore(adapter = void 0) {
    return buildStore(adapter === void 0 ? globalAdapter() : adapter);
  }
  function createMemoryStore(initial = null) {
    const map = /* @__PURE__ */ new Map();
    if (initial && typeof initial === "object") {
      for (const [key, value] of Object.entries(initial)) map.set(String(key), String(value));
    }
    return {
      get: (key) => map.has(key) ? map.get(key) : null,
      set: (key, value) => {
        map.set(String(key), String(value));
        return true;
      },
      remove: (key) => {
        map.delete(String(key));
        return true;
      },
      keys: () => Array.from(map.keys()),
      adapter: null,
      _map: map
    };
  }
  function toStore(candidate) {
    if (!candidate) return emptyStore();
    if (typeof candidate.get === "function" && typeof candidate.set === "function" && typeof candidate.remove === "function") {
      return candidate;
    }
    if (typeof candidate.getItem === "function") return buildStore(candidate);
    return emptyStore();
  }
  function safeGet(store, key) {
    if (!key) return null;
    return toStore(store).get(key);
  }
  function safeSet(store, key, value) {
    if (!key) return false;
    return toStore(store).set(key, value);
  }
  function safeRemove(store, key) {
    if (!key) return false;
    return toStore(store).remove(key);
  }
  function parseJson(raw, fallback = null) {
    if (typeof raw !== "string" || raw === "") return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed === null || parsed === void 0 ? fallback : parsed;
    } catch (_) {
      return fallback;
    }
  }
  function readJson(store, key, fallback = null) {
    return parseJson(safeGet(store, key), fallback);
  }
  function writeJson(store, key, value) {
    if (value === void 0) return false;
    let raw;
    try {
      raw = JSON.stringify(value);
    } catch (_) {
      return false;
    }
    if (raw === void 0) return false;
    return safeSet(store, key, raw);
  }
  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }
  function hasWalletConnectSessions(store = void 0) {
    const handle = toStore(store === void 0 ? createLocalStore() : store);
    for (const key of handle.keys()) {
      if (!key.startsWith(WC_SESSION_KEY_PREFIX) || !key.includes("session")) continue;
      const value = handle.get(key);
      if (value && value !== "{}" && value !== "[]") return true;
    }
    return false;
  }

  // src/infra/storage/wallet-store.mjs
  function readWalletSnapshot(store) {
    const handle = toStore(store);
    const publicRaw = safeGet(handle, STORAGE_KEYS.publicWallets);
    const vaultRaw = safeGet(handle, STORAGE_KEYS.vault);
    const primaryRaw = safeGet(handle, STORAGE_KEYS.wallets);
    const legacyRaw = safeGet(handle, STORAGE_KEYS.legacyWallets);
    return {
      publicRaw,
      primaryRaw,
      legacyRaw,
      hasVaultBlob: Boolean(vaultRaw),
      hasPublicBlob: Boolean(publicRaw),
      hasPrimaryBlob: primaryRaw !== null,
      hasLegacyBlob: legacyRaw !== null
    };
  }
  function selectWalletRaw(snapshot, source) {
    if (!isPlainObject(snapshot)) return null;
    if (source === "vault_public") return snapshot.publicRaw === void 0 ? null : snapshot.publicRaw;
    if (source === "legacy_fallback") return snapshot.legacyRaw === void 0 ? null : snapshot.legacyRaw;
    if (source === "legacy_primary") return snapshot.primaryRaw === void 0 ? null : snapshot.primaryRaw;
    return null;
  }
  function parseWalletPayload(rawJson, parse = true) {
    if (parse !== true || typeof rawJson !== "string" || rawJson === "") return null;
    try {
      const parsed = JSON.parse(rawJson);
      return parsed === void 0 ? null : parsed;
    } catch (_) {
      return null;
    }
  }
  function walletRecordsOf(parsed) {
    if (parsed && Array.isArray(parsed.wallets)) return parsed.wallets;
    if (Array.isArray(parsed)) return parsed;
    return [];
  }
  function requestedWalletIdOf(parsed) {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return void 0;
    return parsed.activeWalletId;
  }
  function splitPublicWalletState(splitWalletState, publicRaw) {
    if (typeof splitWalletState !== "function") throw new TypeError("splitWalletState unavailable");
    const split = splitWalletState(JSON.parse(publicRaw));
    const publicState = split && split.publicState ? split.publicState : null;
    const wallets = publicState && Array.isArray(publicState.wallets) ? publicState.wallets : [];
    const activeWalletId = publicState && publicState.activeWalletId || wallets[0] && wallets[0].id || null;
    return { publicState, wallets, activeWalletId };
  }
  function writePlaintextWalletPayload(store, payload) {
    if (!isPlainObject(payload)) return false;
    return writeJson(toStore(store), STORAGE_KEYS.wallets, payload);
  }
  function writeVaultWalletSplit(store, { publicState, secretPayload = null, writeSecret = false, writeSecretPayload = null } = {}) {
    const savedPublic = writeJson(toStore(store), STORAGE_KEYS.publicWallets, publicState);
    if (writeSecret === true && secretPayload && typeof writeSecretPayload === "function") {
      Promise.resolve(writeSecretPayload(secretPayload)).catch(() => {
      });
    }
    return savedPublic;
  }
  function pruneLegacyWalletBlob(store) {
    return toStore(store).remove(STORAGE_KEYS.legacyWallets);
  }
  function readContactsSnapshot(store) {
    const handle = toStore(store);
    const primary = safeGet(handle, STORAGE_KEYS.contacts);
    if (primary !== null) return { raw: primary, migrated: false };
    const legacy = safeGet(handle, STORAGE_KEYS.legacyContacts);
    return { raw: legacy, migrated: Boolean(legacy) };
  }
  function writeContactsPayload(store, contacts) {
    return writeJson(toStore(store), STORAGE_KEYS.contacts, contacts || []);
  }
  function pruneLegacyContactsBlob(store) {
    return toStore(store).remove(STORAGE_KEYS.legacyContacts);
  }
  function readFavoriteTokenIds(store, defaults = []) {
    const fallback = () => Array.isArray(defaults) ? [...defaults] : [];
    const parsed = readJson(toStore(store), STORAGE_KEYS.favoriteTokens, null);
    if (!Array.isArray(parsed)) return fallback();
    return parsed.map((item) => String(item || "").trim()).filter(Boolean);
  }
  function writeFavoriteTokenIds(store, ids) {
    return writeJson(toStore(store), STORAGE_KEYS.favoriteTokens, Array.isArray(ids) ? ids : []);
  }

  // src/infra/storage/caches.mjs
  var LIVE_TOKENS_TTL_MS = 24 * 36e5;
  var STAKING_METRICS_TTL_MS = 24 * 36e5;
  var LIVE_TOKENS_MAX_TOKENS = 500;
  var LIVE_TOKENS_LOGO_MAX_CHARS = 2048;
  var STALE_LOGO_MARKERS = Object.freeze(["dmlld0JveD0iMCAwIDMyIDMyIg", 'viewBox="0 0 32 32"']);
  function normalizeKeyPart(value) {
    return String(value || "").trim().toLowerCase();
  }
  function normalizeSymbol(value) {
    return String(value || "").trim().toUpperCase().replace(/^\$/, "");
  }
  function collectCatalogTokens(registry) {
    const out = [];
    if (!registry) return out;
    if (Array.isArray(registry.UNIFIED_CORE_TOKENS)) out.push(...registry.UNIFIED_CORE_TOKENS);
    if (registry.DEX_CHAIN_TOKENS && typeof registry.DEX_CHAIN_TOKENS === "object") {
      for (const list of Object.values(registry.DEX_CHAIN_TOKENS)) {
        if (Array.isArray(list)) out.push(...list);
      }
    }
    return out;
  }
  function isStaleLocalSvgLogo(token, iconMap = null) {
    if (!token || typeof token.logoURI !== "string" || !token.logoURI.startsWith("data:image/svg+xml")) return false;
    const symbol = normalizeSymbol(token.symbol);
    const mapped = iconMap && (iconMap[symbol] || "");
    if (mapped && /^https?:\/\//i.test(mapped)) return true;
    return STALE_LOGO_MARKERS.some((marker) => token.logoURI.includes(marker));
  }
  function applyCatalogPrices(tokens, cache) {
    const list = Array.isArray(tokens) ? tokens : [];
    const dexPrices = cache && isPlainObject(cache.dexPrices) ? cache.dexPrices : null;
    const dexSymPrices = cache && isPlainObject(cache.dexSymPrices) ? cache.dexSymPrices : null;
    if (!dexPrices && !dexSymPrices) return list;
    for (const token of list) {
      if (!token) continue;
      if (typeof token.price === "number" && Number.isFinite(token.price) && token.price > 0) continue;
      const chain = normalizeKeyPart(token.blockchain);
      const contract = normalizeKeyPart(token.contractAddress);
      const assetId = normalizeKeyPart(token.assetId);
      const symbol = normalizeSymbol(token.symbol);
      const price = dexPrices && contract && dexPrices[`${chain}|${contract}`] || dexPrices && assetId && dexPrices[`${chain}|${assetId}`] || dexSymPrices && symbol && dexSymPrices[symbol] || 0;
      if (typeof price === "number" && Number.isFinite(price) && price > 0) token.price = price;
    }
    return list;
  }
  function readLiveTokensCache(store, now = Date.now()) {
    const parsed = readJson(toStore(store), STORAGE_KEYS.liveTokens, null);
    if (!parsed) return null;
    const updatedAt = typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0;
    if (updatedAt && now - updatedAt > LIVE_TOKENS_TTL_MS) return null;
    const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.tokens) ? parsed.tokens : null;
    return {
      list: Array.isArray(rawList) && rawList.length > 0 ? rawList : null,
      updatedAt,
      dexPrices: isPlainObject(parsed.dexPrices) ? parsed.dexPrices : null,
      dexSymPrices: isPlainObject(parsed.dexSymPrices) ? parsed.dexSymPrices : null
    };
  }
  function buildLiveTokensPayload(tokensList, { catalogTokens = [], iconMap = null, now = Date.now() } = {}) {
    if (!Array.isArray(tokensList) || tokensList.length === 0) return null;
    const dexPrices = {};
    const dexSymPrices = {};
    const recordDexPrice = (token) => {
      if (!token || typeof token.price !== "number" || !Number.isFinite(token.price) || token.price <= 0) return;
      const chain = normalizeKeyPart(token.blockchain);
      const contract = normalizeKeyPart(token.contractAddress);
      const assetId = normalizeKeyPart(token.assetId);
      const symbol = normalizeSymbol(token.symbol);
      if (chain && contract) dexPrices[`${chain}|${contract}`] = token.price;
      if (chain && assetId) dexPrices[`${chain}|${assetId}`] = token.price;
      if (symbol && !dexSymPrices[symbol]) dexSymPrices[symbol] = token.price;
    };
    for (const token of Array.isArray(catalogTokens) ? catalogTokens : []) recordDexPrice(token);
    const deduped = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of tokensList) {
      if (!item || !item.assetId) continue;
      recordDexPrice(item);
      const dedupeKey = String(item.assetId).toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      deduped.push(item);
    }
    deduped.sort((a, b) => {
      const aPriced = typeof a.price === "number" && Number.isFinite(a.price) && a.price > 0 ? 1 : 0;
      const bPriced = typeof b.price === "number" && Number.isFinite(b.price) && b.price > 0 ? 1 : 0;
      return bPriced - aPriced;
    });
    const tokens = deduped.slice(0, LIVE_TOKENS_MAX_TOKENS).map((token) => {
      const logo = String(token.logoURI || "");
      return {
        assetId: token.assetId,
        symbol: token.symbol,
        name: token.name,
        blockchain: token.blockchain,
        contractAddress: token.contractAddress || null,
        decimals: token.decimals,
        networkName: token.networkName || void 0,
        category: token.category || void 0,
        coingeckoId: token.coingeckoId || void 0,
        price: typeof token.price === "number" ? token.price : null,
        priceUpdatedAt: token.priceUpdatedAt || null,
        logoURI: isStaleLocalSvgLogo(token, iconMap) ? "" : logo.length <= LIVE_TOKENS_LOGO_MAX_CHARS ? logo : ""
      };
    });
    return { updatedAt: now, tokens, dexPrices, dexSymPrices };
  }
  function writeLiveTokensCache(store, payload) {
    if (!isPlainObject(payload)) return false;
    return writeJson(toStore(store), STORAGE_KEYS.liveTokens, payload);
  }
  function readStakingMetricsCache(store, now = Date.now()) {
    const parsed = readJson(toStore(store), STORAGE_KEYS.stakingMetrics, null);
    if (!parsed) return null;
    const updatedAt = typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0;
    if (updatedAt && now - updatedAt > STAKING_METRICS_TTL_MS) return null;
    const byId = parsed.pools && isPlainObject(parsed.pools) ? parsed.pools : null;
    if (!byId) return null;
    return { byId, updatedAt };
  }
  function applyStakingMetricsToPools(pools, byId) {
    const list = Array.isArray(pools) ? pools : [];
    const source = isPlainObject(byId) ? byId : null;
    if (!source) return list;
    for (const pool of list) {
      const cached = pool && source[pool.id];
      if (!cached || typeof cached !== "object") continue;
      if (pool.apy === null && typeof cached.apy === "number" && Number.isFinite(cached.apy)) pool.apy = cached.apy;
      if (pool.rate === null && typeof cached.rate === "number" && Number.isFinite(cached.rate)) pool.rate = cached.rate;
      if (!pool.tvlText && typeof cached.tvlText === "string" && cached.tvlText) pool.tvlText = cached.tvlText;
      if ((pool.tvlTokenAmount === void 0 || pool.tvlTokenAmount === null) && typeof cached.tvlTokenAmount === "number" && Number.isFinite(cached.tvlTokenAmount)) pool.tvlTokenAmount = cached.tvlTokenAmount;
      if ((pool.tvlUsd === void 0 || pool.tvlUsd === null) && typeof cached.tvlUsd === "number" && Number.isFinite(cached.tvlUsd)) pool.tvlUsd = cached.tvlUsd;
      if (pool.stakersCount === null && typeof cached.stakersCount === "number" && Number.isFinite(cached.stakersCount)) pool.stakersCount = cached.stakersCount;
      if (!pool.lockTiers && Array.isArray(cached.lockTiers)) pool.lockTiers = cached.lockTiers;
      if (!pool.rateRangeText && typeof cached.rateRangeText === "string") pool.rateRangeText = cached.rateRangeText;
    }
    return list;
  }
  function buildStakingMetricsPayload(pools, now = Date.now()) {
    if (!Array.isArray(pools) || pools.length === 0) return null;
    const map = {};
    for (const pool of pools) {
      if (!pool || !pool.id) continue;
      map[pool.id] = {
        apy: typeof pool.apy === "number" && Number.isFinite(pool.apy) ? pool.apy : null,
        rate: typeof pool.rate === "number" && Number.isFinite(pool.rate) ? pool.rate : null,
        tvlText: pool.tvlText || null,
        tvlTokenAmount: typeof pool.tvlTokenAmount === "number" && Number.isFinite(pool.tvlTokenAmount) ? pool.tvlTokenAmount : null,
        tvlUsd: typeof pool.tvlUsd === "number" && Number.isFinite(pool.tvlUsd) ? pool.tvlUsd : null,
        stakersCount: typeof pool.stakersCount === "number" && Number.isFinite(pool.stakersCount) ? pool.stakersCount : null,
        lockTiers: Array.isArray(pool.lockTiers) ? pool.lockTiers : null,
        rateRangeText: pool.rateRangeText || null
      };
    }
    return { updatedAt: now, pools: map };
  }
  function writeStakingMetricsCache(store, payload) {
    if (!isPlainObject(payload)) return false;
    return writeJson(toStore(store), STORAGE_KEYS.stakingMetrics, payload);
  }
  function readSwapPair(store) {
    const parsed = readJson(toStore(store), STORAGE_KEYS.swapPair, null);
    if (!isPlainObject(parsed)) return null;
    return {
      fromAssetId: parsed.fromAssetId ? String(parsed.fromAssetId) : "",
      toAssetId: parsed.toAssetId ? String(parsed.toAssetId) : ""
    };
  }
  function buildSwapPairPayload(swap) {
    return {
      fromAssetId: swap && swap.fromAssetId || "",
      toAssetId: swap && swap.toAssetId || ""
    };
  }
  function writeSwapPair(store, swap) {
    return writeJson(toStore(store), STORAGE_KEYS.swapPair, buildSwapPairPayload(swap));
  }

  // src/infra/storage/swap-orders.mjs
  var SWAP_ORDER_TTL_MS = 24 * 36e5;
  function isSwapOrderExpired(order, now = Date.now()) {
    return Boolean(order && order.createdAt && now - Number(order.createdAt) > SWAP_ORDER_TTL_MS);
  }
  function saveActiveSwapOrderRecord({ store, order = null, walletId: walletId2 = "" } = {}) {
    const handle = toStore(store);
    const wid = String(walletId2 === void 0 || walletId2 === null ? "" : walletId2).trim();
    if (!order || typeof order !== "object") {
      const clearKey = activeSwapOrderKey(wid);
      if (clearKey === STORAGE_KEYS.activeSwapOrder) {
        handle.set(clearKey, "");
        return { emit: false };
      }
      handle.remove(clearKey);
      return { emit: true };
    }
    const targetWalletId = String(order.walletId || wid || "").trim();
    const storageKey = activeSwapOrderKey(targetWalletId);
    const payload = targetWalletId && !order.walletId ? { ...order, walletId: targetWalletId } : order;
    handle.set(storageKey, JSON.stringify(payload));
    return { emit: storageKey !== STORAGE_KEYS.activeSwapOrder };
  }
  function loadActiveSwapOrderRecord({ store, walletId: walletId2 = "", currentWalletId = "", now = Date.now() } = {}) {
    const handle = toStore(store);
    const targetWalletId = String(walletId2 === void 0 || walletId2 === null ? "" : walletId2).trim();
    const current = String(currentWalletId === void 0 || currentWalletId === null ? "" : currentWalletId).trim();
    const idle = { order: null, assign: false, clear: false, emit: false };
    if (targetWalletId) {
      const perKey = activeSwapOrderKey(targetWalletId);
      const parsed2 = parseJson(handle.get(perKey), null);
      if (parsed2 && typeof parsed2 === "object" && parsed2.createdAt) {
        if (isSwapOrderExpired(parsed2, now)) {
          handle.remove(perKey);
          idle.emit = true;
        } else if (!parsed2.walletId || parsed2.walletId === targetWalletId) {
          const resolved = parsed2.walletId ? parsed2 : { ...parsed2, walletId: targetWalletId };
          return { order: resolved, assign: true, clear: false, emit: false };
        }
      }
    }
    const raw = handle.get(STORAGE_KEYS.activeSwapOrder);
    if (!raw) {
      if (targetWalletId && current && current !== targetWalletId) idle.clear = true;
      return idle;
    }
    const parsed = parseJson(raw, null);
    if (!parsed || typeof parsed !== "object" || !parsed.createdAt) return idle;
    if (isSwapOrderExpired(parsed, now)) {
      handle.set(STORAGE_KEYS.activeSwapOrder, "");
      return idle;
    }
    if (parsed.walletId && targetWalletId && parsed.walletId !== targetWalletId) {
      handle.set(activeSwapOrderKey(parsed.walletId), JSON.stringify(parsed));
      handle.set(STORAGE_KEYS.activeSwapOrder, "");
      if (current && current !== targetWalletId) idle.clear = true;
      return idle;
    }
    if (targetWalletId) {
      const migrated = parsed.walletId ? parsed : { ...parsed, walletId: targetWalletId };
      handle.set(activeSwapOrderKey(targetWalletId), JSON.stringify(migrated));
      handle.set(STORAGE_KEYS.activeSwapOrder, "");
      return { order: migrated, assign: true, clear: false, emit: true };
    }
    return { order: parsed, assign: true, clear: false, emit: false };
  }
  function clearSavedSwapOrderRecord({ store, walletId: walletId2 = "" } = {}) {
    const handle = toStore(store);
    const targetWalletId = String(walletId2 === void 0 || walletId2 === null ? "" : walletId2).trim();
    const storageKey = activeSwapOrderKey(targetWalletId);
    let emit = false;
    if (storageKey === STORAGE_KEYS.activeSwapOrder) {
      handle.set(STORAGE_KEYS.activeSwapOrder, "");
    } else {
      handle.remove(storageKey);
      emit = true;
    }
    const rawLegacy = handle.get(STORAGE_KEYS.activeSwapOrder);
    if (rawLegacy) {
      const legacy = parseJson(rawLegacy, null);
      if (!targetWalletId || !legacy || !legacy.walletId || legacy.walletId === targetWalletId) {
        handle.set(STORAGE_KEYS.activeSwapOrder, "");
      }
    }
    return { emit };
  }

  // src/infra/vault/envelope.mjs
  var VAULT_ENVELOPE_VERSION = 1;
  var VAULT_ALG = "AES-256-GCM";
  var VAULT_KEY_BYTES = 32;
  var VAULT_IV_BYTES = 12;
  var VaultCryptoError = class extends Error {
    constructor(code, message) {
      super(message || code);
      this.name = "VaultCryptoError";
      this.code = code;
    }
  };
  function getWebCrypto() {
    const c = typeof globalThis !== "undefined" ? globalThis.crypto : null;
    if (!c || !c.subtle) {
      throw new VaultCryptoError("VAULT_CRYPTO_UNAVAILABLE", "WebCrypto subtle API unavailable");
    }
    return c;
  }
  var BASE64 = typeof Buffer !== "undefined" ? {
    encode(bytes) {
      return Buffer.from(bytes).toString("base64");
    },
    decode(text) {
      return new Uint8Array(Buffer.from(String(text), "base64"));
    }
  } : {
    encode(bytes) {
      let binary = "";
      for (const b of bytes) binary += String.fromCharCode(b);
      return btoa(binary);
    },
    decode(text) {
      const binary = atob(String(text));
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
      return out;
    }
  };
  function utf8(value) {
    return new TextEncoder().encode(String(value));
  }
  function toAdditionalData(aad) {
    if (aad === void 0 || aad === null) return null;
    if (typeof aad === "string") return utf8(aad);
    if (aad instanceof Uint8Array) return aad;
    throw new VaultCryptoError("VAULT_AAD_INVALID", "additionalData must be a string or Uint8Array");
  }
  function createVaultKeyBytes() {
    const out = new Uint8Array(VAULT_KEY_BYTES);
    getWebCrypto().getRandomValues(out);
    return out;
  }
  async function importVaultKey(rawBytes, { extractable = false } = {}) {
    if (!(rawBytes instanceof Uint8Array) || rawBytes.length !== VAULT_KEY_BYTES) {
      throw new VaultCryptoError("VAULT_KEY_INVALID", `vault key must be ${VAULT_KEY_BYTES} bytes`);
    }
    return getWebCrypto().subtle.importKey(
      "raw",
      rawBytes,
      { name: "AES-GCM" },
      Boolean(extractable),
      ["encrypt", "decrypt"]
    );
  }
  async function generateVaultKey({ extractable = false } = {}) {
    return getWebCrypto().subtle.generateKey(
      { name: "AES-GCM", length: VAULT_KEY_BYTES * 8 },
      Boolean(extractable),
      ["encrypt", "decrypt"]
    );
  }
  async function encryptJson(key, value, { aad = null, now = () => Date.now() } = {}) {
    if (value === void 0) {
      throw new VaultCryptoError("VAULT_PAYLOAD_INVALID", "vault payload must be JSON-serializable (undefined is not allowed)");
    }
    let plaintext;
    try {
      plaintext = utf8(JSON.stringify(value));
    } catch (err) {
      throw new VaultCryptoError("VAULT_PAYLOAD_INVALID", `vault payload is not JSON-serializable: ${err && err.message ? err.message : err}`);
    }
    const iv = new Uint8Array(VAULT_IV_BYTES);
    getWebCrypto().getRandomValues(iv);
    const additionalData = toAdditionalData(aad);
    const params = { name: "AES-GCM", iv };
    if (additionalData) params.additionalData = additionalData;
    const ciphertext = await getWebCrypto().subtle.encrypt(params, key, plaintext);
    const ts = Number(now()) || Date.now();
    return {
      v: VAULT_ENVELOPE_VERSION,
      alg: VAULT_ALG,
      iv: BASE64.encode(iv),
      ct: BASE64.encode(new Uint8Array(ciphertext)),
      aad: additionalData ? BASE64.encode(additionalData) : null,
      createdAt: ts,
      updatedAt: ts
    };
  }
  async function decryptJson(key, envelope, { aad = null } = {}) {
    if (!isVaultEnvelope(envelope)) {
      throw new VaultCryptoError("VAULT_ENVELOPE_INVALID", "vault envelope is malformed");
    }
    const iv = BASE64.decode(envelope.iv);
    const ciphertext = BASE64.decode(envelope.ct);
    const additionalData = aad === null || aad === void 0 ? envelope.aad ? BASE64.decode(envelope.aad) : null : toAdditionalData(aad);
    const params = { name: "AES-GCM", iv };
    if (additionalData) params.additionalData = additionalData;
    let plaintext;
    try {
      plaintext = await getWebCrypto().subtle.decrypt(params, key, ciphertext);
    } catch (_) {
      throw new VaultCryptoError("VAULT_DECRYPT_FAILED", "vault decryption failed (wrong key, tampered data, or mismatched AAD)");
    }
    let text;
    try {
      text = new TextDecoder().decode(plaintext);
    } catch (_) {
      throw new VaultCryptoError("VAULT_PAYLOAD_INVALID", "vault plaintext is not valid UTF-8");
    }
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new VaultCryptoError("VAULT_PAYLOAD_INVALID", "vault plaintext is not valid JSON");
    }
  }
  function isVaultEnvelope(value) {
    return Boolean(
      value && typeof value === "object" && value.v === VAULT_ENVELOPE_VERSION && value.alg === VAULT_ALG && typeof value.iv === "string" && value.iv.length > 0 && typeof value.ct === "string" && value.ct.length > 0 && (value.aad === null || value.aad === void 0 || typeof value.aad === "string")
    );
  }

  // src/infra/vault/key-provider.mjs
  var VaultKeyProviderError = class extends Error {
    constructor(code, message) {
      super(message || code);
      this.name = "VaultKeyProviderError";
      this.code = code;
    }
  };
  function createMemoryKeyProvider(initialKey = null) {
    let key = initialKey || null;
    return {
      async getKey() {
        return key;
      },
      async setKey(next) {
        key = next || null;
      },
      async deleteKey() {
        key = null;
      },
      async hasKey() {
        return Boolean(key);
      }
    };
  }
  function createIndexedDbKeyProvider({
    indexedDB = typeof globalThis !== "undefined" ? globalThis.indexedDB : null,
    dbName = "near_ca_vault",
    storeName = "keys",
    keyId = "master"
  } = {}) {
    if (!indexedDB) {
      throw new VaultKeyProviderError("VAULT_KEY_PROVIDER_UNAVAILABLE", "IndexedDB is unavailable");
    }
    let dbPromise = null;
    function openDb() {
      if (dbPromise) return dbPromise;
      dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new VaultKeyProviderError("VAULT_KEY_DB_OPEN_FAILED", "failed to open vault key database"));
      });
      return dbPromise;
    }
    async function withStore(mode, fn) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result && result.__request ? result.__request.result : result);
        tx.onerror = () => reject(new VaultKeyProviderError("VAULT_KEY_DB_IO_FAILED", "vault key database operation failed"));
        tx.onabort = () => reject(new VaultKeyProviderError("VAULT_KEY_DB_IO_FAILED", "vault key database operation aborted"));
      });
    }
    function requestResult(request) {
      return { __request: request };
    }
    return {
      async getKey() {
        const result = await withStore("readonly", (store) => requestResult(store.get(keyId)));
        return result || null;
      },
      async setKey(key) {
        await withStore("readwrite", (store) => requestResult(store.put(key, keyId)));
      },
      async deleteKey() {
        await withStore("readwrite", (store) => requestResult(store.delete(keyId)));
      },
      async hasKey() {
        return Boolean(await this.getKey());
      }
    };
  }
  function createWebCipher({ keyProvider, now = () => Date.now() } = {}) {
    if (!keyProvider) throw new VaultKeyProviderError("VAULT_KEY_PROVIDER_REQUIRED", "keyProvider is required");
    return {
      async createKey() {
        const key = await generateVaultKey({ extractable: false });
        await keyProvider.setKey(key);
        return key;
      },
      async getKey() {
        const key = await keyProvider.getKey();
        if (!key) throw new VaultCryptoError("VAULT_KEY_NOT_FOUND", "vault key is not available");
        return key;
      },
      async hasKey() {
        return keyProvider.hasKey();
      },
      async deleteKey() {
        return keyProvider.deleteKey();
      },
      async encrypt(key, payload) {
        return encryptJson(key, payload, { now });
      },
      async decrypt(key, envelope) {
        return decryptJson(key, envelope);
      }
    };
  }

  // src/infra/vault/vault-store.mjs
  var VAULT_STORAGE_KEY = "near_ca_vault_v1";
  var VAULT_META_KEY = "near_ca_vault_meta_v1";
  var PUBLIC_WALLETS_STORAGE_KEY = "near_ca_wallet_public_v1";
  var LEGACY_WALLETS_STORAGE_KEY = "near_ca_wallets_v1";
  var LEGACY_WALLETS_STORAGE_KEY_V4 = "pearl_user_wallets_v4";
  var VaultStoreError = class extends Error {
    constructor(code, message) {
      super(message || code);
      this.name = "VaultStoreError";
      this.code = code;
    }
  };
  function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
      getItem(key) {
        return map.has(String(key)) ? map.get(String(key)) : null;
      },
      setItem(key, value) {
        map.set(String(key), String(value));
      },
      removeItem(key) {
        map.delete(String(key));
      },
      dump() {
        return Object.fromEntries(map.entries());
      }
    };
  }
  function createLocalStorageAdapter(storage = typeof globalThis !== "undefined" ? globalThis.localStorage : null) {
    if (!storage || typeof storage.getItem !== "function") {
      throw new VaultStoreError("VAULT_STORAGE_UNAVAILABLE", "localStorage is unavailable");
    }
    return {
      getItem(key) {
        return storage.getItem(String(key));
      },
      setItem(key, value) {
        storage.setItem(String(key), String(value));
      },
      removeItem(key) {
        storage.removeItem(String(key));
      }
    };
  }
  function createVaultStore({
    storage,
    cipher,
    now = () => Date.now(),
    storageKey = VAULT_STORAGE_KEY,
    metaKey = VAULT_META_KEY
  } = {}) {
    if (!storage || typeof storage.getItem !== "function") {
      throw new VaultStoreError("VAULT_STORAGE_REQUIRED", "storage adapter is required");
    }
    if (!cipher || typeof cipher.createKey !== "function" || typeof cipher.encrypt !== "function" || typeof cipher.decrypt !== "function") {
      throw new VaultStoreError("VAULT_CIPHER_REQUIRED", "cipher is required");
    }
    let cache = null;
    let sessionKey = null;
    let unlockedAt = 0;
    function timestamp() {
      return Number(now()) || Date.now();
    }
    function isInitialized() {
      return Boolean(storage.getItem(storageKey));
    }
    function readEnvelope() {
      const raw = storage.getItem(storageKey);
      if (!raw) {
        throw new VaultStoreError("VAULT_NOT_INITIALIZED", "vault has not been initialized");
      }
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (_) {
        throw new VaultStoreError("VAULT_CORRUPTED", "vault envelope is not valid JSON");
      }
      if (!isVaultEnvelope(parsed)) {
        throw new VaultStoreError("VAULT_CORRUPTED", "vault envelope is malformed");
      }
      return parsed;
    }
    async function initialize(payload) {
      if (isInitialized()) {
        throw new VaultStoreError("VAULT_ALREADY_INITIALIZED", "vault already exists");
      }
      const key = await cipher.createKey();
      const envelope = await cipher.encrypt(key, payload);
      const ts = timestamp();
      storage.setItem(storageKey, JSON.stringify(envelope));
      storage.setItem(metaKey, JSON.stringify({ v: 1, createdAt: ts, updatedAt: ts }));
      cache = payload;
      sessionKey = key;
      unlockedAt = ts;
      return envelope;
    }
    async function unlock() {
      if (cache) return cache;
      const envelope = readEnvelope();
      const key = await cipher.getKey();
      let payload;
      try {
        payload = await cipher.decrypt(key, envelope);
      } catch (err) {
        cache = null;
        sessionKey = null;
        unlockedAt = 0;
        if (err && err.code) throw err;
        throw new VaultStoreError("VAULT_DECRYPT_FAILED", err && err.message ? err.message : "vault decryption failed");
      }
      cache = payload;
      sessionKey = key;
      unlockedAt = timestamp();
      return payload;
    }
    function lock() {
      cache = null;
      sessionKey = null;
      unlockedAt = 0;
      if (typeof cipher.lock === "function") {
        try {
          const maybePromise = cipher.lock();
          if (maybePromise && typeof maybePromise.catch === "function") maybePromise.catch(() => {
          });
        } catch (_) {
        }
      }
    }
    function isUnlocked() {
      return Boolean(cache);
    }
    function read() {
      if (!cache) {
        throw new VaultStoreError("VAULT_LOCKED", "vault is locked");
      }
      return cache;
    }
    async function write(payload) {
      if (!cache) {
        throw new VaultStoreError("VAULT_LOCKED", "vault is locked");
      }
      const key = sessionKey || await cipher.getKey();
      const envelope = await cipher.encrypt(key, payload);
      const ts = timestamp();
      storage.setItem(storageKey, JSON.stringify(envelope));
      const previous = getMeta();
      storage.setItem(metaKey, JSON.stringify({
        v: 1,
        createdAt: previous && previous.createdAt ? previous.createdAt : ts,
        updatedAt: ts
      }));
      cache = payload;
      sessionKey = key;
      return envelope;
    }
    async function verifyRoundTrip() {
      if (!cache || !sessionKey) {
        throw new VaultStoreError("VAULT_LOCKED", "vault is locked");
      }
      const envelope = readEnvelope();
      let decrypted;
      try {
        decrypted = await cipher.decrypt(sessionKey, envelope);
      } catch (err) {
        if (err && err.code) throw err;
        throw new VaultStoreError("VAULT_VERIFY_FAILED", err && err.message ? err.message : "vault round-trip decrypt failed");
      }
      if (JSON.stringify(decrypted) !== JSON.stringify(cache)) {
        throw new VaultStoreError("VAULT_VERIFY_FAILED", "vault round-trip payload mismatch");
      }
      return true;
    }
    function getMeta() {
      const raw = storage.getItem(metaKey);
      if (!raw) return null;
      try {
        const meta = JSON.parse(raw);
        return meta && typeof meta === "object" ? meta : null;
      } catch (_) {
        return null;
      }
    }
    async function destroy() {
      storage.removeItem(storageKey);
      storage.removeItem(metaKey);
      cache = null;
      sessionKey = null;
      unlockedAt = 0;
      if (typeof cipher.deleteKey === "function") {
        await cipher.deleteKey();
      }
    }
    return {
      storageKey,
      metaKey,
      isInitialized,
      initialize,
      unlock,
      lock,
      isUnlocked,
      read,
      write,
      verifyRoundTrip,
      getMeta,
      destroy,
      get unlockedAt() {
        return unlockedAt;
      }
    };
  }

  // src/infra/vault/native-cipher.mjs
  var NativeVaultUnavailableError = class extends Error {
    constructor(message = "NativeVault plugin is unavailable") {
      super(message);
      this.name = "NativeVaultUnavailableError";
      this.code = "VAULT_NATIVE_UNAVAILABLE";
    }
  };
  function getNativeVaultPlugin(globalObject = typeof globalThis !== "undefined" ? globalThis : null) {
    const cap = globalObject && globalObject.Capacitor;
    return cap && cap.Plugins && cap.Plugins.NativeVault || null;
  }
  function normalizeEnvelope(value) {
    if (!value) throw new VaultCryptoError("VAULT_ENVELOPE_INVALID", "NativeVault returned an empty envelope");
    if (typeof value === "string") {
      try {
        return JSON.parse(value);
      } catch (_) {
        throw new VaultCryptoError("VAULT_ENVELOPE_INVALID", "NativeVault returned invalid envelope JSON");
      }
    }
    if (value.envelope && typeof value.envelope === "object") return value.envelope;
    return value;
  }
  function normalizePlaintext(value) {
    if (value === void 0 || value === null) {
      throw new VaultCryptoError("VAULT_PAYLOAD_INVALID", "NativeVault returned empty plaintext");
    }
    return typeof value === "string" ? value : String(value);
  }
  function createNativeCipher({ plugin, unlockReason = "Unlock Nexus Wallet" } = {}) {
    if (!plugin) throw new NativeVaultUnavailableError();
    let unlocked = false;
    return {
      async createKey() {
        const status = await plugin.getStatus();
        if (status && status.hasVault) {
          throw new VaultCryptoError("VAULT_ALREADY_INITIALIZED", "native vault already exists");
        }
        await plugin.setup();
        unlocked = true;
        return { native: true };
      },
      async getKey() {
        const result = await plugin.unlock({ reason: unlockReason });
        unlocked = true;
        return result && result.sessionId ? { native: true, sessionId: result.sessionId } : { native: true };
      },
      async hasKey() {
        const status = await plugin.getStatus();
        return Boolean(status && status.hasVault);
      },
      async deleteKey() {
        await plugin.destroy();
        unlocked = false;
      },
      async encrypt(_key, payload) {
        if (!unlocked) throw new VaultCryptoError("VAULT_LOCKED", "native vault is locked");
        const result = await plugin.encrypt({ plaintext: JSON.stringify(payload) });
        return normalizeEnvelope(result);
      },
      async decrypt(_key, envelope) {
        if (!unlocked) throw new VaultCryptoError("VAULT_LOCKED", "native vault is locked");
        const result = await plugin.decrypt({ ciphertext: JSON.stringify(envelope) });
        const plaintext = normalizePlaintext(result && result.plaintext !== void 0 ? result.plaintext : result);
        try {
          return JSON.parse(plaintext);
        } catch (_) {
          throw new VaultCryptoError("VAULT_PAYLOAD_INVALID", "NativeVault plaintext is not valid JSON");
        }
      },
      lock() {
        unlocked = false;
        if (typeof plugin.lock === "function") {
          try {
            const maybePromise = plugin.lock();
            if (maybePromise && typeof maybePromise.catch === "function") maybePromise.catch(() => {
            });
          } catch (_) {
          }
        }
      },
      isUnlocked() {
        return unlocked;
      }
    };
  }

  // src/infra/vault/legacy-migration.mjs
  var VAULT_MIGRATION_MARKER_KEY = "near_ca_vault_migration_v1";
  var LegacyMigrationError = class extends Error {
    constructor(code, message) {
      super(message || code);
      this.name = "LegacyMigrationError";
      this.code = code;
    }
  };
  function parseLegacyJson(raw) {
    if (typeof raw !== "string" || !raw.trim()) {
      throw new LegacyMigrationError("MIGRATION_LEGACY_EMPTY", "legacy wallet storage is empty");
    }
    try {
      return JSON.parse(raw);
    } catch (_) {
      throw new LegacyMigrationError("MIGRATION_LEGACY_JSON_INVALID", "legacy wallet storage is not valid JSON");
    }
  }
  function normalizeLegacyState(parsed) {
    if (Array.isArray(parsed)) {
      return {
        wallets: parsed,
        activeWalletId: parsed[0] && parsed[0].id ? parsed[0].id : null
      };
    }
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.wallets)) {
      return parsed;
    }
    throw new LegacyMigrationError("MIGRATION_LEGACY_SHAPE_INVALID", "legacy wallet state must contain a wallets array");
  }
  function walletId(wallet) {
    return wallet && wallet.id !== void 0 && wallet.id !== null ? String(wallet.id) : "";
  }
  function assertSameSecrets(actual, expected) {
    const actualWallets = actual && Array.isArray(actual.wallets) ? actual.wallets : [];
    const expectedWallets = expected && Array.isArray(expected.wallets) ? expected.wallets : [];
    if (actualWallets.length !== expectedWallets.length) {
      throw new LegacyMigrationError("MIGRATION_VERIFY_FAILED", "wallet count changed after encryption round-trip");
    }
    for (let i = 0; i < expectedWallets.length; i += 1) {
      const a = actualWallets[i] || {};
      const e = expectedWallets[i] || {};
      if (walletId(a) !== walletId(e)) {
        throw new LegacyMigrationError("MIGRATION_VERIFY_FAILED", "wallet id changed after encryption round-trip");
      }
      const keys = /* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(e)]);
      for (const key of keys) {
        if (key === "id") continue;
        if (JSON.stringify(a[key]) !== JSON.stringify(e[key])) {
          throw new LegacyMigrationError("MIGRATION_VERIFY_FAILED", `wallet secret changed after encryption round-trip: ${walletId(e)}.${key}`);
        }
      }
    }
  }
  function createLegacyWalletMigration({ storage, vaultStore, splitWalletState, now = () => Date.now() } = {}) {
    if (!storage || typeof storage.getItem !== "function") {
      throw new LegacyMigrationError("MIGRATION_STORAGE_REQUIRED", "storage adapter is required");
    }
    if (!vaultStore) {
      throw new LegacyMigrationError("MIGRATION_VAULT_REQUIRED", "vaultStore is required");
    }
    if (typeof splitWalletState !== "function") {
      throw new LegacyMigrationError("MIGRATION_SPLITTER_REQUIRED", "splitWalletState must be injected");
    }
    function readLegacy() {
      const primary = storage.getItem(LEGACY_WALLETS_STORAGE_KEY);
      if (primary) return { raw: primary, sourceKey: LEGACY_WALLETS_STORAGE_KEY };
      const legacy = storage.getItem(LEGACY_WALLETS_STORAGE_KEY_V4);
      if (legacy) return { raw: legacy, sourceKey: LEGACY_WALLETS_STORAGE_KEY_V4 };
      return null;
    }
    function plan() {
      const legacy = readLegacy();
      if (!legacy) {
        throw new LegacyMigrationError("MIGRATION_NO_LEGACY", "no legacy wallet storage found");
      }
      const parsed = parseLegacyJson(legacy.raw);
      const state = normalizeLegacyState(parsed);
      const { publicState, secretPayload } = splitWalletState(state);
      return {
        sourceKey: legacy.sourceKey,
        publicState,
        secretPayload,
        activeWalletId: publicState.activeWalletId || null,
        walletCount: Array.isArray(publicState.wallets) ? publicState.wallets.length : 0
      };
    }
    function getStatus() {
      return {
        vaultInitialized: vaultStore.isInitialized(),
        publicStateExists: Boolean(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)),
        legacyExists: Boolean(storage.getItem(LEGACY_WALLETS_STORAGE_KEY) || storage.getItem(LEGACY_WALLETS_STORAGE_KEY_V4)),
        confirmed: Boolean(storage.getItem(VAULT_MIGRATION_MARKER_KEY))
      };
    }
    async function migrate() {
      if (vaultStore.isInitialized()) {
        if (storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)) {
          return { alreadyMigrated: true, ...getStatus() };
        }
        throw new LegacyMigrationError("MIGRATION_STATE_INCONSISTENT", "vault exists but public state is missing");
      }
      const migrationPlan = plan();
      try {
        await vaultStore.initialize(migrationPlan.secretPayload);
        vaultStore.lock();
        const decrypted = await vaultStore.unlock();
        assertSameSecrets(decrypted, migrationPlan.secretPayload);
        storage.setItem(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(migrationPlan.publicState));
        storage.setItem(VAULT_MIGRATION_MARKER_KEY, JSON.stringify({
          v: 1,
          migratedAt: Number(now()) || Date.now(),
          sourceKey: migrationPlan.sourceKey,
          walletCount: migrationPlan.walletCount
        }));
        return {
          alreadyMigrated: false,
          migrated: true,
          sourceKey: migrationPlan.sourceKey,
          walletCount: migrationPlan.walletCount,
          activeWalletId: migrationPlan.activeWalletId
        };
      } catch (err) {
        try {
          await vaultStore.destroy();
        } catch (_) {
        }
        storage.removeItem(PUBLIC_WALLETS_STORAGE_KEY);
        storage.removeItem(VAULT_MIGRATION_MARKER_KEY);
        if (err instanceof LegacyMigrationError || err && err.code) throw err;
        throw new LegacyMigrationError("MIGRATION_FAILED", err && err.message ? err.message : "legacy migration failed");
      }
    }
    function confirm() {
      if (!storage.getItem(VAULT_MIGRATION_MARKER_KEY)) {
        throw new LegacyMigrationError("MIGRATION_NOT_READY", "migration marker is missing; run migrate() first");
      }
      storage.removeItem(LEGACY_WALLETS_STORAGE_KEY);
      storage.removeItem(LEGACY_WALLETS_STORAGE_KEY_V4);
      storage.removeItem(VAULT_MIGRATION_MARKER_KEY);
      return { confirmed: true, legacyRemoved: true };
    }
    return {
      plan,
      getStatus,
      migrate,
      confirm
    };
  }

  // src/infra/vault/vault-runtime.mjs
  var VaultRuntimeError = class extends Error {
    constructor(code, message) {
      super(message || code);
      this.name = "VaultRuntimeError";
      this.code = code;
    }
  };
  function createVaultRuntime({
    nativePlugin = null,
    storage,
    splitWalletState,
    cipher = null,
    now = () => Date.now(),
    unlockReason = "Unlock Nexus Wallet"
  } = {}) {
    if (!storage || typeof storage.getItem !== "function") {
      throw new VaultRuntimeError("VAULT_STORAGE_REQUIRED", "storage adapter is required");
    }
    if (typeof splitWalletState !== "function") {
      throw new VaultRuntimeError("VAULT_SPLITTER_REQUIRED", "splitWalletState must be injected");
    }
    let mode = "web";
    let activeCipher = cipher;
    if (!activeCipher) {
      if (nativePlugin) {
        mode = "native";
        activeCipher = createNativeCipher({ plugin: nativePlugin, unlockReason });
      } else {
        try {
          activeCipher = createWebCipher({
            keyProvider: createIndexedDbKeyProvider(),
            now
          });
        } catch (err) {
          throw new VaultRuntimeError("VAULT_WEB_UNAVAILABLE", err && err.message ? err.message : "web vault key provider unavailable");
        }
      }
    }
    const store = createVaultStore({ storage, cipher: activeCipher, now });
    const migration = createLegacyWalletMigration({ storage, vaultStore: store, splitWalletState, now });
    let secretPayloadCache = null;
    async function migrateFromLegacy() {
      const result = await migration.migrate();
      if (result && result.migrated) {
        secretPayloadCache = store.read();
      }
      return result;
    }
    async function initializeFromState(state) {
      const { publicState, secretPayload } = splitWalletState(state);
      if (store.isInitialized()) {
        if (!store.isUnlocked()) {
          throw new VaultRuntimeError("VAULT_LOCKED", "vault must be unlocked before writing secrets");
        }
        await store.write(secretPayload);
      } else {
        await store.initialize(secretPayload);
      }
      await store.verifyRoundTrip();
      storage.setItem(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(publicState));
      secretPayloadCache = secretPayload;
      storage.removeItem(LEGACY_WALLETS_STORAGE_KEY);
      storage.removeItem(LEGACY_WALLETS_STORAGE_KEY_V4);
      return {
        initialized: true,
        mode,
        walletCount: Array.isArray(publicState.wallets) ? publicState.wallets.length : 0,
        activeWalletId: publicState.activeWalletId || null
      };
    }
    async function unlock() {
      const payload = await store.unlock();
      secretPayloadCache = payload;
      return payload;
    }
    function lock() {
      store.lock();
      secretPayloadCache = null;
    }
    async function writeSecretPayload(payload) {
      const envelope = await store.write(payload);
      secretPayloadCache = payload;
      return envelope;
    }
    return {
      mode,
      isInitialized: () => store.isInitialized(),
      isUnlocked: () => store.isUnlocked(),
      getStatus: () => migration.getStatus(),
      migrateFromLegacy,
      initializeFromState,
      confirm: () => migration.confirm(),
      unlock,
      lock,
      getSecretPayload: () => secretPayloadCache,
      writeSecretPayload,
      destroy: async () => {
        await store.destroy();
        secretPayloadCache = null;
      }
    };
  }

  // src/infra/dapp-native-bridge.mjs
  function getPlugin(host) {
    if (!host || !host.Capacitor) return null;
    const cap = host.Capacitor;
    const plugin = cap.Plugins && cap.Plugins.NativeDAppBrowser;
    return plugin && typeof plugin === "object" ? plugin : null;
  }
  function resolvePlugin(host, explicit) {
    if (explicit) return explicit;
    const hosts = [host, typeof globalThis !== "undefined" ? globalThis : null, typeof window !== "undefined" ? window : null];
    for (const candidate of hosts) {
      const plugin = getPlugin(candidate);
      if (plugin) return plugin;
    }
    return null;
  }
  function createNativeDappBridge({ host = typeof globalThis !== "undefined" ? globalThis : null, plugin = null } = {}) {
    const resolve = () => resolvePlugin(host, plugin);
    return {
      available() {
        return Boolean(resolve());
      },
      plugin() {
        return resolve();
      },
      async setOverlayVisible(visible) {
        const p = resolve();
        if (!p || typeof p.setOverlayVisible !== "function") return false;
        try {
          await p.setOverlayVisible({ visible: Boolean(visible) });
          return true;
        } catch (_) {
          return false;
        }
      },
      async emitProviderEvent(namespace, eventName, payload) {
        const p = resolve();
        if (!p || typeof p.emitProviderEvent !== "function") return false;
        try {
          await p.emitProviderEvent({ namespace: String(namespace), eventName: String(eventName), payload: String(payload) });
          return true;
        } catch (_) {
          return false;
        }
      },
      async sendResponse({ id, result, error } = {}) {
        const p = resolve();
        if (!p || typeof p.sendResponse !== "function") return false;
        const payload = { id: String(id) };
        if (error !== void 0) payload.errorJson = JSON.stringify(error);
        else payload.resultJson = JSON.stringify(result === void 0 ? null : result);
        try {
          await p.sendResponse(payload);
          return true;
        } catch (_) {
          return false;
        }
      },
      async openUrl({ url, injectedScript } = {}) {
        const p = resolve();
        if (!p || typeof p.openUrl !== "function") return false;
        await p.openUrl({ url: String(url), injectedScript: String(injectedScript || "") });
        return true;
      },
      /** 注册原生壳事件；插件缺失或事件名非法时返回 null（调用方按「无监听」处理）。 */
      addListener(eventName, handler) {
        const p = resolve();
        if (!p || typeof p.addListener !== "function" || typeof handler !== "function") return null;
        const name = String(eventName || "").trim();
        if (!name) return null;
        try {
          const handle = p.addListener(name, handler);
          return handle || null;
        } catch (_) {
          return null;
        }
      },
      /** addListener 的别名（语义相同）。 */
      on(eventName, handler) {
        return this.addListener(eventName, handler);
      }
    };
  }

  // src/infra/dapp-storage.mjs
  var DEFAULT_CONNECTED_KEY = "near_ca_dapp_connections_v1";
  var DEFAULT_DISCONNECTED_KEY = "near_ca_dapp_disconnected_v1";
  function safeGetItem(storage, key) {
    try {
      if (!storage || typeof storage.getItem !== "function") return null;
      const raw = storage.getItem(key);
      return raw === void 0 ? null : raw;
    } catch (_) {
      return null;
    }
  }
  function safeSetItem(storage, key, value) {
    try {
      if (!storage || typeof storage.setItem !== "function") return false;
      storage.setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  }
  function parseArray(raw) {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
    } catch (_) {
      return [];
    }
  }
  function createDappOriginStore({
    storage = null,
    connectedKey = DEFAULT_CONNECTED_KEY,
    disconnectedKey = DEFAULT_DISCONNECTED_KEY
  } = {}) {
    return {
      connectedKey,
      disconnectedKey,
      load() {
        return {
          connected: parseArray(safeGetItem(storage, connectedKey)),
          disconnected: parseArray(safeGetItem(storage, disconnectedKey))
        };
      },
      save({ connected = [], disconnected = [] } = {}) {
        const okConnected = safeSetItem(storage, connectedKey, JSON.stringify((Array.isArray(connected) ? connected : []).map((x) => String(x))));
        const okDisconnected = safeSetItem(storage, disconnectedKey, JSON.stringify((Array.isArray(disconnected) ? disconnected : []).map((x) => String(x))));
        return okConnected && okDisconnected;
      }
    };
  }
  function resolveDappStorage(host, lastRef) {
    const candidate = host && host.localStorage ? host.localStorage : null;
    if (!candidate) return { storage: null, changed: false };
    return { storage: candidate, changed: candidate !== lastRef };
  }

  // src/infra/dapp-account-discovery.mjs
  var FASTNEAR_PUBLIC_KEY_URL = "https://api.fastnear.com/v1/public_key";
  var DEFAULT_TIMEOUT_MS = 3500;
  var DEFAULT_COOLDOWN_MS = 15e3;
  function buildFastNearPublicKeyUrl(publicKey) {
    const pk = String(publicKey || "").trim();
    if (!pk) return "";
    return `${FASTNEAR_PUBLIC_KEY_URL}/${encodeURIComponent(pk)}/all`;
  }
  async function fetchJsonWithTimeout(fetchImpl, url, timeoutMs = DEFAULT_TIMEOUT_MS) {
    if (typeof fetchImpl !== "function" || !url) return null;
    const hasAbort = typeof AbortController !== "undefined";
    const controller = hasAbort ? new AbortController() : null;
    let timer = null;
    try {
      timer = setTimeout(() => {
        try {
          if (controller) controller.abort();
        } catch (_) {
        }
      }, Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
      const res = await fetchImpl(url, controller ? { signal: controller.signal } : {});
      if (!res || !res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  function withTimeout(promise, timeoutMs) {
    const ms = Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
    let timer = null;
    return Promise.race([
      Promise.resolve(promise),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`DApp account discovery timeout after ${ms}ms`)), ms);
        if (timer && typeof timer.unref === "function") timer.unref();
      })
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }
  function createDappAccountDiscovery({
    fetchImpl = typeof fetch === "function" ? fetch : null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    cooldownMs = DEFAULT_COOLDOWN_MS,
    now = () => Date.now()
  } = {}) {
    const emptyAt = /* @__PURE__ */ new Map();
    return {
      isCoolingDown(walletId2) {
        const key = String(walletId2 || "");
        if (!key) return false;
        const last = emptyAt.get(key) || 0;
        return last > 0 && now() - last < cooldownMs;
      },
      markEmpty(walletId2) {
        const key = String(walletId2 || "");
        if (key) emptyAt.set(key, now());
      },
      clear(walletId2) {
        emptyAt.delete(String(walletId2 || ""));
      },
      /** fastnear 公共索引：返回原始 account_ids（未过滤）。 */
      async fetchFastNearAccountIds(publicKey) {
        const url = buildFastNearPublicKeyUrl(publicKey);
        const body = await fetchJsonWithTimeout(fetchImpl, url, timeoutMs);
        return body && Array.isArray(body.account_ids) ? body.account_ids.map((x) => String(x)) : [];
      },
      /**
       * 多来源并行发现：sources 是「返回账户名数组」的函数列表（如 chains 的公钥查询）。
       * 任一来源失败只是少一路结果，不会中断其它来源。
       */
      async discover({ sources = [] } = {}) {
        const tasks = (Array.isArray(sources) ? sources : []).filter((fn) => typeof fn === "function").map((fn) => withTimeout(fn(), timeoutMs));
        const settled = await Promise.allSettled(tasks);
        const lists = [];
        for (const item of settled) {
          if (item.status === "fulfilled" && Array.isArray(item.value)) lists.push(item.value);
        }
        return lists;
      }
    };
  }

  // src/infra/hyperliquid/perp-ws-feed.mjs
  var PERP_HL_WS_URL = "wss://api.hyperliquid.xyz/ws";
  var PERP_WS_PING_INTERVAL_MS = 25e3;
  var PERP_WS_RECONNECT_BASE_MS = 1500;
  var PERP_WS_RECONNECT_MAX_MS = 15e3;
  var PERP_WS_RECONNECT_MAX_EXP = 3;
  var PERP_WS_OPEN = 1;
  var DEFAULT_TIMERS = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => clearInterval(handle)
  };
  function computePerpReconnectDelay(attempt, {
    baseMs = PERP_WS_RECONNECT_BASE_MS,
    maxMs = PERP_WS_RECONNECT_MAX_MS,
    maxExp = PERP_WS_RECONNECT_MAX_EXP
  } = {}) {
    const n = Math.max(0, Math.floor(Number(attempt) || 0));
    return Math.min(maxMs, baseMs * Math.pow(2, Math.min(maxExp, n)));
  }
  function buildPerpSubscriptionMessages({ coin = "", interval = "15m", user = "" } = {}) {
    if (!coin) return [];
    const messages = [
      { method: "subscribe", subscription: { type: "l2Book", coin } },
      { method: "subscribe", subscription: { type: "allMids" } },
      { method: "subscribe", subscription: { type: "trades", coin } },
      { method: "subscribe", subscription: { type: "candle", coin, interval } }
    ];
    if (user) messages.push({ method: "subscribe", subscription: { type: "webData2", user } });
    return messages;
  }
  function buildPerpCandleResubscribeMessages({ coin = "", fromInterval = "", toInterval = "" } = {}) {
    if (!coin || !toInterval || fromInterval === toInterval) return [];
    const messages = [];
    if (fromInterval) messages.push({ method: "unsubscribe", subscription: { type: "candle", coin, interval: fromInterval } });
    messages.push({ method: "subscribe", subscription: { type: "candle", coin, interval: toInterval } });
    return messages;
  }
  function createPerpWsFeed(options = {}) {
    const {
      WebSocketImpl = typeof WebSocket === "function" ? WebSocket : null,
      url = PERP_HL_WS_URL,
      parseMessage = null,
      onMessage = null,
      onOpen = null,
      onClose = null,
      isActive = null,
      shouldPing = null,
      timers = DEFAULT_TIMERS,
      pingIntervalMs = PERP_WS_PING_INTERVAL_MS,
      reconnect = {}
    } = options;
    let ws = null;
    let coin = "";
    let interval = "";
    let user = "";
    let attempt = 0;
    let pingTimer = null;
    let reconnectTimer = null;
    let stopped = true;
    function clearPing() {
      if (pingTimer) {
        timers.clearInterval(pingTimer);
        pingTimer = null;
      }
    }
    function clearReconnect() {
      if (reconnectTimer) {
        timers.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }
    function sendRaw(payload) {
      if (!ws || ws.readyState !== PERP_WS_OPEN) return false;
      try {
        ws.send(JSON.stringify(payload));
        return true;
      } catch (_) {
        return false;
      }
    }
    function detach(socket) {
      if (!socket) return;
      try {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
      } catch (_) {
      }
      try {
        socket.close();
      } catch (_) {
      }
    }
    function scheduleReconnect() {
      if (stopped) return;
      if (typeof isActive === "function" && !isActive()) return;
      const delay = computePerpReconnectDelay(attempt++, reconnect);
      clearReconnect();
      reconnectTimer = timers.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
      return delay;
    }
    function connect() {
      if (stopped) return false;
      if (typeof WebSocketImpl !== "function") return false;
      if (typeof isActive === "function" && !isActive()) return false;
      const socket = new WebSocketImpl(url);
      ws = socket;
      try {
        socket.onopen = () => {
          if (ws !== socket) return;
          attempt = 0;
          const messages = buildPerpSubscriptionMessages({ coin, interval, user });
          for (const message of messages) sendRaw(message);
          clearPing();
          pingTimer = timers.setInterval(() => {
            if (ws !== socket || ws.readyState !== PERP_WS_OPEN) return;
            if (typeof shouldPing === "function" && !shouldPing()) return;
            sendRaw({ method: "ping" });
          }, pingIntervalMs);
          if (typeof onOpen === "function") onOpen();
        };
        socket.onmessage = (evt) => {
          if (ws !== socket) return;
          if (typeof onMessage !== "function") return;
          const raw = evt ? evt.data : null;
          let parsed = raw;
          if (typeof parseMessage === "function") {
            try {
              parsed = parseMessage(raw);
            } catch (_) {
              return;
            }
          }
          onMessage(parsed, raw);
        };
        socket.onerror = () => {
        };
        socket.onclose = () => {
          clearPing();
          if (ws !== socket) return;
          ws = null;
          if (typeof onClose === "function") onClose();
          scheduleReconnect();
        };
      } catch (_) {
        ws = null;
        return false;
      }
      return true;
    }
    function start(next = {}) {
      stop();
      stopped = false;
      coin = String(next.coin || "");
      interval = String(next.interval || "15m");
      user = String(next.user || "");
      attempt = 0;
      return connect();
    }
    function stop() {
      stopped = true;
      clearPing();
      clearReconnect();
      const prev = ws;
      ws = null;
      detach(prev);
      coin = "";
      interval = "";
      user = "";
      attempt = 0;
    }
    function resubscribeCandles({ coin: nextCoin = "", interval: nextInterval = "" } = {}) {
      const targetCoin = String(nextCoin || coin || "");
      const targetInterval = String(nextInterval || interval || "15m");
      if (!ws || ws.readyState !== PERP_WS_OPEN || !targetCoin) return false;
      const messages = buildPerpCandleResubscribeMessages({ coin: targetCoin, fromInterval: interval, toInterval: targetInterval });
      if (messages.length === 0) return false;
      interval = targetInterval;
      for (const message of messages) sendRaw(message);
      return true;
    }
    return {
      start,
      stop,
      resubscribeCandles,
      sendRaw,
      isOpen: () => Boolean(ws && ws.readyState === PERP_WS_OPEN),
      getSession: () => ({ coin, interval, user, attempt, open: Boolean(ws && ws.readyState === PERP_WS_OPEN) })
    };
  }
  var PERP_FUNDING_TICK_MS = 1e3;
  var PERP_ORDERBOOK_FALLBACK_MS = 1500;
  var PERP_POLL_MS = 4500;
  var PERP_FALLBACK_FRESH_MS = 3e3;
  function createPerpLiveSession(options = {}) {
    const {
      createFeed = null,
      feedOptions = {},
      session = {},
      timers = DEFAULT_TIMERS,
      isActive = null,
      now = () => Date.now(),
      onFundingTick = null,
      onPoll = null,
      fetchOrderbook = null,
      applyOrderbook = null,
      getLastL2BookAt = null,
      markL2BookAt = null,
      fundingIntervalMs = PERP_FUNDING_TICK_MS,
      fallbackIntervalMs = PERP_ORDERBOOK_FALLBACK_MS,
      pollIntervalMs = PERP_POLL_MS,
      fallbackFreshMs = PERP_FALLBACK_FRESH_MS
    } = options;
    let feed = null;
    let fundingTimer = null;
    let fallbackTimer = null;
    let pollTimer = null;
    let fallbackInFlight = false;
    const active = () => typeof isActive === "function" ? Boolean(isActive()) : true;
    function clearTimers() {
      if (fundingTimer) {
        timers.clearInterval(fundingTimer);
        fundingTimer = null;
      }
      if (fallbackTimer) {
        timers.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
      if (pollTimer) {
        timers.clearInterval(pollTimer);
        pollTimer = null;
      }
      fallbackInFlight = false;
    }
    function stop() {
      clearTimers();
      const prev = feed;
      feed = null;
      if (prev) prev.stop();
    }
    function start() {
      stop();
      if (!active()) return false;
      feed = typeof createFeed === "function" ? createFeed(feedOptions) : null;
      if (!feed) return false;
      feed.start(session);
      if (typeof onFundingTick === "function") onFundingTick();
      fundingTimer = timers.setInterval(() => {
        if (!active() || typeof onFundingTick !== "function") return;
        onFundingTick();
      }, fundingIntervalMs);
      fallbackTimer = timers.setInterval(async () => {
        if (!active() || typeof fetchOrderbook !== "function") return;
        const wsOpen = Boolean(feed && feed.isOpen());
        const lastAt = typeof getLastL2BookAt === "function" ? Number(getLastL2BookAt()) || 0 : 0;
        const fresh = lastAt > 0 && now() - lastAt < fallbackFreshMs;
        if (wsOpen && fresh) return;
        if (fallbackInFlight) return;
        fallbackInFlight = true;
        try {
          const orderbook = await fetchOrderbook().catch(() => null);
          if (!orderbook) return;
          if (typeof applyOrderbook === "function") applyOrderbook(orderbook);
          if (typeof markL2BookAt === "function") markL2BookAt(now());
        } finally {
          fallbackInFlight = false;
        }
      }, fallbackIntervalMs);
      pollTimer = timers.setInterval(() => {
        if (!active()) return;
        if (typeof onFundingTick === "function") onFundingTick();
        if (feed && feed.isOpen()) return;
        if (typeof onPoll === "function") onPoll();
      }, pollIntervalMs);
      return true;
    }
    return {
      start,
      stop,
      getFeed: () => feed,
      isFeedOpen: () => Boolean(feed && feed.isOpen())
    };
  }

  // src/infra/walletconnect/timeout.mjs
  function wcWithTimeout(promise, ms, message = "WalletConnect operation timed out") {
    let timer = null;
    return Promise.race([
      Promise.resolve(promise).finally(() => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(String(message))), ms);
        if (timer && typeof timer.unref === "function") timer.unref();
      })
    ]);
  }

  // src/infra/walletconnect/metadata.mjs
  var NEXUS_WC_ICONS = Object.freeze([
    "https://raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-192.png",
    "https://raw.githubusercontent.com/zhic49280-oss/near-ca-wallet/main/assets/nexus-logo-512.png"
  ]);
  function resolveWcMetadata(locationLike = typeof location !== "undefined" ? location : null) {
    let originUrl = "";
    try {
      const origin = locationLike && locationLike.origin ? String(locationLike.origin) : "";
      if (/^https:\/\/[^/]+$/i.test(origin)) {
        const u = new URL(origin);
        if (u.hostname && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") originUrl = u.origin;
      }
    } catch (_) {
    }
    return {
      name: "Nexus Wallet",
      description: "Self-Custody Chain Abstraction Wallet",
      url: originUrl || "https://near.org",
      icons: [...NEXUS_WC_ICONS]
    };
  }

  // src/infra/walletconnect/sdk-loader.mjs
  function readWcSdk(globalObj = typeof globalThis !== "undefined" ? globalThis : null) {
    if (!globalObj) return null;
    const sdk = globalObj.PearlWalletConnect || null;
    return sdk && sdk.Core && sdk.Web3Wallet ? sdk : null;
  }
  async function loadWcSdk({
    scriptUrl,
    timeoutMs = 12e3,
    loadScript = null,
    globalObj = typeof globalThis !== "undefined" ? globalThis : null,
    onLoading = null
  } = {}) {
    const existing = readWcSdk(globalObj);
    if (existing) return existing;
    if (typeof document === "undefined" || typeof loadScript !== "function" || !scriptUrl) return null;
    if (typeof onLoading === "function") onLoading();
    await loadScript(scriptUrl, timeoutMs).catch(() => false);
    return readWcSdk(globalObj);
  }
  async function loadWcQrModule({
    scriptUrl = "src/jsqr-lazy.js?v=7.19",
    loadScript = null,
    globalObj = typeof globalThis !== "undefined" ? globalThis : null
  } = {}) {
    const read = () => globalObj && globalObj.jsQR || null;
    const existing = read();
    if (existing) return existing;
    if (typeof document === "undefined" || typeof loadScript !== "function") return null;
    await loadScript(scriptUrl).catch(() => false);
    return read();
  }

  // src/infra/walletconnect/session-wallets.mjs
  function createWcSessionWalletStore({
    storageKey,
    storage = null,
    normalize = (raw) => raw && typeof raw === "object" ? raw : {},
    prune = null
  } = {}) {
    const map = {};
    const resolveStorage = () => storage || (typeof localStorage !== "undefined" ? localStorage : null);
    function readRaw() {
      const s = resolveStorage();
      try {
        return s && typeof s.getItem === "function" ? s.getItem(storageKey) || "" : "";
      } catch (_) {
        return "";
      }
    }
    function readPersisted() {
      const raw = readRaw();
      if (!raw) return {};
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return normalize(parsed) || {};
      } catch (_) {
      }
      return {};
    }
    let lastStorage = resolveStorage();
    let lastRaw = readRaw();
    Object.assign(map, readPersisted());
    function sync() {
      const s = resolveStorage();
      if (!s || typeof s.getItem !== "function") return map;
      const raw = readRaw();
      if (s !== lastStorage || raw !== lastRaw) {
        lastStorage = s;
        lastRaw = raw;
        for (const key of Object.keys(map)) delete map[key];
        Object.assign(map, readPersisted());
      }
      return map;
    }
    function save() {
      const s = resolveStorage();
      try {
        if (s && typeof s.setItem === "function") {
          const serialized = JSON.stringify(map);
          s.setItem(storageKey, serialized);
          lastStorage = s;
          lastRaw = serialized;
        }
      } catch (_) {
      }
    }
    function set(topic, walletId2) {
      if (!topic || !walletId2) return false;
      map[String(topic)] = String(walletId2);
      return true;
    }
    function remove(topic) {
      if (!topic || !Object.prototype.hasOwnProperty.call(map, String(topic))) return false;
      delete map[String(topic)];
      return true;
    }
    function pruneToLive(liveTopics) {
      if (typeof prune !== "function") return { removedTopics: [] };
      const result = prune(map, liveTopics instanceof Set ? liveTopics : new Set(liveTopics || [])) || {};
      const removedTopics = Array.isArray(result.removedTopics) ? result.removedTopics : [];
      for (const topic of removedTopics) delete map[topic];
      if (removedTopics.length > 0) save();
      return { removedTopics };
    }
    return { map, sync, save, set, remove, pruneToLive };
  }

  // src/infra/walletconnect/client-lifecycle.mjs
  function createWcClientLifecycle({
    timeoutMs = 12e3,
    relayerTimeoutMs = 6e3,
    proposalWaitMs = 18e3,
    sdk = {},
    getState = () => null,
    domain = null,
    sessionWallets = null,
    loadSdk = null,
    resolveMetadata = () => ({}),
    messages = {},
    lang = () => "zh",
    ui = {}
  } = {}) {
    let initPromise = null;
    let initProjectId = "";
    let proposalTimer = null;
    const pairOf = (key) => Array.isArray(messages[key]) ? { zh: String(messages[key][0] || ""), en: String(messages[key][1] || "") } : { zh: "--", en: "--" };
    const text = (key) => lang() === "en" ? pairOf(key).en : pairOf(key).zh;
    const call = (name, ...args) => {
      if (typeof ui[name] === "function") return ui[name](...args);
      return void 0;
    };
    const status = (key, ok = false) => {
      call("status", pairOf(key), Boolean(ok));
    };
    const toast = (key) => {
      call("toast", pairOf(key));
    };
    const store = () => typeof sessionWallets === "function" ? sessionWallets() : sessionWallets;
    function requireDomain() {
      if (!domain || typeof domain.createRequestQueue !== "function") {
        const err = new Error("WalletConnect domain bridge unavailable");
        err.code = "WC_DOMAIN_UNAVAILABLE";
        throw err;
      }
      return domain;
    }
    async function teardown(client) {
      if (!client) return;
      try {
        const listeners = client._nexusListeners;
        if (listeners) {
          const offFn = typeof client.off === "function" ? client.off.bind(client) : typeof client.removeListener === "function" ? client.removeListener.bind(client) : null;
          if (offFn) {
            if (listeners.proposal) offFn("session_proposal", listeners.proposal);
            if (listeners.request) offFn("session_request", listeners.request);
            if (listeners.delete) offFn("session_delete", listeners.delete);
          }
          const relayer = client.core && client.core.relayer;
          if (relayer && typeof relayer.off === "function") {
            if (listeners.relayerDisconnect) relayer.off("relayer_disconnect", listeners.relayerDisconnect);
            if (listeners.relayerConnect) relayer.off("relayer_connect", listeners.relayerConnect);
          }
        }
        if (client.core && client.core.relayer && typeof client.core.relayer.transportClose === "function") {
          await client.core.relayer.transportClose().catch(() => {
          });
        }
      } catch (_) {
      }
    }
    async function ensureRelayerConnected(client, ms = relayerTimeoutMs) {
      const relayer = client && client.core && client.core.relayer;
      if (!relayer) return true;
      const isConnected = relayer.connected !== false && (!relayer.provider || !relayer.provider.connection || relayer.provider.connection.connected !== false);
      if (isConnected) return true;
      const openFn = typeof relayer.restartTransport === "function" ? relayer.restartTransport.bind(relayer) : typeof relayer.transportOpen === "function" ? relayer.transportOpen.bind(relayer) : null;
      if (!openFn) return true;
      await wcWithTimeout(openFn(), ms, text("relayerTimeout"));
      return true;
    }
    function clearProposalTimer() {
      if (proposalTimer) {
        clearTimeout(proposalTimer);
        proposalTimer = null;
      }
    }
    function startProposalTimer() {
      clearProposalTimer();
      proposalTimer = setTimeout(() => {
        proposalTimer = null;
        const st = getState();
        if (st && st.wc && !st.wc.pendingProposal && call("isSheetOpen")) {
          call("pairHint", pairOf("proposalNoResponse"), "error");
          toast("proposalNoResponse");
        }
      }, proposalWaitMs);
      if (proposalTimer && typeof proposalTimer.unref === "function") proposalTimer.unref();
    }
    function attach(client, st, projectId) {
      const queue = requireDomain().createRequestQueue();
      const onProposal = (proposal) => {
        clearProposalTimer();
        call("pairHint", { zh: "", en: "" }, "");
        st.wc.pendingProposal = proposal;
        call("renderCards");
        call("openSheet");
      };
      const onRequest = (event) => {
        queue.push(event);
        st.wc.pendingRequest = queue.pending;
        call("renderCards");
        call("openSheet");
      };
      const drainTopicRequests = (topic) => {
        if (!topic) return;
        queue.drainTopic(topic);
        st.wc.pendingRequest = queue.pending;
        call("renderCards");
      };
      const onDelete = (ev) => {
        if (ev && ev.topic) {
          drainTopicRequests(ev.topic);
          const sessionStore2 = store();
          if (sessionStore2) {
            sessionStore2.sync();
            if (sessionStore2.remove(ev.topic)) sessionStore2.save();
          }
        }
        call("renderSessions");
        call("renderHeaderAndHero");
      };
      client.on("session_proposal", onProposal);
      client.on("session_request", onRequest);
      client._nexusShiftNextRequest = () => {
        queue.shift();
        st.wc.pendingRequest = queue.pending;
        call("renderCards");
      };
      client._nexusDrainTopicRequests = drainTopicRequests;
      client._nexusClearAllPendingRequests = () => {
        queue.clear();
        st.wc.pendingRequest = null;
        st.wc.pendingProposal = null;
        call("renderCards");
      };
      client._nexusListeners = {
        proposal: onProposal,
        request: onRequest,
        delete: onDelete
      };
      if (client.core && client.core.relayer && typeof client.core.relayer.on === "function") {
        const onRelayerDisconnect = () => status("disconnected");
        const onRelayerConnect = () => status("ready", true);
        client.core.relayer.on("relayer_disconnect", onRelayerDisconnect);
        client.core.relayer.on("relayer_connect", onRelayerConnect);
        client._nexusListeners.relayerDisconnect = onRelayerDisconnect;
        client._nexusListeners.relayerConnect = onRelayerConnect;
      }
      client.on("session_delete", onDelete);
      st.wc.client = client;
      st.wc.initProjectId = projectId;
      const sessionStore = store();
      if (sessionStore) {
        sessionStore.sync();
        const liveTopics = new Set(Object.keys((typeof client.getActiveSessions === "function" ? client.getActiveSessions() : null) || {}));
        sessionStore.pruneToLive(liveTopics);
      }
      status("ready", true);
      call("renderSessions");
      call("renderHeaderAndHero");
      return client;
    }
    async function ensure(projectIdRaw) {
      const st = getState();
      if (!st || !st.wc) return null;
      const projectId = String(projectIdRaw || "").trim();
      if (!projectId) {
        status("noProjectId");
        return null;
      }
      requireDomain();
      if (st.wc.client && st.wc.initProjectId === projectId) {
        try {
          await ensureRelayerConnected(st.wc.client, relayerTimeoutMs);
          status("ready", true);
          return st.wc.client;
        } catch (_) {
          const deadClient = st.wc.client;
          st.wc.client = null;
          st.wc.initProjectId = "";
          await teardown(deadClient);
        }
      }
      if (st.wc.client && st.wc.initProjectId !== projectId) {
        const prevClient = st.wc.client;
        st.wc.client = null;
        st.wc.initProjectId = "";
        st.wc.pendingProposal = null;
        st.wc.pendingRequest = null;
        await teardown(prevClient);
      }
      if (initPromise && initProjectId === projectId) return initPromise;
      const initTask = (async () => {
        const sdkLib = typeof loadSdk === "function" ? await loadSdk() : await loadWcSdk({
          scriptUrl: sdk.url,
          timeoutMs,
          loadScript: sdk.loadScript,
          globalObj: sdk.host || void 0,
          onLoading: () => status("loading")
        });
        if (!sdkLib || !sdkLib.Core || !sdkLib.Web3Wallet) throw new Error(text("sdkMissing"));
        status("connecting");
        const core = new sdkLib.Core({ projectId });
        let client;
        try {
          client = await wcWithTimeout(
            sdkLib.Web3Wallet.init({ core, metadata: resolveMetadata() }),
            timeoutMs,
            text("initTimeout")
          );
        } catch (err) {
          await teardown({ core });
          status("initTimeoutStatus");
          throw err;
        }
        return attach(client, st, projectId);
      })();
      initProjectId = projectId;
      initPromise = initTask.finally(() => {
        if (initPromise === initTask || initProjectId === projectId) {
          initPromise = null;
          initProjectId = "";
        }
      });
      return initPromise;
    }
    async function reconnectIfNeeded() {
      const st = getState();
      if (!st || !st.wc || !st.wc.client) return false;
      try {
        await ensureRelayerConnected(st.wc.client, relayerTimeoutMs);
        status("ready", true);
        return true;
      } catch (_) {
        const dead = st.wc.client;
        st.wc.client = null;
        st.wc.initProjectId = "";
        await teardown(dead);
        status("reconnecting");
        try {
          await ensure(st.wc.projectId);
          return true;
        } catch (_2) {
          status("disconnected");
          return false;
        }
      }
    }
    return { ensure, ensureRelayerConnected, reconnectIfNeeded, teardown, clearProposalTimer, startProposalTimer };
  }

  // src/infra/walletconnect/module-bridge.mjs
  function createWcModuleBridge({
    host = null,
    requireModule = null,
    errorText = (code) => `${code}`,
    log = typeof console !== "undefined" && console.warn ? console.warn.bind(console) : null
  } = {}) {
    let domain = null;
    let chains = null;
    let warned = false;
    const globalHost = () => host || (typeof globalThis !== "undefined" ? globalThis : null);
    function loadModules() {
      const g = globalHost();
      const bridge = g && g.NearCAExecution ? g.NearCAExecution : null;
      const bridgedDomain = bridge && bridge.wcDomain || null;
      const bridgedChains = bridge && bridge.wcChains || null;
      if (bridgedDomain && bridgedChains) return { domain: bridgedDomain, chains: bridgedChains };
      const req = typeof requireModule === "function" ? requireModule : null;
      const mergedDomain = {};
      if (req) {
        ["wc-pairing", "wc-session", "wc-request", "wc-request-flow"].forEach((name) => {
          const mod = req(`./domain/wallet/${name}.mjs`);
          if (mod) Object.assign(mergedDomain, mod);
        });
      }
      const evm = req ? req("./chains/evm/wc-signer.mjs") : null;
      const solana = req ? req("./chains/solana/wc-signer.mjs") : null;
      const near = req ? req("./chains/near/wc-signer.mjs") : null;
      return {
        domain: bridgedDomain || (Object.keys(mergedDomain).length > 0 ? mergedDomain : null),
        chains: bridgedChains || (evm || solana || near ? { evm, solana, near } : null)
      };
    }
    function bridgeError(code) {
      if (!warned) {
        warned = true;
        if (typeof log === "function") log(`[legacy] WalletConnect Domain/Chains bridge unavailable (${code})`);
      }
      const err = new Error(errorText(code));
      err.code = code;
      return err;
    }
    function requireDomain(feature) {
      if (!domain) domain = loadModules().domain;
      if (domain) return domain;
      const err = bridgeError("WC_DOMAIN_UNAVAILABLE");
      err.feature = feature;
      throw err;
    }
    function requireChains(feature) {
      if (!chains) chains = loadModules().chains;
      if (chains && chains.evm && chains.solana && chains.near) return chains;
      const err = bridgeError("WC_CHAINS_UNAVAILABLE");
      err.feature = feature;
      throw err;
    }
    function reset() {
      domain = null;
      chains = null;
      warned = false;
    }
    return { requireDomain, requireChains, reset };
  }

  // src/infra/hyperliquid/perp-refresh.mjs
  var PERP_MARKET_TTL_MS = 3e4;
  function createPerpRefreshRunner({ now = () => Date.now(), marketTtlMs = PERP_MARKET_TTL_MS } = {}) {
    const clock = typeof now === "function" ? now : () => Date.now();
    const ttl = Number(marketTtlMs) > 0 ? Number(marketTtlMs) : PERP_MARKET_TTL_MS;
    let inFlight = null;
    let inFlightWalletId = null;
    let seq = 0;
    function isStale(token) {
      return !token || token.seq !== seq;
    }
    function run(ctx = {}) {
      const walletId2 = ctx.walletId || null;
      const address = ctx.address || null;
      const hasResolver = typeof ctx.resolveAddress === "function";
      const force = Boolean(ctx.force);
      const differentWallet = Boolean(walletId2 && inFlightWalletId && inFlightWalletId !== walletId2);
      if (!force && inFlight && !differentWallet) return inFlight;
      const token = { seq: ++seq };
      if (!walletId2) return Promise.resolve({ status: "no_ports", markets: null, account: null, address: null, fetched: false });
      const startedAt = clock();
      const hasMarkets = Boolean(ctx.hasMarkets);
      const lastSync = Number(ctx.lastMarketSyncTs) || 0;
      const needMarkets = force || !hasMarkets || startedAt - lastSync > ttl;
      const wantAccount = Boolean(address || hasResolver);
      if (!needMarkets && !wantAccount) {
        return Promise.resolve({ status: "no_ports", markets: null, account: null, address: null, fetched: false });
      }
      const job = (async () => {
        const marketsPromise = needMarkets && typeof ctx.fetchMarkets === "function" ? ctx.fetchMarkets().catch(() => null) : Promise.resolve(null);
        let resolvedAddr = address;
        if (hasResolver) {
          resolvedAddr = await ctx.resolveAddress().catch(() => address);
        }
        const accountPromise = resolvedAddr && typeof ctx.fetchAccount === "function" ? ctx.fetchAccount(resolvedAddr).catch(() => null) : Promise.resolve(null);
        const [markets, account] = await Promise.all([marketsPromise, accountPromise]);
        if (isStale(token)) return { status: "stale", markets: null, account: null, address: resolvedAddr || null, fetched: false };
        return {
          status: "ok",
          markets: Array.isArray(markets) && markets.length > 0 ? markets : null,
          account: account || null,
          address: resolvedAddr || null,
          fetched: Boolean(markets || account),
          fetchedMarkets: Boolean(needMarkets && markets)
        };
      })();
      if (!force) {
        inFlightWalletId = walletId2;
        let wrapped = null;
        wrapped = job.finally(() => {
          if (inFlight === wrapped) {
            inFlight = null;
            inFlightWalletId = null;
          }
        });
        inFlight = wrapped;
        return wrapped;
      }
      return job;
    }
    function reset() {
      seq += 1;
      inFlight = null;
      inFlightWalletId = null;
    }
    return { run, reset, isStale, get inFlight() {
      return inFlight;
    }, get seq() {
      return seq;
    } };
  }

  // src/infra/crypto/env.mjs
  function nodeRequire(spec) {
    if (typeof __require !== "function") return null;
    try {
      return __require(spec);
    } catch (_) {
      return null;
    }
  }
  var nodeCrypto = nodeRequire("crypto");
  function nodeDirname() {
    return typeof __dirname === "string" ? __dirname : null;
  }

  // src/infra/crypto/bytes.mjs
  function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== "undefined") {
      if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      }
      if (input instanceof ArrayBuffer) {
        return new Uint8Array(input);
      }
    }
    if (Array.isArray(input)) return Uint8Array.from(input);
    if (typeof input === "string") return new TextEncoder().encode(input);
    throw new TypeError("Expected Uint8Array, ArrayBuffer, byte array, or string");
  }
  function concatUint8Arrays(arrs) {
    const normalized = arrs.map((a) => toUint8Array(a));
    const total = normalized.reduce((sum, a) => sum + a.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of normalized) {
      out.set(a, offset);
      offset += a.length;
    }
    return out;
  }
  function bytesToHex(bytes) {
    const arr = toUint8Array(bytes);
    let hex = "";
    for (let i = 0; i < arr.length; i++) {
      hex += arr[i].toString(16).padStart(2, "0");
    }
    return hex;
  }
  function hexToBytes(hexStr) {
    const clean = String(hexStr || "").trim().replace(/^0x/i, "");
    if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
      throw new Error("Invalid hex string");
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }
  function bytesToBase64(bytes) {
    const arr = toUint8Array(bytes);
    if (typeof btoa === "function") {
      let bin = "";
      for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
      return btoa(bin);
    }
    if (typeof Buffer !== "undefined") {
      return Buffer.from(arr).toString("base64");
    }
    throw new Error("Base64 encoding unavailable");
  }
  function base64ToBytes(b64) {
    if (typeof atob === "function") {
      const bin = atob(String(b64 || ""));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(String(b64 || ""), "base64"));
    }
    throw new Error("Base64 decoding unavailable");
  }
  function getRandomBytes(length) {
    const buf = new Uint8Array(length);
    const cryptoObj = typeof window !== "undefined" && window.crypto ? window.crypto : typeof globalThis !== "undefined" && globalThis.crypto ? globalThis.crypto : null;
    if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
      cryptoObj.getRandomValues(buf);
      return buf;
    }
    if (nodeCrypto && typeof nodeCrypto.randomBytes === "function") {
      return new Uint8Array(nodeCrypto.randomBytes(length));
    }
    throw new Error("Cryptographically secure random generator unavailable");
  }
  function encodeBorshString(str) {
    const b = new TextEncoder().encode(String(str));
    const out = new Uint8Array(4 + b.length);
    new DataView(out.buffer).setUint32(0, b.length, true);
    out.set(b, 4);
    return out;
  }
  function encodeU32LE(n) {
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, Number(n) >>> 0, true);
    return out;
  }
  function encodeU64LE(n) {
    const out = new Uint8Array(8);
    let v = BigInt(n);
    if (v < 0n || v >= 1n << 64n) throw new RangeError("u64 out of range");
    for (let i = 0; i < 8; i++) {
      out[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return out;
  }
  function encodeU128LE(n) {
    const out = new Uint8Array(16);
    let v = BigInt(n);
    if (v < 0n || v >= 1n << 128n) throw new RangeError("u128 out of range");
    for (let i = 0; i < 16; i++) {
      out[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return out;
  }

  // src/infra/crypto/hash.mjs
  var SHA256_K = [
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ];
  function sha256Bytes(data) {
    const bytes = toUint8Array(data);
    if (nodeCrypto && nodeCrypto.createHash) {
      return new Uint8Array(nodeCrypto.createHash("sha256").update(bytes).digest());
    }
    const rotr = (x, n) => x >>> n | x << 32 - n;
    const bitLen = bytes.length * 8;
    const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(totalLen);
    padded.set(bytes);
    padded[bytes.length] = 128;
    const view = new DataView(padded.buffer);
    view.setUint32(totalLen - 4, bitLen >>> 0, false);
    view.setUint32(totalLen - 8, Math.floor(bitLen / 4294967296), false);
    let H = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
    const W = new Uint32Array(64);
    for (let i = 0; i < totalLen; i += 64) {
      for (let j = 0; j < 16; j++) W[j] = view.getUint32(i + j * 4, false);
      for (let j = 16; j < 64; j++) {
        const s0 = rotr(W[j - 15], 7) ^ rotr(W[j - 15], 18) ^ W[j - 15] >>> 3;
        const s1 = rotr(W[j - 2], 17) ^ rotr(W[j - 2], 19) ^ W[j - 2] >>> 10;
        W[j] = W[j - 16] + s0 + W[j - 7] + s1 >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let j = 0; j < 64; j++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = e & f ^ ~e & g;
        const t1 = h + S1 + ch + SHA256_K[j] + W[j] >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = a & b ^ a & c ^ b & c;
        const t2 = S0 + maj >>> 0;
        h = g;
        g = f;
        f = e;
        e = d + t1 >>> 0;
        d = c;
        c = b;
        b = a;
        a = t1 + t2 >>> 0;
      }
      H = [
        H[0] + a >>> 0,
        H[1] + b >>> 0,
        H[2] + c >>> 0,
        H[3] + d >>> 0,
        H[4] + e >>> 0,
        H[5] + f >>> 0,
        H[6] + g >>> 0,
        H[7] + h >>> 0
      ];
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i], false);
    return out;
  }
  async function sha256BytesAsync(data) {
    const buf = toUint8Array(data);
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle) {
      return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", buf));
    }
    return sha256Bytes(buf);
  }
  var SHA512_K_HI = [
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298,
    3391569614,
    3515267271,
    3940187606,
    4118630271,
    116418474,
    174292421,
    289380356,
    460393269,
    685471733,
    852142971,
    1017036298,
    1126000580,
    1288033470,
    1501505948,
    1607167915,
    1816402316
  ];
  var SHA512_K_LO = [
    3609767458,
    602891725,
    3964484399,
    2173295548,
    4081628472,
    3053834265,
    2937671579,
    3664609560,
    2734883394,
    1164996542,
    1323610764,
    3590304994,
    4068182383,
    991336113,
    633803317,
    3479774868,
    2666613458,
    944711139,
    2341262773,
    2007800933,
    1495990901,
    1856431235,
    3175218132,
    2198950837,
    3999719339,
    766784016,
    2566594879,
    3203337956,
    1034457026,
    2466948901,
    3758326383,
    168717936,
    1188179964,
    1546045734,
    1522805485,
    2643833823,
    2343527390,
    1014477480,
    1206759142,
    344077627,
    1290863460,
    3158454273,
    3505952657,
    106217008,
    3606008344,
    1432725776,
    1467031594,
    851169720,
    3100823752,
    1363258195,
    3750685593,
    3785050280,
    3318307427,
    3812723403,
    2003034995,
    3602036899,
    1575990012,
    1125592928,
    2716904306,
    442776044,
    593698344,
    3733110249,
    2999351573,
    3815920427,
    3928383900,
    566280711,
    3454069534,
    4000239992,
    1914138554,
    2731055270,
    3203993006,
    320620315,
    587496836,
    1086792851,
    365543100,
    2618297676,
    3409855158,
    4234509866,
    987167468,
    1246189591
  ];
  function sha512BytesPure(bytes) {
    const len = bytes.length;
    const totalLen = Math.ceil((len + 17) / 128) * 128;
    const padded = new Uint8Array(totalLen);
    padded.set(bytes);
    padded[len] = 128;
    const view = new DataView(padded.buffer);
    const bitLenLo = len * 8 >>> 0;
    const bitLenHi = Math.floor(len * 8 / 4294967296);
    view.setUint32(totalLen - 4, bitLenLo, false);
    view.setUint32(totalLen - 8, bitLenHi, false);
    const Hhi = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
    const Hlo = new Uint32Array([4089235720, 2227873595, 4271175723, 1595750129, 2917565137, 725511199, 4215389547, 327033209]);
    const Whi = new Uint32Array(80);
    const Wlo = new Uint32Array(80);
    for (let off = 0; off < totalLen; off += 128) {
      for (let i = 0; i < 16; i++) {
        Whi[i] = view.getUint32(off + i * 8, false);
        Wlo[i] = view.getUint32(off + i * 8 + 4, false);
      }
      for (let i = 16; i < 80; i++) {
        const x0h = Whi[i - 15], x0l = Wlo[i - 15];
        const s0h = ((x0h >>> 1 | x0l << 31) ^ (x0h >>> 8 | x0l << 24) ^ x0h >>> 7) >>> 0;
        const s0l = ((x0l >>> 1 | x0h << 31) ^ (x0l >>> 8 | x0h << 24) ^ (x0l >>> 7 | x0h << 25)) >>> 0;
        const x1h = Whi[i - 2], x1l = Wlo[i - 2];
        const s1h = ((x1h >>> 19 | x1l << 13) ^ (x1l >>> 29 | x1h << 3) ^ x1h >>> 6) >>> 0;
        const s1l = ((x1l >>> 19 | x1h << 13) ^ (x1h >>> 29 | x1l << 3) ^ (x1l >>> 6 | x1h << 26)) >>> 0;
        const l1 = Wlo[i - 16] + s0l;
        const c1 = l1 > 4294967295 ? 1 : 0;
        const l2 = (l1 >>> 0) + Wlo[i - 7];
        const c2 = l2 > 4294967295 ? 1 : 0;
        const l3 = (l2 >>> 0) + s1l;
        const c3 = l3 > 4294967295 ? 1 : 0;
        Wlo[i] = l3 >>> 0;
        Whi[i] = Whi[i - 16] + s0h + Whi[i - 7] + s1h + c1 + c2 + c3 >>> 0;
      }
      let ah = Hhi[0], al = Hlo[0];
      let bh = Hhi[1], bl = Hlo[1];
      let ch = Hhi[2], cl = Hlo[2];
      let dh = Hhi[3], dl = Hlo[3];
      let eh = Hhi[4], el = Hlo[4];
      let fh = Hhi[5], fl = Hlo[5];
      let gh = Hhi[6], gl = Hlo[6];
      let hh = Hhi[7], hl = Hlo[7];
      for (let i = 0; i < 80; i++) {
        const S1h = ((eh >>> 14 | el << 18) ^ (eh >>> 18 | el << 14) ^ (el >>> 9 | eh << 23)) >>> 0;
        const S1l = ((el >>> 14 | eh << 18) ^ (el >>> 18 | eh << 14) ^ (eh >>> 9 | el << 23)) >>> 0;
        const chh = (eh & fh ^ ~eh & gh) >>> 0;
        const chl = (el & fl ^ ~el & gl) >>> 0;
        let lo = hl + S1l;
        let carry = lo > 4294967295 ? 1 : 0;
        lo = (lo >>> 0) + chl;
        carry += lo > 4294967295 ? 1 : 0;
        lo = (lo >>> 0) + SHA512_K_LO[i];
        carry += lo > 4294967295 ? 1 : 0;
        lo = (lo >>> 0) + Wlo[i];
        carry += lo > 4294967295 ? 1 : 0;
        const t1l = lo >>> 0;
        const t1h = hh + S1h + chh + SHA512_K_HI[i] + Whi[i] + carry >>> 0;
        const S0h = ((ah >>> 28 | al << 4) ^ (al >>> 2 | ah << 30) ^ (al >>> 7 | ah << 25)) >>> 0;
        const S0l = ((al >>> 28 | ah << 4) ^ (ah >>> 2 | al << 30) ^ (ah >>> 7 | al << 25)) >>> 0;
        const majh = (ah & bh ^ ah & ch ^ bh & ch) >>> 0;
        const majl = (al & bl ^ al & cl ^ bl & cl) >>> 0;
        const t2sumL = S0l + majl;
        const t2c = t2sumL > 4294967295 ? 1 : 0;
        const t2l = t2sumL >>> 0;
        const t2h = S0h + majh + t2c >>> 0;
        hh = gh;
        hl = gl;
        gh = fh;
        gl = fl;
        fh = eh;
        fl = el;
        const edl = dl + t1l;
        el = edl >>> 0;
        eh = dh + t1h + (edl > 4294967295 ? 1 : 0) >>> 0;
        dh = ch;
        dl = cl;
        ch = bh;
        cl = bl;
        bh = ah;
        bl = al;
        const nal = t1l + t2l;
        al = nal >>> 0;
        ah = t1h + t2h + (nal > 4294967295 ? 1 : 0) >>> 0;
      }
      const addH = [ah, bh, ch, dh, eh, fh, gh, hh];
      const addL = [al, bl, cl, dl, el, fl, gl, hl];
      for (let i = 0; i < 8; i++) {
        const sl = Hlo[i] + addL[i];
        Hlo[i] = sl >>> 0;
        Hhi[i] = Hhi[i] + addH[i] + (sl > 4294967295 ? 1 : 0) >>> 0;
      }
    }
    const out = new Uint8Array(64);
    const ov = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) {
      ov.setUint32(i * 8, Hhi[i], false);
      ov.setUint32(i * 8 + 4, Hlo[i], false);
    }
    return out;
  }
  function sha512Bytes(data) {
    const bytes = toUint8Array(data);
    if (nodeCrypto && nodeCrypto.createHash) {
      return new Uint8Array(nodeCrypto.createHash("sha512").update(bytes).digest());
    }
    return sha512BytesPure(bytes);
  }
  async function sha512BytesAsync(data) {
    const buf = toUint8Array(data);
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle) {
      const hash = await globalThis.crypto.subtle.digest("SHA-512", buf);
      return new Uint8Array(hash);
    }
    return sha512Bytes(buf);
  }
  var KECCAK_RC = [
    0x0000000000000001n,
    0x0000000000008082n,
    0x800000000000808an,
    0x8000000080008000n,
    0x000000000000808bn,
    0x0000000080000001n,
    0x8000000080008081n,
    0x8000000000008009n,
    0x000000000000008an,
    0x0000000000000088n,
    0x0000000080008009n,
    0x000000008000000an,
    0x000000008000808bn,
    0x800000000000008bn,
    0x8000000000008089n,
    0x8000000000008003n,
    0x8000000000008002n,
    0x8000000000000080n,
    0x000000000000800an,
    0x800000008000000an,
    0x8000000080008081n,
    0x8000000000008080n,
    0x0000000080000001n,
    0x8000000080008008n
  ];
  var KECCAK_ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
  var KECCAK_PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];
  var MASK64 = 0xffffffffffffffffn;
  function rotl64(x, n) {
    const k = BigInt(n);
    return (x << k | x >> 64n - k) & MASK64;
  }
  function keccakSponge256(input, domainSuffix) {
    const data = toUint8Array(input);
    const rate = 136;
    const blockCount = Math.floor(data.length / rate) + 1;
    const padded = new Uint8Array(blockCount * rate);
    padded.set(data);
    padded[data.length] ^= domainSuffix;
    padded[padded.length - 1] ^= 128;
    const st = new Array(25).fill(0n);
    for (let off = 0; off < padded.length; off += rate) {
      for (let i = 0; i < 17; i++) {
        let lane = 0n;
        for (let b = 0; b < 8; b++) {
          lane |= BigInt(padded[off + i * 8 + b]) << BigInt(b * 8);
        }
        st[i] ^= lane;
      }
      for (let r = 0; r < 24; r++) {
        const bc = new Array(5);
        for (let i = 0; i < 5; i++) {
          bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
        }
        for (let i = 0; i < 5; i++) {
          const t2 = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
          for (let j = 0; j < 25; j += 5) st[j + i] ^= t2;
        }
        let t = st[1];
        for (let i = 0; i < 24; i++) {
          const j = KECCAK_PILN[i];
          const tmp = st[j];
          st[j] = rotl64(t, KECCAK_ROTC[i]);
          t = tmp;
        }
        for (let j = 0; j < 25; j += 5) {
          const s0 = st[j], s1 = st[j + 1], s2 = st[j + 2], s3 = st[j + 3], s4 = st[j + 4];
          st[j] = s0 ^ ~s1 & MASK64 & s2;
          st[j + 1] = s1 ^ ~s2 & MASK64 & s3;
          st[j + 2] = s2 ^ ~s3 & MASK64 & s4;
          st[j + 3] = s3 ^ ~s4 & MASK64 & s0;
          st[j + 4] = s4 ^ ~s0 & MASK64 & s1;
        }
        st[0] ^= KECCAK_RC[r];
      }
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 4; i++) {
      const lane = st[i];
      for (let b = 0; b < 8; b++) {
        out[i * 8 + b] = Number(lane >> BigInt(b * 8) & 0xffn);
      }
    }
    return out;
  }
  function keccak256Bytes(input) {
    return keccakSponge256(input, 1);
  }
  function sha3_256Bytes(input) {
    if (nodeCrypto && nodeCrypto.createHash) {
      try {
        return new Uint8Array(nodeCrypto.createHash("sha3-256").update(toUint8Array(input)).digest());
      } catch (_) {
      }
    }
    return keccakSponge256(input, 6);
  }
  function cryptoHmacSha512Sync(key, data) {
    const keyBuf = toUint8Array(key);
    const dataBuf = toUint8Array(data);
    if (nodeCrypto && nodeCrypto.createHmac) {
      return new Uint8Array(nodeCrypto.createHmac("sha512", keyBuf).update(dataBuf).digest());
    }
    const blockSize = 128;
    const k = keyBuf.length > blockSize ? sha512BytesPure(keyBuf) : keyBuf;
    const ipad = new Uint8Array(blockSize + dataBuf.length);
    const opad = new Uint8Array(blockSize + 64);
    for (let i = 0; i < blockSize; i++) {
      const kb = i < k.length ? k[i] : 0;
      ipad[i] = kb ^ 54;
      opad[i] = kb ^ 92;
    }
    ipad.set(dataBuf, blockSize);
    const inner = sha512BytesPure(ipad);
    opad.set(inner, blockSize);
    return sha512BytesPure(opad);
  }
  async function cryptoHmacSha512Async(key, data) {
    const keyBuf = toUint8Array(key);
    const dataBuf = toUint8Array(data);
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle) {
      try {
        const cryptoKey = await globalThis.crypto.subtle.importKey(
          "raw",
          keyBuf,
          { name: "HMAC", hash: "SHA-512" },
          false,
          ["sign"]
        );
        const sig = await globalThis.crypto.subtle.sign("HMAC", cryptoKey, dataBuf);
        return new Uint8Array(sig);
      } catch (_) {
      }
    }
    return cryptoHmacSha512Sync(keyBuf, dataBuf);
  }
  function taggedHash(tag, msgBytes) {
    const tagHash = sha256Bytes(tag);
    const combined = new Uint8Array(64 + msgBytes.length);
    combined.set(tagHash, 0);
    combined.set(tagHash, 32);
    combined.set(msgBytes, 64);
    return sha256Bytes(combined);
  }

  // src/infra/crypto/i18n.mjs
  function isEnglishLocale() {
    return typeof globalThis !== "undefined" && globalThis.state && globalThis.state.currentLang === "en";
  }
  function msg(zh, en) {
    return isEnglishLocale() ? en : zh;
  }

  // src/infra/crypto/bip39.mjs
  var BIP39_WORDS_FALLBACK = [
    "abandon",
    "ability",
    "able",
    "about",
    "above",
    "absent",
    "absorb",
    "abstract",
    "absurd",
    "abuse",
    "access",
    "accident",
    "account",
    "accuse",
    "achieve",
    "acid",
    "acoustic",
    "acquire",
    "across",
    "act",
    "action",
    "actor",
    "actress",
    "actual",
    "adapt",
    "add",
    "addict",
    "address",
    "adjust",
    "admit",
    "adult",
    "advance",
    "advice",
    "aerobic",
    "affair",
    "afford",
    "afraid",
    "again",
    "age",
    "agent",
    "agree",
    "ahead",
    "aim",
    "air",
    "airport",
    "aisle",
    "alarm",
    "album",
    "alcohol",
    "alert",
    "alien",
    "all",
    "alley",
    "allow",
    "almost",
    "alone",
    "alpha",
    "already",
    "also",
    "alter",
    "always",
    "amateur",
    "amazing",
    "among",
    "amount",
    "amused",
    "analyst",
    "anchor",
    "ancient",
    "anger",
    "angle",
    "angry",
    "animal",
    "ankle",
    "announce",
    "annual",
    "another",
    "answer",
    "antenna",
    "antique",
    "anxiety",
    "any",
    "apart",
    "apology",
    "appear",
    "apple",
    "approve",
    "april",
    "arch",
    "arctic",
    "area",
    "arena",
    "argue",
    "arm",
    "armed",
    "armor",
    "army",
    "around",
    "arrange",
    "arrest",
    "arrive",
    "arrow",
    "art",
    "artefact",
    "artist",
    "artwork",
    "ask",
    "aspect",
    "assault",
    "asset",
    "assist",
    "assume",
    "asthma",
    "athlete",
    "atom",
    "attack",
    "attend",
    "attitude",
    "attract",
    "auction",
    "audit",
    "august",
    "aunt",
    "author",
    "auto",
    "autumn",
    "average",
    "avocado",
    "avoid",
    "awake",
    "aware",
    "away",
    "awesome",
    "awful",
    "awkward",
    "axis",
    "baby",
    "bachelor",
    "bacon",
    "badge",
    "bag",
    "balance",
    "balcony",
    "ball",
    "bamboo",
    "banana",
    "banner",
    "bar",
    "barely",
    "bargain",
    "barrel",
    "base",
    "basic",
    "basket",
    "battle",
    "beach",
    "bean",
    "beauty",
    "because",
    "become",
    "beef",
    "before",
    "begin",
    "behave",
    "behind",
    "believe",
    "below",
    "belt",
    "bench",
    "benefit",
    "best",
    "betray",
    "better",
    "between",
    "beyond",
    "bicycle",
    "bid",
    "bike",
    "bind",
    "biology",
    "bird",
    "birth",
    "bitter",
    "black",
    "blade",
    "blame",
    "blanket",
    "blast",
    "bleak",
    "bless",
    "blind",
    "blood",
    "blossom",
    "blouse",
    "blue",
    "blur",
    "blush",
    "board",
    "boat",
    "body",
    "boil",
    "bomb",
    "bone",
    "bonus",
    "book",
    "boost",
    "border",
    "boring",
    "borrow",
    "boss",
    "bottom",
    "bounce",
    "box",
    "boy",
    "bracket",
    "brain",
    "brand",
    "brass",
    "brave",
    "bread",
    "breeze",
    "brick",
    "bridge",
    "brief",
    "bright",
    "bring",
    "brisk",
    "broccoli",
    "broken",
    "bronze",
    "broom",
    "brother",
    "brown",
    "brush",
    "bubble",
    "buddy",
    "budget",
    "buffalo",
    "build",
    "bulb",
    "bulk",
    "bullet",
    "bundle",
    "bunker",
    "burden",
    "burger",
    "burst",
    "bus",
    "business",
    "busy"
  ];
  var _loadedNodeWordlist = null;
  var _cachedWordlistRef = null;
  var _cachedWordSet = null;
  var _cachedWordIndexMap = null;
  function loadNodeWordlist() {
    const fs = nodeRequire("fs");
    const path = nodeRequire("path");
    const vm = nodeRequire("vm");
    if (!fs || !path || !vm) return null;
    const dir = nodeDirname();
    if (!dir) return null;
    const candidates = [
      path.resolve(dir, "../bip39-wordlist.js"),
      path.resolve(dir, "bip39-wordlist.js"),
      path.resolve(dir, "../../bip39-wordlist.js")
    ];
    for (const wlPath of candidates) {
      try {
        if (!fs.existsSync(wlPath)) continue;
        const code = fs.readFileSync(wlPath, "utf8");
        const sandbox = { window: {} };
        vm.createContext(sandbox);
        vm.runInContext(code, sandbox);
        if (Array.isArray(sandbox.window.BIP39_WORDLIST) && sandbox.window.BIP39_WORDLIST.length >= 2048) {
          return sandbox.window.BIP39_WORDLIST;
        }
      } catch (_) {
      }
    }
    return null;
  }
  function getBip39Wordlist() {
    const winObj = typeof window !== "undefined" ? window : null;
    const gObj = typeof globalThis !== "undefined" ? globalThis : null;
    if (winObj && Array.isArray(winObj.BIP39_WORDLIST) && winObj.BIP39_WORDLIST.length >= 2048) {
      return winObj.BIP39_WORDLIST;
    }
    if (gObj && Array.isArray(gObj.BIP39_WORDLIST) && gObj.BIP39_WORDLIST.length >= 2048) {
      return gObj.BIP39_WORDLIST;
    }
    if (_loadedNodeWordlist && _loadedNodeWordlist.length >= 2048) {
      return _loadedNodeWordlist;
    }
    const loaded = loadNodeWordlist();
    if (loaded) {
      _loadedNodeWordlist = loaded;
      if (gObj && !gObj.BIP39_WORDLIST) gObj.BIP39_WORDLIST = _loadedNodeWordlist;
      return _loadedNodeWordlist;
    }
    return BIP39_WORDS_FALLBACK;
  }
  function ensureWordCaches() {
    const list = getBip39Wordlist();
    if (_cachedWordlistRef !== list) {
      _cachedWordlistRef = list;
      _cachedWordSet = new Set(list.map((w) => w.toLowerCase().trim()));
      _cachedWordIndexMap = /* @__PURE__ */ new Map();
      for (let i = 0; i < list.length; i++) {
        _cachedWordIndexMap.set(list[i].toLowerCase().trim(), i);
      }
    }
    return { list, wordSet: _cachedWordSet, indexMap: _cachedWordIndexMap };
  }
  function getBip39WordSet() {
    return ensureWordCaches().wordSet;
  }
  function verifyBip39Checksum(words) {
    const { list, indexMap } = ensureWordCaches();
    if (list.length !== 2048 || ![12, 15, 18, 21, 24].includes(words.length)) {
      return false;
    }
    const totalBits = words.length * 11;
    const csBits = totalBits / 33;
    const entBits = totalBits - csBits;
    const entBytesLen = entBits / 8;
    let bitAcc = 0;
    let bitCount = 0;
    const entBytes = new Uint8Array(entBytesLen);
    let byteIdx = 0;
    let checksumExtracted = 0;
    for (let i = 0; i < words.length; i++) {
      const idx = indexMap.get(words[i]);
      if (idx === void 0) return false;
      for (let b = 10; b >= 0; b--) {
        const bit = idx >> b & 1;
        if (byteIdx < entBytesLen) {
          bitAcc = bitAcc << 1 | bit;
          bitCount++;
          if (bitCount === 8) {
            entBytes[byteIdx++] = bitAcc;
            bitAcc = 0;
            bitCount = 0;
          }
        } else {
          checksumExtracted = checksumExtracted << 1 | bit;
        }
      }
    }
    const hash = sha256Bytes(entBytes);
    const expectedCs = hash[0] >> 8 - csBits;
    return checksumExtracted === expectedCs;
  }
  function generateMnemonic(length = 12) {
    const wordlist = getBip39Wordlist();
    if (wordlist.length !== 2048) {
      throw new Error(msg("\u52A9\u8BB0\u8BCD\u8BCD\u5E93\u672A\u52A0\u8F7D\uFF0C\u65E0\u6CD5\u5B89\u5168\u751F\u6210\u52A9\u8BB0\u8BCD", "Full recovery wordlist unavailable"));
    }
    const len = Number(length) || 12;
    if (![12, 15, 18, 21, 24].includes(len)) {
      throw new Error(msg("\u52A9\u8BB0\u8BCD\u957F\u5EA6\u5FC5\u987B\u4E3A 12 / 15 / 18 / 21 / 24 \u8BCD", "Mnemonic length must be 12, 15, 18, 21, or 24 words"));
    }
    const entBits = len * 11 * 32 / 33;
    const entBytesLen = entBits / 8;
    const csBits = entBits / 32;
    const entropy = getRandomBytes(entBytesLen);
    const hash = sha256Bytes(entropy);
    const csVal = hash[0] >> 8 - csBits;
    const bits = [];
    for (let i = 0; i < entropy.length; i++) {
      for (let b = 7; b >= 0; b--) bits.push(entropy[i] >> b & 1);
    }
    for (let b = csBits - 1; b >= 0; b--) {
      bits.push(csVal >> b & 1);
    }
    const words = [];
    for (let i = 0; i < len; i++) {
      let idx = 0;
      for (let b = 0; b < 11; b++) {
        idx = idx << 1 | bits[i * 11 + b];
      }
      words.push(wordlist[idx]);
    }
    return words;
  }
  function validateMnemonic(phrase) {
    if (!phrase) {
      return {
        valid: false,
        error: msg("\u52A9\u8BB0\u8BCD\u4E0D\u80FD\u4E3A\u7A7A", "Mnemonic phrase cannot be empty"),
        invalidWords: []
      };
    }
    let words = [];
    if (Array.isArray(phrase)) {
      words = phrase.map((w) => String(w || "").trim()).filter(Boolean);
    } else if (typeof phrase === "string") {
      const cleaned = phrase.replace(/[,，.。;；\n\r\t]/g, " ").trim();
      if (!cleaned) {
        return {
          valid: false,
          error: msg("\u52A9\u8BB0\u8BCD\u4E0D\u80FD\u4E3A\u7A7A", "Mnemonic phrase cannot be empty"),
          invalidWords: []
        };
      }
      words = cleaned.split(/\s+/).filter(Boolean);
    } else {
      return {
        valid: false,
        error: msg("\u52A9\u8BB0\u8BCD\u683C\u5F0F\u9519\u8BEF", "Mnemonic phrase must be a string"),
        invalidWords: []
      };
    }
    if (![12, 15, 18, 21, 24].includes(words.length)) {
      return {
        valid: false,
        error: msg(
          `\u52A9\u8BB0\u8BCD\u6570\u91CF\u4E0D\u6B63\u786E\uFF1A\u68C0\u6D4B\u5230 ${words.length} \u4E2A\u5355\u8BCD\uFF0C\u5E94\u4E3A 12 / 15 / 18 / 21 / 24 \u4E2A\u82F1\u6587\u5355\u8BCD`,
          `Invalid word count: expected 12, 15, 18, 21, or 24 words, got ${words.length}`
        ),
        invalidWords: []
      };
    }
    const wordSet = getBip39WordSet();
    const invalidWords = [];
    for (let i = 0; i < words.length; i++) {
      const raw = words[i];
      const lower = raw.normalize("NFKD").toLowerCase();
      if (!/^[a-z]+$/.test(lower) || !wordSet.has(lower)) {
        invalidWords.push({ index: i + 1, word: raw });
      }
    }
    if (invalidWords.length > 0) {
      const invalidDetails = invalidWords.map((x) => `#${x.index} "${x.word}"`).join(", ");
      return {
        valid: false,
        error: msg(
          `\u52A9\u8BB0\u8BCD\u5305\u542B\u65E0\u6548\u5355\u8BCD\uFF1A${invalidDetails}\uFF0C\u8BF7\u6838\u5BF9\u62FC\u5199`,
          `Invalid recovery words found: ${invalidDetails}`
        ),
        invalidWords
      };
    }
    const normalized = words.map((w) => w.normalize("NFKD").toLowerCase());
    const checksumValid = verifyBip39Checksum(normalized);
    if (!checksumValid) {
      return {
        valid: false,
        error: msg("\u52A9\u8BB0\u8BCD\u6821\u9A8C\u672A\u901A\u8FC7\uFF0C\u8BF7\u68C0\u67E5\u5355\u8BCD\u62FC\u5199\u6216\u987A\u5E8F", "Invalid recovery phrase; check word spelling or order"),
        words: normalized,
        checksumValid: false
      };
    }
    return {
      valid: true,
      words: normalized,
      checksumValid: true
    };
  }
  function normalizeMnemonicInput(mnemonic) {
    return (Array.isArray(mnemonic) ? mnemonic.join(" ") : String(mnemonic || "")).replace(/[,，.。;；\s]+/g, " ").trim().normalize("NFKD").toLowerCase();
  }
  var _pbkdf2Cache = /* @__PURE__ */ new Map();
  function clearPbkdf2Cache() {
    _pbkdf2Cache.clear();
  }
  function pbkdf2CacheGet(cacheKey) {
    return _pbkdf2Cache.has(cacheKey) ? new Uint8Array(_pbkdf2Cache.get(cacheKey)) : null;
  }
  function pbkdf2CacheSet(cacheKey, out) {
    if (_pbkdf2Cache.size >= 64) _pbkdf2Cache.clear();
    _pbkdf2Cache.set(cacheKey, out);
  }
  function cryptoPbkdf2Sync(mnemonic, passphrase = "") {
    const passStr = normalizeMnemonicInput(mnemonic);
    const saltSuffix = String(passphrase || "").normalize("NFKD");
    const cacheKey = `${passStr}\0${saltSuffix}`;
    const cached = pbkdf2CacheGet(cacheKey);
    if (cached) return cached;
    const saltStr = "mnemonic" + saltSuffix;
    let out;
    if (nodeCrypto && nodeCrypto.pbkdf2Sync) {
      out = new Uint8Array(nodeCrypto.pbkdf2Sync(passStr, saltStr, 2048, 64, "sha512"));
    } else {
      const enc = new TextEncoder();
      const passBytes = enc.encode(passStr);
      const saltBytes = enc.encode(saltStr);
      const block1 = new Uint8Array(saltBytes.length + 4);
      block1.set(saltBytes);
      block1[saltBytes.length + 3] = 1;
      let U = cryptoHmacSha512Sync(passBytes, block1);
      const T = new Uint8Array(U);
      for (let iter = 1; iter < 2048; iter++) {
        U = cryptoHmacSha512Sync(passBytes, U);
        for (let j = 0; j < 64; j++) T[j] ^= U[j];
      }
      out = T;
    }
    pbkdf2CacheSet(cacheKey, out);
    return new Uint8Array(out);
  }
  async function cryptoPbkdf2Async(mnemonic, passphrase = "") {
    const passStr = normalizeMnemonicInput(mnemonic);
    const saltSuffix = String(passphrase || "").normalize("NFKD");
    const cacheKey = `${passStr}\0${saltSuffix}`;
    const cached = pbkdf2CacheGet(cacheKey);
    if (cached) return cached;
    const saltStr = "mnemonic" + saltSuffix;
    if (typeof globalThis !== "undefined" && globalThis.crypto && globalThis.crypto.subtle) {
      try {
        const enc = new TextEncoder();
        const pass = enc.encode(passStr);
        const salt = enc.encode(saltStr);
        const key = await globalThis.crypto.subtle.importKey("raw", pass, "PBKDF2", false, ["deriveBits"]);
        const bits = await globalThis.crypto.subtle.deriveBits(
          { name: "PBKDF2", hash: "SHA-512", salt, iterations: 2048 },
          key,
          512
        );
        const out = new Uint8Array(bits);
        pbkdf2CacheSet(cacheKey, out);
        return new Uint8Array(out);
      } catch (_) {
      }
    }
    return cryptoPbkdf2Sync(mnemonic, passphrase);
  }

  // src/infra/crypto/encoding.mjs
  var BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  var BASE58_MAP = (() => {
    const m = new Int16Array(128).fill(-1);
    for (let i = 0; i < BASE58_ALPHABET.length; i++) {
      m[BASE58_ALPHABET.charCodeAt(i)] = i;
    }
    return m;
  })();
  function base58Encode(bytes) {
    const arr = toUint8Array(bytes);
    if (arr.length === 0) return "";
    let zeros = 0;
    while (zeros < arr.length && arr[zeros] === 0) zeros++;
    let num = 0n;
    for (let i = zeros; i < arr.length; i++) {
      num = num << 8n | BigInt(arr[i]);
    }
    let str = "";
    while (num > 0n) {
      const rem = Number(num % 58n);
      num = num / 58n;
      str = BASE58_ALPHABET[rem] + str;
    }
    return "1".repeat(zeros) + str;
  }
  function base58Decode(str) {
    if (typeof str !== "string") {
      throw new TypeError("Base58 input must be a string");
    }
    if (str.length === 0) return new Uint8Array(0);
    let zeros = 0;
    while (zeros < str.length && str[zeros] === "1") zeros++;
    let num = 0n;
    for (let i = zeros; i < str.length; i++) {
      const code = str.charCodeAt(i);
      const digit = code < 128 ? BASE58_MAP[code] : -1;
      if (digit < 0) {
        throw new Error(`Invalid Base58 character: "${str[i]}"`);
      }
      num = num * 58n + BigInt(digit);
    }
    const bytes = [];
    while (num > 0n) {
      bytes.unshift(Number(num & 0xffn));
      num >>= 8n;
    }
    const out = new Uint8Array(zeros + bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      out[zeros + i] = bytes[i];
    }
    return out;
  }
  function base58CheckDecode(str) {
    const raw = base58Decode(str);
    if (raw.length < 5) throw new Error("Invalid Base58Check length");
    const payload = raw.slice(0, raw.length - 4);
    const checksum = raw.slice(raw.length - 4);
    const h = sha256Bytes(sha256Bytes(payload));
    for (let i = 0; i < 4; i++) {
      if (checksum[i] !== h[i]) throw new Error("Invalid Base58Check checksum");
    }
    return payload;
  }
  var BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
  var BECH32M_CONST = 734539939;
  function bech32Polymod(values) {
    let chk = 1;
    const GENERATORS = [996825010, 642813549, 513874426, 1027748829, 705979059];
    for (let p = 0; p < values.length; ++p) {
      const top = chk >> 25;
      chk = (chk & 33554431) << 5 ^ values[p];
      for (let i = 0; i < 5; ++i) {
        if (top >> i & 1) chk ^= GENERATORS[i];
      }
    }
    return chk;
  }
  function bech32HrpExpand(hrp) {
    const ret = [];
    for (let p = 0; p < hrp.length; ++p) ret.push(hrp.charCodeAt(p) >> 5);
    ret.push(0);
    for (let p = 0; p < hrp.length; ++p) ret.push(hrp.charCodeAt(p) & 31);
    return ret;
  }
  function convertBits(data, frombits, tobits, pad = true) {
    let acc = 0;
    let bits = 0;
    const ret = [];
    const maxv = (1 << tobits) - 1;
    for (let p = 0; p < data.length; ++p) {
      const value = data[p];
      if (value < 0 || value >> frombits !== 0) return null;
      acc = acc << frombits | value;
      bits += frombits;
      while (bits >= tobits) {
        bits -= tobits;
        ret.push(acc >> bits & maxv);
      }
    }
    if (pad) {
      if (bits > 0) ret.push(acc << tobits - bits & maxv);
    } else if (bits >= frombits || acc << tobits - bits & maxv) {
      return null;
    }
    return ret;
  }
  function encodeBech32m(hrp, witnessVersion, programBytes) {
    const words = [witnessVersion].concat(convertBits(programBytes, 8, 5, true));
    const values = bech32HrpExpand(hrp).concat(words).concat([0, 0, 0, 0, 0, 0]);
    const mod = bech32Polymod(values) ^ BECH32M_CONST;
    let ret = hrp + "1";
    for (let p = 0; p < words.length; ++p) {
      ret += BECH32_CHARSET.charAt(words[p]);
    }
    for (let p = 0; p < 6; ++p) {
      ret += BECH32_CHARSET.charAt(mod >> 5 * (5 - p) & 31);
    }
    return ret;
  }
  function decodeBech32Any(address, expectedConst = null) {
    if (typeof address !== "string") {
      return { valid: false, error: msg("\u5730\u5740\u683C\u5F0F\u65E0\u6548", "Invalid address format") };
    }
    if (address.length < 8 || address.length > 90) {
      return { valid: false, error: msg("\u5730\u5740\u957F\u5EA6\u65E0\u6548", "Invalid address length") };
    }
    const isLower = address === address.toLowerCase();
    const isUpper = address === address.toUpperCase();
    if (!isLower && !isUpper) {
      return { valid: false, error: msg("\u5730\u5740\u4E0D\u80FD\u6DF7\u7528\u5927\u5C0F\u5199\u5B57\u6BCD", "Address cannot mix uppercase and lowercase letters") };
    }
    const addr = address.toLowerCase();
    const sep = addr.lastIndexOf("1");
    if (sep === -1) {
      return { valid: false, error: msg("\u5730\u5740\u683C\u5F0F\u65E0\u6548", "Invalid address format") };
    }
    if (sep === 0 || sep + 7 > addr.length) {
      return { valid: false, error: msg("\u5730\u5740\u524D\u7F00\u6216\u957F\u5EA6\u65E0\u6548", "Invalid address prefix or length") };
    }
    const hrp = addr.slice(0, sep);
    const dataChars = addr.slice(sep + 1);
    const data = [];
    for (let i = 0; i < dataChars.length; i++) {
      const idx = BECH32_CHARSET.indexOf(dataChars[i]);
      if (idx === -1) {
        return { valid: false, error: msg("\u5730\u5740\u5305\u542B\u65E0\u6548\u5B57\u7B26", "Address contains invalid characters") };
      }
      data.push(idx);
    }
    const poly = bech32Polymod(bech32HrpExpand(hrp).concat(data));
    const encoding = poly === 1 ? "bech32" : poly === BECH32M_CONST ? "bech32m" : null;
    if (!encoding || expectedConst !== null && poly !== expectedConst) {
      return {
        valid: false,
        error: msg("\u5730\u5740\u6821\u9A8C\u672A\u901A\u8FC7\uFF0C\u8BF7\u6838\u5BF9\u5B57\u7B26", "Invalid address checksum; please check characters")
      };
    }
    const values = data.slice(0, data.length - 6);
    if (values.length < 1) {
      return { valid: false, error: msg("\u5730\u5740\u683C\u5F0F\u65E0\u6548", "Invalid address format") };
    }
    const witnessVersion = values[0];
    if (witnessVersion === 0 && poly !== 1) {
      return { valid: false, error: msg("\u5730\u5740\u7248\u672C\u4E0E\u7F16\u7801\u4E0D\u5339\u914D", "Address version mismatch") };
    }
    if (witnessVersion > 0 && poly !== BECH32M_CONST) {
      return { valid: false, error: msg("\u5730\u5740\u7248\u672C\u4E0E\u7F16\u7801\u4E0D\u5339\u914D", "Address version mismatch") };
    }
    const programWords = values.slice(1);
    const programBytes = convertBits(programWords, 5, 8, false);
    if (!programBytes) {
      return { valid: false, error: msg("\u5730\u5740\u7F16\u7801\u65E0\u6548", "Invalid address encoding") };
    }
    return {
      valid: true,
      encoding,
      hrp,
      witnessVersion,
      programBytes,
      programHex: Array.from(programBytes).map((b) => b.toString(16).padStart(2, "0")).join("")
    };
  }
  function decodeBech32(address) {
    return decodeBech32Any(address, 1);
  }
  function decodeBech32m(address) {
    return decodeBech32Any(address, BECH32M_CONST);
  }
  function eip55ChecksumAddress(rawHex20) {
    const clean = String(rawHex20 || "").toLowerCase().replace(/^0x/i, "");
    if (!/^[0-9a-f]{40}$/.test(clean)) {
      throw new Error("Invalid 20-byte hex address for EIP-55 checksum");
    }
    const hash = keccak256Bytes(clean);
    const hashHex = bytesToHex(hash);
    let out = "0x";
    for (let i = 0; i < 40; i++) {
      out += parseInt(hashHex[i], 16) >= 8 ? clean[i].toUpperCase() : clean[i];
    }
    return out;
  }
  var EVM_NETWORKS = /* @__PURE__ */ new Set([
    "evm",
    "eth",
    "ethereum",
    "bsc",
    "smartchain",
    "bnb",
    "base",
    "arb",
    "arbitrum",
    "hype",
    "hyperevm",
    "hood",
    "robinhood",
    "arc",
    "arcnetwork",
    "op",
    "optimism",
    "pol",
    "polygon",
    "avax",
    "gnosis"
  ]);
  function isNearNamedAccount(addr) {
    if (addr.length < 2 || addr.length > 64) return false;
    return /^(([a-z\d]+[-_])*[a-z\d]+\.)+([a-z\d]+[-_])*[a-z\d]+$/.test(addr) && /\.(near|tg|testnet)$/i.test(addr);
  }
  function isValidSolanaAddressFormat(clean) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(clean)) return false;
    try {
      return base58Decode(clean).length === 32;
    } catch (_) {
      return false;
    }
  }
  function isValidBitcoinAddressFormat(clean) {
    if (!clean) return false;
    if (/^bc1/i.test(clean)) {
      const dec = decodeBech32Any(clean);
      if (!dec.valid || dec.hrp !== "bc") return false;
      if (dec.witnessVersion === 0) {
        return dec.programBytes.length === 20 || dec.programBytes.length === 32;
      }
      if (dec.witnessVersion === 1) {
        return dec.programBytes.length === 32;
      }
      return false;
    }
    if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(clean)) {
      try {
        const payload = base58CheckDecode(clean);
        return payload.length === 21 && (payload[0] === 0 || payload[0] === 5);
      } catch (_) {
        return false;
      }
    }
    return false;
  }
  function isValidTronAddressFormat(clean) {
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(clean)) return false;
    try {
      const payload = base58CheckDecode(clean);
      return payload.length === 21 && payload[0] === 65;
    } catch (_) {
      return false;
    }
  }
  function validatePearlAddress(address) {
    if (!address || typeof address !== "string") {
      return { valid: false, error: msg("\u8BF7\u8F93\u5165\u6709\u6548\u7684 Pearl \u5730\u5740", "Enter a valid Pearl address") };
    }
    const cleanAddr = address.trim();
    const decoded = decodeBech32m(cleanAddr);
    if (!decoded.valid) {
      return { valid: false, error: decoded.error };
    }
    if (decoded.hrp !== "prl") {
      return { valid: false, error: msg("Pearl \u5730\u5740\u5E94\u4EE5 prl1 \u5F00\u5934", "Pearl address must start with prl1") };
    }
    if (decoded.witnessVersion !== 1 || decoded.programBytes.length !== 32) {
      return {
        valid: false,
        error: msg("Pearl \u5730\u5740\u683C\u5F0F\u65E0\u6548\uFF0C\u8BF7\u68C0\u67E5\u540E\u91CD\u8BD5", "Invalid Pearl address format")
      };
    }
    return { valid: true, decoded };
  }
  function validateChainAddress(network, address) {
    const clean = String(address || "").trim();
    if (!clean) {
      return { valid: false, error: msg("\u5730\u5740\u4E0D\u80FD\u4E3A\u7A7A", "Address cannot be empty") };
    }
    const net = String(network || "near").toLowerCase();
    if (net === "prl" || net === "pearl") {
      return validatePearlAddress(clean);
    }
    if (net === "qtc" || net === "quantus") {
      if (/^qz[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(clean)) return { valid: true };
      return {
        valid: false,
        error: msg("Quantus (QTC) \u5730\u5740\u5E94\u4EE5 qz \u5F00\u5934", "Quantus (QTC) address must start with qz")
      };
    }
    if (net === "near") {
      const lower = clean.toLowerCase();
      if (/^[a-f0-9]{64}$/i.test(clean) || isNearNamedAccount(lower)) {
        return { valid: true };
      }
      return {
        valid: false,
        error: msg(
          "NEAR \u5730\u5740\u5E94\u4E3A .near/.tg \u8D26\u6237\u540D\u6216 64 \u4F4D\u8D26\u6237\u5730\u5740",
          "NEAR address must be a .near/.tg account ID or 64-character account address"
        )
      };
    }
    if (EVM_NETWORKS.has(net)) {
      if (/^0x[a-fA-F0-9]{40}$/.test(clean)) {
        const hasLower = /[a-f]/.test(clean.slice(2));
        const hasUpper = /[A-F]/.test(clean.slice(2));
        if (hasLower && hasUpper && eip55ChecksumAddress(clean) !== clean) {
          return {
            valid: false,
            error: msg("EVM \u5730\u5740\u5927\u5C0F\u5199\u6821\u9A8C\u672A\u901A\u8FC7\uFF0C\u8BF7\u4ED4\u7EC6\u6838\u5BF9\u5730\u5740", "EVM address checksum mismatch; please double-check")
          };
        }
        return { valid: true };
      }
      return {
        valid: false,
        error: msg("EVM \u5730\u5740\u5E94\u4E3A 0x \u5F00\u5934\u7684 42 \u4F4D\u5730\u5740", "EVM address must be a 42-character address starting with 0x")
      };
    }
    if (net === "sol" || net === "solana") {
      if (isValidSolanaAddressFormat(clean)) return { valid: true };
      return {
        valid: false,
        error: msg("Solana \u5730\u5740\u683C\u5F0F\u65E0\u6548\uFF0C\u8BF7\u6838\u5BF9\u540E\u91CD\u8BD5", "Invalid Solana address format")
      };
    }
    if (net === "tron" || net === "trx") {
      if (isValidTronAddressFormat(clean)) return { valid: true };
      return {
        valid: false,
        error: msg("TRON \u5730\u5740\u65E0\u6548\uFF0C\u5E94\u4E3A T \u5F00\u5934\u7684\u6709\u6548\u5730\u5740", "Invalid TRON address (must start with T)")
      };
    }
    if (net === "btc" || net === "bitcoin") {
      if (isValidBitcoinAddressFormat(clean)) return { valid: true };
      return { valid: false, error: msg("Bitcoin \u5730\u5740\u683C\u5F0F\u6216\u6821\u9A8C\u548C\u65E0\u6548", "Invalid Bitcoin address or checksum") };
    }
    return {
      valid: false,
      error: msg("\u6682\u4E0D\u652F\u6301\u8BE5\u94FE\u5730\u5740\u683C\u5F0F\u6821\u9A8C", "Unsupported chain address format")
    };
  }
  function detectAddressNetwork(address) {
    const clean = String(address || "").trim();
    if (!clean) return null;
    if (/^prl1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{10,}$/i.test(clean)) return "prl";
    if (/^qz[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(clean)) return "qtc";
    if (/^0x[a-fA-F0-9]{40}$/.test(clean)) return "evm";
    if (/^[a-f0-9]{64}$/i.test(clean) || isNearNamedAccount(clean.toLowerCase())) return "near";
    if (isValidBitcoinAddressFormat(clean)) return "btc";
    if (isValidTronAddressFormat(clean)) return "tron";
    if (isValidSolanaAddressFormat(clean)) return "sol";
    return null;
  }

  // src/infra/crypto/math.mjs
  function modNormalize(a, m) {
    const r = a % m;
    return r >= 0n ? r : r + m;
  }
  function modPow(base, exp, mod) {
    let res = 1n;
    let b = modNormalize(base, mod);
    let e = exp;
    while (e > 0n) {
      if (e & 1n) res = modNormalize(res * b, mod);
      b = modNormalize(b * b, mod);
      e >>= 1n;
    }
    return res;
  }

  // src/infra/crypto/secp256k1.mjs
  var SECP256K1_P = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F");
  var SECP256K1_N = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
  var SECP256K1_GX = BigInt("0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798");
  var SECP256K1_GY = BigInt("0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8");
  function secpMod(a, b = SECP256K1_P) {
    return modNormalize(a, b);
  }
  function secpModInverse(a, m = SECP256K1_P) {
    const n = secpMod(a, m);
    if (n === 0n) throw new Error("Zero has no modular inverse");
    let [old_r, r] = [n, m];
    let [old_s, s] = [1n, 0n];
    while (r !== 0n) {
      const q = old_r / r;
      [old_r, r] = [r, old_r - q * r];
      [old_s, s] = [s, old_s - q * s];
    }
    return secpMod(old_s, m);
  }
  function secpJacDouble(P) {
    if (!P || P.y === 0n || P.z === 0n) return null;
    const X1 = P.x;
    const Y1 = P.y;
    const Z1 = P.z;
    const A = secpMod(X1 * X1);
    const B = secpMod(Y1 * Y1);
    const C = secpMod(B * B);
    const xPlusB = secpMod(X1 + B);
    const D = secpMod(2n * (secpMod(xPlusB * xPlusB) - A - C));
    const E = secpMod(3n * A);
    const F = secpMod(E * E);
    const X3 = secpMod(F - 2n * D);
    const Y3 = secpMod(E * (D - X3) - 8n * C);
    const Z3 = secpMod(2n * Y1 * Z1);
    if (Z3 === 0n) return null;
    return { x: X3, y: Y3, z: Z3 };
  }
  function secpJacAdd(P, Q) {
    if (!P || P.z === 0n) return Q;
    if (!Q || Q.z === 0n) return P;
    const Z1Z1 = secpMod(P.z * P.z);
    const Z2Z2 = secpMod(Q.z * Q.z);
    const U1 = secpMod(P.x * Z2Z2);
    const U2 = secpMod(Q.x * Z1Z1);
    const S1 = secpMod(P.y * Q.z * Z2Z2);
    const S2 = secpMod(Q.y * P.z * Z1Z1);
    const H = secpMod(U2 - U1);
    const r = secpMod(2n * (S2 - S1));
    if (H === 0n) {
      return r === 0n ? secpJacDouble(P) : null;
    }
    const twoH = secpMod(2n * H);
    const I = secpMod(twoH * twoH);
    const J = secpMod(H * I);
    const V = secpMod(U1 * I);
    const X3 = secpMod(r * r - J - 2n * V);
    const Y3 = secpMod(r * (V - X3) - 2n * S1 * J);
    const zSum = secpMod(P.z + Q.z);
    const Z3 = secpMod((secpMod(zSum * zSum) - Z1Z1 - Z2Z2) * H);
    if (Z3 === 0n) return null;
    return { x: X3, y: Y3, z: Z3 };
  }
  function secpJacToAffine(P) {
    if (!P || P.z === 0n) return null;
    const zInv = secpModInverse(P.z);
    const zInv2 = secpMod(zInv * zInv);
    const zInv3 = secpMod(zInv2 * zInv);
    return {
      x: secpMod(P.x * zInv2),
      y: secpMod(P.y * zInv3)
    };
  }
  function secpPointAdd(p1, p2) {
    if (!p1) return p2;
    if (!p2) return p1;
    if (p1.x === p2.x && secpMod(p1.y + p2.y) === 0n) return null;
    let m;
    if (p1.x === p2.x && p1.y === p2.y) {
      if (p1.y === 0n) return null;
      m = secpMod(3n * p1.x * p1.x * secpModInverse(2n * p1.y));
    } else {
      m = secpMod((p2.y - p1.y) * secpModInverse(p2.x - p1.x));
    }
    const x3 = secpMod(m * m - p1.x - p2.x);
    const y3 = secpMod(m * (p1.x - x3) - p1.y);
    return { x: x3, y: y3 };
  }
  function secpPointMultiply(k, p = { x: SECP256K1_GX, y: SECP256K1_GY }) {
    if (!p) return null;
    let scalar = secpMod(k, SECP256K1_N);
    if (scalar === 0n) return null;
    let curr = { x: p.x, y: p.y, z: 1n };
    let res = null;
    while (scalar > 0n) {
      if (scalar & 1n) res = secpJacAdd(res, curr);
      scalar >>= 1n;
      if (scalar > 0n) curr = secpJacDouble(curr);
    }
    return secpJacToAffine(res);
  }
  function tapTweakHash(pubKeyXBytes) {
    return taggedHash("TapTweak", pubKeyXBytes);
  }
  function signSchnorrBip340(msg32Bytes, privKeyInput, auxRand32 = null) {
    const msgBytes = msg32Bytes instanceof Uint8Array ? msg32Bytes : hexToBytes(String(msg32Bytes || ""));
    if (msgBytes.length !== 32) throw new Error("BIP-340 message must be 32 bytes");
    const privHex = typeof privKeyInput === "string" ? privKeyInput.replace(/^0x/i, "").padStart(64, "0") : bytesToHex(privKeyInput).padStart(64, "0");
    const d0 = BigInt("0x" + privHex);
    if (d0 <= 0n || d0 >= SECP256K1_N) throw new Error("Invalid BIP-340 private key");
    const P = secpPointMultiply(d0);
    const d = P.y % 2n === 0n ? d0 : SECP256K1_N - d0;
    const dBytes = hexToBytes(d.toString(16).padStart(64, "0"));
    const pXBytes = hexToBytes(P.x.toString(16).padStart(64, "0"));
    const aux = auxRand32 instanceof Uint8Array && auxRand32.length === 32 ? auxRand32 : getRandomBytes(32);
    const auxHash = taggedHash("BIP0340/aux", aux);
    const t = new Uint8Array(32);
    for (let i = 0; i < 32; i++) t[i] = dBytes[i] ^ auxHash[i];
    const rand = taggedHash("BIP0340/nonce", concatUint8Arrays([t, pXBytes, msgBytes]));
    const k0 = BigInt("0x" + bytesToHex(rand)) % SECP256K1_N;
    if (k0 === 0n) throw new Error("BIP-340 nonce generation failed");
    const R = secpPointMultiply(k0);
    const k = R.y % 2n === 0n ? k0 : SECP256K1_N - k0;
    const rXBytes = hexToBytes(R.x.toString(16).padStart(64, "0"));
    const eHash = taggedHash("BIP0340/challenge", concatUint8Arrays([rXBytes, pXBytes, msgBytes]));
    const e = BigInt("0x" + bytesToHex(eHash)) % SECP256K1_N;
    const s = secpMod(k + e * d, SECP256K1_N);
    const sBytes = hexToBytes(s.toString(16).padStart(64, "0"));
    return concatUint8Arrays([rXBytes, sBytes]);
  }
  function liftXSecp256k1(x) {
    if (x < 0n || x >= SECP256K1_P) return null;
    const ySq = secpMod(modPow(x, 3n, SECP256K1_P) + 7n, SECP256K1_P);
    const y = modPow(ySq, (SECP256K1_P + 1n) / 4n, SECP256K1_P);
    if (secpMod(y * y, SECP256K1_P) !== ySq) return null;
    return { x, y: y % 2n === 0n ? y : SECP256K1_P - y };
  }
  function verifySchnorrBip340(sig64Bytes, msg32Bytes, pubKeyX32Bytes) {
    const sig = sig64Bytes instanceof Uint8Array ? sig64Bytes : hexToBytes(String(sig64Bytes || ""));
    const msg2 = msg32Bytes instanceof Uint8Array ? msg32Bytes : hexToBytes(String(msg32Bytes || ""));
    const pkX = pubKeyX32Bytes instanceof Uint8Array ? pubKeyX32Bytes : hexToBytes(String(pubKeyX32Bytes || ""));
    if (sig.length !== 64 || msg2.length !== 32 || pkX.length !== 32) return false;
    const P = liftXSecp256k1(BigInt("0x" + bytesToHex(pkX)));
    if (!P) return false;
    const r = BigInt("0x" + bytesToHex(sig.slice(0, 32)));
    const s = BigInt("0x" + bytesToHex(sig.slice(32, 64)));
    if (r >= SECP256K1_P || s >= SECP256K1_N) return false;
    const eHash = taggedHash("BIP0340/challenge", concatUint8Arrays([sig.slice(0, 32), pkX, msg2]));
    const e = BigInt("0x" + bytesToHex(eHash)) % SECP256K1_N;
    const sG = secpPointMultiply(s);
    const eP = e === 0n ? null : secpPointMultiply(e, P);
    const negEP = eP ? { x: eP.x, y: secpMod(SECP256K1_P - eP.y, SECP256K1_P) } : null;
    const R = secpPointAdd(sG, negEP);
    if (!R || R.y % 2n !== 0n || R.x !== r) return false;
    return true;
  }
  function privateKeyToTaprootAddress(privBytes, useTapTweak = true, path = "m/86'/808276'/0'/0/0", hrp = "prl") {
    const privHex = bytesToHex(privBytes);
    let priv = BigInt("0x" + privHex);
    if (priv <= 0n || priv >= SECP256K1_N) {
      throw new Error("Invalid Taproot private key scalar");
    }
    let pt = secpPointMultiply(priv);
    if (!pt) throw new Error("Invalid Taproot public key");
    if (useTapTweak) {
      if (pt.y % 2n !== 0n) {
        priv = secpMod(SECP256K1_N - priv, SECP256K1_N);
        pt = { x: pt.x, y: secpMod(SECP256K1_P - pt.y, SECP256K1_P) };
      }
      const pxHex = pt.x.toString(16).padStart(64, "0");
      const pxBytes = hexToBytes(pxHex);
      const tBytes = tapTweakHash(pxBytes);
      const tBig = BigInt("0x" + bytesToHex(tBytes));
      if (tBig >= SECP256K1_N) {
        throw new Error("Invalid BIP-341 TapTweak scalar >= n");
      }
      const tPt = secpPointMultiply(tBig);
      const Q = secpPointAdd(pt, tPt);
      if (!Q) throw new Error("Invalid BIP-341 tweaked point at infinity");
      const qxHex = Q.x.toString(16).padStart(64, "0");
      const qxBytes = Array.from(hexToBytes(qxHex));
      const address2 = encodeBech32m(hrp, 1, qxBytes);
      const tweakedPriv = secpMod(priv + tBig, SECP256K1_N);
      return {
        address: address2,
        privateKeyHex: `0x${privHex}`,
        tweakedPrivateKeyHex: `0x${tweakedPriv.toString(16).padStart(64, "0")}`,
        pubkeyHex: qxHex,
        path
      };
    }
    const xHex = pt.x.toString(16).padStart(64, "0");
    const xBytes = Array.from(hexToBytes(xHex));
    const address = encodeBech32m(hrp, 1, xBytes);
    return {
      address,
      privateKeyHex: `0x${privHex}`,
      pubkeyHex: xHex,
      path
    };
  }

  // src/infra/crypto/ed25519.mjs
  var ED_P = (1n << 255n) - 19n;
  var ED_L = (1n << 252n) + 27742317777372353535851937790883648493n;
  var ED_D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
  var ED_BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
  var ED_BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;
  var ED_SQRT_M1 = 19681161376707505956807079304988542015446066515923890162744021073123829784752n;
  function edMod(a, m = ED_P) {
    return modNormalize(a, m);
  }
  function edPow(base, exp, mod = ED_P) {
    return modPow(base, exp, mod);
  }
  function edInv(a) {
    return edPow(a, ED_P - 2n, ED_P);
  }
  var ED_BASE_POINT = [ED_BX, ED_BY, 1n, edMod(ED_BX * ED_BY)];
  var ED_IDENTITY = [0n, 1n, 1n, 0n];
  function edAdd(P, Q) {
    const [X1, Y1, Z1, T1] = P;
    const [X2, Y2, Z2, T2] = Q;
    const A = edMod((Y1 - X1) * (Y2 - X2));
    const B = edMod((Y1 + X1) * (Y2 + X2));
    const C = edMod(T1 * 2n * ED_D * T2);
    const D = edMod(Z1 * 2n * Z2);
    const E = edMod(B - A);
    const F = edMod(D - C);
    const G = edMod(D + C);
    const H = edMod(B + A);
    return [edMod(E * F), edMod(G * H), edMod(F * G), edMod(E * H)];
  }
  function edPointScalarMult(k, point = ED_BASE_POINT) {
    let P = point;
    let Q = ED_IDENTITY;
    let s = k;
    while (s > 0n) {
      if (s & 1n) Q = edAdd(Q, P);
      P = edAdd(P, P);
      s >>= 1n;
    }
    return Q;
  }
  function edEncodePoint(Q) {
    const zInv = edInv(Q[2]);
    const x = edMod(Q[0] * zInv);
    const y = edMod(Q[1] * zInv);
    const bytes = new Uint8Array(32);
    let yCopy = y;
    for (let i = 0; i < 32; i++) {
      bytes[i] = Number(yCopy & 0xffn);
      yCopy >>= 8n;
    }
    if (x & 1n) bytes[31] |= 128;
    return bytes;
  }
  function edScalarMult(k) {
    return edEncodePoint(edPointScalarMult(k, ED_BASE_POINT));
  }
  function edDecodePoint(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length !== 32) return null;
    const xSign = bytes[31] >> 7 & 1;
    let y = 0n;
    for (let i = 31; i >= 0; i--) {
      const byteVal = i === 31 ? bytes[i] & 127 : bytes[i];
      y = y << 8n | BigInt(byteVal);
    }
    if (y >= ED_P) return null;
    const y2 = edMod(y * y);
    const u = edMod(y2 - 1n);
    const v = edMod(ED_D * y2 + 1n);
    const v3 = edMod(v * v * v);
    const v7 = edMod(v3 * v3 * v);
    const uv7 = edMod(u * v7);
    let x = edMod(u * v3 * edPow(uv7, (ED_P - 5n) / 8n, ED_P));
    const check = edMod(v * x * x);
    if (check !== u) {
      if (check === edMod(-u)) {
        x = edMod(x * ED_SQRT_M1);
      } else {
        return null;
      }
    }
    if (x === 0n && xSign === 1) return null;
    if ((x & 1n) !== BigInt(xSign)) x = ED_P - x;
    return [x, y, 1n, edMod(x * y)];
  }
  function bytesToLeBigInt(bytes) {
    let n = 0n;
    for (let i = bytes.length - 1; i >= 0; i--) {
      n = n << 8n | BigInt(bytes[i]);
    }
    return n;
  }
  function leBigIntTo32Bytes(n) {
    const out = new Uint8Array(32);
    let v = n;
    for (let i = 0; i < 32; i++) {
      out[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return out;
  }
  function parseSeed32Bytes(seedInput) {
    if (seedInput instanceof Uint8Array) {
      if (seedInput.length === 32) return seedInput;
      if (seedInput.length === 64) return seedInput.slice(0, 32);
      throw new Error(`Expected 32-byte Ed25519 seed, got ${seedInput.length} bytes`);
    }
    const str = String(seedInput || "").trim();
    if (str.startsWith("ed25519:")) {
      const dec = base58Decode(str.slice("ed25519:".length));
      if (dec.length < 32) throw new Error("Invalid ed25519 private key length");
      return dec.slice(0, 32);
    }
    const cleanHex = str.replace(/^0x/i, "");
    if (cleanHex.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(cleanHex)) {
      throw new Error("Expected 64-character hex Ed25519 seed");
    }
    return hexToBytes(cleanHex);
  }
  function parseEd25519KeyBytes(input, expectedLen) {
    if (input instanceof Uint8Array) return input;
    if (typeof input === "string") {
      const trimmed = input.trim();
      if (trimmed.startsWith("ed25519:")) {
        return base58Decode(trimmed.slice("ed25519:".length));
      }
      if (/^(0x)?[0-9a-fA-F]+$/.test(trimmed) && trimmed.replace(/^0x/i, "").length === expectedLen * 2) {
        return hexToBytes(trimmed);
      }
      return base58Decode(trimmed);
    }
    return toUint8Array(input);
  }
  async function ed25519PublicKeyFromSeedAsync(seed32Hex) {
    const seed = parseSeed32Bytes(seed32Hex);
    const h = await sha512BytesAsync(seed);
    h[0] &= 248;
    h[31] &= 127;
    h[31] |= 64;
    const a = bytesToLeBigInt(h.slice(0, 32));
    return edScalarMult(a);
  }
  async function ed25519SignAsync(msgBytes, seed32Hex) {
    const msgBuf = toUint8Array(msgBytes);
    const seed = parseSeed32Bytes(seed32Hex);
    const h = await sha512BytesAsync(seed);
    h[0] &= 248;
    h[31] &= 127;
    h[31] |= 64;
    const a = bytesToLeBigInt(h.slice(0, 32));
    const prefix = h.slice(32, 64);
    const pubBytes = edScalarMult(a);
    const rInput = concatUint8Arrays([prefix, msgBuf]);
    const r = bytesToLeBigInt(await sha512BytesAsync(rInput)) % ED_L;
    const R = edScalarMult(r === 0n ? ED_L : r);
    const kInput = concatUint8Arrays([R, pubBytes, msgBuf]);
    const k = bytesToLeBigInt(await sha512BytesAsync(kInput)) % ED_L;
    const S = (r + k * a) % ED_L;
    const sig = new Uint8Array(64);
    sig.set(R, 0);
    sig.set(leBigIntTo32Bytes(S), 32);
    return sig;
  }
  async function ed25519VerifyAsync(sigBytes, msgBytes, pubKeyBytes) {
    try {
      const sig = parseEd25519KeyBytes(sigBytes, 64);
      const pub = parseEd25519KeyBytes(pubKeyBytes, 32);
      const msgBuf = toUint8Array(msgBytes);
      if (sig.length !== 64 || pub.length !== 32) return false;
      const RBytes = sig.slice(0, 32);
      const SBytes = sig.slice(32, 64);
      const S = bytesToLeBigInt(SBytes);
      if (S >= ED_L) return false;
      const A = edDecodePoint(pub);
      if (!A) return false;
      const R = edDecodePoint(RBytes);
      if (!R) return false;
      const k = bytesToLeBigInt(await sha512BytesAsync(concatUint8Arrays([RBytes, pub, msgBuf]))) % ED_L;
      const lhs = edPointScalarMult(8n, edPointScalarMult(S, ED_BASE_POINT));
      const rhs = edPointScalarMult(8n, edAdd(R, edPointScalarMult(k, A)));
      return edMod(lhs[0] * rhs[2] - rhs[0] * lhs[2]) === 0n && edMod(lhs[1] * rhs[2] - rhs[1] * lhs[2]) === 0n;
    } catch (_) {
      return false;
    }
  }
  function slip0010Ed25519DeriveFromSeedBytesSync(seedBytes, pathIndices) {
    const enc = new TextEncoder();
    let I = cryptoHmacSha512Sync(enc.encode("ed25519 seed"), seedBytes);
    let key = I.slice(0, 32);
    let chain = I.slice(32);
    for (const idx of pathIndices) {
      const actualIdx = idx + 2147483648 >>> 0;
      const data = new Uint8Array(1 + 32 + 4);
      data[0] = 0;
      data.set(key, 1);
      new DataView(data.buffer).setUint32(33, actualIdx, false);
      I = cryptoHmacSha512Sync(chain, data);
      key = I.slice(0, 32);
      chain = I.slice(32);
    }
    const h = sha512Bytes(key);
    h[0] &= 248;
    h[31] &= 127;
    h[31] |= 64;
    const kBig = bytesToLeBigInt(h.slice(0, 32));
    const pubBytes = edScalarMult(kBig);
    const secret64 = new Uint8Array(64);
    secret64.set(key, 0);
    secret64.set(pubBytes, 32);
    return { key, pubBytes, secret64 };
  }
  async function slip0010Ed25519DeriveFromSeedBytesAsync(seedBytes, pathIndices) {
    const enc = new TextEncoder();
    let I = await cryptoHmacSha512Async(enc.encode("ed25519 seed"), seedBytes);
    let key = I.slice(0, 32);
    let chain = I.slice(32);
    for (const idx of pathIndices) {
      const actualIdx = idx + 2147483648 >>> 0;
      const data = new Uint8Array(1 + 32 + 4);
      data[0] = 0;
      data.set(key, 1);
      new DataView(data.buffer).setUint32(33, actualIdx, false);
      I = await cryptoHmacSha512Async(chain, data);
      key = I.slice(0, 32);
      chain = I.slice(32);
    }
    const h = await sha512BytesAsync(key);
    h[0] &= 248;
    h[31] &= 127;
    h[31] |= 64;
    const kBig = bytesToLeBigInt(h.slice(0, 32));
    const pubBytes = edScalarMult(kBig);
    const secret64 = new Uint8Array(64);
    secret64.set(key, 0);
    secret64.set(pubBytes, 32);
    return { key, pubBytes, secret64 };
  }

  // src/infra/crypto/bip32.mjs
  function bip32DeriveMasterKey(seedBytes) {
    const enc = new TextEncoder();
    const IBytes = cryptoHmacSha512Sync(enc.encode("Bitcoin seed"), seedBytes);
    const k = BigInt("0x" + bytesToHex(IBytes.slice(0, 32)));
    if (k === 0n || k >= SECP256K1_N) throw new Error("Invalid BIP-32 master key");
    return { privateKey: IBytes.slice(0, 32), chainCode: IBytes.slice(32) };
  }
  async function bip32DeriveMasterKeyAsync(seedBytes) {
    const enc = new TextEncoder();
    const IBytes = await cryptoHmacSha512Async(enc.encode("Bitcoin seed"), seedBytes);
    const k = BigInt("0x" + bytesToHex(IBytes.slice(0, 32)));
    if (k === 0n || k >= SECP256K1_N) throw new Error("Invalid BIP-32 master key");
    return { privateKey: IBytes.slice(0, 32), chainCode: IBytes.slice(32) };
  }
  function buildBip32ChildInput(parent, index, hardened) {
    const actualIndex = hardened ? index + 2147483648 >>> 0 : index >>> 0;
    const idxBuf = new Uint8Array(4);
    new DataView(idxBuf.buffer).setUint32(0, actualIndex, false);
    const dataBytes = new Uint8Array(1 + 32 + 4);
    if (hardened) {
      dataBytes[0] = 0;
      dataBytes.set(parent.privateKey, 1);
    } else {
      const privBig = BigInt("0x" + bytesToHex(parent.privateKey));
      const pt = secpPointMultiply(privBig);
      dataBytes[0] = pt.y % 2n === 0n ? 2 : 3;
      const xBytes = hexToBytes(pt.x.toString(16).padStart(64, "0"));
      dataBytes.set(xBytes, 1);
    }
    dataBytes.set(idxBuf, 33);
    return dataBytes;
  }
  function finishBip32Child(parent, IBytes) {
    const IL = IBytes.slice(0, 32);
    const IR = IBytes.slice(32);
    const ilNum = BigInt("0x" + bytesToHex(IL));
    if (ilNum === 0n || ilNum >= SECP256K1_N) {
      throw new Error("Invalid BIP-32 IL scalar derived");
    }
    const ki = secpMod(ilNum + BigInt("0x" + bytesToHex(parent.privateKey)), SECP256K1_N);
    if (ki === 0n) throw new Error("Invalid BIP-32 child key derived");
    return {
      privateKey: hexToBytes(ki.toString(16).padStart(64, "0")),
      chainCode: IR
    };
  }
  function parseBip32PathSegments(pathStr) {
    const parts = String(pathStr || "").trim().split("/");
    if (parts[0] !== "m" || parts.length < 2) {
      throw new Error(`Invalid BIP-32 derivation path: ${pathStr}`);
    }
    return parts.slice(1).map((part) => {
      const m = part.match(/^(\d+)(['hH]?)$/);
      if (!m) throw new Error(`Invalid BIP-32 path segment: ${part}`);
      const index = Number(m[1]);
      if (!Number.isInteger(index) || index < 0 || index >= 2147483648) {
        throw new Error(`BIP-32 index out of range: ${part}`);
      }
      return { index, hardened: Boolean(m[2]) };
    });
  }
  function bip32DerivePath(master, pathStr) {
    const segments = parseBip32PathSegments(pathStr);
    let curr = master;
    for (const { index, hardened } of segments) {
      const dataBytes = buildBip32ChildInput(curr, index, hardened);
      curr = finishBip32Child(curr, cryptoHmacSha512Sync(curr.chainCode, dataBytes));
    }
    return curr;
  }
  async function bip32DerivePathAsync(master, pathStr) {
    const segments = parseBip32PathSegments(pathStr);
    let curr = master;
    for (const { index, hardened } of segments) {
      const dataBytes = buildBip32ChildInput(curr, index, hardened);
      curr = finishBip32Child(curr, await cryptoHmacSha512Async(curr.chainCode, dataBytes));
    }
    return curr;
  }

  // src/infra/crypto/near-mpc.mjs
  var NEAR_MPC_MAINNET_ROOT_KEY = "secp256k1:3tFRbMqmoa6AAALMrEFAYCEoHcqKxeW38YptwowBVBtXK1vo36HDbUWuR6EZmoK4JcH6HDkNMGGqP1ouV7VZUWya";
  var NEAR_MPC_TESTNET_ROOT_KEY = "secp256k1:4NfTiv3UsGahebgTaHyD9vF8KYKMBnfd6kh94mK6xv8fGBiJB8TBtFMP5WWXz6B89Ac1fbpzPwAvoyQebemHFwx3";
  var NEAR_MPC_MAINNET_ED25519_ROOT_KEY = "ed25519:G9hwngxWNKdmqMCmU1Yt6LPhFpayJeKFxyAV1HqMNLtF";
  function parseSecp256k1NearPublicKey(keyStr) {
    const clean = String(keyStr || "").trim().replace(/^secp256k1:/, "");
    const bytes = base58Decode(clean);
    if (bytes.length !== 64) {
      throw new Error(`Expected 64-byte uncompressed NEAR secp256k1 public key, got ${bytes.length}`);
    }
    const hex = bytesToHex(bytes);
    return {
      x: BigInt("0x" + hex.slice(0, 64)),
      y: BigInt("0x" + hex.slice(64, 128))
    };
  }
  function deriveNearMpcSecp256k1Point(nearAccountId, path = "ethereum-1", options = {}) {
    const predecessorId = String(nearAccountId || "").trim().toLowerCase();
    if (!predecessorId) {
      throw new Error("nearAccountId is required for MPC address derivation");
    }
    const cleanPath = String(path || "ethereum-1");
    const network = options && options.network === "testnet" ? "testnet" : "mainnet";
    const signerContract = options && options.signerContract || (network === "testnet" ? "v1.signer-prod.testnet" : "v1.signer");
    const rootKeyStr = options && options.rootPublicKey || (signerContract === "v1.signer-prod.testnet" || network === "testnet" ? NEAR_MPC_TESTNET_ROOT_KEY : NEAR_MPC_MAINNET_ROOT_KEY);
    const hashAlg = options && options.hashAlg || "sha3-256";
    const rootPoint = parseSecp256k1NearPublicKey(rootKeyStr);
    const derivationInput = `near-mpc-recovery v0.1.0 epsilon derivation:${predecessorId},${cleanPath}`;
    const tweakBytes = hashAlg === "sha256" ? sha256Bytes(derivationInput) : sha3_256Bytes(derivationInput);
    const epsilonHex = bytesToHex(tweakBytes);
    const epsilon = BigInt("0x" + epsilonHex) % SECP256K1_N;
    const derivedPoint = secpPointAdd(rootPoint, secpPointMultiply(epsilon));
    if (!derivedPoint) {
      throw new Error("Derived MPC point at infinity");
    }
    const xHex = derivedPoint.x.toString(16).padStart(64, "0");
    const yHex = derivedPoint.y.toString(16).padStart(64, "0");
    const derivedXyBytes = hexToBytes(xHex + yHex);
    return {
      predecessorId,
      path: cleanPath,
      domainId: 0,
      signerContract,
      xBytes: hexToBytes(xHex),
      derivedXyBytes,
      derivedPublicKey: `secp256k1:${base58Encode(derivedXyBytes)}`,
      epsilonHex
    };
  }
  function deriveNearMpcEvmAddress(nearAccountId, path = "ethereum-1", options = {}) {
    const pt = deriveNearMpcSecp256k1Point(nearAccountId, path || "ethereum-1", options);
    const evmHash = keccak256Bytes(pt.derivedXyBytes);
    const mpcEvmAddress = eip55ChecksumAddress(bytesToHex(evmHash.slice(12)));
    return {
      mpcEvmAddress,
      predecessorId: pt.predecessorId,
      path: pt.path,
      domainId: 0,
      signerContract: pt.signerContract,
      derivedPublicKey: pt.derivedPublicKey,
      epsilonHex: pt.epsilonHex
    };
  }
  function deriveNearMpcSolanaAddress(nearAccountId, path = "solana-1", options = {}) {
    const predecessorId = String(nearAccountId || "").trim().toLowerCase();
    if (!predecessorId) {
      throw new Error("nearAccountId is required for MPC Solana address derivation");
    }
    const cleanPath = String(path || "solana-1");
    const network = options && options.network === "testnet" ? "testnet" : "mainnet";
    const signerContract = options && options.signerContract || (network === "testnet" ? "v1.signer-prod.testnet" : "v1.signer");
    const rootKeyStr = options && options.rootPublicKey || NEAR_MPC_MAINNET_ED25519_ROOT_KEY;
    const cleanRoot = String(rootKeyStr).trim().replace(/^ed25519:/, "");
    const rootBytes = base58Decode(cleanRoot);
    if (rootBytes.length !== 32) {
      throw new Error(`Expected 32-byte Ed25519 root public key, got ${rootBytes.length}`);
    }
    const rootPt = edDecodePoint(rootBytes);
    if (!rootPt) {
      throw new Error("Invalid Ed25519 MPC root public key point");
    }
    const derivationInput = `near-mpc-recovery v0.1.0 epsilon derivation:${predecessorId},${cleanPath}`;
    const tweakBytes = sha3_256Bytes(derivationInput);
    const epsilonHex = bytesToHex(tweakBytes);
    const scalar = bytesToLeBigInt(tweakBytes) % ED_L;
    const derivedPt = edAdd(rootPt, edPointScalarMult(scalar, ED_BASE_POINT));
    const derivedBytes = edEncodePoint(derivedPt);
    const mpcSolAddress = base58Encode(derivedBytes);
    return {
      mpcSolAddress,
      predecessorId,
      path: cleanPath,
      domainId: 1,
      signerContract,
      derivedPublicKey: `ed25519:${mpcSolAddress}`,
      epsilonHex
    };
  }
  function deriveNearMpcPearlAddress(nearAccountId, path = "pearl-1", options = {}) {
    const pt = deriveNearMpcSecp256k1Point(nearAccountId, path || "pearl-1", options);
    const mpcPearlAddress = encodeBech32m("prl", 1, pt.xBytes);
    return {
      mpcPearlAddress,
      predecessorId: pt.predecessorId,
      path: pt.path,
      domainId: 0,
      signerContract: pt.signerContract,
      derivedPublicKey: pt.derivedPublicKey,
      epsilonHex: pt.epsilonHex
    };
  }
  function deriveNearMpcBitcoinAddress(nearAccountId, path = "bitcoin-1", options = {}) {
    const pt = deriveNearMpcSecp256k1Point(nearAccountId, path || "bitcoin-1", options);
    const mpcBtcAddress = encodeBech32m("bc", 1, pt.xBytes);
    return {
      mpcBtcAddress,
      predecessorId: pt.predecessorId,
      path: pt.path,
      domainId: 0,
      signerContract: pt.signerContract,
      derivedPublicKey: pt.derivedPublicKey,
      epsilonHex: pt.epsilonHex
    };
  }
  var _mpcAllCache = /* @__PURE__ */ new Map();
  function deriveNearMpcAllAddresses(nearAccountId, options = {}) {
    const normId = String(nearAccountId || "").trim().toLowerCase();
    const cacheKey = `${normId}|${JSON.stringify(options || {})}`;
    if (_mpcAllCache.has(cacheKey)) {
      return _mpcAllCache.get(cacheKey);
    }
    const evm = deriveNearMpcEvmAddress(normId, options && options.evmPath || "ethereum-1", options);
    const sol = deriveNearMpcSolanaAddress(normId, options && options.solPath || "solana-1", options);
    const out = {
      nearAccountId: evm.predecessorId,
      evmAddress: evm.mpcEvmAddress,
      solAddress: sol.mpcSolAddress,
      details: { evm, sol }
    };
    if (options && options.includeLegacy === true) {
      const pearl = deriveNearMpcPearlAddress(normId, options.pearlPath || "pearl-1", options);
      const btc = deriveNearMpcBitcoinAddress(normId, options.btcPath || "bitcoin-1", options);
      out.pearlAddress = pearl.mpcPearlAddress;
      out.btcAddress = btc.mpcBtcAddress;
      out.details.pearl = pearl;
      out.details.btc = btc;
    }
    if (_mpcAllCache.size >= 64) _mpcAllCache.clear();
    _mpcAllCache.set(cacheKey, out);
    return out;
  }

  // src/infra/crypto/derive.mjs
  function assertNonEmptyMnemonic(words) {
    const str = normalizeMnemonicInput(words);
    if (!str) throw new Error("Mnemonic phrase cannot be empty");
    return str;
  }
  function deriveNearFromSeed(words, accountIndex = 0) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
    const { key, pubBytes, secret64 } = slip0010Ed25519DeriveFromSeedBytesSync(seedBytes, [44, 397, accountIndex]);
    return {
      nearAddress: bytesToHex(pubBytes),
      nearPublicKey: `ed25519:${base58Encode(pubBytes)}`,
      nearPrivateKey: `ed25519:${base58Encode(secret64)}`,
      nearPrivateSeedHex: bytesToHex(key),
      path: `m/44'/397'/${accountIndex}'`
    };
  }
  async function deriveNearFromSeedBytesAsync(seedBytes, accountIndex = 0) {
    const { key, pubBytes, secret64 } = await slip0010Ed25519DeriveFromSeedBytesAsync(seedBytes, [
      44,
      397,
      accountIndex
    ]);
    return {
      nearAddress: bytesToHex(pubBytes),
      nearPublicKey: `ed25519:${base58Encode(pubBytes)}`,
      nearPrivateKey: `ed25519:${base58Encode(secret64)}`,
      nearPrivateSeedHex: bytesToHex(key),
      path: `m/44'/397'/${accountIndex}'`
    };
  }
  async function deriveNearFromSeedAsync(words, accountIndex = 0) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    return deriveNearFromSeedBytesAsync(seedBytes, accountIndex);
  }
  async function deriveSolanaFromSeedBytesAsync(seedBytes, accountIndex = 0) {
    const { key, pubBytes, secret64 } = await slip0010Ed25519DeriveFromSeedBytesAsync(seedBytes, [
      44,
      501,
      accountIndex,
      0
    ]);
    const solAddress = base58Encode(pubBytes);
    return {
      solAddress,
      solPublicKey: solAddress,
      solPrivateKey: base58Encode(secret64),
      solPrivateSeedHex: bytesToHex(key),
      path: `m/44'/501'/${accountIndex}'/0'`
    };
  }
  async function deriveSolanaFromSeedAsync(words, accountIndex = 0) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    return deriveSolanaFromSeedBytesAsync(seedBytes, accountIndex);
  }
  async function deriveEvmFromSeedBytesAsync(seedBytes, path = "m/44'/60'/0'/0/0") {
    const master = await bip32DeriveMasterKeyAsync(seedBytes);
    const child = await bip32DerivePathAsync(master, path);
    const d = BigInt("0x" + bytesToHex(child.privateKey));
    const P = secpPointMultiply(d);
    const xHex = P.x.toString(16).padStart(64, "0");
    const yHex = P.y.toString(16).padStart(64, "0");
    const pubHex = xHex + yHex;
    const hash = keccak256Bytes(hexToBytes(pubHex));
    const addrHex = bytesToHex(hash.slice(12));
    return {
      address: eip55ChecksumAddress(addrHex),
      privateKeyHex: `0x${bytesToHex(child.privateKey)}`,
      pubkeyHex: `0x04${pubHex}`,
      path
    };
  }
  async function deriveEvmFromSeedAsync(words, path = "m/44'/60'/0'/0/0") {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    return deriveEvmFromSeedBytesAsync(seedBytes, path);
  }
  function derivePearlFromSeed(words, path = "m/86'/808276'/0'/0/0", useTapTweak = true) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
    const master = bip32DeriveMasterKey(seedBytes);
    const child = bip32DerivePath(master, path);
    return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, "prl");
  }
  async function derivePearlFromSeedAsync(words, path = "m/86'/808276'/0'/0/0", useTapTweak = true) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    const master = await bip32DeriveMasterKeyAsync(seedBytes);
    const child = await bip32DerivePathAsync(master, path);
    return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, "prl");
  }
  function deriveBitcoinFromSeed(words, path = "m/86'/0'/0'/0/0", useTapTweak = true) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = cryptoPbkdf2Sync(mnemonicStr);
    const master = bip32DeriveMasterKey(seedBytes);
    const child = bip32DerivePath(master, path);
    return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, "bc");
  }
  async function deriveBitcoinFromSeedAsync(words, path = "m/86'/0'/0'/0/0", useTapTweak = true) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    const master = await bip32DeriveMasterKeyAsync(seedBytes);
    const child = await bip32DerivePathAsync(master, path);
    return privateKeyToTaprootAddress(child.privateKey, useTapTweak, path, "bc");
  }
  async function deriveCandidatePearlAddressesAsync(words) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    const master = await bip32DeriveMasterKeyAsync(seedBytes);
    const tweakedPaths = [
      "m/86'/808276'/0'/0/0",
      "m/86'/808276'/0'/0/1",
      "m/86'/808276'/0'/0/2",
      "m/86'/808276'/0'/0/3",
      "m/86'/0'/0'/0/0",
      "m/44'/808276'/0'/0/0",
      "m/44'/0'/0'/0/0"
    ];
    const results = [];
    for (const p of tweakedPaths) {
      const child = await bip32DerivePathAsync(master, p);
      results.push(privateKeyToTaprootAddress(child.privateKey, true, p, "prl"));
    }
    for (const p of ["m/86'/808276'/0'/0/0", "m/86'/0'/0'/0/0"]) {
      const child = await bip32DerivePathAsync(master, p);
      results.push(privateKeyToTaprootAddress(child.privateKey, false, `${p} (untweaked)`, "prl"));
    }
    return results;
  }
  async function deriveAllChainKeysAsync(words) {
    const mnemonicStr = assertNonEmptyMnemonic(words);
    const seedBytes = await cryptoPbkdf2Async(mnemonicStr);
    const master = await bip32DeriveMasterKeyAsync(seedBytes);
    const [near, pearlChild, btcChild] = await Promise.all([
      deriveNearFromSeedBytesAsync(seedBytes, 0),
      bip32DerivePathAsync(master, "m/86'/808276'/0'/0/0"),
      bip32DerivePathAsync(master, "m/86'/0'/0'/0/0")
    ]);
    const pearl = privateKeyToTaprootAddress(pearlChild.privateKey, true, "m/86'/808276'/0'/0/0", "prl");
    const btc = privateKeyToTaprootAddress(btcChild.privateKey, true, "m/86'/0'/0'/0/0", "bc");
    const evmMpc = deriveNearMpcEvmAddress(near.nearAddress, "ethereum-1");
    const solMpc = deriveNearMpcSolanaAddress(near.nearAddress, "solana-1");
    const mpc = {
      nearAccountId: evmMpc.predecessorId,
      evmAddress: evmMpc.mpcEvmAddress,
      solAddress: solMpc.mpcSolAddress,
      details: { evm: evmMpc, sol: solMpc }
    };
    return {
      near,
      pearl,
      btc,
      mpc,
      nearAddress: near.nearAddress,
      nearPublicKey: near.nearPublicKey,
      nearPrivateKey: near.nearPrivateKey,
      nearPrivateSeedHex: near.nearPrivateSeedHex,
      evmAddress: evmMpc.mpcEvmAddress,
      mpcEvmAddress: evmMpc.mpcEvmAddress,
      solAddress: solMpc.mpcSolAddress,
      mpcSolAddress: solMpc.mpcSolAddress,
      solPublicKey: solMpc.mpcSolAddress,
      pearlAddress: pearl.address,
      pearlPrivateKeyHex: pearl.privateKeyHex,
      pearlTweakedPrivateKeyHex: pearl.tweakedPrivateKeyHex,
      btcAddress: btc.address,
      btcPrivateKeyHex: btc.privateKeyHex,
      btcTweakedPrivateKeyHex: btc.tweakedPrivateKeyHex
    };
  }

  // src/infra/crypto/nep413.mjs
  var NEP413_TAG_PREFIX = encodeU32LE(2 ** 31 + 413);
  async function signNep413IntentMessageAsync({
    message,
    recipient = "intents.near",
    nonceBytes,
    callbackUrl = null,
    nearPrivateSeedHex,
    nearPublicKey
  }) {
    if (typeof message !== "string") {
      throw new Error("NEP-413 message must be a string");
    }
    let nonce;
    if (nonceBytes === void 0 || nonceBytes === null) {
      nonce = getRandomBytes(32);
    } else if (typeof nonceBytes === "string") {
      nonce = base64ToBytes(nonceBytes);
    } else {
      nonce = toUint8Array(nonceBytes);
    }
    if (nonce.length !== 32) {
      throw new Error(`NEP-413 nonce must be exactly 32 bytes, got ${nonce.length}`);
    }
    const callbackPart = callbackUrl ? concatUint8Arrays([new Uint8Array([1]), encodeBorshString(callbackUrl)]) : new Uint8Array([0]);
    const payload = concatUint8Arrays([encodeBorshString(message), nonce, encodeBorshString(recipient), callbackPart]);
    const toHash = concatUint8Arrays([NEP413_TAG_PREFIX, payload]);
    const digest = await sha256BytesAsync(toHash);
    const sigBytes = await ed25519SignAsync(digest, nearPrivateSeedHex);
    let resolvedPublicKey = nearPublicKey;
    if (!resolvedPublicKey) {
      const pubBytes = await ed25519PublicKeyFromSeedAsync(nearPrivateSeedHex);
      resolvedPublicKey = `ed25519:${base58Encode(pubBytes)}`;
    }
    return {
      signature: `ed25519:${base58Encode(sigBytes)}`,
      publicKey: resolvedPublicKey,
      nonceBase64: bytesToBase64(nonce),
      message,
      recipient,
      payloadHashHex: bytesToHex(digest)
    };
  }

  // src/infra/crypto/index.mjs
  var crypto = {
    // 1. BIP-39 助记词与种子
    getBip39Wordlist,
    getBip39WordSet,
    generateMnemonic,
    validateMnemonic,
    cryptoPbkdf2Async,
    cryptoPbkdf2Sync,
    cryptoHmacSha512Async,
    cryptoHmacSha512Sync,
    // 2. 编码与哈希原语
    sha256Bytes,
    sha256BytesAsync,
    sha512Bytes,
    sha512BytesAsync,
    keccak256Bytes,
    sha3_256Bytes,
    base58Encode,
    base58Decode,
    base58CheckDecode,
    encodeBech32m,
    decodeBech32,
    decodeBech32m,
    validatePearlAddress,
    eip55ChecksumAddress,
    validateChainAddress,
    detectAddressNetwork,
    bytesToHex,
    hexToBytes,
    bytesToBase64,
    base64ToBytes,
    // 3. 多链密钥派生
    deriveNearFromSeedAsync,
    deriveNearFromSeed,
    deriveSolanaFromSeedAsync,
    deriveEvmFromSeedAsync,
    derivePearlFromSeedAsync,
    derivePearlFromSeed,
    deriveBitcoinFromSeedAsync,
    deriveBitcoinFromSeed,
    deriveCandidatePearlAddressesAsync,
    deriveAllChainKeysAsync,
    taggedHash,
    signSchnorrBip340,
    verifySchnorrBip340,
    // 4. Ed25519 / Borsh / NEP-413
    ed25519PublicKeyFromSeedAsync,
    ed25519SignAsync,
    ed25519VerifyAsync,
    encodeBorshString,
    encodeU32LE,
    encodeU64LE,
    encodeU128LE,
    concatUint8Arrays,
    signNep413IntentMessageAsync,
    // 5. NEAR Chain Signatures（v1.signer MPC）
    NEAR_MPC_MAINNET_ROOT_KEY,
    NEAR_MPC_TESTNET_ROOT_KEY,
    NEAR_MPC_MAINNET_ED25519_ROOT_KEY,
    secpPointAdd,
    secpPointMultiply,
    deriveNearMpcEvmAddress,
    deriveNearMpcSolanaAddress,
    deriveNearMpcPearlAddress,
    deriveNearMpcBitcoinAddress,
    deriveNearMpcAllAddresses
  };

  // src/infra/lazy-script-loader.mjs
  var DEFAULT_SCRIPT_TIMEOUT_MS = 12e3;
  var MIN_SCRIPT_TIMEOUT_MS = 1e3;
  var SCRIPT_GLOBAL_SENTINELS = Object.freeze([
    Object.freeze({ srcPart: "ethers", globalName: "ethers" }),
    Object.freeze({ srcPart: "qrcode", globalName: "QRCode" }),
    Object.freeze({ srcPart: "mining-pro", globalName: "NearCAMining" }),
    Object.freeze({ srcPart: "walletconnect", globalName: "PearlWalletConnect" }),
    Object.freeze({ srcPart: "jsqr-lazy", globalName: "jsQR" })
  ]);
  function scriptSrcBase(src) {
    return String(src === null || src === void 0 ? "" : src).split("?")[0];
  }
  function resolveScriptTimeoutMs(timeoutMs) {
    return Math.max(MIN_SCRIPT_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_SCRIPT_TIMEOUT_MS);
  }
  function hasScriptGlobalSentinel(baseSrc, scope) {
    if (!scope) return false;
    const src = String(baseSrc || "");
    return SCRIPT_GLOBAL_SENTINELS.some(
      ({ srcPart, globalName }) => src.includes(srcPart) && Boolean(scope[globalName])
    );
  }
  function createLazyScriptLoader(ports = {}) {
    const cache = /* @__PURE__ */ new Map();
    const call = (name, ...args) => typeof ports[name] === "function" ? ports[name](...args) : void 0;
    const setTimeoutFn = typeof ports.setTimeout === "function" ? ports.setTimeout : typeof setTimeout === "function" ? setTimeout : null;
    const clearTimeoutFn = typeof ports.clearTimeout === "function" ? ports.clearTimeout : typeof clearTimeout === "function" ? clearTimeout : null;
    function load(src, timeoutMs = DEFAULT_SCRIPT_TIMEOUT_MS) {
      if (!call("getDocument")) return Promise.resolve(false);
      if (cache.has(src)) return cache.get(src);
      const baseSrc = scriptSrcBase(src);
      const existing = call("queryExisting", baseSrc) || null;
      if (existing) {
        if (call("isLoaded", existing)) return Promise.resolve(true);
        if (hasScriptGlobalSentinel(baseSrc, call("getScope"))) {
          call("markLoaded", existing);
          return Promise.resolve(true);
        }
      }
      const promise = new Promise((resolve, reject) => {
        const targetScript = existing || call("createElement", "script");
        let settled = false;
        let timer = null;
        let detach = null;
        const cleanup = () => {
          if (timer && clearTimeoutFn) {
            clearTimeoutFn(timer);
            timer = null;
          }
          if (typeof detach === "function") {
            const fn = detach;
            detach = null;
            try {
              fn();
            } catch (_) {
            }
          }
        };
        const removeInjectedTag = () => {
          if (!existing) call("removeScript", targetScript);
        };
        const handleLoadSuccess = () => {
          if (settled) return;
          settled = true;
          cleanup();
          call("markLoaded", targetScript);
          resolve(true);
        };
        const handleLoadError = () => {
          if (settled) return;
          settled = true;
          cleanup();
          cache.delete(src);
          removeInjectedTag();
          reject(new Error(`Failed to load ${src}`));
        };
        const handleTimeout = () => {
          if (settled) return;
          settled = true;
          cleanup();
          cache.delete(src);
          removeInjectedTag();
          reject(new Error(`Timed out loading ${src}`));
        };
        if (setTimeoutFn) {
          timer = setTimeoutFn(handleTimeout, resolveScriptTimeoutMs(timeoutMs));
          if (timer && typeof timer.unref === "function") timer.unref();
        }
        detach = call("attachHandlers", targetScript, handleLoadSuccess, handleLoadError) || null;
        if (!existing) {
          call("setSrc", targetScript, src);
          call("appendScript", targetScript);
        }
      });
      cache.set(src, promise);
      return promise;
    }
    return {
      load,
      /** 只供测试/诊断：主动逐出某条缓存（正常路径由失败/超时自动逐出）。 */
      clear(src) {
        cache.delete(src);
      },
      pendingCount() {
        return cache.size;
      }
    };
  }

  // src/infra/sheet-registry.mjs
  function createSheetRegistry() {
    const stack = [];
    const lastIndexOf = (id) => {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i] === id) return i;
      }
      return -1;
    };
    const snapshot = (extra = {}) => Object.assign({
      openIds: stack.slice(),
      top: stack.length ? stack[stack.length - 1] : null,
      scrollLockCount: stack.length,
      scrollLocked: stack.length > 0
    }, extra);
    function close(id) {
      const index = lastIndexOf(id);
      if (index === -1) return snapshot({ closed: false, closedId: null });
      stack.splice(index, 1);
      return snapshot({ closed: true, closedId: id });
    }
    function closeAll() {
      const closedIds = stack.slice().reverse();
      stack.length = 0;
      return snapshot({ closedIds });
    }
    return {
      /** 打开登记：已存在则移到栈顶；返回打开后的快照。 */
      open(id) {
        if (!id) return snapshot({ opened: false, reopened: false, closed: [] });
        const index = lastIndexOf(id);
        if (index !== -1) {
          stack.splice(index, 1);
          stack.push(id);
          return snapshot({ opened: true, reopened: true, closed: [] });
        }
        stack.push(id);
        return snapshot({ opened: true, reopened: false, closed: [] });
      },
      /** 关闭登记：不在栈里返回 closed:false（幂等）。 */
      close,
      /** 关闭栈顶（等价旧的「关闭最上面那层」）。 */
      closeTop() {
        if (!stack.length) return snapshot({ closed: false, closedId: null });
        return close(stack[stack.length - 1]);
      },
      /** 全部关闭，返回按栈顶→栈底排列的关闭顺序。 */
      closeAll,
      isOpen(id) {
        return lastIndexOf(id) !== -1;
      },
      openIds() {
        return stack.slice();
      },
      top() {
        return stack.length ? stack[stack.length - 1] : null;
      },
      size() {
        return stack.length;
      },
      scrollLockCount() {
        return stack.length;
      },
      isScrollLocked() {
        return stack.length > 0;
      }
    };
  }
  function planSheetOpen(openIds, nextId) {
    const current = Array.isArray(openIds) ? openIds.filter(Boolean) : [];
    const top = current.length ? current[current.length - 1] : null;
    if (!nextId) return { closeIds: [], openIds: current.slice(), top, scrollLockCount: current.length };
    const closeIds = current.filter((id) => id !== nextId).reverse();
    return {
      closeIds,
      openIds: [nextId],
      top: nextId,
      scrollLockCount: 1
    };
  }
  function shouldLockSheetScroll(openIds) {
    return Array.isArray(openIds) ? openIds.filter(Boolean).length > 0 : Number(openIds) > 0;
  }
  return __toCommonJS(index_exports);
})();
if (typeof globalThis !== 'undefined') globalThis.NearCAInfra = NearCAInfra;
if (typeof module !== 'undefined' && module.exports) module.exports = NearCAInfra;
