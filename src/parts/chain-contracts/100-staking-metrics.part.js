  // ==================== On-Chain Staking (Meta Pool / Jito / Lido) ====================

  function findStakingPool(poolId) {
    const key = String(poolId || '').toLowerCase().trim();
    if (!key) return null;
    if (key === 'near' || key === 'metapool' || key === 'meta-pool' || key === 'stnear') {
      return STAKING_POOLS.find((p) => p.id === 'metapool_stnear') || STAKING_POOLS[0];
    }
    if (key === 'jito' || key === 'sol' || key === 'jitosol') {
      return STAKING_POOLS.find((p) => p.id === 'jito_sol') || null;
    }
    if (key === 'lido' || key === 'eth' || key === 'steth') {
      return STAKING_POOLS.find((p) => p.id === 'lido_steth') || null;
    }
    return STAKING_POOLS.find((p) => p.id === key || (Array.isArray(p.legacyIds) && p.legacyIds.includes(key))) || null;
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
  const LLAMA_FRESH_TTL_MS = 900_000;
  const LLAMA_STALE_TTL_MS = 7_200_000;
  let _stakingMetricsCache = { ts: 0, pools: null };
  let _stakingMetricsInFlight = null;

  // C4-EARN-METRICS-01：APY / 年化 / 奖励率 / 锁仓档位 / DeFiLlama 兜底选择 的纯计算在 Domain
  // （src/domain/earn/metrics.mjs）。浏览器取 globalThis.NearCAExecution.earnMetrics，Node 旧测试 safeRequire。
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

  function loadPersistedLlamaCache(maxAgeMs = LLAMA_STALE_TTL_MS) {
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

  /**
   * Fetches live APY and conversion rates across all staking/lending pools from real RPCs and protocol APIs.
   * Never populates fake values: keeps apy/rate as null when an upstream feed is unreachable.
   */
  async function fetchLiveStakingMetrics(opts = {}) {
    if (opts && opts.useCache === true && _stakingMetricsCache.pools && (Date.now() - _stakingMetricsCache.ts < 300_000)) {
      return _stakingMetricsCache.pools;
    }
    if (_stakingMetricsInFlight) {
      return _stakingMetricsInFlight;
    }
    _stakingMetricsInFlight = _runFetchLiveStakingMetrics(opts).finally(() => {
      _stakingMetricsInFlight = null;
    });
    return _stakingMetricsInFlight;
  }

  async function _runFetchLiveStakingMetrics(opts = {}) {
    // 指标纯计算/格式化唯一实现在 Domain（src/domain/earn/metrics.mjs + format-metrics.mjs）。
    // 桥接缺失直接显式报错（EARN_METRICS_UNAVAILABLE），不返回缺字段的池数据、更不填默认 APY。
    const M = requireEarnMetrics('fetchLiveStakingMetrics');
    const lang = getConfiguredLang();
    const setPool = (id, patch) => {
      const target = findStakingPool(id);
      if (target && patch && typeof patch === 'object') {
        Object.assign(target, patch);
      }
    };

    // 旧分片只留 delegate：格式化（亿/万 · K/M/B · TVL 文本）在 Domain/earn/format-metrics.mjs。
    const formatTvlToken = (tokenAmt, sym, usdAmt = null) => M.formatTvlToken(tokenAmt, sym, usdAmt, lang);

    if (!_llamaPoolsCache.data) {
      const persisted = loadPersistedLlamaCache(LLAMA_STALE_TTL_MS);
      if (persisted) _llamaPoolsCache = persisted;
    }
    const cachedLlamaPools = Array.isArray(_llamaPoolsCache.data) ? _llamaPoolsCache.data : null;
    const useCachedLlama = Boolean(opts && opts.useCache === true && cachedLlamaPools && M.isSnapshotFresh(_llamaPoolsCache.ts, LLAMA_FRESH_TTL_MS));
    // 超时竞速（Domain settleWithin）：5500ms 请求 deadline 之外再留 5800ms 兜底，避免 DeFiLlama 拖死首屏。
    const llamaPromise = useCachedLlama
      ? Promise.resolve({ data: cachedLlamaPools })
      : M.settleWithin(fetchJsonWithTimeout('https://yields.llama.fi/pools', {}, 5500).catch(() => null), 5800);

    const fastTaskFns = [
      () => fetchJsonWithTimeout('https://validators.narwallets.com/metrics_json', {}, 6000),
      () => viewNearContractCall('lst.rhealab.near', 'get_summary', {}),
      () => viewNearContractCall('lst.rhealab.near', 'get_number_of_accounts', {}),
      () => fetchJsonWithTimeout('https://api.ref.finance/get-rnear-apy', {}, 6000),
      () => viewNearContractCall('xtoken.rhealab.near', 'get_virtual_price', {}),
      () => viewNearContractCall('xtoken.rhealab.near', 'contract_metadata', {}),
      () => viewNearContractCall('orhea-conv.rhealab.near', 'get_conversion_strategy_infos', {}),
      () => viewNearContractCall('orhea-conv.rhealab.near', 'get_converted_source_token_amounts', {}),
      () => viewNearContractCall('orhea-conv.rhealab.near', 'get_accounts_count', {}),
      () => viewNearContractCall('meta-pool.near', 'get_contract_state', {}),
      () => viewNearContractCall('linear-protocol.near', 'get_summary', {}),
      () => viewNearContractCall('linear-protocol.near', 'get_number_of_accounts', {}),
      () => viewNearContractCall('v2-nearx.stader-labs.near', 'get_nearx_price', {}),
      () => viewNearContractCall('v2-nearx.stader-labs.near', 'get_total_staked_balance', {}),
      () => viewNearContractCall('v2-nearx.stader-labs.near', 'get_number_of_accounts', {}),
      () => fetchJsonWithTimeout('https://extra-api.sanctum.so/v1/sol-value/current?lst=INF&lst=jupSOL&lst=mSOL&lst=JitoSOL', {}, 6000),
      () => fetchJsonWithTimeout('https://kobe.mainnet.jito.network/api/v1/stake_pool_stats', {}, 6000),
      () => fetchJsonWithTimeout(
        `${JUPITER_API_URL}/quote?inputMint=${WSOL_MINT}&outputMint=J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn&amount=1000000000&slippageBps=50`,
        {},
        6000
      ),
      () => Promise.race([
        callSolanaRpc('getAccountInfo', ['CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN', { encoding: 'base64' }], 4000),
        new Promise((resolve) => setTimeout(() => resolve(null), 4000))
      ]),
      () => fetchJsonWithTimeout(
        'https://datapi.jup.ag/v1/assets/search?query=JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN,jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v,J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn,mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So,5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm',
        {},
        6000
      ),
      () => fetchJsonWithTimeout('https://api.marinade.finance/msol/apy/30d', {}, 6000),
      () => fetchJsonWithTimeout('https://eth-api.lido.fi/v1/protocol/steth/apr/sma', {}, 6000),
      () => ethReadCall('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', '0xef8b30f700000000000000000000000000000000000000000000000000000000000f4240'),
      () => ethReadCall('eth', '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', '0x07a2d13a0000000000000000000000000000000000000000000000000de0b6b3a7640000'),
      () => fetchJsonWithTimeout(
        'https://aggregator-api.kyberswap.com/hyperevm/api/v1/routes?tokenIn=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE&tokenOut=0xfD739d4e423301CE9385c1fb8850539D657C296D&amountIn=1000000000000000000',
        { headers: { 'x-client-id': 'nexus-wallet' } },
        6000
      ),
      () => fetchJsonWithTimeout('https://eth.blockscout.com/api/v2/tokens/0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', {}, 6000),
      () => fetchJsonWithTimeout('https://eth.blockscout.com/api/v2/tokens/0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', {}, 6000),
      () => ethReadCall('eth', '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', '0x01e1d114'),
      () => fetchJsonWithTimeout('https://api.geckoterminal.com/api/v2/networks/base/tokens/0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB/info', {}, 6000),
      () => ethReadCall('base', '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', '0x18160ddd'),
      () => ethReadCall('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', '0x01e1d114'),
      () => ethReadCall('hype', '0xfD739d4e423301CE9385c1fb8850539D657C296D', '0x18160ddd'),
      () => viewNearContractCall('contract.main.burrow.near', 'get_asset', { token_id: 'wrap.near' }),
      () => viewNearContractCall('contract.main.burrow.near', 'get_asset', { token_id: 'usdt.tether-token.near' }),
      () => viewNearContractCall('contract.main.burrow.near', 'get_num_accounts', {}),
      () => fetchJsonWithTimeout('https://eth.blockscout.com/api/v2/tokens/0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', {}, 6000),
      () => fetchJsonWithTimeout('https://eth.blockscout.com/api/v2/tokens/0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', {}, 6000),
      () => fetchJsonWithTimeout('https://api.geckoterminal.com/api/v2/networks/arbitrum/tokens/0x724dc807b04555b71ed48a6896b6f41593b8c637/info', {}, 6000),
      () => fetchJsonWithTimeout('https://api.geckoterminal.com/api/v2/networks/hyperevm/tokens/0xfd739d4e423301ce9385c1fb8850539d657c296d/info', {}, 6000)
    ];

    const fastResults = await M.runTasksWithLimit(fastTaskFns, 6);
    const [
      narRes,
      rnearSummaryRes,
      rnearAccountsRes,
      rnearApyRes,
      xrheaVpRes,
      xrheaMetaRes,
      orheaStratRes,
      orheaAmountsRes,
      orheaAccountsRes,
      metapoolStateRes,
      linearSummaryRes,
      linearAccountsRes,
      staderPriceRes,
      staderTotalRes,
      staderAccountsRes,
      sanctumValRes,
      jitoApyRes,
      jitoRateRes,
      jupLockerRes,
      jupAssetsRes,
      marinadeApyRes,
      lidoRes,
      arcSteakPreviewRes,
      ethSusdeAssetsRes,
      hyperKhypeRes,
      lidoBlockscoutRes,
      susdeBlockscoutRes,
      susdeTotalAssetsRes,
      aaveBaseInfoRes,
      aaveBaseSupplyRes,
      arcSteakAssetsRes,
      khypeSupplyRes,
      burrowWnearRes,
      burrowUsdtRes,
      burrowAccountsRes,
      aaveEthUsdcInfoRes,
      aaveEthWethInfoRes,
      aaveArbUsdcInfoRes,
      khypeInfoRes
    ] = fastResults;

    // If caller wants early render, notify once NEAR/Jito/Marinade/Blockscout RPCs are in while DeFiLlama finishes in parallel
    let earlyLlama = null;
    if (opts && typeof opts.onFastUpdate === 'function') {
      // 120ms 探针：DeFiLlama 已在并行拉取，先到就先渲染，超时用 { done: false } 让快指标先行（Domain settleWithin）。
      const probe = await M.settleWithin(
        llamaPromise.then((v) => ({ done: true, value: v })).catch(() => ({ done: true, value: null })),
        120,
        { done: false, value: null }
      );
      if (probe && probe.done) {
        earlyLlama = probe.value;
      } else {
        // Apply fast NEAR/Solana/Lido metrics first so UI shows numbers without waiting 4s for DeFiLlama JSON
        try {
          if (narRes.status === 'fulfilled' && narRes.value) {
            const vm = M.apyFromValidatorMetrics(narRes.value);
            if (vm.stNearApy !== null) setPool('metapool_stnear', { apy: vm.stNearApy });
            if (vm.stNearRate !== null) setPool('metapool_stnear', { rate: vm.stNearRate });
            if (vm.linearApy !== null) setPool('linear_near', { apy: vm.linearApy });
          }
          if (rnearApyRes.status === 'fulfilled' && rnearApyRes.value && rnearApyRes.value.data !== undefined) {
            const apy = M.boundedApy(rnearApyRes.value.data, { maxPercent: 10_000 });
            if (apy !== null) setPool('rhea_rnear', { apy });
          }
          if (jitoApyRes.status === 'fulfilled' && jitoApyRes.value && Array.isArray(jitoApyRes.value.apy)) {
            const apy = M.apyFromDailyApySeries(jitoApyRes.value.apy);
            if (apy !== null) setPool('jito_sol', { apy });
          }
          opts.onFastUpdate(STAKING_POOLS);
        } catch (_) {}
      }
    }

    let llamaPools = [];
    let llamaFromNetwork = false;
    try {
      const llamaRaw = earlyLlama || (await llamaPromise);
      if (llamaRaw && Array.isArray(llamaRaw.data)) {
        llamaPools = useCachedLlama ? llamaRaw.data : M.filterAndSortLlamaPools(llamaRaw.data);
        if (!useCachedLlama && llamaPools.length > 0) llamaFromNetwork = true;
      }
    } catch (_) {
      llamaPools = [];
    }
    // 快照合并（Domain mergeLlamaPoolsSnapshot）：网络结果优先并落盘；超时/失败回退未过期旧快照。
    const llamaSnapshot = M.mergeLlamaPoolsSnapshot({
      pools: llamaPools,
      fromNetwork: llamaFromNetwork,
      cachedPools: cachedLlamaPools,
      cacheTs: _llamaPoolsCache.ts,
      staleTtlMs: LLAMA_STALE_TTL_MS
    });
    llamaPools = llamaSnapshot.pools;
    if (llamaSnapshot.persist) {
      _llamaPoolsCache = { ts: Date.now(), data: llamaPools };
      savePersistedLlamaCache(llamaPools);
    }
    // DeFiLlama 兜底选择（唯一实现：Domain metrics.pickTopLlamaPool / resolveLlamaApy / resolveLlamaTvlUsd）
    const findLlamaApy = (predicate) => M.resolveLlamaApy(llamaPools, predicate);
    const findLlamaTvlUsd = (predicate) => M.resolveLlamaTvlUsd(llamaPools, predicate);
    const findLlamaTvlText = (predicate) => M.formatUsdCompact(findLlamaTvlUsd(predicate), lang);

    // 1. Rhea Liquid Staking (NEAR -> rNEAR, lst.rhealab.near)
    if (rnearSummaryRes.status === 'fulfilled' && rnearSummaryRes.value) {
      const sum = rnearSummaryRes.value;
      const ftPrice = sum.ft_price ? M.scaledRawToAmount(sum.ft_price, 12, 12) : null;
      const ftRate = ftPrice ? M.rateFromUnitPrice(ftPrice) : null;
      if (ftRate !== null) setPool('rhea_rnear', { rate: ftRate });
      const stakedNear = sum.total_staked_near_amount ? M.scaledRawToAmount(sum.total_staked_near_amount, 18, 6) : null;
      const tvlText = stakedNear ? formatTvlToken(stakedNear, 'NEAR') : null;
      if (tvlText) setPool('rhea_rnear', { tvlText, tvlTokenAmount: stakedNear });
    }
    if (rnearAccountsRes.status === 'fulfilled' && Number(rnearAccountsRes.value) > 0) {
      setPool('rhea_rnear', { stakersCount: Number(rnearAccountsRes.value) });
    }
    let rnearApy = null;
    if (rnearApyRes.status === 'fulfilled' && rnearApyRes.value && rnearApyRes.value.data !== undefined) {
      rnearApy = M.boundedApy(rnearApyRes.value.data, { maxPercent: 10_000 });
    }
    if (rnearApy === null) {
      rnearApy = findLlamaApy((p) => p.project === 'rhea-lst' && String(p.symbol || '').toUpperCase() === 'RNEAR');
    }
    if (rnearApy !== null) setPool('rhea_rnear', { apy: rnearApy });

    // 2. Rhea xRHEA Staking (RHEA -> xRHEA, xtoken.rhealab.near)
    if (xrheaVpRes.status === 'fulfilled' && xrheaVpRes.value !== null && xrheaVpRes.value !== undefined) {
      const priceRheaPerXrhea = Number(xrheaVpRes.value) / 1e8;
      const rate = M.rateFromUnitPrice(priceRheaPerXrhea);
      if (rate !== null) setPool('rhea_xrhea', { rate });
    }
    let xrheaApy = null;
    if (xrheaMetaRes.status === 'fulfilled' && xrheaMetaRes.value) {
      const cm = xrheaMetaRes.value;
      xrheaApy = M.apyFromRewardPerSecond({
        rewardPerSec: cm.reward_per_sec,
        lockedAmount: cm.cur_locked_token_amount || cm.locked_token_amount,
        maxPercent: 500
      });
      const lockedRaw = cm.cur_locked_token_amount || cm.locked_token_amount;
      const lockedRhea = lockedRaw ? M.scaledRawToAmount(lockedRaw, 12, 6) : null;
      const tvlText = lockedRhea ? formatTvlToken(lockedRhea, 'RHEA') : null;
      if (tvlText) setPool('rhea_xrhea', { tvlText, tvlTokenAmount: lockedRhea });
      if (Number(cm.current_account_num) > 0) {
        setPool('rhea_xrhea', { stakersCount: Number(cm.current_account_num) });
      }
    }
    if (xrheaApy === null) {
      xrheaApy = findLlamaApy((p) => p.project === 'rhea-lst' && String(p.symbol || '').toUpperCase() === 'XRHEA');
    }
    if (xrheaApy !== null) setPool('rhea_xrhea', { apy: xrheaApy });

    // 3. Rhea oRHEA Convert (orhea-conv.rhealab.near)
    if (orheaStratRes.status === 'fulfilled' && orheaStratRes.value && typeof orheaStratRes.value === 'object') {
      const lockInfo = M.lockTierRates(orheaStratRes.value);
      if (lockInfo) {
        setPool('rhea_orhea_convert', {
          lockTiers: lockInfo.tiers,
          rate: lockInfo.maxRate,
          rateRangeText: M.formatRateRange(lockInfo.minRate, lockInfo.maxRate, 'RHEA'),
          apy: null
        });
      }
    }
    if (orheaAmountsRes.status === 'fulfilled' && orheaAmountsRes.value && orheaAmountsRes.value['otoken.rhealab.near']) {
      const amtOrhea = M.scaledRawToAmount(orheaAmountsRes.value['otoken.rhealab.near'], 12, 6);
      const tvlText = amtOrhea ? formatTvlToken(amtOrhea, 'oRHEA') : null;
      if (tvlText) setPool('rhea_orhea_convert', { tvlText, tvlTokenAmount: amtOrhea });
    }
    if (orheaAccountsRes.status === 'fulfilled' && Number(orheaAccountsRes.value) > 0) {
      setPool('rhea_orhea_convert', { stakersCount: Number(orheaAccountsRes.value) });
    }

    // 4 & 5. Meta Pool (stNEAR) & LiNEAR
    if (narRes.status === 'fulfilled' && narRes.value) {
      const vm = M.apyFromValidatorMetrics(narRes.value);
      if (vm.stNearApy !== null) setPool('metapool_stnear', { apy: vm.stNearApy });
      if (vm.stNearRate !== null) setPool('metapool_stnear', { rate: vm.stNearRate });
      if (vm.linearApy !== null) setPool('linear_near', { apy: vm.linearApy });
    }
    if (metapoolStateRes.status === 'fulfilled' && metapoolStateRes.value) {
      const ms = metapoolStateRes.value;
      const staked = ms.total_for_staking ? M.scaledRawToAmount(ms.total_for_staking, 18, 6) : null;
      const tvlText = staked ? formatTvlToken(staked, 'NEAR') : null;
      if (tvlText) setPool('metapool_stnear', { tvlText, tvlTokenAmount: staked });
      if (Number(ms.accounts_count) > 0) {
        setPool('metapool_stnear', { stakersCount: Number(ms.accounts_count) });
      }
    }
    if (linearSummaryRes.status === 'fulfilled' && linearSummaryRes.value) {
      const ls = linearSummaryRes.value;
      const linearPrice = ls.ft_price ? M.scaledRawToAmount(ls.ft_price, 12, 12) : null;
      const linearRate = linearPrice ? M.rateFromUnitPrice(linearPrice) : null;
      if (linearRate !== null) setPool('linear_near', { rate: linearRate });
      const linearStaked = ls.total_staked_near_amount ? M.scaledRawToAmount(ls.total_staked_near_amount, 18, 6) : null;
      const linearTvl = linearStaked ? formatTvlToken(linearStaked, 'NEAR') : null;
      if (linearTvl) setPool('linear_near', { tvlText: linearTvl, tvlTokenAmount: linearStaked });
    }
    if (linearAccountsRes.status === 'fulfilled' && Number(linearAccountsRes.value) > 0) {
      setPool('linear_near', { stakersCount: Number(linearAccountsRes.value) });
    }

    // 6. Stader NearX
    const staderPrice = staderPriceRes.status === 'fulfilled' && staderPriceRes.value
      ? M.scaledRawToAmount(staderPriceRes.value, 12, 12)
      : null;
    const staderRate = staderPrice ? M.rateFromUnitPrice(staderPrice) : null;
    if (staderRate !== null) setPool('stader_nearx', { rate: staderRate });
    const staderStaked = staderTotalRes.status === 'fulfilled' && staderTotalRes.value
      ? M.scaledRawToAmount(staderTotalRes.value, 18, 6)
      : null;
    const staderTvl = staderStaked ? formatTvlToken(staderStaked, 'NEAR') : null;
    if (staderTvl) setPool('stader_nearx', { tvlText: staderTvl, tvlTokenAmount: staderStaked });
    if (staderAccountsRes.status === 'fulfilled' && Number(staderAccountsRes.value) > 0) {
      setPool('stader_nearx', { stakersCount: Number(staderAccountsRes.value) });
    }
    const nearxApy = findLlamaApy((p) => String(p.chain || '').toLowerCase() === 'near' && /nearx/i.test(String(p.symbol || '')));
    if (nearxApy !== null) setPool('stader_nearx', { apy: nearxApy });

    // 7-11. Solana LSTs & Jupiter DAO Staking
    const sanctumVals = sanctumValRes.status === 'fulfilled' && sanctumValRes.value && sanctumValRes.value.solValues
      ? sanctumValRes.value.solValues
      : {};
    const setRateFromSanctum = (poolId, symKey) => {
      if (sanctumVals[symKey]) {
        const solPerLst = Number(sanctumVals[symKey]) / 1e9;
        const rate = M.rateFromUnitPrice(solPerLst);
        if (rate !== null) setPool(poolId, { rate });
      }
    };
    setRateFromSanctum('jito_sol', 'JitoSOL');
    setRateFromSanctum('jupiter_sol', 'jupSOL');
    setRateFromSanctum('marinade_msol', 'mSOL');
    setRateFromSanctum('sanctum_inf', 'INF');

    if (jitoApyRes.status === 'fulfilled' && jitoApyRes.value && Array.isArray(jitoApyRes.value.apy)) {
      const jitoApy = M.apyFromDailyApySeries(jitoApyRes.value.apy);
      if (jitoApy !== null) setPool('jito_sol', { apy: jitoApy });
    }
    if (!findStakingPool('jito_sol')?.apy) {
      const jitoLlama = findLlamaApy((p) => p.project === 'jito-liquid-staking' && String(p.symbol || '').toUpperCase() === 'JITOSOL');
      if (jitoLlama !== null) setPool('jito_sol', { apy: jitoLlama });
    }
    if (!findStakingPool('jito_sol')?.rate && jitoRateRes.status === 'fulfilled' && jitoRateRes.value && jitoRateRes.value.outAmount) {
      const r = Number(fromBaseUnits(String(jitoRateRes.value.outAmount), 9));
      if (Number.isFinite(r) && r > 0) setPool('jito_sol', { rate: r });
    }

    // Jupiter DAO Staking (JUP -> Staked JUP) from Solana Locker CVMdMd... offset 73
    // Active Staking Rewards (ASR) official pool: 50M JUP/quarter (200M JUP/yr) allocated by locked JUP share
    if (jupLockerRes.status === 'fulfilled' && jupLockerRes.value && jupLockerRes.value.value?.data?.[0]) {
      const chains = getSolanaChains();
      const lockedRaw = chains ? chains.parseJupiterLockerLockedAmount(base64ToBytes(String(jupLockerRes.value.value.data[0]))) : null;
      const lockedJup = lockedRaw === null ? null : Number(lockedRaw) / 1e6;
      if (Number.isFinite(lockedJup) && lockedJup > 0) {
        const tvlText = formatTvlToken(lockedJup, 'JUP');
        setPool('jupiter_jup', { rate: 1.0, apy: null, isAsrEstimated: false, tvlText, tvlTokenAmount: lockedJup });
      }
    } else {
      setPool('jupiter_jup', { rate: 1.0, apy: null, isAsrEstimated: false });
    }

    // Solana LST holderCount & TVL (converted to staked SOL quantity via live exchange rate)
    const jupAssets = jupAssetsRes.status === 'fulfilled' && jupAssetsRes.value && Array.isArray(jupAssetsRes.value)
      ? jupAssetsRes.value
      : [];
    const jupAssetPoolMap = {
      JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { id: 'jupiter_jup', sym: 'JUP', stakersOnly: true },
      J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { id: 'jito_sol', sym: 'JitoSOL', solConverted: true },
      jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: { id: 'jupiter_sol', sym: 'jupSOL', solConverted: true },
      mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { id: 'marinade_msol', sym: 'mSOL', solConverted: true },
      '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm': { id: 'sanctum_inf', sym: 'INF', solConverted: true }
    };
    for (const asset of jupAssets) {
      if (!asset) continue;
      const cfg = jupAssetPoolMap[String(asset.id || '')] ||
        Object.values(jupAssetPoolMap).find((c) => c.sym.toLowerCase() === String(asset.symbol || '').toLowerCase());
      if (!cfg) continue;
      const patch = {};
      if (Number(asset.holderCount) > 0) patch.stakersCount = Number(asset.holderCount);
      if (!cfg.stakersOnly && Number(asset.totalSupply) > 0) {
        const poolObj = findStakingPool(cfg.id);
        const solPerLst = sanctumVals[cfg.sym]
          ? Number(sanctumVals[cfg.sym]) / 1e9
          : (poolObj && poolObj.rate > 0 ? 1 / poolObj.rate : 1);
        const stakedAmount = cfg.solConverted && Number.isFinite(solPerLst) && solPerLst > 0
          ? Number(asset.totalSupply) * solPerLst
          : Number(asset.totalSupply);
        const unitLabel = cfg.solConverted ? 'SOL' : cfg.sym;
        const tvlText = formatTvlToken(stakedAmount, unitLabel, Number(asset.mcap || 0));
        if (tvlText) patch.tvlText = tvlText;
      }
      if (Object.keys(patch).length > 0) setPool(cfg.id, patch);
    }

    const jupsolApy = findLlamaApy((p) => p.project === 'jupiter-staked-sol' && String(p.symbol || '').toUpperCase() === 'JUPSOL');
    if (jupsolApy !== null) setPool('jupiter_sol', { apy: jupsolApy });

    let msolApy = null;
    if (marinadeApyRes.status === 'fulfilled' && marinadeApyRes.value) {
      msolApy = M.apyFromRatio(marinadeApyRes.value.value, { maxPercent: 50 });
      const endP = Number(marinadeApyRes.value.end_price);
      const endRate = Number.isFinite(endP) && endP > 0 ? M.rateFromUnitPrice(endP) : null;
      if (!findStakingPool('marinade_msol')?.rate && endRate !== null) {
        setPool('marinade_msol', { rate: endRate });
      }
    }
    if (msolApy === null) {
      msolApy = findLlamaApy((p) => p.project === 'marinade-liquid-staking' && String(p.symbol || '').toUpperCase() === 'MSOL');
    }
    if (msolApy !== null) setPool('marinade_msol', { apy: msolApy });

    const infApy = findLlamaApy((p) => p.project === 'sanctum-infinity' && String(p.symbol || '').toUpperCase() === 'INF');
    if (infApy !== null) setPool('sanctum_inf', { apy: infApy });

    // 12. Lido Liquid Staking (ETH -> stETH)
    if (lidoRes.status === 'fulfilled' && lidoRes.value && lidoRes.value.data) {
      const lidoApy = M.apyFromLidoApr(lidoRes.value);
      if (lidoApy !== null) setPool('lido_steth', { apy: lidoApy, rate: 1.0 });
    }
    const lidoUsd = findLlamaTvlUsd((p) => p.project === 'lido' && String(p.symbol || '').toUpperCase() === 'STETH');
    let lidoTvlSet = false;
    if (lidoBlockscoutRes.status === 'fulfilled' && lidoBlockscoutRes.value) {
      const hCount = Number(lidoBlockscoutRes.value?.holders_count || lidoBlockscoutRes.value?.holders);
      if (Number.isFinite(hCount) && hCount > 0) setPool('lido_steth', { stakersCount: hCount });
      try {
        const supRaw = lidoBlockscoutRes.value?.total_supply;
        const ethStaked = supRaw ? M.scaledRawToAmount(supRaw, 12, 6) : null;
        if (Number.isFinite(ethStaked) && ethStaked > 0) {
          const tvlText = formatTvlToken(ethStaked, 'ETH', lidoUsd);
          if (tvlText) {
            setPool('lido_steth', { tvlText });
            lidoTvlSet = true;
          }
        }
      } catch (_) {}
    }
    if (!lidoTvlSet) {
      const lidoTvl = findLlamaTvlText((p) => p.project === 'lido' && String(p.symbol || '').toUpperCase() === 'STETH');
      if (lidoTvl) setPool('lido_steth', { tvlText: lidoTvl });
    }

    // 13. Arc Mainnet Steakhouse Prime USDC (ERC-4626)
    const arcSteakApy = findLlamaApy((p) => String(p.chain || '').toLowerCase() === 'arc' && String(p.symbol || '').toUpperCase() === 'STEAKUSDC');
    if (arcSteakApy !== null) setPool('arc_steak_usdc', { apy: arcSteakApy });
    let arcAssetsHex = arcSteakAssetsRes.status === 'fulfilled' ? arcSteakAssetsRes.value : null;
    let arcPreviewHex = arcSteakPreviewRes.status === 'fulfilled' ? arcSteakPreviewRes.value : null;
    if (!arcAssetsHex || !arcPreviewHex) {
      // Query Steakhouse vault directly on rpc.mainnet.arc.io if initial read missed
      const arcRpcCall = async (data) => {
        const viaChain = await ethReadCall('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', data, 5000).catch(() => null);
        // ethReadCall 已走 rpc.mainnet.arc.io 主节点；此处不再对同一节点重复请求
        return viaChain || null;
      };
      const [fbAssets, fbPreview] = await Promise.all([
        arcAssetsHex ? Promise.resolve(arcAssetsHex) : arcRpcCall('0x01e1d114'),
        arcPreviewHex ? Promise.resolve(arcPreviewHex) : arcRpcCall('0xef8b30f7000000000000000000000000000000000000000000000000000f4240')
      ]);
      if (fbAssets) arcAssetsHex = fbAssets;
      if (fbPreview) arcPreviewHex = fbPreview;
    }
    const arcUsd = findLlamaTvlUsd((p) => String(p.chain || '').toLowerCase() === 'arc' && String(p.symbol || '').toUpperCase() === 'STEAKUSDC');
    let arcTvlSet = false;
    if (arcAssetsHex) {
      try {
        const usdcStaked = Number(BigInt(arcAssetsHex)) / 1e6;
        if (Number.isFinite(usdcStaked) && usdcStaked > 0) {
          const tvlText = formatTvlToken(usdcStaked, 'USDC', arcUsd || usdcStaked);
          if (tvlText) {
            setPool('arc_steak_usdc', { tvlText });
            arcTvlSet = true;
          }
        }
      } catch (_) {}
    }
    if (!arcTvlSet && arcUsd > 0) {
      const tvlText = formatTvlToken(arcUsd, 'USDC', arcUsd);
      if (tvlText) setPool('arc_steak_usdc', { tvlText });
    }
    if (arcPreviewHex) {
      const arcRate = M.scaledRawToAmount(arcPreviewHex, 12, 6);
      if (Number.isFinite(arcRate) && arcRate > 0) setPool('arc_steak_usdc', { rate: arcRate });
    }

    // 14. Aave V3 Base USDC
    const baseAaveApy = findLlamaApy((p) => String(p.chain || '').toLowerCase() === 'base' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'USDC');
    if (baseAaveApy !== null) setPool('aave_base_usdc', { apy: baseAaveApy, rate: 1.0 });
    const baseUsd = findLlamaTvlUsd((p) => String(p.chain || '').toLowerCase() === 'base' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'USDC');
    if (aaveBaseInfoRes.status === 'fulfilled' && aaveBaseInfoRes.value) {
      const hCount = Number(aaveBaseInfoRes.value?.data?.attributes?.holders?.count);
      if (Number.isFinite(hCount) && hCount > 0) setPool('aave_base_usdc', { stakersCount: hCount });
    }
    if (baseUsd > 0) {
      const tvlText = formatTvlToken(baseUsd, 'USDC', baseUsd);
      if (tvlText) setPool('aave_base_usdc', { tvlText });
    } else if (aaveBaseSupplyRes.status === 'fulfilled' && aaveBaseSupplyRes.value) {
      try {
        const usdcSupply = Number(BigInt(aaveBaseSupplyRes.value)) / 1e6;
        if (Number.isFinite(usdcSupply) && usdcSupply > 0) {
          const tvlText = formatTvlToken(usdcSupply, 'USDC', usdcSupply);
          if (tvlText) setPool('aave_base_usdc', { tvlText });
        }
      } catch (_) {}
    }

    // 14b. Aave V3 Ethereum USDC
    const ethAaveApy = findLlamaApy((p) => p.chain === 'Ethereum' && p.project === 'aave-v3' && p.symbol === 'USDC');
    if (ethAaveApy !== null) setPool('aave_eth_usdc', { apy: ethAaveApy, rate: 1.0 });
    const ethAaveUsd = findLlamaTvlUsd((p) => p.chain === 'Ethereum' && p.project === 'aave-v3' && p.symbol === 'USDC');
    if (ethAaveUsd > 0) {
      const tvlText = formatTvlToken(ethAaveUsd, 'USDC', ethAaveUsd);
      if (tvlText) setPool('aave_eth_usdc', { tvlText });
    }
    if (aaveEthUsdcInfoRes.status === 'fulfilled' && aaveEthUsdcInfoRes.value) {
      const hCount = Number(aaveEthUsdcInfoRes.value?.holders_count || aaveEthUsdcInfoRes.value?.holders);
      if (Number.isFinite(hCount) && hCount > 0) setPool('aave_eth_usdc', { stakersCount: hCount });
    }

    // 14c. Aave V3 Arbitrum USDC
    const arbAaveApy = findLlamaApy((p) => p.chain === 'Arbitrum' && p.project === 'aave-v3' && p.symbol === 'USDC');
    if (arbAaveApy !== null) setPool('aave_arb_usdc', { apy: arbAaveApy, rate: 1.0 });
    const arbAaveUsd = findLlamaTvlUsd((p) => p.chain === 'Arbitrum' && p.project === 'aave-v3' && p.symbol === 'USDC');
    if (arbAaveUsd > 0) {
      const tvlText = formatTvlToken(arbAaveUsd, 'USDC', arbAaveUsd);
      if (tvlText) setPool('aave_arb_usdc', { tvlText });
    }
    if (aaveArbUsdcInfoRes.status === 'fulfilled' && aaveArbUsdcInfoRes.value) {
      const hCount = Number(aaveArbUsdcInfoRes.value?.data?.attributes?.holders?.count || aaveArbUsdcInfoRes.value?.holders_count);
      if (Number.isFinite(hCount) && hCount > 0) setPool('aave_arb_usdc', { stakersCount: hCount });
    }

    // 14d. Aave V3 Ethereum ETH (WETH)
    const ethWethApy = findLlamaApy((p) => p.chain === 'Ethereum' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'WETH');
    if (ethWethApy !== null) setPool('aave_eth_weth', { apy: ethWethApy, rate: 1.0 });
    const ethWethUsd = findLlamaTvlUsd((p) => p.chain === 'Ethereum' && p.project === 'aave-v3' && String(p.symbol || '').toUpperCase() === 'WETH');
    let ethWethTvlSet = false;
    if (aaveEthWethInfoRes.status === 'fulfilled' && aaveEthWethInfoRes.value) {
      const hCount = Number(aaveEthWethInfoRes.value?.holders_count || aaveEthWethInfoRes.value?.holders);
      if (Number.isFinite(hCount) && hCount > 0) setPool('aave_eth_weth', { stakersCount: hCount });
      try {
        const supRaw = aaveEthWethInfoRes.value?.total_supply;
        const ethSupplied = supRaw ? M.scaledRawToAmount(supRaw, 12, 6) : null;
        if (Number.isFinite(ethSupplied) && ethSupplied > 0) {
          const tvlText = formatTvlToken(ethSupplied, 'ETH', ethWethUsd);
          if (tvlText) {
            setPool('aave_eth_weth', { tvlText });
            ethWethTvlSet = true;
          }
        }
      } catch (_) {}
    }
    if (!ethWethTvlSet && ethWethUsd > 0) {
      const tvlText = M.formatUsdCompact(ethWethUsd, lang);
      if (tvlText) setPool('aave_eth_weth', { tvlText });
    }

    // 14e. Burrow Finance (Rhea Lend) NEAR & USDT
    const burrowAccountsCount = burrowAccountsRes.status === 'fulfilled' && Number(burrowAccountsRes.value) > 0
      ? Number(burrowAccountsRes.value)
      : null;
    const resolveNearPriceFromRegistry = () => {
      try {
        const reg = getTokenRegistry();
        const st = (typeof globalThis !== 'undefined' && (globalThis.NearCAState || globalThis.state)) || null;
        const lists = [
          (st && Array.isArray(st.liveTokens)) ? st.liveTokens : [],
          (reg && Array.isArray(reg.LIVE_DEFUSE_TOKENS)) ? reg.LIVE_DEFUSE_TOKENS : []
        ];
        for (const list of lists) {
          const hit = list.find((t) => t && (String(t.symbol || '').toUpperCase() === 'NEAR' || t.contractAddress === 'wrap.near') && typeof t.price === 'number' && t.price > 0);
          if (hit) return hit.price;
        }
      } catch (_) {}
      return null;
    };
    const nearPriceUsd = resolveNearPriceFromRegistry();
    const applyBurrowAsset = (poolId, rpcRes, baseDec, sym, llamaSyms) => {
      const isBurrowProj = (p) => String(p.chain || '').toLowerCase() === 'near' && /burrow|rhea-lend/i.test(String(p.project || ''));
      const symMatch = (p) => llamaSyms.includes(String(p.symbol || '').toUpperCase());
      let apy = findLlamaApy((p) => isBurrowProj(p) && symMatch(p));
      const llamaUsd = findLlamaTvlUsd((p) => isBurrowProj(p) && symMatch(p));
      const patch = {};
      if (rpcRes.status === 'fulfilled' && rpcRes.value && typeof rpcRes.value === 'object') {
        const asset = rpcRes.value;
        patch.rate = 1.0;
        if (apy === null) apy = M.apyFromSupplyApr(asset.supply_apr);
        const supBal = asset.supplied && asset.supplied.balance;
        if (supBal) {
          try {
            const totalDec = baseDec + Number(asset.config?.extra_decimals || 0);
            const shift = Math.max(0, totalDec - 6);
            const suppliedAmt = M.scaledRawToAmount(supBal, shift, 6);
            if (Number.isFinite(suppliedAmt) && suppliedAmt > 0) {
              patch.tvlTokenAmount = suppliedAmt;
              const isUsdStable = sym === 'USDT' || sym === 'USDC';
              const unitPx = isUsdStable ? 1.0 : (sym === 'NEAR' ? nearPriceUsd : null);
              const computedUsd = (typeof unitPx === 'number' && unitPx > 0) ? suppliedAmt * unitPx : null;
              patch.tvlUsd = computedUsd;
              const tvlText = formatTvlToken(suppliedAmt, sym, computedUsd);
              if (tvlText) patch.tvlText = tvlText;
            }
          } catch (_) {}
        }
      }
      if (!patch.tvlText && llamaUsd > 0) {
        if (sym === 'USDT' || sym === 'USDC') {
          patch.tvlTokenAmount = llamaUsd;
          patch.tvlUsd = llamaUsd;
          const tvlText = formatTvlToken(llamaUsd, sym, llamaUsd);
          if (tvlText) patch.tvlText = tvlText;
        } else {
          patch.tvlUsd = llamaUsd;
          const compactUsd = M.formatUsdCompact(llamaUsd, lang);
          if (compactUsd) patch.tvlText = compactUsd;
        }
      }
      if (apy !== null) {
        patch.apy = apy;
        if (!patch.rate) patch.rate = 1.0;
      }
      if (burrowAccountsCount) patch.stakersCount = burrowAccountsCount;
      if (Object.keys(patch).length > 0) setPool(poolId, patch);
    };
    applyBurrowAsset('burrow_near_wnear', burrowWnearRes, 24, 'NEAR', ['WNEAR', 'NEAR']);
    applyBurrowAsset('burrow_near_usdt', burrowUsdtRes, 6, 'USDT', ['USDT']);

    // 15. Ethena sUSDe (ETH ERC-4626)
    const susdeApy = findLlamaApy((p) => p.project === 'ethena-usde' && String(p.symbol || '').toUpperCase() === 'SUSDE');
    if (susdeApy !== null) setPool('ethena_susde', { apy: susdeApy });
    const susdeUsd = findLlamaTvlUsd((p) => p.project === 'ethena-usde' && String(p.symbol || '').toUpperCase() === 'SUSDE');
    if (susdeBlockscoutRes.status === 'fulfilled' && susdeBlockscoutRes.value) {
      const hCount = Number(susdeBlockscoutRes.value?.holders_count || susdeBlockscoutRes.value?.holders);
      if (Number.isFinite(hCount) && hCount > 0) setPool('ethena_susde', { stakersCount: hCount });
    }
    let susdeTvlSet = false;
    if (susdeTotalAssetsRes.status === 'fulfilled' && susdeTotalAssetsRes.value) {
      try {
        const usdeStaked = M.scaledRawToAmount(susdeTotalAssetsRes.value, 12, 6);
        if (Number.isFinite(usdeStaked) && usdeStaked > 0) {
          const tvlText = formatTvlToken(usdeStaked, 'USDe', susdeUsd || usdeStaked);
          if (tvlText) {
            setPool('ethena_susde', { tvlText });
            susdeTvlSet = true;
          }
        }
      } catch (_) {}
    }
    if (!susdeTvlSet && susdeUsd > 0) {
      const tvlText = formatTvlToken(susdeUsd, 'USDe', susdeUsd);
      if (tvlText) setPool('ethena_susde', { tvlText });
    }
    if (ethSusdeAssetsRes.status === 'fulfilled' && ethSusdeAssetsRes.value) {
      const perShare = M.scaledRawToAmount(ethSusdeAssetsRes.value, 12, 6);
      const susdeRate = perShare ? M.rateFromUnitPrice(perShare) : null;
      if (susdeRate !== null) setPool('ethena_susde', { rate: susdeRate });
    }

    // 16. Kinetiq kHYPE (HyperEVM)
    const khypeApy = findLlamaApy((p) => p.project === 'kinetiq-khype' && String(p.symbol || '').toUpperCase() === 'KHYPE');
    if (khypeApy !== null) setPool('hyper_khype', { apy: khypeApy });
    if (khypeInfoRes.status === 'fulfilled' && khypeInfoRes.value) {
      const hCount = Number(khypeInfoRes.value?.data?.attributes?.holders?.count || khypeInfoRes.value?.holders_count);
      if (Number.isFinite(hCount) && hCount > 0) setPool('hyper_khype', { stakersCount: hCount });
    }
    if (hyperKhypeRes.status === 'fulfilled' && hyperKhypeRes.value && hyperKhypeRes.value.data?.routeSummary?.amountOut) {
      const r = Number(fromBaseUnits(String(hyperKhypeRes.value.data.routeSummary.amountOut), 18));
      if (Number.isFinite(r) && r > 0) setPool('hyper_khype', { rate: r });
    }
    const khypeUsd = findLlamaTvlUsd((p) => p.project === 'kinetiq-khype' && String(p.symbol || '').toUpperCase() === 'KHYPE');
    let khypeTvlSet = false;
    if (khypeSupplyRes.status === 'fulfilled' && khypeSupplyRes.value) {
      try {
        const khypeSupply = M.scaledRawToAmount(khypeSupplyRes.value, 12, 6);
        const poolR = findStakingPool('hyper_khype')?.rate;
        const hypeStaked = poolR && poolR > 0 ? (khypeSupply / poolR) : khypeSupply;
        if (Number.isFinite(hypeStaked) && hypeStaked > 0) {
          const tvlText = formatTvlToken(hypeStaked, 'HYPE', khypeUsd);
          if (tvlText) {
            setPool('hyper_khype', { tvlText });
            khypeTvlSet = true;
          }
        }
      } catch (_) {}
    }
    if (!khypeTvlSet) {
      const khypeTvl = findLlamaTvlText((p) => p.project === 'kinetiq-khype' && String(p.symbol || '').toUpperCase() === 'KHYPE');
      if (khypeTvl) setPool('hyper_khype', { tvlText: khypeTvl });
    }

    _stakingMetricsCache = { ts: Date.now(), pools: STAKING_POOLS };
    return STAKING_POOLS;
  }

