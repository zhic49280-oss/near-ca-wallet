// Domain 层 · Earn 指标核心口径（纯计算 + 抓取编排的纯调度；零 I/O、零全局、零 i18n）。
// 口径：APY/年化/奖励率、锁仓档位、DeFiLlama 池筛选与兜底取值、精度换算、并发限流/超时竞速/快照合并。
// 不伪造数据：上游缺值一律返回 null，绝不回填默认 APY / 默认汇率 / 0。
//
// 文件划分（避免循环依赖，依赖方向单向）：
//   metrics-core.ts        纯口径与纯调度（本文件）
//   format-metrics.ts      展示格式化（亿/万 · K/M/B · TVL 文本）
//   metrics-pools.ts       池指标抓取编排（注入端口）+ 分派
//   metrics-pools-near.ts  NEAR / Solana 池整形
//   metrics-pools-evm.ts   EVM / 借贷池整形
//   metrics.ts             出口 barrel（旧分片只认这一个桥接命名空间）
import type { JsonDict, LlamaPoolLike, SettledResult } from './types.ts';

export const SECONDS_PER_YEAR = 31_536_000;

/** 有效正数才算数据；其余（null/NaN/<=0）返回 null，避免把缺值伪装成 0%。 */
export function toPositiveNumber(value: unknown): number | null {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 保留 2 位小数的百分数（APY 展示口径，与旧分片一致）。 */
export function roundApy(value: unknown): number | null {
  const num = toPositiveNumber(value);
  return num === null ? null : Number(num.toFixed(2));
}

/** 百分数区间夹取：超出 (0, maxPercent] 视为脏数据返回 null。 */
export function boundedApy(value: unknown, { maxPercent = 500 }: { maxPercent?: number } = {}): number | null {
  const num = toPositiveNumber(value);
  if (num === null) return null;
  if (Number.isFinite(maxPercent) && num > maxPercent) return null;
  return Number(num.toFixed(2));
}

/** 汇率（1 份额代币 = ? 本位币）：价格倒数的统一入口。 */
export function rateFromUnitPrice(price: unknown): number | null {
  const num = toPositiveNumber(price);
  return num === null ? null : 1 / num;
}

/**
 * 每秒奖励 → 年化百分比：rewardPerSec × 年秒数 / 锁仓量 × 100。
 * 超过 maxPercent（默认 500%）视为上游数据异常，返回 null。
 */
export function apyFromRewardPerSecond({
  rewardPerSec,
  lockedAmount,
  secondsPerYear = SECONDS_PER_YEAR,
  maxPercent = 500
}: { rewardPerSec?: unknown; lockedAmount?: unknown; secondsPerYear?: unknown; maxPercent?: number } = {}): number | null {
  const rps = toPositiveNumber(rewardPerSec);
  const locked = toPositiveNumber(lockedAmount);
  if (rps === null || locked === null) return null;
  const secs = toPositiveNumber(secondsPerYear);
  if (secs === null) return null;
  return boundedApy(((rps * secs) / locked) * 100, { maxPercent });
}

/**
 * 日度 APY 序列（比例值，如 0.0731）→ 最新一期的百分比。
 * Jito 的 /stake_pool_stats 返回 { apy: [{ data: 0.0731 }, ...] }。
 */
export function apyFromDailyApySeries(series: unknown, { maxPercent = 50 }: { maxPercent?: number } = {}): number | null {
  if (!Array.isArray(series) || series.length === 0) return null;
  const latest = series[series.length - 1] as JsonDict | null | undefined;
  const rate = toPositiveNumber(latest && latest.data);
  if (rate === null) return null;
  return boundedApy(rate * 100, { maxPercent });
}

/** 比例值（0.0731）→ 百分比（7.31）。 */
export function apyFromRatio(value: unknown, { maxPercent = 50 }: { maxPercent?: number } = {}): number | null {
  const rate = toPositiveNumber(value);
  if (rate === null) return null;
  return boundedApy(rate * 100, { maxPercent });
}

/** 链上 supply_apr（比例值）→ 百分比；借贷池口径无上限夹取。 */
export function apyFromSupplyApr(supplyApr: unknown, { maxPercent = 10_000 }: { maxPercent?: number } = {}): number | null {
  const rate = toPositiveNumber(supplyApr);
  if (rate === null) return null;
  return boundedApy(rate * 100, { maxPercent });
}

/**
 * Lido APR 响应：优先 30 日均值 smaApr，其次 aprs 数组最后一项。
 * 返回 null 表示上游没给可用数据。
 */
export function apyFromLidoApr(payload: unknown): number | null {
  const rawPayload = payload as JsonDict | null | undefined;
  const data = rawPayload && rawPayload.data ? (rawPayload.data as JsonDict) : rawPayload;
  if (!data || typeof data !== 'object') return null;
  const aprs = Array.isArray(data.aprs) ? data.aprs : [];
  const lastApr = aprs.length > 0 ? (aprs[aprs.length - 1] as JsonDict).apr : null;
  const raw = data.smaApr !== undefined && data.smaApr !== null
    ? data.smaApr
    : lastApr;
  const num = toPositiveNumber(raw);
  return num === null ? null : Number(num.toFixed(2));
}

/** oRHEA 锁仓档位结果。 */
export interface LockTierRates {
  tiers: Array<{ days: number; rate: number }>;
  minRate: number;
  maxRate: number;
}

/**
 * Rhea oRHEA 锁仓档位：strategy key（JSON，形如 {"Oneshot":{"lock_period_days":15}}）
 * + conversion_rate（1e26 精度，除以 1e26 得到比率，再 /10000 得到 RHEA/份额）。
 */
export function lockTierRates(strategyInfos: unknown): LockTierRates | null {
  if (!strategyInfos || typeof strategyInfos !== 'object') return null;
  const tiers: Array<{ days: number; rate: number }> = [];
  for (const [keyStr, value] of Object.entries(strategyInfos as Record<string, JsonDict | undefined>)) {
    let days: number;
    try {
      const parsed = JSON.parse(keyStr) as JsonDict;
      days = Number(parsed && (parsed.Oneshot as JsonDict | undefined) && (parsed.Oneshot as JsonDict).lock_period_days);
    } catch (_) {
      continue;
    }
    let rate: number;
    try {
      const rateBig = value && value.conversion_rate ? BigInt(String(value.conversion_rate)) : 0n;
      rate = Number(rateBig / 10n ** 26n) / 10000;
    } catch (_) {
      rate = 0;
    }
    if (Number.isFinite(days) && days > 0 && Number.isFinite(rate) && rate > 0) tiers.push({ days, rate });
  }
  if (tiers.length === 0) return null;
  tiers.sort((a, b) => a.days - b.days);
  return { tiers, minRate: tiers[0].rate, maxRate: tiers[tiers.length - 1].rate };
}

/** DeFiLlama 池项目白名单（与旧 filterAndSortLlamaPools 一致）。 */
export const RELEVANT_LLAMA_PROJECTS = Object.freeze([
  'rhea-lst',
  'jito-liquid-staking',
  'jupiter-staked-sol',
  'marinade-liquid-staking',
  'sanctum-infinity',
  'lido',
  'aave-v3',
  'ethena-usde',
  'kinetiq-khype'
]);

/**
 * 过滤出钱包里真实可用的池子并按 TVL 降序；不修改入参。
 * @param rawPools DeFiLlama /pools 的 data 数组
 */
export function filterAndSortLlamaPools(
  rawPools: unknown,
  options: { projects?: unknown; chains?: unknown } = {}
): LlamaPoolLike[] {
  if (!Array.isArray(rawPools)) return [];
  const optionProjects = Array.isArray(options.projects) && options.projects.length > 0 ? options.projects : RELEVANT_LLAMA_PROJECTS;
  const projects = new Set(
    optionProjects.map((p) =>
      String(p || '').toLowerCase()
    )
  );
  const optionChains = Array.isArray(options.chains) ? options.chains : ['near', 'arc'];
  const chains = new Set(optionChains.map((c) => String(c || '').toLowerCase()));
  const filtered: LlamaPoolLike[] = [];
  for (const pool of rawPools as LlamaPoolLike[]) {
    if (!pool) continue;
    const proj = String(pool.project || '').toLowerCase();
    const chain = String(pool.chain || '').toLowerCase();
    if (projects.has(proj) || chains.has(chain) || proj.includes('burrow') || proj.includes('rhea-lend')) {
      filtered.push(pool);
    }
  }
  filtered.sort((a, b) => Number(b.tvlUsd || 0) - Number(a.tvlUsd || 0));
  return filtered;
}

/** 按 predicate 找到 TVL 最高的池（入参需已按 TVL 降序）。 */
export function pickTopLlamaPool(
  pools: unknown,
  predicate: unknown,
  { requireApy = false, requireTvl = false }: { requireApy?: boolean; requireTvl?: boolean } = {}
): LlamaPoolLike | null {
  if (!Array.isArray(pools) || typeof predicate !== 'function') return null;
  for (const pool of pools as LlamaPoolLike[]) {
    if (!pool) continue;
    if (requireApy) {
      const apy = pool.apy;
      if (!(typeof apy === 'number' && Number.isFinite(apy) && apy > 0)) continue;
    }
    if (requireTvl) {
      const tvl = pool.tvlUsd;
      if (!(typeof tvl === 'number' && Number.isFinite(tvl) && tvl > 0)) continue;
    }
    if ((predicate as (pool: LlamaPoolLike) => boolean)(pool)) return pool;
  }
  return null;
}

/** DeFiLlama APY 兜底值（保留 2 位）；没有则 null。 */
export function resolveLlamaApy(pools: unknown, predicate: unknown): number | null {
  const top = pickTopLlamaPool(pools, predicate, { requireApy: true });
  return top ? Number(Number(top.apy).toFixed(2)) : null;
}

/** DeFiLlama TVL（USD）；没有则 null。 */
export function resolveLlamaTvlUsd(pools: unknown, predicate: unknown): number | null {
  const top = pickTopLlamaPool(pools, predicate, { requireTvl: true });
  return top ? Number(top.tvlUsd) : null;
}

/** 验证人指标结果（narwallets metrics_json）。 */
export interface ValidatorMetrics {
  stNearApy: number | null;
  stNearRate: number | null;
  linearApy: number | null;
}

/**
 * 验证人指标（narwallets metrics_json）→ stNEAR / LiNEAR 的 APY 与汇率。
 * 30 日口径优先，其次 7 日 / 3 日；缺值保持 null。
 */
export function apyFromValidatorMetrics(metrics: unknown): ValidatorMetrics {
  const m = (metrics || {}) as JsonDict;
  const stNearApy = roundApy(m.st_near_30_day_apy || m.st_near_7_day_apy);
  const linearApy = roundApy(m.linear_30_day_apy || m.linear_3_day_apy);
  const stNearRate = rateFromUnitPrice(m.st_near_price);
  return { stNearApy, stNearRate, linearApy };
}

/** 基础单位整数（如 NEAR yocto）→ 人类可读数量，精度由调用方给出。 */
export function rawToAmount(raw: unknown, decimals: unknown): number | null {
  const dec = Number(decimals);
  if (!Number.isInteger(dec) || dec < 0) return null;
  try {
    return Number(BigInt(String(raw === undefined || raw === null ? '0' : raw))) / 10 ** dec;
  } catch (_) {
    return null;
  }
}

/** 按份额精度换算质押 TVL：合约返回 value/10^12/1e6 这类两级精度的统一入口。 */
export function scaledRawToAmount(raw: unknown, scaleDecimals = 12, shiftDecimals = 6): number | null {
  try {
    const value = BigInt(String(raw === undefined || raw === null ? '0' : raw));
    return Number(value / 10n ** BigInt(scaleDecimals)) / 10 ** shiftDecimals;
  } catch (_) {
    return null;
  }
}

// ==================== 抓取编排（纯判定/纯调度，不做 I/O、不读全局） ====================

/**
 * 并发限流执行：最多 limit 个任务同时进行，结果按入参顺序返回 settled 形状
 * （{ status: 'fulfilled', value } / { status: 'rejected', reason }），单个任务抛错不影响其他任务。
 */
export async function runTasksWithLimit(taskFns: unknown, limit = 6): Promise<SettledResult[]> {
  const fns = Array.isArray(taskFns) ? (taskFns as Array<() => unknown>) : [];
  const results: SettledResult[] = new Array(fns.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < fns.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = { status: 'fulfilled', value: await fns[index]() };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  };
  const width = Math.max(1, Math.min(Math.floor(Number(limit)) || 1, fns.length || 1));
  await Promise.all(Array.from({ length: width }, () => worker()));
  return results;
}

/**
 * 超时竞速：promise 在 timeoutMs 内没落地就用 fallback 收尾（底层请求不取消，只是不再等待）。
 * 拒绝错误照常向上抛，需要吞掉时由调用方自行 .catch()。
 */
export function settleWithin<T>(promise: PromiseLike<T> | T, timeoutMs: unknown, fallback: T | null = null): Promise<T | null> {
  const timeout = new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, Number(timeoutMs) || 0)) as unknown as { unref?: () => void };
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(promise) as Promise<T | null>, timeout]);
}

