// Domain 层 · Earn 指标抓取编排：把 39 个上游读取按「并发限流 + 超时竞速 + 快照回退」编排成池字段。
// 依赖规则：本层不发请求、不读 localStorage、不读全局——所有 I/O 由调用方以端口注入
// （fetchJson / viewCall / ethCall / solanaCall），价格与锁仓解码同样注入；文案语言由 `lang` 传入。
// 不伪造数据：上游缺值/超时一律保持 null（UI 显示 `--`），绝不回填默认 APY / 汇率 / 0。

import {
  apyFromDailyApySeries,
  apyFromValidatorMetrics,
  boundedApy,
  filterAndSortLlamaPools,
  isSnapshotFresh,
  mergeLlamaPoolsSnapshot,
  resolveLlamaApy,
  resolveLlamaTvlUsd,
  runTasksWithLimit,
  settleWithin
} from './metrics-core.ts';
import { formatUsdCompact } from './format-metrics.ts';
import { applyNearSolanaPoolMetrics } from './metrics-pools-near.ts';
import { applyEvmPoolMetrics } from './metrics-pools-evm.ts';
import { settledValue } from './types.ts';
import type { EarnPoolLike, JsonDict, LlamaPoolLike, LlamaResolvers, MetricResults, SettledResult } from './types.ts';

/** DeFiLlama 池快照：新鲜期（可跳过网络）与过期期（仍可兜底展示）。 */
export const LLAMA_FRESH_TTL_MS = 900_000;
export const LLAMA_STALE_TTL_MS = 7_200_000;
/** 指标结果缓存（useCache=true 时命中即返回）。 */
export const STAKING_METRICS_CACHE_TTL_MS = 300_000;
export const STAKING_METRICS_CONCURRENCY = 6;
export const LLAMA_POOLS_URL = 'https://yields.llama.fi/pools';
export const DEFAULT_JUPITER_API_URL = 'https://jup.ag/swap/v1';
export const DEFAULT_WSOL_MINT = 'So11111111111111111111111111111111111111112';

const JUPITER_ASSET_SEARCH_IDS = [
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
  '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm'
].join(',');

/**
 * 任务名 = 结果键名，顺序即并发任务的返回顺序（旧实现在同一位置解构 39 个结果）。
 * 新增/删除任务必须同步更新这里与 `shapeResults`，否则字段会错位。
 */
export const STAKING_METRIC_TASK_NAMES = Object.freeze([
  'narRes',
  'rnearSummaryRes',
  'rnearAccountsRes',
  'rnearApyRes',
  'xrheaVpRes',
  'xrheaMetaRes',
  'orheaStratRes',
  'orheaAmountsRes',
  'orheaAccountsRes',
  'metapoolStateRes',
  'linearSummaryRes',
  'linearAccountsRes',
  'staderPriceRes',
  'staderTotalRes',
  'staderAccountsRes',
  'sanctumValRes',
  'jitoApyRes',
  'jitoRateRes',
  'jupLockerRes',
  'jupAssetsRes',
  'marinadeApyRes',
  'lidoRes',
  'arcSteakPreviewRes',
  'ethSusdeAssetsRes',
  'hyperKhypeRes',
  'lidoBlockscoutRes',
  'susdeBlockscoutRes',
  'susdeTotalAssetsRes',
  'aaveBaseInfoRes',
  'aaveBaseSupplyRes',
  'arcSteakAssetsRes',
  'khypeSupplyRes',
  'burrowWnearRes',
  'burrowUsdtRes',
  'burrowAccountsRes',
  'aaveEthUsdcInfoRes',
  'aaveEthWethInfoRes',
  'aaveArbUsdcInfoRes',
  'khypeInfoRes'
]);

