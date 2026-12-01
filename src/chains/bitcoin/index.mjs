// Chains 层 · Bitcoin 适配器出口（交易构建/签名/广播 + 节点客户端 + 费率 + 余额整形）。
// 旧分片（src/parts/chain-contracts/060-bitcoin.part.js）通过 globalThis.NearCAExecution.bitcoin 复用这些函数。
export * from './transfer.mjs';
export * from './api.mjs';
export * from './fees.mjs';
export * from './balances.mjs';
