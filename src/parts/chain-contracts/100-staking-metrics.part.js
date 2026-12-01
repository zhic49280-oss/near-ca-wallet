  // ==================== On-Chain Staking 指标（Meta Pool / Rhea / Jito / Lido / Aave / Burrow …） ====================
  // 唯一实现：Domain src/domain/earn/metrics.mjs + Chains src/chains/near/staking-metrics.mjs。
  let _earnMetricsWarned = false;
  function requireEarnMetrics(feature) {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.earnMetrics) || null;
    const mod = bridge || safeRequire('./domain/earn/metrics.mjs');
    if (mod) return mod;
    if (!_earnMetricsWarned) {
      _earnMetricsWarned = true;
      console.warn('[legacy] Earn metrics domain bridge unavailable; APY metrics stay empty (no fake values)');
    }
    const err = new Error(t('质押指标模块不可用，请更新应用后重试', 'Staking metrics module unavailable; please update the app'));
    err.code = 'EARN_METRICS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  function requireStakingMetricsChains() {
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearStakingMetrics) || null;
    const mod = bridge || safeRequire('./chains/near/staking-metrics.mjs');
    if (mod) return mod;
    const err = new Error(t('质押指标模块不可用，请更新应用后重试', 'Staking metrics module unavailable; please update the app'));
    err.code = 'EARN_METRICS_UNAVAILABLE';
    throw err;
  }

  function findStakingPool(poolId) {
    return _stakingPoolsInfra.findStakingPool(poolId);
  }

  async function ethReadCall(chainKey, to, data, timeoutMs = 6000) {
    return requireStakingMetricsChains().readEvmContractCall({ evmChains: EVM_CHAINS, callEvmRpc, chainKey, to, data, timeoutMs });
  }

  let _stakingMetricsRunner = null;
  function getStakingMetricsRunner() {
    if (_stakingMetricsRunner) return _stakingMetricsRunner;
    const chains = requireStakingMetricsChains();
    _stakingMetricsRunner = chains.createStakingMetricsCollector({
      getMetricsDomain: requireEarnMetrics,
      getStorage: () => (typeof localStorage !== 'undefined' ? localStorage : null),
      getPorts: () => ({
        pools: STAKING_POOLS,
        findPool: findStakingPool,
        lang: getConfiguredLang(),
        fetchJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options || {}, timeoutMs),
        viewCall: (contractId, methodName, argsObj) => viewNearContractCall(contractId, methodName, argsObj),
        ethCall: (chainKey, to, data, timeoutMs) => ethReadCall(chainKey, to, data, timeoutMs),
        solanaCall: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
        fromBaseUnits,
        readJupiterLockerLocked: (accountDataB64) => {
          const sol = getSolanaChains();
          return sol && typeof sol.parseJupiterLockerLockedAmount === 'function'
            ? sol.parseJupiterLockerLockedAmount(base64ToBytes(String(accountDataB64)))
            : null;
        },
        resolveNearPriceUsd: () => chains.resolveNearPriceFromRegistry({
          getTokenRegistry,
          getGlobalState: () => (typeof globalThis !== 'undefined' && (globalThis.NearCAState || globalThis.state)) || null
        }),
        jupiterApiUrl: JUPITER_API_URL,
        wsolMint: WSOL_MINT
      })
    });
    return _stakingMetricsRunner;
  }

  async function fetchLiveStakingMetrics(opts = {}) {
    return getStakingMetricsRunner()(opts);
  }
