  // ==================== On-Chain Staking 指标（Meta Pool / Rhea / Jito / Lido / Aave / Burrow …） ====================
  // 指标口径与全部上游读取编排的唯一实现在 Domain：
  //   src/domain/earn/metrics.mjs（barrel：metrics-core 纯口径 / metrics-pools* 池整形 / format-metrics 格式化）
  // 本分片只保留四件事：桥接解析、DeFiLlama 快照的 localStorage 持久化、300s 结果缓存与单飞、端口注入。
  // 桥接缺失时 console.warn 一次：APY 保持空值（显示 --），绝不用默认值伪装成真实收益。
  let _earnMetricsBridge = null;
  let _earnMetricsWarned = false;
  function getEarnMetrics() {
    if (_earnMetricsBridge) return _earnMetricsBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.earnMetrics) || null;
    const mod = bridge || safeRequire('./domain/earn/metrics.mjs');
    if (!mod) {
      if (!_earnMetricsWarned) {
        _earnMetricsWarned = true;
        console.warn('[legacy] Earn metrics domain bridge unavailable; APY metrics stay empty (no fake values)');
      }
      return null;
    }
    _earnMetricsBridge = mod;
    return mod;
  }
  function requireEarnMetrics(feature) {
    const metrics = getEarnMetrics();
    if (metrics) return metrics;
    const err = new Error(t('质押指标模块不可用，请更新应用后重试', 'Staking metrics module unavailable; please update the app'));
    err.code = 'EARN_METRICS_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  function findStakingPool(poolId) {
    return _stakingPoolsInfra.findStakingPool(poolId);
  }

  async function ethReadCall(chainKey, to, data, timeoutMs = 6000) {
    const key = String(chainKey || '').toLowerCase();
    const chain = EVM_CHAINS[key];
    if (!chain || !to || !data) return null;
    const res = await callEvmRpc(
      key,
      {
        jsonrpc: '2.0',
        id: `eth_call_${chain.chainId}`,
        method: 'eth_call',
        params: [{ to, data }, 'latest']
      },
      timeoutMs
    ).catch(() => null);
    const hex = res && typeof res.result === 'string' ? res.result : null;
    return hex && hex !== '0x' ? hex : null;
  }

  let _llamaPoolsCache = { ts: 0, data: null };
  const LLAMA_STORAGE_KEY = 'near_ca_llama_pools_v1';
  let _stakingMetricsCache = { ts: 0, pools: null };
  let _stakingMetricsInFlight = null;

  function loadPersistedLlamaCache(maxAgeMs) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return null;
      const raw = localStorage.getItem(LLAMA_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.data) || !Number.isFinite(Number(parsed.ts))) return null;
      if (Date.now() - Number(parsed.ts) > maxAgeMs) return null;
      return { ts: Number(parsed.ts), data: parsed.data };
    } catch (_) {
      return null;
    }
  }

  function savePersistedLlamaCache(filteredPools) {
    try {
      if (!Array.isArray(filteredPools) || filteredPools.length === 0) return;
      if (typeof localStorage === 'undefined' || !localStorage) return;
      localStorage.setItem(LLAMA_STORAGE_KEY, JSON.stringify({ ts: Date.now(), data: filteredPools }));
    } catch (_) {}
  }

  /** 代币注册表实时价：NEAR 计价池（Burrow）的 USD 折算，拿不到就是 null（TVL 只显示数量，不猜价格）。 */
  function resolveNearPriceFromRegistry() {
    try {
      const reg = getTokenRegistry();
      const st = (typeof globalThis !== 'undefined' && (globalThis.NearCAState || globalThis.state)) || null;
      const lists = [
        (st && Array.isArray(st.liveTokens)) ? st.liveTokens : [],
        (reg && Array.isArray(reg.LIVE_DEFUSE_TOKENS)) ? reg.LIVE_DEFUSE_TOKENS : []
      ];
      for (const list of lists) {
        const hit = list.find((tk) => tk && (String(tk.symbol || '').toUpperCase() === 'NEAR' || tk.contractAddress === 'wrap.near') && typeof tk.price === 'number' && tk.price > 0);
        if (hit) return hit.price;
      }
    } catch (_) {}
    return null;
  }

  /** 注入给 Domain 的端口：全部复用既有唯一实现（RPC/HTTP/Chains/Registry），不碰钱包与私钥。 */
  function stakingMetricPorts(lang) {
    return {
      pools: STAKING_POOLS,
      findPool: findStakingPool,
      lang,
      fetchJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options || {}, timeoutMs),
      viewCall: (contractId, methodName, argsObj) => viewNearContractCall(contractId, methodName, argsObj),
      ethCall: (chainKey, to, data, timeoutMs) => ethReadCall(chainKey, to, data, timeoutMs),
      solanaCall: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
      fromBaseUnits,
      readJupiterLockerLocked: (accountDataB64) => {
        const chains = getSolanaChains();
        return chains && typeof chains.parseJupiterLockerLockedAmount === 'function'
          ? chains.parseJupiterLockerLockedAmount(base64ToBytes(String(accountDataB64)))
          : null;
      },
      resolveNearPriceUsd: resolveNearPriceFromRegistry,
      jupiterApiUrl: JUPITER_API_URL,
      wsolMint: WSOL_MINT
    };
  }

  /**
   * Fetches live APY / TVL / conversion rates across all staking & lending pools from real RPCs and protocol APIs.
   * Never populates fake values: keeps apy/rate as null when an upstream feed is unreachable.
   */
  async function fetchLiveStakingMetrics(opts = {}) {
    const M = requireEarnMetrics('fetchLiveStakingMetrics');
    if (opts && opts.useCache === true && _stakingMetricsCache.pools && (Date.now() - _stakingMetricsCache.ts < M.STAKING_METRICS_CACHE_TTL_MS)) {
      return _stakingMetricsCache.pools;
    }
    if (_stakingMetricsInFlight) {
      return _stakingMetricsInFlight;
    }
    _stakingMetricsInFlight = _runFetchLiveStakingMetrics(opts, M).finally(() => {
      _stakingMetricsInFlight = null;
    });
    return _stakingMetricsInFlight;
  }

  async function _runFetchLiveStakingMetrics(opts, M) {
    if (!_llamaPoolsCache.data) {
      const persisted = loadPersistedLlamaCache(M.LLAMA_STALE_TTL_MS);
      if (persisted) _llamaPoolsCache = persisted;
    }
    const res = await M.collectStakingMetrics({
      ports: stakingMetricPorts(getConfiguredLang()),
      opts,
      llamaCache: _llamaPoolsCache,
      freshTtlMs: M.LLAMA_FRESH_TTL_MS,
      staleTtlMs: M.LLAMA_STALE_TTL_MS
    });
    if (res.persistLlama) {
      _llamaPoolsCache = res.llamaCache;
      savePersistedLlamaCache(res.llamaCache.data);
    }
    _stakingMetricsCache = { ts: Date.now(), pools: STAKING_POOLS };
    return STAKING_POOLS;
  }
