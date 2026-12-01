// Domain 层 · Earn 池筛选/分类/展示口径（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；文案函数由调用方注入。
// 不伪造数据：上游缺值一律返回 null / '--'，绝不回填默认 APY、默认汇率或兜底 TVL。

import { toPositiveNumber } from './metrics.mjs';

const DEFAULT_LOCK_DAYS = 181;
const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function norm(value) {
  return String(value || '').trim().toLowerCase();
}

export function getFilteredStakingPools(pools, filterKey, searchQuery) {
  const list = Array.isArray(pools) ? pools : [];
  const query = norm(searchQuery);
  if (query) {
    return list.filter((pool) => {
      const haystack = [
        pool.id, pool.name, pool.protocol, pool.inSymbol, pool.outSymbol,
        pool.chainLabel, pool.chain, pool.contract, pool.tokenContract, pool.inputMint
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(query);
    });
  }
  const filter = norm(filterKey) || 'featured';
  if (filter === 'all') return list;
  if (filter === 'lending') {
    return list.filter((pool) => pool.category === 'lending' || pool.isAaveV3 || pool.isBurrowSupply || pool.isErc4626 || pool.isLockConvert);
  }
  if (filter === 'staking') {
    return list.filter((pool) => pool.category === 'staking' || (!pool.isAaveV3 && !pool.isBurrowSupply && !pool.isErc4626 && !pool.isLockConvert));
  }
  if (filter === 'near') return list.filter((pool) => pool.chain === 'near');
  if (filter === 'sol') return list.filter((pool) => pool.chain === 'sol');
  if (filter === 'evm') return list.filter((pool) => pool.chain !== 'near' && pool.chain !== 'sol');
  return list.filter((pool) => Boolean(pool.featured));
}

export function getPoolCategoryMeta(pool, t = (zh) => zh) {
  if (!pool) return { label: '', cls: 'cat-staking' };
  if (pool.isAaveV3 || pool.isBurrowSupply) {
    return { label: t('借贷 Lending', 'Lending'), cls: 'cat-lending' };
  }
  if (pool.isErc4626 || pool.isLockConvert || pool.category === 'lending') {
    return { label: t('金库 Vault', 'Vault'), cls: 'cat-vault' };
  }
  return { label: t('质押 Staking', 'Staking'), cls: 'cat-staking' };
}

export function getEffectivePoolRate(pool, lockDays = DEFAULT_LOCK_DAYS) {
  if (!pool) return null;
  if (pool.isLockConvert && Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0) {
    const days = Number(lockDays || DEFAULT_LOCK_DAYS);
    const hit = pool.lockTiers.find((tier) => Number(tier.days) === days) || pool.lockTiers[pool.lockTiers.length - 1];
    return hit ? Number(hit.rate) : pool.rate;
  }
  return pool.rate;
}

/**
 * 有效兑换率（1 入币 = ? 出币）：只接受正数；上游缺失 / 0 / NaN / 负数一律 null（UI 显示 `--`）。
 * 与 getEffectivePoolRate 的区别：后者是遗留透传口径（可能返回 0/undefined）。
 */
export function resolvePoolUnitRate(pool, lockDays = DEFAULT_LOCK_DAYS) {
  if (!pool) return null;
  if (pool.isLockConvert && Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0) {
    const days = Number(lockDays) || DEFAULT_LOCK_DAYS;
    const hit = pool.lockTiers.find((tier) => Number(tier.days) === days) || pool.lockTiers[pool.lockTiers.length - 1];
    const tierRate = toPositiveNumber(hit && hit.rate);
    return tierRate !== null ? tierRate : toPositiveNumber(pool.rate);
  }
  return toPositiveNumber(pool.rate);
}

export function formatLockTierLabel(tier, t = (zh) => zh) {
  const days = Number(tier.days);
  const rate = toPositiveNumber(tier.rate);
  if (rate === null) return '--';
  const pct = `${Math.round(rate * 100)}%`;
  if (days === 15) return t(`2周 (15天 · ${pct})`, `2W (15d · ${pct})`);
  if (days === 45) return t(`1.5个月 (45天 · ${pct})`, `1.5M (45d · ${pct})`);
  if (days === 91) return t(`3个月 (91天 · ${pct})`, `3M (91d · ${pct})`);
  if (days === 181) return t(`6个月 (181天 · ${pct})`, `6M (181d · ${pct})`);
  return t(`${days}天 · ${pct}`, `${days}d · ${pct}`);
}

/** 锁仓档位单期收益率（比例值 0.05）→ 百分数 5（四舍五入整数）；缺值 null。 */
export function resolveLockTierPercent(tier) {
  const rate = toPositiveNumber(tier && tier.rate);
  return rate === null ? null : Math.round(rate * 100);
}

/** 池子 APY（年化百分数）；非有限值 / 负数 / 字符串一律 null，绝不当成 0%。 */
export function resolvePoolApyPercent(pool) {
  if (!pool) return null;
  const apy = pool.apy;
  if (typeof apy !== 'number' || !Number.isFinite(apy) || apy < 0) return null;
  return apy;
}

export function formatPoolApyText(pool, t = (zh) => zh) {
  if (!pool) return '--';
  if (pool.isLockConvert) {
    const tiers = Array.isArray(pool.lockTiers) ? pool.lockTiers : [];
    const percents = tiers.map(resolveLockTierPercent).filter((pct) => pct !== null);
    if (percents.length === 0) return '--';
    const minPct = Math.min(...percents);
    const maxPct = Math.max(...percents);
    return t(`${minPct}%~${maxPct}% 兑换`, `${minPct}%~${maxPct}%`);
  }
  const apy = resolvePoolApyPercent(pool);
  if (apy === null) return '--';
  if (pool.isJupiterDao || pool.isAsrEstimated) {
    return t(`ASR 估算 ~${apy.toFixed(2)}%`, `ASR Est. ~${apy.toFixed(2)}%`);
  }
  return `${apy.toFixed(2)}%`;
}

/**
 * 离线快照（只含 apy/rate/tvlText/tvlUsd）合并进实时池对象。
 * 只补上游为 null/undefined 的字段，不覆盖实时值；快照过期（默认 24h）整份忽略；不修改入参。
 * @returns {Array} 合并后的新数组（无变化时原样返回）
 */
export function mergeStakingPoolSnapshot({ pools, snapshot, now = () => Date.now(), maxAgeMs = SNAPSHOT_MAX_AGE_MS } = {}) {
  const list = Array.isArray(pools) ? pools : [];
  const cached = snapshot && typeof snapshot === 'object' ? snapshot.pools : null;
  if (list.length === 0 || !cached || typeof cached !== 'object') return list;
  if (snapshot.updatedAt) {
    const age = Number(now()) - Number(snapshot.updatedAt);
    if (!Number.isFinite(age) || age > maxAgeMs) return list;
  }
  let changed = false;
  const merged = list.map((pool) => {
    const entry = pool && pool.id ? cached[pool.id] : null;
    if (!entry || typeof entry !== 'object') return pool;
    let next = null;
    for (const [key, value] of Object.entries(entry)) {
      if (value === null || value === undefined) continue;
      if (pool[key] !== null && pool[key] !== undefined) continue;
      next = next || { ...pool };
      next[key] = value;
    }
    if (!next) return pool;
    changed = true;
    return next;
  });
  return changed ? merged : list;
}

/**
 * 实时池 → 离线快照（只存可回填的数值字段，供下一次冷启动 SWR 恢复）。
 * 缺值保持 null，不写 0 冒充数据；没有 id 的池直接跳过。
 */
export function buildStakingPoolSnapshot({ pools, now = () => Date.now() } = {}) {
  const map = {};
  for (const pool of Array.isArray(pools) ? pools : []) {
    if (!pool || !pool.id) continue;
    map[pool.id] = {
      apy: pool.apy ?? null,
      rate: pool.rate ?? null,
      tvlText: pool.tvlText || null,
      tvlUsd: pool.tvlUsd ?? null
    };
  }
  return { updatedAt: Number(now()), pools: map };
}

/** 池子最低质押量（仅 NEAR 原生/LST 池有门槛；Burrow 活期 0.05）。 */
export function resolveEarnPoolMinStake(pool) {
  if (!pool) return 0;
  const nearNative = pool.chain === 'near' && (
    pool.inSymbol === 'NEAR' || pool.id === 'rhea_rnear' || pool.id === 'metapool_stnear'
    || pool.id === 'linear_near' || pool.id === 'stader_nearx'
  );
  if (!nearNative) return 0;
  return pool.isBurrowSupply ? 0.05 : 1;
}

/** 预计获得量 = 数量 × 有效兑换率；任一侧缺失/非正数返回 null（UI 显示 `--`，不显示 0）。 */
export function computeEarnOutputAmount({ amount, rate } = {}) {
  const amt = toPositiveNumber(amount);
  const unitRate = toPositiveNumber(rate);
  if (amt === null || unitRate === null) return null;
  return amt * unitRate;
}

export const EARN_LOCKUP_KIND = Object.freeze({
  JUPITER_LOCK: 'jupiter_lock',
  SUSDE_COOLDOWN: 'susde_cooldown',
  NEAR_LST_COOLDOWN: 'near_lst_cooldown',
  ORHEA_LOCK: 'orhea_lock'
});

/** 锁仓/冷却提示类型码（文案留在 UI 层，Domain 只判定是哪种提示）。 */
export function getEarnPoolLockupKind(pool) {
  if (!pool) return '';
  if (pool.id === 'jupiter_jup') return EARN_LOCKUP_KIND.JUPITER_LOCK;
  if (pool.id === 'ethena_susde') return EARN_LOCKUP_KIND.SUSDE_COOLDOWN;
  if (pool.chain === 'near' && !pool.isBurrowSupply && pool.id !== 'rhea_orhea_convert') return EARN_LOCKUP_KIND.NEAR_LST_COOLDOWN;
  if (pool.id === 'rhea_orhea_convert') return EARN_LOCKUP_KIND.ORHEA_LOCK;
  return '';
}
