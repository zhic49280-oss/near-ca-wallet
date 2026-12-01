  // 跨链中继薄 delegate（决策在 src/domain/swap/relay.mjs & relay-exec.mjs，编排在 intents-relay-client.mjs）。
  let _relayDomainCache;
  const _relayDomainWarned = {};
  const _relayCooldownState = { until: 0 };
  const _relayDeduperState = { deduper: null };

  function getRelayDomain() {
    if (_relayDomainCache) return _relayDomainCache;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (bridge && typeof bridge.selectRelayQuote === 'function') return (_relayDomainCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.selectRelayQuote === 'function') return (_relayDomainCache = fw);
    const mod = safeRequire('./domain/swap/relay.mjs');
    return mod && typeof mod.selectRelayQuote === 'function' ? (_relayDomainCache = mod) : null;
  }

  function warnRelayDomainFallback(feature) {
    if (_relayDomainWarned[feature]) return;
    _relayDomainWarned[feature] = true;
    console.warn(`[relay] Domain ${feature} unavailable; using legacy path`);
  }

  function getRelayExecDomain() {
    const domain = getRelayDomain();
    if (domain && typeof domain.classifyLegacyRelayRoute === 'function' && typeof domain.normalizeArcAssetContract === 'function') return domain;
    const mod = safeRequire('./domain/swap/relay-exec.mjs');
    if (mod && typeof mod.classifyLegacyRelayRoute === 'function') return mod;
    warnRelayDomainFallback('relayExec');
    return null;
  }

  function _execQuoteCrossChainWithDexRelay(params = {}) {
    return requireNearIntentsClient('execQuoteCrossChainWithDexRelayClient', './domain/swap/intents-relay-client.mjs').execQuoteCrossChainWithDexRelayClient(params, {
      relayDomain: getRelayDomain(),
      warnFallback: warnRelayDomainFallback,
      legacyQuote: quoteCrossChainWithDexRelayLegacy,
      quoteSmartHubRoute,
      quoteNearcomConfidentialSwap,
      resolveOneClickAssetId,
      translate: t
    });
  }

  function quoteCrossChainWithDexRelayLegacy(params = {}) {
    return requireNearIntentsClient('quoteCrossChainWithDexRelayLegacyClient', './domain/swap/intents-relay-client.mjs').quoteCrossChainWithDexRelayLegacyClient(params, {
      execDomain: getRelayExecDomain(),
      contracts: getContractsHelper(),
      resolveOneClickAssetId,
      resolveTokenDecimals,
      fromBaseUnits,
      quoteBestNearPairSwap,
      quoteIntentSwapOrWithdraw,
      quoteCompositePrlSwap,
      quoteRelayBridge,
      quoteLifiBridge,
      arcBridgeEvmChains: ARC_BRIDGE_EVM_CHAINS,
      arcUsdcContract: ARC_USDC_CONTRACT,
      baseUsdc1ClickId: BASE_USDC_1CLICK_ID,
      baseUsdcEvm: BASE_USDC_EVM,
      translate: t
    });
  }

  function signAndPublishNep413Intent(params = {}) {
    return requireNearIntentsClient('signAndPublishNep413IntentClient', './domain/swap/intents-relay-publish.mjs').signAndPublishNep413IntentClient(params, {
      relayDomain: getRelayDomain(),
      warnFallback: warnRelayDomainFallback,
      getCryptoEngine,
      getContractsEngine,
      fetchJson: fetchJsonWithTimeout,
      solverRelayUrl: SOLVER_RELAY_URL,
      intentsContractId: INTENTS_CONTRACT_ID,
      cooldownState: _relayCooldownState,
      translate: t
    });
  }

  function fetchSwapOrderStatus(depositAddress) {
    return requireNearIntentsClient('fetchSwapOrderStatusClient', './domain/swap/intents-relay-publish.mjs').fetchSwapOrderStatusClient(depositAddress, {
      getOneClickService,
      warnUnavailable: warnOneClickInfraFallback,
      relayDomain: getRelayDomain(),
      translate: t
    });
  }

  function submitExternalDepositTxHash(params = {}) {
    return requireNearIntentsClient('submitExternalDepositTxHashClient', './domain/swap/intents-relay-publish.mjs').submitExternalDepositTxHashClient(params, {
      getOneClickService,
      warnUnavailable: warnOneClickInfraFallback,
      relayDomain: getRelayDomain(),
      deduperState: _relayDeduperState,
      translate: t
    });
  }
