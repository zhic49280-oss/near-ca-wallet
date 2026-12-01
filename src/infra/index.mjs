// 基础设施层统一出口。旧脚本通过 scripts/build-infra.js 打成 src/infra.js（全局 NearCAInfra）后使用。
export * from './http.mjs';
export * from './rpc-pool.mjs';
export * from './prices.mjs';
export * from './prices-catalog.mjs';
export * from './prices-arc.mjs';
export * from './oneclick.mjs';
export * from './token-catalog.mjs';
export * from './bridges.mjs';
export * from './storage/index.mjs';
export * from './vault/index.mjs';
// 密码学原语（原 src/parts/crypto-engine/ 的唯一实现）。旧分片通过 src/crypto-engine.js 的薄 shim
// 读取 globalThis.NearCAInfra.crypto；新层直接 import '../infra/crypto/index.mjs'，不读全局。
export { crypto, clearPbkdf2Cache } from './crypto/index.mjs';
