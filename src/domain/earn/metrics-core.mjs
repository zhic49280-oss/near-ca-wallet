// Domain 层 · Earn 指标核心口径（纯计算 + 抓取编排的纯调度；零 I/O、零全局、零 i18n）。
// 口径：APY/年化/奖励率、锁仓档位、DeFiLlama 池筛选与兜底取值、精度换算、并发限流/超时竞速/快照合并。
// 不伪造数据：上游缺值一律返回 null，绝不回填默认 APY / 默认汇率 / 0。
//
// 文件划分（避免循环依赖，依赖方向单向）：
//   metrics-core.mjs        纯口径与纯调度（本文件）
//   format-metrics.mjs      展示格式化（亿/万 · K/M/B · TVL 文本）
//   metrics-pools.mjs       池指标抓取编排（注入端口）+ 分派
//   metrics-pools-near.mjs  NEAR / Solana 池整形
//   metrics-pools-evm.mjs   EVM / 借贷池整形
//   metrics.mjs             出口 barrel（旧分片只认这一个桥接命名空间）

export const SECONDS_PER_YEAR = 31_536_000;

/** 有效正数才算数据；其余（null/NaN/<=0）返回 null，避免把缺值伪装成 0%。 */
export function toPositiveNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 保留 2 位小数的百分数（APY 展示口径，与旧分片一致）。 */
export function roundApy(value) {
  const num = toPositiveNumber(value);
  return num === null ? null : Number(num.toFixed(2));
}

/** 百分数区间夹取：超出 (0, maxPercent] 视为脏数据返回 null。 */
export function boundedApy(value, { maxPercent = 500 } = {}) {
  const num = toPositiveNumber(value);
  if (num === null) return null;
  if (Number.isFinite(maxPercent) && num > maxPercent) return null;
  return Number(num.toFixed(2));
}

/** 汇率（1 份额代币 = ? 本位币）：价格倒数的统一入口。 */
export function rateFromUnitPrice(price) {
  const num = toPositiveNumber(price);
  return num === null ? null : 1 / num;
}

/**
 * 每秒奖励 → 年化百分比：rewardPerSec × 年秒数 / 锁仓量 × 100。
 * 超过 maxPercent（默认 500%）视为上游数据异常，返回 null。
 */
