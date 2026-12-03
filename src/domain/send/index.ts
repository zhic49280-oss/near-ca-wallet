// Domain 层 · Send 模块出口。

export * from './send-asset.ts';
export * from './dispatch.ts';
export * from './near-native.ts';
export * from './evm-transfer.ts';
export * from './evm-call.ts';
// 组合根（src/app/main.jsx）在 Chains 边界解析不透明签名能力、创建发送适配器后再调用 Domain；
// 下面是给组合根的受控转发出口，Domain 用例模块本身不 import src/chains。
export { createEvmSignerCapability } from '../../chains/evm/signer.ts';
export { createEvmCallAdapter } from '../../chains/evm/adapter.ts';
export { createLegacyEvmSender } from '../../chains/evm/legacy-send.ts';
export * from './pearl-transfer.ts';
export * from './bitcoin-transfer.ts';
export * from './solana-transfer.ts';
export * from './input.ts';
export * from './preflight.ts';
export * from './gas-reconcile.ts';
export * from './execute.ts';
export * from './preview.ts';
export * from './route.ts';
export * from './cross-quote.ts';
export * from './receipt.ts';
export * from './submission.ts';
export * from './errors.ts';
export * from './activity.ts';
export * from './route-preview.ts';
export * from './sheet.ts';
export * from './flow.ts';
export * from './availability.ts';
export * from './sheet-flow.ts';
// 同名纯类型在本桶的多个子模块各有一份声明（JS 时代无类型、`export *` 冲突时被静默丢弃）；
// 这里显式指定唯一来源消除编译期歧义，纯类型、运行期导出集合不变。
export type { SendDetectNetwork, SendValidateAddress } from './input.ts';
export type { SendGasForSignResult, SendEffectiveBalance, SendGasRecomputePlan, SendMaxFixPlan } from './gas-reconcile.ts';
export type { SendPreviewPlan } from './preview.ts';
export type {
  SendSubmissionFailure,
  SendSubmissionOk,
  SendSubmissionPlan
} from './submission.ts';
export type { SendActivityItem } from './activity.ts';
export type { SendMaxSweepRecord } from './send-asset.ts';
export type {
  SendAssetChangePlan,
  SendChainMeta,
  SendSheetOpenOptions,
  SendSheetPlan,
  SendSourceEntry
} from './sheet.ts';

// EVM Chains 唯一实现（旧分片 070/071 的薄 delegate 用；删除 src/parts 后一并删除）。
