// Chains 层 · 跨链共享模块出口。
// 依赖规则：只依赖 src/chains 与 src/infra，绝不 import UI / Domain / 旧全局。
export * from './config.ts';
export * from './errors.ts';
export * from './rpc-pools.ts';
export * from './wallet-keys.ts';
export * from './staking-positions.ts';
export * from './gas-bridge.ts';
// 旧分片 chain-contracts 的宿主编排（C-SHELL 收口，删除 src/parts 后随之收敛）。
export * from './contracts-host.ts';
