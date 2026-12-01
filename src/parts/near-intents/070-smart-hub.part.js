  // ==================== Smart Hub Router 薄 delegate ====================
  // 路径选择/排序在 src/domain/swap/smart-hub.mjs；网络编排与缓存去重在 src/domain/swap/intents-smarthub-client.mjs。
  let _smartHubDomainCache;
  const _smartHubDomainWarned = {};
  function getSmartHubDomain() {
    if (_smartHubDomainCache) return _smartHubDomainCache;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.rankHubCandidates === 'function') return (_smartHubDomainCache = fw);
    const mod = safeRequire('./domain/swap/smart-hub.mjs');
    return mod && typeof mod.rankHubCandidates === 'function' ? (_smartHubDomainCache = mod) : null;
  }
  function requireSmartHubDomain(feature) {
    const mod = getSmartHubDomain();
    if (mod) return mod;
    if (!_smartHubDomainWarned[feature]) {
      _smartHubDomainWarned[feature] = true;
      console.warn(`[smart-hub] Domain ${feature} unavailable; smart hub route fails explicitly`);
    }
    throw new Error(t('智能路由模块不可用', 'Smart hub module unavailable'));
  }

  function quoteSmartHubRoute(params = {}) {
    let smartHubDomain = null;
    try { smartHubDomain = requireSmartHubDomain('quoteSmartHubRoute'); } catch (err) {
      return Promise.resolve({ ok: false, error: err && err.message ? err.message : t('智能路由模块不可用', 'Smart hub module unavailable') });
    }
    return requireNearIntentsClient('quoteSmartHubRouteClient', './domain/swap/intents-smarthub-client.mjs').quoteSmartHubRouteClient(params, {
      smartHubDomain,
      contracts: getContractsHelper(),
      resolveOneClickAssetId,
      resolveTokenDecimals,
      fromBaseUnits,
      quoteRawOneClick,
      safeRaceWithGraceWindow,
      translate: t
    });
  }

  function quoteCrossChainWithDexRelay(params = {}) {
    return requireNearIntentsClient('quoteCrossChainWithDexRelayCached', './domain/swap/intents-smarthub-client.mjs').quoteCrossChainWithDexRelayCached(params, {
      quoteCache: _quoteCache,
      quoteInFlight: _quoteInFlight,
      execQuote: _execQuoteCrossChainWithDexRelay,
      legacyQuote: quoteCrossChainWithDexRelayLegacy,
      translate: t
    });
  }
