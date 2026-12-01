  // 1Click 报价与 PRL 组合路由薄 delegate（唯一实现在 src/infra/oneclick.mjs 与 src/domain/swap/intents-oneclick-client.mjs）。
  let _oneClickServiceCache = null;
  let _oneClickInfraWarned = false;
  function warnOneClickInfraFallback() {
    if (_oneClickInfraWarned) return;
    _oneClickInfraWarned = true;
    console.warn('[oneclick] Infra 1Click service unavailable; quotes disabled');
  }
  function getOneClickService() {
    if (_oneClickServiceCache) return _oneClickServiceCache;
    const infra = getInfra();
    if (!infra || typeof infra.createOneClickService !== 'function') return null;
    _oneClickServiceCache = infra.createOneClickService({
      requestJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options, timeoutMs),
      apiBaseUrl: ONECLICK_API_URL,
      resolveAssetId: (tokenOrAssetId, blockchainHint) => resolveOneClickAssetId(tokenOrAssetId, blockchainHint),
      defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
      fromBaseUnits: (raw, decimals) => fromBaseUnits(raw, decimals),
      resolveTokenDecimals: (assetId) => resolveTokenDecimals(assetId),
      fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
      now: () => Date.now()
    });
    return _oneClickServiceCache;
  }

  let _oneClickRelayExecCache;
  let _relayExecWarned = false;
  function getOneClickRelayExecDomain() {
    if (_oneClickRelayExecCache !== undefined) return _oneClickRelayExecCache;
    const mod = safeRequire('./domain/swap/relay-exec.mjs');
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    const host = [bridge, fw].find((m) => m && typeof m.pickPreferredCompositeQuote === 'function') || null;
    if (host) return (_oneClickRelayExecCache = mod ? Object.assign({}, mod, host) : host);
    if (mod && typeof mod.pickPreferredCompositeQuote === 'function') return (_oneClickRelayExecCache = mod);
    if (!_relayExecWarned) {
      _relayExecWarned = true;
      console.warn('[oneclick] Domain relay-exec unavailable; quote path fails explicitly');
    }
    return null;
  }

  function quoteRawOneClick(params = {}) {
    return requireNearIntentsClient('quoteRawOneClickClient', './domain/swap/intents-oneclick-client.mjs').quoteRawOneClickClient(params, {
      getOneClickService,
      warnUnavailable: warnOneClickInfraFallback,
      translate: t
    });
  }

  function quoteCompositePrlSwap(params = {}) {
    return requireNearIntentsClient('quoteCompositePrlSwapClient', './domain/swap/intents-prl-client.mjs').quoteCompositePrlSwapClient(params, {
      execDomain: getOneClickRelayExecDomain(),
      quoteRawOneClick,
      quoteRefSmartRouterPath,
      quoteNearDclPoolSwap,
      getContractsHelper,
      nearAssetDecimals: NEAR_ASSET_DECIMALS,
      resolveTokenDecimals,
      fromBaseUnits,
      translate: t
    });
  }

  function quoteIntentSwapOrWithdraw(params = {}) {
    return requireNearIntentsClient('quoteIntentSwapOrWithdrawClient', './domain/swap/intents-oneclick-client.mjs').quoteIntentSwapOrWithdrawClient(params, {
      execDomain: getOneClickRelayExecDomain(),
      quoteRawOneClick,
      quoteCompositePrl: quoteCompositePrlSwap,
      translate: t
    });
  }
