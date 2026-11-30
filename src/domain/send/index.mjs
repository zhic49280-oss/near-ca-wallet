// Domain 层 · Send 模块出口。
export * from './send-asset.mjs';
export * from './dispatch.mjs';
export * from './near-native.mjs';
export * from './evm-transfer.mjs';
export * from './evm-call.mjs';
// 旧层（070-evm / DApp / WalletConnect 桥接）在 Chains 边界解析不透明签名能力后再调用 Domain；
// 这里是 Chains 能力的受控出口，不经过 UI/State，也不暴露私钥。
export { createEvmSignerCapability } from '../../chains/evm/signer.mjs';
export { createLegacyEvmSender } from '../../chains/legacy/evm-send.mjs';
export * from './pearl-transfer.mjs';
export * from './bitcoin-transfer.mjs';
export * from './solana-transfer.mjs';