export function apyFromRewardPerSecond({ rewardPerSec, lockedAmount, secondsPerYear = SECONDS_PER_YEAR, maxPercent = 500 } = {}) {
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
export function apyFromDailyApySeries(series, { maxPercent = 50 } = {}) {
  if (!Array.isArray(series) || series.length === 0) return null;
  const latest = series[series.length - 1];
  const rate = toPositiveNumber(latest && latest.data);
  if (rate === null) return null;
  return boundedApy(rate * 100, { maxPercent });
}

/** 比例值（0.0731）→ 百分比（7.31）。 */
export function apyFromRatio(value, { maxPercent = 50 } = {}) {
  const rate = toPositiveNumber(value);
  if (rate === null) return null;
  return boundedApy(rate * 100, { maxPercent });
}

/** 链上 supply_apr（比例值）→ 百分比；借贷池口径无上限夹取。 */
export function apyFromSupplyApr(supplyApr, { maxPercent = 10_000 } = {}) {
  const rate = toPositiveNumber(supplyApr);
  if (rate === null) return null;
  return boundedApy(rate * 100, { maxPercent });
}

/**
 * Lido APR 响应：优先 30 日均值 smaApr，其次 aprs 数组最后一项。
 * 返回 null 表示上游没给可用数据。
 */
export function apyFromLidoApr(payload) {
  const data = payload && payload.data ? payload.data : payload;
  if (!data || typeof data !== 'object') return null;
  const aprs = Array.isArray(data.aprs) ? data.aprs : [];
  const raw = data.smaApr !== undefined && data.smaApr !== null
    ? data.smaApr
    : (aprs.length > 0 ? aprs[aprs.length - 1].apr : null);
  const num = toPositiveNumber(raw);
  return num === null ? null : Number(num.toFixed(2));
}

/**
 * Rhea oRHEA 锁仓档位：strategy key（JSON，形如 {"Oneshot":{"lock_period_days":15}}）
 * + conversion_rate（1e26 精度，除以 1e26 得到比率，再 /10000 得到 RHEA/份额）。
 * @returns {{ tiers: Array<{days:number, rate:number}>, minRate: number, maxRate: number } | null}
 */
export function lockTierRates(strategyInfos) {
  if (!strategyInfos || typeof strategyInfos !== 'object') return null;
  const tiers = [];
  for (const [keyStr, value] of Object.entries(strategyInfos)) {
    let days;
    try {
      const parsed = JSON.parse(keyStr);
      days = Number(parsed && parsed.Oneshot && parsed.Oneshot.lock_period_days);
    } catch (_) {
      continue;
    }
    let rate;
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
 * @param {Array} rawPools DeFiLlama /pools 的 data 数组
 * @param {{ projects?: string[], chains?: string[] }} [options]
 */
export function filterAndSortLlamaPools(rawPools, options = {}) {
  if (!Array.isArray(rawPools)) return [];
  const projects = new Set(
    (Array.isArray(options.projects) && options.projects.length > 0 ? options.projects : RELEVANT_LLAMA_PROJECTS).map((p) =>
      String(p || '').toLowerCase()
    )
  );
  const chains = new Set((Array.isArray(options.chains) ? options.chains : ['near', 'arc']).map((c) => String(c || '').toLowerCase()));
  const filtered = [];
  for (const pool of rawPools) {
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
export function pickTopLlamaPool(pools, predicate, { requireApy = false, requireTvl = false } = {}) {
  if (!Array.isArray(pools) || typeof predicate !== 'function') return null;
  for (const pool of pools) {
    if (!pool) continue;
    if (requireApy) {
      const apy = pool.apy;
      if (!(typeof apy === 'number' && Number.isFinite(apy) && apy > 0)) continue;
    }
    if (requireTvl) {
      const tvl = pool.tvlUsd;
      if (!(typeof tvl === 'number' && Number.isFinite(tvl) && tvl > 0)) continue;
    }
    if (predicate(pool)) return pool;
  }
  return null;
}

/** DeFiLlama APY 兜底值（保留 2 位）；没有则 null。 */
export function resolveLlamaApy(pools, predicate) {
  const top = pickTopLlamaPool(pools, predicate, { requireApy: true });
  return top ? Number(Number(top.apy).toFixed(2)) : null;
}

/** DeFiLlama TVL（USD）；没有则 null。 */
export function resolveLlamaTvlUsd(pools, predicate) {
  const top = pickTopLlamaPool(pools, predicate, { requireTvl: true });
  return top ? Number(top.tvlUsd) : null;
}

/**
 * 验证人指标（narwallets metrics_json）→ stNEAR / LiNEAR 的 APY 与汇率。
 * 30 日口径优先，其次 7 日 / 3 日；缺值保持 null。
 * @returns {{ stNearApy: number|null, stNearRate: number|null, linearApy: number|null }}
 */
export function apyFromValidatorMetrics(metrics) {
  const m = metrics || {};
  const stNearApy = roundApy(m.st_near_30_day_apy || m.st_near_7_day_apy);
  const linearApy = roundApy(m.linear_30_day_apy || m.linear_3_day_apy);
  const stNearRate = rateFromUnitPrice(m.st_near_price);
  return { stNearApy, stNearRate, linearApy };
}

/** 基础单位整数（如 NEAR yocto）→ 人类可读数量，精度由调用方给出。 */
export function rawToAmount(raw, decimals) {
  const dec = Number(decimals);
  if (!Number.isInteger(dec) || dec < 0) return null;
  try {
    return Number(BigInt(String(raw === undefined || raw === null ? '0' : raw))) / 10 ** dec;
  } catch (_) {
    return null;
  }
}

/** 按份额精度换算质押 TVL：合约返回 value/10^12/1e6 这类两级精度的统一入口。 */
export function scaledRawToAmount(raw, scaleDecimals = 12, shiftDecimals = 6) {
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
export async function runTasksWithLimit(taskFns, limit = 6) {
  const fns = Array.isArray(taskFns) ? taskFns : [];
  const results = new Array(fns.length);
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
export function settleWithin(promise, timeoutMs, fallback = null) {
  const timeout = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), Math.max(0, Number(timeoutMs) || 0));
    if (timer && typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeout]);
}

/** 快照新鲜度：时间戳有效且未超过 ttl（ts 缺失/非法视为不新鲜）。 */
export function isSnapshotFresh(ts, ttlMs, now = Date.now()) {
  const stamp = Number(ts);
  const ttl = Number(ttlMs);
  if (!Number.isFinite(stamp) || !Number.isFinite(ttl) || stamp <= 0) return false;
  return now - stamp < ttl;
}

/**
 * DeFiLlama 池快照合并：网络结果优先并要求落盘；网络缺失时回退未过期旧快照，都不可用返回空数组。
 * 只做选择，不读 localStorage、不发请求。
 * @returns {{ pools: Array, source: 'network'|'cache'|'stale-cache'|'empty', persist: boolean }}
 */
export function mergeLlamaPoolsSnapshot({
  pools = null,
  fromNetwork = false,
  cachedPools = null,
  cacheTs = 0,
  staleTtlMs,
  now = Date.now()
} = {}) {
  const fresh = Array.isArray(pools) ? pools : [];
  if (fromNetwork && fresh.length > 0) return { pools: fresh, source: 'network', persist: true };
  if (fresh.length > 0) return { pools: fresh, source: 'cache', persist: false };
  if (Array.isArray(cachedPools) && cachedPools.length > 0 && isSnapshotFresh(cacheTs, staleTtlMs, now)) {
    return { pools: cachedPools, source: 'stale-cache', persist: false };
  }
  return { pools: [], source: 'empty', persist: false };
}
