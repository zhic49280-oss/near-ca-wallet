// Domain 层 · Earn 池/可用额的展示口径薄封装（迁移自 legacy/modules/earn-helpers.mjs）。
//
// 唯一实现仍在 src/domain/earn/{pools,available}.ts；这里只提供 UI 旧入口需要的
// 「缺值 `--` / null / 空数组」默认值与位置参数签名，依赖（t / lockDays / contracts）由调用方显式传入。
// 依赖规则：不 import UI / Chains / Infra。

import { resolvePoolStakersText as domainResolvePoolStakersText } from './pools.ts';
export {
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText
} from './pools.ts';
import { resolveEarnPoolAvailableBalance } from './available.ts';
import type { EarnLockTier, EarnPoolLike, EarnTranslator, JsonDict } from './types.ts';
import type { EarnPoolContracts } from './available.ts';
import type { PoolCategoryMeta } from './pools.ts';

/** 旧层 staking.lockDays 缺省口径（与迁移前一致）。 */
export const DEFAULT_EARN_LOCK_DAYS = 181;

export function getEarnPoolAvailableBalance(wallet: JsonDict | null | undefined, pool: EarnPoolLike | null | undefined, contracts: EarnPoolContracts | null = null): number | null {
  return resolveEarnPoolAvailableBalance({ wallet, pool, contracts }) ?? null;
}

export function formatPoolStakersText(pool: EarnPoolLike | null | undefined): string {
  return domainResolvePoolStakersText(pool) ?? '--';
}
