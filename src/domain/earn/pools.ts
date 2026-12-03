// Domain 层 · Earn 池筛选/分类/展示口径（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；文案函数由调用方注入。
// 不伪造数据：上游缺值一律返回 null / '--'，绝不回填默认 APY、默认汇率或兜底 TVL。

import { toPositiveNumber } from './metrics.ts';
import type { EarnLockTier, EarnPoolLike, EarnTranslator, JsonDict } from './types.ts';

const DEFAULT_LOCK_DAYS = 181;
const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function norm(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

export function getFilteredStakingPools(pools: unknown, filterKey: unknown, searchQuery: unknown): EarnPoolLike[] {
  const list = Array.isArray(pools) ? (pools as EarnPoolLike[]) : [];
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

/** 池分类展示元信息。 */
export interface PoolCategoryMeta {
  label: string;
  cls: string;
}

export function getPoolCategoryMeta(pool: EarnPoolLike | null | undefined, t: EarnTranslator = (zh) => zh): PoolCategoryMeta {
  if (!pool) return { label: '', cls: 'cat-staking' };
  if (pool.isAaveV3 || pool.isBurrowSupply) {
    return { label: t('借贷 Lending', 'Lending'), cls: 'cat-lending' };
  }
  if (pool.isErc4626 || pool.isLockConvert || pool.category === 'lending') {
    return { label: t('金库 Vault', 'Vault'), cls: 'cat-vault' };
  }
  return { label: t('质押 Staking', 'Staking'), cls: 'cat-staking' };
}

export function getEffectivePoolRate(pool: EarnPoolLike | null | undefined, lockDays: unknown = DEFAULT_LOCK_DAYS): number | null | undefined {
  if (!pool) return null;
  if (pool.isLockConvert && Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0) {
    const days = Number(lockDays || DEFAULT_LOCK_DAYS);
    const tiers = pool.lockTiers;
    const hit = tiers.find((tier) => Number(tier.days) === days) || tiers[tiers.length - 1];
    return hit ? Number(hit.rate) : pool.rate;
  }
  return pool.rate;
}

/**
 * 有效兑换率（1 入币 = ? 出币）：只接受正数；上游缺失 / 0 / NaN / 负数一律 null（UI 显示 `--`）。
 * 与 getEffectivePoolRate 的区别：后者是遗留透传口径（可能返回 0/undefined）。
 */
export function resolvePoolUnitRate(pool: EarnPoolLike | null | undefined, lockDays: unknown = DEFAULT_LOCK_DAYS): number | null {
  if (!pool) return null;
  if (pool.isLockConvert && Array.isArray(pool.lockTiers) && pool.lockTiers.length > 0) {
    const days = Number(lockDays) || DEFAULT_LOCK_DAYS;
    const tiers = pool.lockTiers;
    const hit = tiers.find((tier) => Number(tier.days) === days) || tiers[tiers.length - 1];
    const tierRate = toPositiveNumber(hit && hit.rate);
    return tierRate !== null ? tierRate : toPositiveNumber(pool.rate);
  }
  return toPositiveNumber(pool.rate);
}

export function formatLockTierLabel(tier: EarnLockTier, t: EarnTranslator = (zh) => zh): string {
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
export function resolveLockTierPercent(tier: EarnLockTier | null | undefined): number | null {
  const rate = toPositiveNumber(tier && tier.rate);
  return rate === null ? null : Math.round(rate * 100);
}

/** 池子 APY（年化百分数）；非有限值 / 负数 / 字符串一律 null，绝不当成 0%。 */
export function resolvePoolApyPercent(pool: EarnPoolLike | null | undefined): number | null {
  if (!pool) return null;
  const apy = pool.apy;
  if (typeof apy !== 'number' || !Number.isFinite(apy) || apy < 0) return null;
  return apy;
}

export function formatPoolApyText(pool: EarnPoolLike | null | undefined, t: EarnTranslator = (zh) => zh): string {
  if (!pool) return '--';
  if (pool.isLockConvert) {
    const tiers = Array.isArray(pool.lockTiers) ? pool.lockTiers : [];
    const percents = tiers.map(resolveLockTierPercent).filter((pct): pct is number => pct !== null);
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
 * @returns 合并后的新数组（无变化时原样返回）
 */
export function mergeStakingPoolSnapshot({
  pools,
  snapshot,
  now = () => Date.now(),
  maxAgeMs = SNAPSHOT_MAX_AGE_MS
}: {
  pools?: unknown;
  snapshot?: unknown;
  now?: () => number;
  maxAgeMs?: number;
} = {}): EarnPoolLike[] {
  const list = Array.isArray(pools) ? (pools as EarnPoolLike[]) : [];
  const snap = snapshot && typeof snapshot === 'object' ? (snapshot as JsonDict) : null;
  const cached = snap && snap.pools && typeof snap.pools === 'object' ? (snap.pools as JsonDict) : null;
  if (list.length === 0 || !cached) return list;
  if (snap && snap.updatedAt) {
    const age = Number(now()) - Number(snap.updatedAt);
    if (!Number.isFinite(age) || age > maxAgeMs) return list;
  }
  let changed = false;
  const merged = list.map((pool) => {
    const entry = pool && pool.id ? cached[pool.id] : null;
    if (!entry || typeof entry !== 'object') return pool;
    let next: EarnPoolLike | null = null;
    for (const [key, value] of Object.entries(entry as JsonDict)) {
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

/** 离线快照形状（updatedAt + 按池 ID 索引的可回填字段）。 */
export interface StakingPoolSnapshot {
  updatedAt: number;
  pools: Record<string, { apy: unknown; rate: unknown; tvlText: unknown; tvlUsd: unknown }>;
}

/**
 * 实时池 → 离线快照（只存可回填的数值字段，供下一次冷启动 SWR 恢复）。
 * 缺值保持 null，不写 0 冒充数据；没有 id 的池直接跳过。
 */
export function buildStakingPoolSnapshot({ pools, now = () => Date.now() }: { pools?: unknown; now?: () => number } = {}): StakingPoolSnapshot {
  const map: StakingPoolSnapshot['pools'] = {};
  for (const pool of Array.isArray(pools) ? (pools as EarnPoolLike[]) : []) {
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
export function resolveEarnPoolMinStake(pool: EarnPoolLike | null | undefined): number {
  if (!pool) return 0;
  const nearNative = pool.chain === 'near' && (
    pool.inSymbol === 'NEAR' || pool.id === 'rhea_rnear' || pool.id === 'metapool_stnear'
    || pool.id === 'linear_near' || pool.id === 'stader_nearx'
  );
  if (!nearNative) return 0;
  return pool.isBurrowSupply ? 0.05 : 1;
}

/** 预计获得量 = 数量 × 有效兑换率；任一侧缺失/非正数返回 null（UI 显示 `--`，不显示 0）。 */
export function computeEarnOutputAmount({ amount, rate }: { amount?: unknown; rate?: unknown } = {}): number | null {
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
export function getEarnPoolLockupKind(pool: EarnPoolLike | null | undefined): string {
  if (!pool) return '';
  if (pool.id === 'jupiter_jup') return EARN_LOCKUP_KIND.JUPITER_LOCK;
  if (pool.id === 'ethena_susde') return EARN_LOCKUP_KIND.SUSDE_COOLDOWN;
  if (pool.chain === 'near' && !pool.isBurrowSupply && pool.id !== 'rhea_orhea_convert') return EARN_LOCKUP_KIND.NEAR_LST_COOLDOWN;
  if (pool.id === 'rhea_orhea_convert') return EARN_LOCKUP_KIND.ORHEA_LOCK;
  return '';
}

/** 质押人数展示：真实正整数才千分位，其余（0/缺值/非数字）一律 `--`，绝不用 0 冒充。 */
export function resolvePoolStakersText(pool: EarnPoolLike | null | undefined): string {
  const count = pool && pool.stakersCount;
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return '--';
  return count.toLocaleString('en-US');
}

/**
 * 锁仓/冷却提示文案（唯一实现）：类型码来自 getEarnPoolLockupKind，文案由调用方注入的 `t` 决定。
 * 未命中返回 ''（调用方据此隐藏提示行）。
 */
export function buildEarnLockupNotice(pool: EarnPoolLike | null | undefined, t: EarnTranslator = (zh) => zh): string {
  const kind = getEarnPoolLockupKind(pool);
  if (kind === EARN_LOCKUP_KIND.JUPITER_LOCK) {
    return t('⚠️ 注意：Jupiter DAO 质押将开启永久锁仓，解锁需 30 天冷却期，且需参与治理投票才有 ASR 奖励。', '⚠️ Note: Jupiter DAO staking enables max lock (30-day unlock cooldown) and requires governance voting for ASR rewards.');
  }
  if (kind === EARN_LOCKUP_KIND.SUSDE_COOLDOWN) {
    return t('⚠️ 注意：sUSDe 赎回需 7 天冷却期，期间资金不可提前提取。', '⚠️ Note: sUSDe unstaking requires a 7-day cooldown before withdrawal.');
  }
  if (kind === EARN_LOCKUP_KIND.NEAR_LST_COOLDOWN) {
    return t('⚠️ 注意：NEAR 流动性质押常规解押需 2~3 天（4 Epochs）冷却期。', '⚠️ Note: NEAR liquid staking unstake requires ~2-3 days (4 epochs) cooldown.');
  }
  if (kind === EARN_LOCKUP_KIND.ORHEA_LOCK) {
    return t('⚠️ 注意：oRHEA 转换按所选锁仓天数（15~181 天）到期后方可领取。', '⚠️ Note: oRHEA conversion is locked for the selected period (15–181 days) until maturity.');
  }
  return '';
}

/**
 * 实时 APY（百分数）：apyMap 优先（live 指标），回落 pool.apy；只接受 > 0 的有限数字，其余 null。
 * 与 formatPoolApyText 的区别：那个是池列表的展示口径（含锁定兑换区间），这里是下单预览口径。
 */
export function resolveLivePoolApyPercent({
  pool,
  apyMap = null
}: { pool?: EarnPoolLike | null; apyMap?: JsonDict | null } = {}): number | null {
  if (!pool) return null;
  const mapped = apyMap && typeof apyMap === 'object' ? apyMap[String(pool.id)] : undefined;
  const raw = mapped === undefined || mapped === null ? pool.apy : mapped;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 锁定期文案：池子固定 lockDays → 锁仓兑换池按当前选中档位 → 随存随取。 */
export function formatStakeLockText({
  pool,
  lockDays = DEFAULT_LOCK_DAYS,
  t = (zh) => zh
}: { pool?: EarnPoolLike | null; lockDays?: unknown; t?: EarnTranslator } = {}): string {
  if (!pool) return '--';
  if (pool.lockDays) return `${pool.lockDays} ${t('天', 'days')}`;
  if (pool.isLockConvert || pool.id === 'rhea_orhea_convert') {
    return `${Number(lockDays) || DEFAULT_LOCK_DAYS} ${t('天', 'days')}`;
  }
  return t('随存随取 / 按协议冷却', 'Flexible / Protocol cooldown');
}

/** 下单预览的手续费文案（按链口径，不发请求、不估算具体值）。 */
export function formatStakeFeeText(pool: EarnPoolLike | null | undefined, t: EarnTranslator = (zh) => zh): string {
  if (!pool) return '--';
  if (pool.chain === 'near') return '< 0.02 NEAR';
  if (pool.chain === 'sol') return '≈ 0.0005 SOL';
  return t('由网络自动扣除', 'Network auto-calculated');
}

/** 确认预览明细行 / 步骤。 */
export interface StakePreviewDetailRow {
  label: string;
  value: string;
  tone?: string;
  mono?: boolean;
}

export interface StakePreviewView {
  title: string;
  subtitle: string;
  payLabel: string;
  payAmountText: string;
  receiveLabel: string;
  receiveAmountText: string;
  networkPath: string;
  feeText: string;
  detailRows: StakePreviewDetailRow[];
  confirmLabel: string;
  steps: Array<{ title: string; chain?: string }>;
}

/**
 * 质押确认预览视图（唯一实现）：APY / 锁定期 / 手续费与文案全部在这里算，
 * 分片只负责把它交给 TxPreview 弹窗。
 */
export function buildStakePreviewView({
  pool,
  amount = 0,
  apyMap = null,
  lockDays = DEFAULT_LOCK_DAYS,
  chainName = '',
  t = (zh) => zh
}: {
  pool?: EarnPoolLike | null;
  amount?: unknown;
  apyMap?: JsonDict | null;
  lockDays?: unknown;
  chainName?: string;
  t?: EarnTranslator;
} = {}): StakePreviewView | null {
  if (!pool) return null;
  const apy = resolveLivePoolApyPercent({ pool, apyMap });
  const apyText = apy === null ? '--' : `${apy.toFixed(2)}%`;
  const steps = [{ title: t(`确认 ${String(pool.name)} 质押`, `Confirm ${String(pool.name)} stake`), chain: pool.chain }];
  return {
    title: t('确认链上质押', 'Confirm On-Chain Stake'),
    subtitle: `${String(pool.name)} (${String(pool.inSymbol)} → ${String(pool.outSymbol)})`,
    payLabel: t('质押数量', 'Stake Amount'),
    payAmountText: `${String(amount)} ${String(pool.inSymbol)}`,
    receiveLabel: t('质押协议', 'Protocol'),
    receiveAmountText: String(pool.name),
    networkPath: chainName || String(pool.chain || '').toUpperCase(),
    feeText: formatStakeFeeText(pool, t),
    detailRows: [
      { label: t('预计年化 (APY)', 'Est. APY'), value: apyText, tone: 'emerald', mono: true },
      { label: t('锁定期说明', 'Lockup'), value: formatStakeLockText({ pool, lockDays, t }) }
    ],
    confirmLabel: t('确认质押', 'Confirm Stake'),
    steps
  };
}