/** 快照新鲜度：时间戳有效且未超过 ttl（ts 缺失/非法视为不新鲜）。 */
export function isSnapshotFresh(ts: unknown, ttlMs: unknown, now = Date.now()): boolean {
  const stamp = Number(ts);
  const ttl = Number(ttlMs);
  if (!Number.isFinite(stamp) || !Number.isFinite(ttl) || stamp <= 0) return false;
  return now - stamp < ttl;
}

/** DeFiLlama 快照选择结果。 */
export interface LlamaPoolsSnapshotSelection {
  pools: LlamaPoolLike[];
  source: 'network' | 'cache' | 'stale-cache' | 'empty';
  persist: boolean;
}

/**
 * DeFiLlama 池快照合并：网络结果优先并要求落盘；网络缺失时回退未过期旧快照，都不可用返回空数组。
 * 只做选择，不读 localStorage、不发请求。
 */
export function mergeLlamaPoolsSnapshot({
  pools = null,
  fromNetwork = false,
  cachedPools = null,
  cacheTs = 0,
  staleTtlMs,
  now = Date.now()
}: {
  pools?: unknown;
  fromNetwork?: boolean;
  cachedPools?: unknown;
  cacheTs?: unknown;
  staleTtlMs?: unknown;
  now?: number;
} = {}): LlamaPoolsSnapshotSelection {
  const fresh = Array.isArray(pools) ? (pools as LlamaPoolLike[]) : [];
  if (fromNetwork && fresh.length > 0) return { pools: fresh, source: 'network', persist: true };
  if (fresh.length > 0) return { pools: fresh, source: 'cache', persist: false };
  if (Array.isArray(cachedPools) && cachedPools.length > 0 && isSnapshotFresh(cacheTs, staleTtlMs, now)) {
    return { pools: cachedPools as LlamaPoolLike[], source: 'stale-cache', persist: false };
  }
  return { pools: [], source: 'empty', persist: false };
}
