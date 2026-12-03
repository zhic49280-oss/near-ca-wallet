// 全量 Domain 导出面（仅用于 Node CJS 测试入口 main.node.jsx）。
export * from './domain-surface.mjs';
export {
  computeSwapPriceImpact,
  getTargetChainGasReserveInfo,
  computeNetSwapOutput,
  validateSwapNearGasRequirement,
  resolveEffectiveSwapGasPlan,
  getSwapOrderStatusLabel,
  hasPendingSwapFollowUp
} from '../domain/swap/index.mjs';
export {
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  resolveEarnPoolAvailableBalance
} from '../domain/earn/index.mjs';
export {
  sanitizePinnedIntervals,
  formatPerpPx,
  formatCompactUsd,
  computePerpTpSlSideEstimate
} from '../domain/perps/index.mjs';
export { resolveLimitPriceOrientation, toLimitDisplayPrice } from '../domain/limit/index.mjs';
