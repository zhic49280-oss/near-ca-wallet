  // 薄壳（C-SHELL 收口）：代币目录常量与转发；实现见 src/domain/swap/intents-tokens-host.mjs。
  const _tokenCatalogAtLoad = getInfra() || {};
  const DEFAULT_NEAR_NEP141_CONTRACTS = _tokenCatalogAtLoad.DEFAULT_NEAR_NEP141_CONTRACTS || Object.freeze({});
  const SOL_DEXSCREENER_MINTS = _tokenCatalogAtLoad.SOL_DEXSCREENER_MINTS || Object.freeze([]);
  const EVM_NATIVE_SENTINEL_LOWER = _tokenCatalogAtLoad.EVM_NATIVE_SENTINEL_LOWER || '';
  const DEAD_ONECLICK_SYMBOL_REGEX = _tokenCatalogAtLoad.DEAD_ONECLICK_SYMBOL_REGEX || /(?!)/;
  Object.assign(_intentsConsts, { DEFAULT_NEAR_NEP141_CONTRACTS, SOL_DEXSCREENER_MINTS, EVM_NATIVE_SENTINEL_LOWER, DEAD_ONECLICK_SYMBOL_REGEX });
  const _tokensHost = () => intentsHosts().tokens;
  const fetchNearNep141Balances = (...args) => _tokensHost().fetchNearNep141Balances(...args);
  const fetchIntentsUnifiedBalances = (...args) => _tokensHost().fetchIntentsUnifiedBalances(...args);
  const searchJupiterTokensV2 = (...args) => _tokensHost().searchJupiterTokensV2(...args);
