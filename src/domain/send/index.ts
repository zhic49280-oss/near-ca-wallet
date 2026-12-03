// Domain 层 · Send 模块出口。
// 过渡期：把表单/前置校验/执行编排的纯函数发布到 globalThis.NearCAExecution.send，
// 供旧分片（080/081/082）薄 delegate 调用；删除 src/parts 后移除这里的 publish。
import * as sendForm from './input.ts';
import * as sendAsset from './send-asset.ts';
import * as sendPreflight from './preflight.ts';
import * as sendGasReconcile from './gas-reconcile.ts';
import * as sendExecute from './execute.ts';
import * as sendPreview from './preview.ts';
import * as sendRoute from './route.ts';
import * as sendCrossQuote from './cross-quote.ts';
import * as sendReceipt from './receipt.ts';
import * as sendSubmission from './submission.ts';
import * as sendErrors from './errors.ts';
import * as sendActivity from './activity.ts';
import * as sendRoutePreview from './route-preview.ts';
import * as sendSheet from './sheet.ts';
import * as sendFlow from './flow.ts';
import * as sendAvailability from './availability.ts';
import * as sendSheetFlow from './sheet-flow.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.ts';
// 旧分片（070-evm / 071-evm-transfers）的薄 delegate 在浏览器通过 globalThis.NearCAExecution.evm
// 取到 EVM Chains 唯一实现（链配置/RPC 选择、gas、回执与 revert 解码、余额/allowance 整形、Arc 归一）。
import * as evmChains from '../../chains/evm/index.ts';
import * as chainsShared from '../../chains/shared/index-boot.ts';

export * from './send-asset.ts';
export * from './dispatch.ts';
export * from './near-native.ts';
export * from './evm-transfer.ts';
export * from './evm-call.ts';
// 旧层（070-evm / DApp / WalletConnect 桥接）在 Chains 边界解析不透明签名能力、创建发送适配器后再调用 Domain；
// 这里是给 UI 组合根（src/app/main.jsx）的受控转发出口，Domain 用例模块本身不 import src/chains。
export { createEvmSignerCapability } from '../../chains/evm/signer.ts';
export { createEvmCallAdapter } from '../../chains/evm/adapter.ts';
export { createLegacyEvmSender } from '../../chains/legacy/evm-send.ts';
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

publishExecutionBridge('send', {
  ...sendForm,
  ...sendAsset,
  ...sendPreflight,
  ...sendGasReconcile,
  ...sendExecute,
  ...sendPreview,
  ...sendRoute,
  ...sendCrossQuote,
  ...sendReceipt,
  ...sendSubmission,
  ...sendErrors,
  ...sendActivity,
  ...sendRoutePreview,
  ...sendSheet,
  ...sendFlow,
  ...sendAvailability,
  ...sendSheetFlow
});

// EVM Chains 唯一实现（旧分片 070/071 的薄 delegate 用；删除 src/parts 后一并删除）。
publishExecutionBridge('evm', evmChains);
publishExecutionBridge('chainsShared', chainsShared);
