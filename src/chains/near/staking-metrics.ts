// Chains 层 · 质押指标抓取封装（EVM 只读调用 + DeFiLlama 快照持久化 + 单飞与 300s 缓存）。
// 不依赖 Domain / UI；指标计算与并发池能力通过注入的 getMetricsDomain() 端口调用。

const LLAMA_STORAGE_KEY = 'near_ca_llama_pools_v1';

/** 注入的键值存储端口（浏览器 localStorage 或测试桩）。 */
export interface StakingMetricsStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** DeFiLlama 池快照缓存（内存 / 持久化同一形状）。 */
export interface LlamaPoolsCache {
  ts: number;
  data: unknown;
}

/** EVM 只读调用端口面（链表 + JSON-RPC 调用）。 */
export interface ReadEvmContractCallParams {
  evmChains?: Record<string, { chainId?: unknown } | undefined> | null;
  callEvmRpc?: (chainKey: string, payload: unknown, timeoutMs: number) => Promise<{ result?: unknown } | null>;
  chainKey?: unknown;
  to?: unknown;
  data?: unknown;
  timeoutMs?: number;
}

/** 通过 EVM RPC 执行只读 `eth_call`，失败或返回 `0x` 时返回 null。 */
export async function readEvmContractCall({ evmChains, callEvmRpc, chainKey, to, data, timeoutMs = 6000 }: ReadEvmContractCallParams = {}): Promise<string | null> {
  const key = String(chainKey || '').toLowerCase();
  const chain = evmChains && evmChains[key];
  if (!chain || !to || !data) return null;
  const res = await callEvmRpc!(
    key,
    { jsonrpc: '2.0', id: `eth_call_${chain.chainId}`, method: 'eth_call', params: [{ to, data }, 'latest'] },
    timeoutMs
  ).catch(() => null);
  const hex = res && typeof res.result === 'string' ? res.result : null;
  return hex && hex !== '0x' ? hex : null;
}

function loadPersistedLlamaCache(storage: StakingMetricsStoragePort | null | undefined, maxAgeMs: number): LlamaPoolsCache | null {
  try {
    if (!storage) return null;
    const raw = storage.getItem(LLAMA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.data) || !Number.isFinite(Number(parsed.ts))) return null;
    if (Date.now() - Number(parsed.ts) > maxAgeMs) return null;
    return { ts: Number(parsed.ts), data: parsed.data };
  } catch (_) {
    return null;
  }
}

function savePersistedLlamaCache(storage: StakingMetricsStoragePort | null | undefined, filteredPools: unknown): void {
  try {
    if (!storage || !Array.isArray(filteredPools) || filteredPools.length === 0) return;
    storage.setItem(LLAMA_STORAGE_KEY, JSON.stringify({ ts: Date.now(), data: filteredPools }));
  } catch (_) {}
}

/** 从代币注册表或全局状态提取实时 NEAR USD 价格（Burrow TVL 折算）；缺失返回 null。 */
/** 代币注册表 / 全局状态的注入面（只读取实时代币列表）。 */
export interface NearPriceRegistryPorts {
  getTokenRegistry?: (() => Record<string, unknown> | null) | null;
  getGlobalState?: (() => Record<string, unknown> | null) | null;
}

export function resolveNearPriceFromRegistry({ getTokenRegistry, getGlobalState }: NearPriceRegistryPorts = {}): number | null {
  try {
    const reg = typeof getTokenRegistry === 'function' ? getTokenRegistry() : null;
    const st = typeof getGlobalState === 'function' ? getGlobalState() : null;
    const lists = [
      (st && Array.isArray(st.liveTokens)) ? st.liveTokens : [],
      (reg && Array.isArray(reg.LIVE_DEFUSE_TOKENS)) ? reg.LIVE_DEFUSE_TOKENS : []
    ];
    for (const list of lists) {
      const hit = list.find((tk: Record<string, unknown>) => (
        tk &&
        (String(tk.symbol || '').toUpperCase() === 'NEAR' || tk.contractAddress === 'wrap.near') &&
        typeof tk.price === 'number' &&
        tk.price > 0
      ));
      if (hit) return hit.price as number;
    }
  } catch (_) {}
  return null;
}

/** Domain 指标模块注入面（只使用本模块真正调用的字段）。 */
export interface StakingMetricsDomainPort {
  LLAMA_FRESH_TTL_MS: number;
  LLAMA_STALE_TTL_MS: number;
  STAKING_METRICS_CACHE_TTL_MS: number;
  collectStakingMetrics: (params: {
    ports: { pools?: unknown };
    opts: StakingMetricsOpts;
    llamaCache: LlamaPoolsCache;
    freshTtlMs: number;
    staleTtlMs: number;
  }) => Promise<{ persistLlama?: boolean; llamaCache: LlamaPoolsCache }>;
}

/** 质押指标收集器注入端口。 */
export interface StakingMetricsCollectorPorts {
  getMetricsDomain?: (name: string) => StakingMetricsDomainPort;
  getPorts?: () => { pools?: unknown };
  getStorage?: () => StakingMetricsStoragePort | null;
}

/** `fetchLiveStakingMetrics` 选项（仅 useCache 影响命中内存缓存）。 */
export interface StakingMetricsOpts {
  useCache?: boolean;
}

/** 创建带 300s 内存缓存、DeFiLlama 持久化与单飞去重的质押指标收集器。 */
export function createStakingMetricsCollector({ getMetricsDomain, getPorts, getStorage }: StakingMetricsCollectorPorts = {}): (opts?: StakingMetricsOpts) => Promise<unknown> {
  let llamaPoolsCache: LlamaPoolsCache = { ts: 0, data: null };
  let stakingMetricsCache: { ts: number; pools: unknown } = { ts: 0, pools: null };
  let stakingMetricsInFlight: Promise<unknown> | null = null;

  async function runCollect(opts: StakingMetricsOpts, M: StakingMetricsDomainPort) {
    const storage = typeof getStorage === 'function' ? getStorage() : null;
    if (!llamaPoolsCache.data) {
      const persisted = loadPersistedLlamaCache(storage, M.LLAMA_STALE_TTL_MS);
      if (persisted) llamaPoolsCache = persisted;
    }
    const ports = getPorts!();
    const res = await M.collectStakingMetrics({
      ports,
      opts,
      llamaCache: llamaPoolsCache,
      freshTtlMs: M.LLAMA_FRESH_TTL_MS,
      staleTtlMs: M.LLAMA_STALE_TTL_MS
    });
    if (res.persistLlama) {
      llamaPoolsCache = res.llamaCache;
      savePersistedLlamaCache(storage, res.llamaCache.data);
    }
    stakingMetricsCache = { ts: Date.now(), pools: ports.pools };
    return ports.pools;
  }

  return async function fetchLiveStakingMetrics(opts: StakingMetricsOpts = {}): Promise<unknown> {
    const M = getMetricsDomain!('fetchLiveStakingMetrics');
    if (opts && opts.useCache === true && stakingMetricsCache.pools && (Date.now() - stakingMetricsCache.ts < M.STAKING_METRICS_CACHE_TTL_MS)) {
      return stakingMetricsCache.pools;
    }
    if (stakingMetricsInFlight) return stakingMetricsInFlight;
    stakingMetricsInFlight = runCollect(opts, M).finally(() => {
      stakingMetricsInFlight = null;
    });
    return stakingMetricsInFlight;
  };
}
