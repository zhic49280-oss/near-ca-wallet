// Domain 层 · Send 模块出口。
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
