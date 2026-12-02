// Chains 层 · 跨链共享模块出口。
// 依赖规则：只依赖 src/chains 与 src/infra，绝不 import UI / Domain / 旧全局。
export * from './config.mjs';
export * from './errors.mjs';
export * from './rpc-pools.mjs';
export * from './wallet-keys.mjs';
export * from './staking-positions.mjs';
export * from './gas-bridge.mjs';
// 旧分片 chain-contracts 的宿主编排（C-SHELL 收口，删除 src/parts 后随之收敛）。
export * from './contracts-host.mjs';