/** 抓取编排端口（组合根注入；Domain 自身不发请求）。 */
export interface StakingMetricsPorts {
  fetchJson?: (url: string, opts?: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
  viewCall?: (contractId: string, method: string, args?: Record<string, unknown>) => Promise<unknown>;
  ethCall?: (chainKey: string, to: string, data: string, timeoutMs?: number) => Promise<unknown>;
  solanaCall?: (method: string, params?: unknown, timeoutMs?: number) => Promise<unknown>;
  jupiterApiUrl?: string;
  wsolMint?: string;
  pools?: EarnPoolLike[];
  findPool?: (poolId: string) => EarnPoolLike | null;
  readJupiterLockerLocked?: (accountDataBase64: string) => string | null;
  resolveNearPriceUsd?: () => number | null;
  fromBaseUnits?: (raw: string, decimals: number) => string;
  lang?: string;
  [key: string]: unknown;
}

/** 39 个读取任务（顺序与 STAKING_METRIC_TASK_NAMES 一一对应）。 */
export function buildStakingMetricTasks(ports: StakingMetricsPorts = {}): Array<() => Promise<unknown>> {
  const need = <T>(fn: T | undefined, name: string): T => {
    if (typeof fn !== 'function') throw new Error(`staking metrics port missing: ${name}`);
    return fn;
  };
  const fetchJson = need(ports.fetchJson, 'fetchJson');
  const viewCall = need(ports.viewCall, 'viewCall');
  const ethCall = ports.ethCall;
  const solanaCall = ports.solanaCall;
  const jupiterApiUrl = ports.jupiterApiUrl || DEFAULT_JUPITER_API_URL;
  const wsolMint = ports.wsolMint || DEFAULT_WSOL_MINT;
  const evmRead = (chainKey: string, to: string, data: string, timeoutMs = 6000) => (
    typeof ethCall === 'function' ? ethCall(chainKey, to, data, timeoutMs) : Promise.resolve(null)
  );
  const solRead = (method: string, params: unknown, timeoutMs: number) => (
    typeof solanaCall === 'function' ? solanaCall(method, params, timeoutMs) : Promise.resolve(null)
  );

  return [
    () => fetchJson('https://validators.narwallets.com/metrics_json', {}, 6000),
    () => viewCall('lst.rhealab.near', 'get_summary', {}),
    () => viewCall('lst.rhealab.near', 'get_number_of_accounts', {}),
    () => fetchJson('https://api.ref.finance/get-rnear-apy', {}, 6000),
    () => viewCall('xtoken.rhealab.near', 'get_virtual_price', {}),
    () => viewCall('xtoken.rhealab.near', 'contract_metadata', {}),
    () => viewCall('orhea-conv.rhealab.near', 'get_conversion_strategy_infos', {}),
    () => viewCall('orhea-conv.rhealab.near', 'get_converted_source_token_amounts', {}),
    () => viewCall('orhea-conv.rhealab.near', 'get_accounts_count', {}),
    () => viewCall('meta-pool.near', 'get_contract_state', {}),
    () => viewCall('linear-protocol.near', 'get_summary', {}),
    () => viewCall('linear-protocol.near', 'get_number_of_accounts', {}),
    () => viewCall('v2-nearx.stader-labs.near', 'get_nearx_price', {}),
    () => viewCall('v2-nearx.stader-labs.near', 'get_total_staked_balance', {}),
    () => viewCall('v2-nearx.stader-labs.near', 'get_number_of_accounts', {}),
    () => fetchJson('https://extra-api.sanctum.so/v1/sol-value/current?lst=INF&lst=jupSOL&lst=mSOL&lst=JitoSOL', {}, 6000),
    () => fetchJson('https://kobe.mainnet.jito.network/api/v1/stake_pool_stats', {}, 6000),
    () => fetchJson(
      `${jupiterApiUrl}/quote?inputMint=${wsolMint}&outputMint=J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn&amount=1000000000&slippageBps=50`,
      {},
      6000
    ),
    () => settleWithin(
      solRead('getAccountInfo', ['CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN', { encoding: 'base64' }], 4000),
      4000
    ),
    () => fetchJson(`https://datapi.jup.ag/v1/assets/search?query=${JUPITER_ASSET_SEARCH_IDS}`, {}, 6000),
    () => fetchJson('https://api.marinade.finance/msol/apy/30d', {}, 6000),
    () => fetchJson('https://eth-api.lido.fi/v1/protocol/steth/apr/sma', {}, 6000),
    () => evmRead('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', '0xef8b30f700000000000000000000000000000000000000000000000000000000000f4240'),
    () => evmRead('eth', '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', '0x07a2d13a0000000000000000000000000000000000000000000000000de0b6b3a7640000'),
    () => fetchJson(
      'https://aggregator-api.kyberswap.com/hyperevm/api/v1/routes?tokenIn=0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE&tokenOut=0xfD739d4e423301CE9385c1fb8850539D657C296D&amountIn=1000000000000000000',
      { headers: { 'x-client-id': 'nexus-wallet' } },
      6000
    ),
    () => fetchJson('https://eth.blockscout.com/api/v2/tokens/0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', {}, 6000),
    () => fetchJson('https://eth.blockscout.com/api/v2/tokens/0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', {}, 6000),
    () => evmRead('eth', '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', '0x01e1d114'),
    () => fetchJson('https://api.geckoterminal.com/api/v2/networks/base/tokens/0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB/info', {}, 6000),
    () => evmRead('base', '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', '0x18160ddd'),
    () => evmRead('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', '0x01e1d114'),
    () => evmRead('hype', '0xfD739d4e423301CE9385c1fb8850539D657C296D', '0x18160ddd'),
    () => viewCall('contract.main.burrow.near', 'get_asset', { token_id: 'wrap.near' }),
    () => viewCall('contract.main.burrow.near', 'get_asset', { token_id: 'usdt.tether-token.near' }),
    () => viewCall('contract.main.burrow.near', 'get_num_accounts', {}),
    () => fetchJson('https://eth.blockscout.com/api/v2/tokens/0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', {}, 6000),
    () => fetchJson('https://eth.blockscout.com/api/v2/tokens/0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', {}, 6000),
    () => fetchJson('https://api.geckoterminal.com/api/v2/networks/arbitrum/tokens/0x724dc807b04555b71ed48a6896b6f41593b8c637/info', {}, 6000),
    () => fetchJson('https://api.geckoterminal.com/api/v2/networks/hyperevm/tokens/0xfd739d4e423301ce9385c1fb8850539d657c296d/info', {}, 6000)
  ];
}

/** settled 结果数组 → 具名对象（长度不符视为编排错误，直接抛错而不是静默错位）。 */
export function shapeResults(settledResults: unknown): Record<string, SettledResult> {
  const list = Array.isArray(settledResults) ? (settledResults as SettledResult[]) : [];
  if (list.length !== STAKING_METRIC_TASK_NAMES.length) {
    throw new Error(`staking metrics task result count mismatch: ${list.length} !== ${STAKING_METRIC_TASK_NAMES.length}`);
  }
  const out: Record<string, SettledResult> = {};
  STAKING_METRIC_TASK_NAMES.forEach((name, index) => {
    out[name] = list[index];
  });
  return out;
}

/** 抓取编排选项。 */
export interface CollectStakingMetricsOpts {
  useCache?: boolean;
  onFastUpdate?: (pools: EarnPoolLike[]) => void;
}

/** DeFiLlama 快照入参。 */
export interface LlamaCacheLike {
  ts: number;
  data: unknown[] | null;
}

/** 抓取编排结果。 */
export interface CollectStakingMetricsResult {
  pools: EarnPoolLike[];
  llamaCache: LlamaCacheLike;
  persistLlama: boolean;
}

/**
 * 抓取并整形全部池指标（原地回填 `ports.pools`），返回快照供调用方持久化。
 */
export async function collectStakingMetrics({
  ports = {},
  opts = {},
  llamaCache = { ts: 0, data: null },
  freshTtlMs = LLAMA_FRESH_TTL_MS,
  staleTtlMs = LLAMA_STALE_TTL_MS,
  now = Date.now()
}: {
  ports?: StakingMetricsPorts;
  opts?: CollectStakingMetricsOpts;
  llamaCache?: LlamaCacheLike;
  freshTtlMs?: number;
  staleTtlMs?: number;
  now?: number;
} = {}): Promise<CollectStakingMetricsResult> {
  const pools = Array.isArray(ports.pools) ? ports.pools : [];
  const findPool = typeof ports.findPool === 'function' ? ports.findPool : () => null;
  const lang = ports.lang || 'zh';
  const patch = (poolId: string, fields: Record<string, unknown>) => {
    const target = findPool(poolId);
    if (target && fields && typeof fields === 'object') Object.assign(target, fields);
  };

  const cachedLlamaPools = Array.isArray(llamaCache.data) ? llamaCache.data : null;
  const useCachedLlama = Boolean(opts && opts.useCache === true && cachedLlamaPools
    && isSnapshotFresh(llamaCache.ts, freshTtlMs, now));
  // 超时竞速：5500ms 请求 deadline 之外再留 5800ms 兜底，避免 DeFiLlama 拖死首屏。
  const llamaPromise: Promise<unknown> = useCachedLlama
    ? Promise.resolve({ data: cachedLlamaPools })
    : settleWithin(
      Promise.resolve()
        .then(() => (typeof ports.fetchJson === 'function' ? ports.fetchJson(LLAMA_POOLS_URL, {}, 5500) : Promise.resolve(null)))
        .catch(() => null),
      5800
    );

  const fastResults = await runTasksWithLimit(buildStakingMetricTasks(ports), STAKING_METRICS_CONCURRENCY);
  const results: MetricResults = shapeResults(fastResults);

  // 早渲染：DeFiLlama 已并行拉取，先到就先渲染；120ms 内没到就先用 NEAR/Jito 快指标，{ done:false } 让快指标先行。
  let earlyLlama: unknown = null;
  if (opts && typeof opts.onFastUpdate === 'function') {
    interface Probe { done: boolean; value: unknown }
    const probe = await settleWithin<Probe>(
      llamaPromise.then((v) => ({ done: true, value: v })).catch(() => ({ done: true, value: null })),
      120,
      { done: false, value: null }
    );
    if (probe && probe.done) {
      earlyLlama = probe.value;
    } else {
      try {
        const narMetrics = settledValue(results.narRes);
        if (narMetrics) {
          const vm = apyFromValidatorMetrics(narMetrics);
          if (vm.stNearApy !== null) patch('metapool_stnear', { apy: vm.stNearApy });
          if (vm.stNearRate !== null) patch('metapool_stnear', { rate: vm.stNearRate });
          if (vm.linearApy !== null) patch('linear_near', { apy: vm.linearApy });
        }
        const rnearApyRaw = settledValue(results.rnearApyRes) as JsonDict | null;
        if (rnearApyRaw && rnearApyRaw.data !== undefined) {
          const apy = boundedApy(rnearApyRaw.data, { maxPercent: 10_000 });
          if (apy !== null) patch('rhea_rnear', { apy });
        }
        const jitoApyRaw = settledValue(results.jitoApyRes) as JsonDict | null;
        if (jitoApyRaw && Array.isArray(jitoApyRaw.apy)) {
          const apy = apyFromDailyApySeries(jitoApyRaw.apy);
          if (apy !== null) patch('jito_sol', { apy });
        }
        opts.onFastUpdate(pools);
      } catch (_) {}
    }
  }

  let llamaPools: LlamaPoolLike[] = [];
  let llamaFromNetwork = false;
  try {
    const llamaRaw = earlyLlama || (await llamaPromise);
    const llamaDict = llamaRaw as JsonDict | null;
    if (llamaDict && Array.isArray(llamaDict.data)) {
      llamaPools = useCachedLlama ? (llamaDict.data as LlamaPoolLike[]) : filterAndSortLlamaPools(llamaDict.data);
      if (!useCachedLlama && llamaPools.length > 0) llamaFromNetwork = true;
    }
  } catch (_) {
    llamaPools = [];
  }
  const snapshot = mergeLlamaPoolsSnapshot({
    pools: llamaPools,
    fromNetwork: llamaFromNetwork,
    cachedPools: cachedLlamaPools,
    cacheTs: llamaCache.ts,
    staleTtlMs,
    now
  });
  llamaPools = snapshot.pools;

  const llama: LlamaResolvers = {
    apy: (predicate) => resolveLlamaApy(llamaPools, predicate),
    tvlUsd: (predicate) => resolveLlamaTvlUsd(llamaPools, predicate),
    tvlText: (predicate) => formatUsdCompact(resolveLlamaTvlUsd(llamaPools, predicate), lang)
  };

  applyNearSolanaPoolMetrics({
    results,
    patch,
    findPool,
    llama,
    lang,
    fromBaseUnits: ports.fromBaseUnits,
    readJupiterLockerLocked: ports.readJupiterLockerLocked
  });
  await applyEvmPoolMetrics({
    results,
    patch,
    findPool,
    llama,
    lang,
    ethCall: ports.ethCall,
    fromBaseUnits: ports.fromBaseUnits,
    nearPriceUsd: typeof ports.resolveNearPriceUsd === 'function' ? ports.resolveNearPriceUsd() : null
  });

  const nextLlamaCache = snapshot.persist ? { ts: now, data: llamaPools } : llamaCache;
  return { pools, llamaCache: nextLlamaCache, persistLlama: snapshot.persist };
}
