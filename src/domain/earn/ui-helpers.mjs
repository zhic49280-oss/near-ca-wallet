// Domain 层 · Earn 池/可用额的展示口径薄封装（迁移自 legacy/modules/earn-helpers.mjs）。
//
// 唯一实现仍在 src/domain/earn/{pools,available}.mjs；这里只提供 UI 旧入口需要的
// 「缺值 `--` / null / 空数组」默认值与位置参数签名，依赖（t / lockDays / contracts）由调用方显式传入。
// 依赖规则：不 import UI / Chains / Infra。

import {
  getFilteredStakingPools as domainGetFilteredStakingPools,
  getPoolCategoryMeta as domainGetPoolCategoryMeta,
  getEffectivePoolRate as domainGetEffectivePoolRate,
  formatLockTierLabel as domainFormatLockTierLabel,
  formatPoolApyText as domainFormatPoolApyText,
  resolvePoolStakersText as domainResolvePoolStakersText
} from './pools.mjs';
import { resolveEarnPoolAvailableBalance } from './available.mjs';

/** 旧层 staking.lockDays 缺省口径（与迁移前一致）。 */
export const DEFAULT_EARN_LOCK_DAYS = 181;

export function getEarnPoolAvailableBalance(wallet, pool, contracts = null) {
  return resolveEarnPoolAvailableBalance({ wallet, pool, contracts }) ?? null;
}

export function getFilteredStakingPools(pools, filterKey, searchQuery) {
  return domainGetFilteredStakingPools(pools, filterKey, searchQuery) ?? [];
}

export function getPoolCategoryMeta(pool, t = (zh) => zh) {
  return domainGetPoolCategoryMeta(pool, t) ?? { label: '', cls: 'cat-staking' };
}

export function getEffectivePoolRate(pool, lockDays = DEFAULT_EARN_LOCK_DAYS) {
  return domainGetEffectivePoolRate(pool, lockDays) ?? (pool ? pool.rate : null);
}

export function formatLockTierLabel(tier, t = (zh) => zh) {
  return domainFormatLockTierLabel(tier, t) ?? '--';
}

export function formatPoolApyText(pool, t = (zh) => zh) {
  return domainFormatPoolApyText(pool, t) ?? '--';
}

export function formatPoolStakersText(pool) {
  return domainResolvePoolStakersText(pool) ?? '--';
}
