// Chains 层 · EVM 适配出口：链配置/RPC 选择、gas 策略、回执与 revert 解码、余额/代币元数据/allowance 整形、
// Multicall3、EIP-712 签名、Arc 参数归一。旧分片（070/071）通过 globalThis.NearCAExecution.evm 复用这些实现。
// 依赖规则：本目录只依赖 Infra（src/infra/*），不 import UI / Domain / 旧全局。
export * from './erc20.ts';
// 旧 JS 桶里同名导出在 `export *` 冲突时被静默丢弃；迁移后显式指定唯一来源，保持类型可用。
export type { EvmAmountInput } from './erc20.ts';
export type { EvmChainKey } from './transfer.ts';
export * from './registry.ts';
export * from './transfer.ts';
export * from './call.ts';
export * from './signer.ts';
export * from './adapter.ts';
export * from './multicall.ts';
export * from './chain-config.ts';
export * from './rpc.ts';
export * from './balances.ts';
export * from './receipt.ts';
export * from './provider.ts';
export * from './gas.ts';
export * from './typed-data.ts';
export * from './arc-usdc.ts';
export * from './errors.ts';
export * from './send-bridge.ts';
export * from './dex-quote.ts';
export * from './dex-exec.ts';
