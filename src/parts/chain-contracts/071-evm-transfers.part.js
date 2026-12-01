  // ==================== EVM DEX 报价与执行（薄 delegate） ====================
  function normalizeArcUsdcParams(params = {}) {
    return evmChainsCall('normalizeArcUsdcParams', [params]);
  }

  async function quoteArcNetworkDexSwap(params = {}) {
    return quoteEvmDexSwap({ ...params, chainKey: 'arc' });
  }

  async function quoteEvmDexSwap(params = {}) {
    return evmChainsCall('quoteEvmDexSwapFlow', [{
      feeReceiver: DEFAULT_EVM_FEE_RECEIVER,
      ...params,
      evmChains: EVM_CHAINS,
      aggCooldownStore: _aggCooldownUntil,
      withQuoteCacheAndDedup,
      fetchJson: fetchJsonWithTimeout,
      raceWithGraceWindow,
      fromBaseUnits,
      openOceanApiUrl: OPENOCEAN_API_URL,
      lifiApiUrl: LIFI_API_URL,
      translate: t
    }]);
  }

  async function executeEvmDexSwap(params = {}) {
    return evmChainsCall('executeEvmDexSwapFlow', [{
      feeReceiver: DEFAULT_EVM_FEE_RECEIVER,
      ...params,
      evmChains: EVM_CHAINS,
      aggCooldownStore: _aggCooldownUntil,
      fetchJson: fetchJsonWithTimeout,
      fromBaseUnits,
      validateBalance: validateSufficientChainBalance,
      resolveChainBalance: resolveWalletChainBalance,
      fetchNativeAndErc20Balance: fetchEvmNativeAndErc20Balance,
      ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
      sendContractCall: sendEvmContractCall,
      toFriendlyError: toUserFriendlyError,
      openOceanApiUrl: OPENOCEAN_API_URL,
      lifiApiUrl: LIFI_API_URL,
      translate: t
    }]);
  }

  async function executeEvmRawSteps(params = {}) {
    return evmChainsCall('executeEvmRawStepsFlow', [{
      ...params,
      evmChains: EVM_CHAINS,
      ensureWalletSigningKeys: ensureWalletSigningKeysAsync,
      sendEvmSteps: sendEvmStepsOnChains,
      translate: t
    }]);
  }
