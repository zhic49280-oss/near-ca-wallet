// Domain 层 · 旧分片 src/parts/near-intents/010 的过渡宿主（C-SHELL 收口）。
// 迁移期说明：实现从 src/parts 原样搬入，删除 src/parts 后本文件就是唯一实现落点。
// 依赖规则：只依赖注入的 rt / peers / consts 与全局桥，不 import UI/Domain/旧全局。

import type { HostBag, HostFn } from './intents-host-types.ts';

export function createIntentsTokensHost(opts: { rt: HostBag; consts?: Record<string, unknown> }, peers: HostBag): Record<string, unknown> {
  const { rt } = opts || {};
  const { getInfra, FASTNEAR_API_URL, INTENTS_CONTRACT_ID, JUPITER_BASE_URL, DEFAULT_TIMEOUT_MS, requireNearIntentsClient, getTokenRegistry, getNetworkLabels, fromBaseUnits, fetchJsonWithTimeout, resolveTokenDecimals, isUnknownNearAccountError, nearRpcQueryWithFallback } = rt;
  const { consts } = opts || {};
  const { DEFAULT_NEAR_NEP141_CONTRACTS, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX } = consts || {};
    // 代币目录（src/infra/token-catalog.mjs）与 NEAR/Jupiter 编排（src/domain/swap/intents-tokens-utils.ts）薄 delegate。
    const requireClient = requireNearIntentsClient as unknown as (propName: string, relPath: string) => Record<string, HostFn>;
    function getTokenCatalog(): Record<string, HostFn> {
      const infra = getInfra() as Record<string, HostFn> | null;
      if (!infra || typeof infra.normalizeNep141ContractsInput !== 'function') {
        throw new Error('NEAR token catalog unavailable (src/infra.js missing); run npm run build');
      }
      return infra as Record<string, HostFn>;
    }

    const _tokenCatalogAtLoad = getInfra() || {};
    function normalizeNep141ContractsInput(contractsMap: unknown) {
      return getTokenCatalog().normalizeNep141ContractsInput(contractsMap, resolveTokenDecimals);
    }
    function isExcludedAutoNearContract(contractId: unknown) {
      return getTokenCatalog().isExcludedAutoNearContract(contractId);
    }
    function normalizeDefuseToken(item: unknown) {
      return getTokenCatalog().normalizeTokenRecord(item, { networkLabels: getNetworkLabels() });
    }

    const _nearFtMetaCache = new Map();
    const _nearFtIconCache = new Map();

    function fetchNearTokenMetadataOnChain(contractId: unknown) {
      return requireClient('fetchNearTokenMetadataOnChainClient', './domain/swap/intents-tokens-meta.mjs').fetchNearTokenMetadataOnChainClient({
        contractId,
        nearRpcQuery: nearRpcQueryWithFallback,
        registry: getTokenRegistry(),
        cache: _nearFtMetaCache
      });
    }

    function fetchNearNep141Balances(nearAccountId: unknown, contractsMap: unknown = DEFAULT_NEAR_NEP141_CONTRACTS) {
      return requireClient('fetchNearNep141BalancesClient', './domain/swap/intents-tokens-utils.ts').fetchNearNep141BalancesClient({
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
        cachedDefuseTokens: rt.getCachedDefuseTokens(),
        metaCache: _nearFtMetaCache
      });
    }

    function fetchIntentsUnifiedBalances(nearAccountId: unknown, assetIds: unknown = []) {
      return requireClient('fetchIntentsUnifiedBalancesClient', './domain/swap/intents-tokens-utils.ts').fetchIntentsUnifiedBalancesClient({
        nearAccountId,
        assetIds,
        intentsContractId: INTENTS_CONTRACT_ID,
        nearRpcQuery: nearRpcQueryWithFallback,
        fromBaseUnits,
        resolveTokenDecimals
      });
    }

    function fetchNearFtMetadataIcons(nearTokens: unknown, sanitizeImg: unknown) {
      return requireClient('fetchNearFtMetadataIconsClient', './domain/swap/intents-tokens-meta.mjs').fetchNearFtMetadataIconsClient({
        nearTokens,
        sanitizeImg,
        catalog: getTokenCatalog(),
        nearRpcQuery: nearRpcQueryWithFallback,
        iconCache: _nearFtIconCache
      });
    }

    function searchJupiterTokensV2(query: unknown) {
      return requireClient('searchJupiterTokensV2Client', './domain/swap/intents-tokens-meta.mjs').searchJupiterTokensV2Client({
        query,
        jupiterBaseUrl: JUPITER_BASE_URL,
        fetchJson: fetchJsonWithTimeout,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        registry: getTokenRegistry()
      });
    }
  return { DEFAULT_NEAR_NEP141_CONTRACTS, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX, getTokenCatalog, _tokenCatalogAtLoad, normalizeNep141ContractsInput, isExcludedAutoNearContract, normalizeDefuseToken, _nearFtMetaCache, _nearFtIconCache, fetchNearTokenMetadataOnChain, fetchNearNep141Balances, fetchIntentsUnifiedBalances, fetchNearFtMetadataIcons, searchJupiterTokensV2 };
}
