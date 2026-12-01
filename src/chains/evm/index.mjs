// Chains 层 · EVM 适配出口：链配置/RPC 选择、gas 策略、回执与 revert 解码、余额/代币元数据/allowance 整形、
// Multicall3、EIP-712 签名、Arc 参数归一。旧分片（070/071）通过 globalThis.NearCAExecution.evm 复用这些实现。
// 依赖规则：本目录只依赖 Infra（src/infra/*），不 import UI / Domain / 旧全局。
export * from './erc20.mjs';
export * from './registry.mjs';
export * from './transfer.mjs';
export * from './call.mjs';
export * from './signer.mjs';
export * from './adapter.mjs';
export * from './multicall.mjs';
export * from './chain-config.mjs';
export * from './rpc.mjs';
export * from './balances.mjs';
export * from './receipt.mjs';
export * from './provider.mjs';
export * from './gas.mjs';
export * from './typed-data.mjs';
export * from './arc-usdc.mjs';
export * from './errors.mjs';
export * from './send-bridge.mjs';
export * from './dex-quote.mjs';
export * from './dex-exec.mjs';
