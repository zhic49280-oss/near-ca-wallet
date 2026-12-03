// Domain 层统一出口（目前只有钱包记录拆分；后续按切片增加 tx / assets / swap 等）。
export * from './wallet/index.ts';
export * from './contacts/index.ts';
export * from './send/index.ts';
export * from './swap/index.ts';
export * from './earn/index.ts';
export * from './perps/index.ts';
export * from './limit/index.ts';
export * from './amounts/index.ts';
export * from './tools/index.ts';
export * from './ui/index.ts';
// 同名导出在各子桶里各有一份独立声明（JS 时代无类型、`export *` 冲突时被静默丢弃）；
// 显式指定唯一来源只为消除编译期歧义，纯类型声明，运行期导出集合与迁移前完全一致。
export type { Translate, EVM_NATIVE_SENTINEL, SwapTokenSelectPlan, SwapTxFlowPlan, DexTokenLike } from './wallet/index.ts';
export type { resolveOneClickAssetId, toBaseUnits, PearlFeePlan } from './send/index.ts';
export type { fromBaseUnits, NEAR_USDC_CONTRACT, normalizeDecimalInput, QuoteLike } from './swap/index.ts';
export type { WRAP_NEAR_CONTRACT } from './earn/index.ts';
export type {
  NavTransitionPlan,
  BackStackPlan,
  SheetScrollLockPlan,
  SheetScrollRestorePlan,
  SheetDragStepPlan,
  SheetStateClearPlan
} from './ui/index.ts';
