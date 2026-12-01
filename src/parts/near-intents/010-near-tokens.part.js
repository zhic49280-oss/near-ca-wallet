  // 代币目录（src/infra/token-catalog.mjs）与 NEAR/Jupiter 编排（src/domain/swap/intents-tokens-utils.mjs）薄 delegate。
  function getTokenCatalog() {
    const infra = getInfra();
    if (!infra || typeof infra.normalizeNep141ContractsInput !== 'function') {
      throw new Error('NEAR token catalog unavailable (src/infra.js missing); run npm run build');
    }
    return infra;
  }

  const _tokenCatalogAtLoad = getInfra() || {};
  const DEFAULT_NEAR_NEP141_CONTRACTS = _tokenCatalogAtLoad.DEFAULT_NEAR_NEP141_CONTRACTS || Object.freeze({});
  const SOL_DEXSCREENER_MINTS = _tokenCatalogAtLoad.SOL_DEXSCREENER_MINTS || Object.freeze([]);
  const EVM_NATIVE_SENTINEL_LOWER = _tokenCatalogAtLoad.EVM_NATIVE_SENTINEL_LOWER || '';
  const DEAD_ONECLICK_SYMBOL_REGEX = _tokenCatalogAtLoad.DEAD_ONECLICK_SYMBOL_REGEX || /(?!)/;

  function normalizeNep141ContractsInput(contractsMap) {
    return getTokenCatalog().normalizeNep141ContractsInput(contractsMap, resolveTokenDecimals);
  }
  function isExcludedAutoNearContract(contractId) {
    return getTokenCatalog().isExcludedAutoNearContract(contractId);
  }
  function normalizeDefuseToken(item) {
    return getTokenCatalog().normalizeTokenRecord(item, { networkLabels: getNetworkLabels() });
  }

  const _nearFtMetaCache = new Map();
  const _nearFtIconCache = new Map();

  function fetchNearTokenMetadataOnChain(contractId) {
    return requireNearIntentsClient('fetchNearTokenMetadataOnChainClient', './domain/swap/intents-tokens-meta.mjs').fetchNearTokenMetadataOnChainClient({
      contractId,
      nearRpcQuery: nearRpcQueryWithFallback,
      registry: getTokenRegistry(),
      cache: _nearFtMetaCache
    });
  }

  function fetchNearNep141Balances(nearAccountId, contractsMap = DEFAULT_NEAR_NEP141_CONTRACTS) {
    return requireNearIntentsClient('fetchNearNep141BalancesClient', './domain/swap/intents-tokens-utils.mjs').fetchNearNep141BalancesClient({
      nearAccountId,
      contractsMap,
      defaultContracts: DEFAULT_NEAR_NEP141_CONTRACTS,
      fastNearApiUrl: FASTNEAR_API_URL,
      fetchJson: fetchJsonWithTimeout,
      nearRpcQuery: nearRpcQueryWithFallback,
      isUnknownNearAccount: isUnknownNearAccountError,
      normalizeContractsInput: normalizeNep141ContractsInput,
      isExcludedAutoContract: isExcludedAutoNearContract,
      fromBaseUnits,
      resolveTokenDecimals,
      registry: getTokenRegistry(),
      cachedDefuseTokens: _cachedDefuseTokens,
      metaCache: _nearFtMetaCache
    });
  }

  function fetchIntentsUnifiedBalances(nearAccountId, assetIds = []) {
    return requireNearIntentsClient('fetchIntentsUnifiedBalancesClient', './domain/swap/intents-tokens-utils.mjs').fetchIntentsUnifiedBalancesClient({
      nearAccountId,
      assetIds,
      intentsContractId: INTENTS_CONTRACT_ID,
      nearRpcQuery: nearRpcQueryWithFallback,
      fromBaseUnits,
      resolveTokenDecimals
    });
  }

  function fetchNearFtMetadataIcons(nearTokens, sanitizeImg) {
    return requireNearIntentsClient('fetchNearFtMetadataIconsClient', './domain/swap/intents-tokens-meta.mjs').fetchNearFtMetadataIconsClient({
      nearTokens,
      sanitizeImg,
      catalog: getTokenCatalog(),
      nearRpcQuery: nearRpcQueryWithFallback,
      iconCache: _nearFtIconCache
    });
  }

  function searchJupiterTokensV2(query) {
    return requireNearIntentsClient('searchJupiterTokensV2Client', './domain/swap/intents-tokens-meta.mjs').searchJupiterTokensV2Client({
      query,
      jupiterBaseUrl: JUPITER_BASE_URL,
      fetchJson: fetchJsonWithTimeout,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      registry: getTokenRegistry()
    });
  }
