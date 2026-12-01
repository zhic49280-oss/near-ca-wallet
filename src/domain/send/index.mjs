// Domain 层 · Send 模块出口。
// 过渡期：把表单/前置校验/执行编排的纯函数发布到 globalThis.NearCAExecution.send，
// 供旧分片（080/081/082）薄 delegate 调用；删除 src/parts 后移除这里的 publish。
import * as sendForm from './input.mjs';
import * as sendPreflight from './preflight.mjs';
import * as sendGasReconcile from './gas-reconcile.mjs';
import * as sendExecute from './execute.mjs';
import * as sendPreview from './preview.mjs';
import * as sendRoute from './route.mjs';
import * as sendCrossQuote from './cross-quote.mjs';
import * as sendReceipt from './receipt.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './send-asset.mjs';
export * from './dispatch.mjs';
export * from './near-native.mjs';
export * from './evm-transfer.mjs';
export * from './evm-call.mjs';
// 旧层（070-evm / DApp / WalletConnect 桥接）在 Chains 边界解析不透明签名能力、创建发送适配器后再调用 Domain；
// 这里是给 UI 组合根（src/app/main.jsx）的受控转发出口，Domain 用例模块本身不 import src/chains。
export { createEvmSignerCapability } from '../../chains/evm/signer.mjs';
export { createEvmCallAdapter } from '../../chains/evm/adapter.mjs';
export { createLegacyEvmSender } from '../../chains/legacy/evm-send.mjs';
export * from './pearl-transfer.mjs';
export * from './bitcoin-transfer.mjs';
export * from './solana-transfer.mjs';
export * from './input.mjs';
export * from './preflight.mjs';
export * from './gas-reconcile.mjs';
export * from './execute.mjs';
export * from './preview.mjs';
export * from './route.mjs';
export * from './cross-quote.mjs';
export * from './receipt.mjs';

publishExecutionBridge('send', {
  ...sendForm,
  ...sendPreflight,
  ...sendGasReconcile,
  ...sendExecute,
  ...sendPreview,
  ...sendRoute,
  ...sendCrossQuote,
  ...sendReceipt
});
