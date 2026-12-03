// Domain 层 · Swap 模块出口。
export * from './price-impact.ts';
export * from './execution.ts';
export * from './catalog.ts';
export * from './form-state.ts';
export * from './button-state.ts';
export * from './quote-select.ts';
export * from './quote-view.ts';
export * from './preflight.ts';
export * from './stage-amount.ts';
export * from './route-plan.ts';
export * from './recovery.ts';
export * from './order-view.ts';
export * from './order-followup.ts';
export * from './followup-actions.ts';
export * from './origin-deposit.ts';
export * from './exec-sequence.ts';
export * from './exec-order.ts';
export * from './exec-guard.ts';
export * from './exec-ports.ts';
export * from './relay.ts';
export * from './amounts.ts';
export * from './intents.ts';
export * from './near-pair.ts';
export * from './near-smart-router.ts';
export * from './confidential.ts';
export * from './smart-hub.ts';
export * from './intents-hosts.ts';
import './near-intents-bridge.ts';
import './exec-bridge.ts';
// 旧分片 120 的 Ref/DCL 报价薄 delegate 通过 globalThis.NearCAExecution.nearRefDex 取到 Chains 唯一实现。
import './ref-dex-bridge.ts';
// 旧分片 100-110 的 swap 目录/表单/报价/按钮薄 delegate 通过 globalThis.NearCAExecution.swap 取到同一实现。
import './swap-bridge.ts';
// 旧分片 120 的 wNEAR 充值 / NEP-141 存储押金准备通过 globalThis.NearCAExecution.nearSwapFunding 取到 Chains 唯一实现。
import './near-funding-bridge.ts';
// 旧分片 030/050 的 SmartRouter 报价与币对归一薄 delegate 通过 globalThis.NearCAExecution.{nearSmartRouter,nearPair} 取到同一实现。
import './near-quote-bridge.ts';
// 旧分片 045 的机密意图薄 delegate 通过 globalThis.NearCAExecution.nearConfidential 取到 Chains 唯一实现。
import './confidential-bridge.ts';
export * from './exec-runner-shared.ts';
export * from './exec-runner-smart.ts';
export * from './exec-runner-core.ts';
export * from './exec-runner-prl.ts';
export * from './exec-runner-arc.ts';
export * from './exec-runner-relay.ts';
export * from './catalog-controller.ts';
export * from './quote-controller.ts';
export * from './order-controller.ts';
export * from './intents-constants.ts';
export * from './intents-tokens-utils.ts';
export * from './intents-tokens-meta.ts';
export * from './intents-oneclick-client.ts';
export * from './intents-prl-client.ts';
export * from './intents-near-pair-client.ts';
export * from './intents-smarthub-client.ts';
export * from './intents-bridge-client.ts';
export * from './intents-relay-client.ts';
export * from './intents-relay-publish.ts';
export * from './intents-confidential-client.ts';
export * from './intents-confidential-exec.ts';
// 同名类型在两个模块各有一份声明（JS 时代不存在导出冲突）；显式再导出消除 export * 歧义，纯类型、运行期导出不变。
export type { SwapGasPlan } from './execution.ts';
export type { SwapImpactLike } from './preflight.ts';
export type { SwapOrderLike } from './order-view.ts';
