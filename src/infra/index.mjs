// 基础设施层统一出口。旧脚本通过 scripts/build-infra.js 打成 src/infra.js（全局 NearCAInfra）后使用。
export * from './http.mjs';
export * from './rpc-pool.mjs';
export * from './balance-fanout.mjs';
export * from './prices.mjs';
export * from './prices-catalog.mjs';
export * from './prices-arc.mjs';
export * from './oneclick.mjs';
export * from './token-catalog.mjs';
// 代币注册表（原 src/parts/token-registry/ 六片的唯一实现）：图标数据 / 本地图标 / 图标工具 /
// 链元信息 / 图标解析渲染 / 代币表 / 索引。旧分片只保留 window.NearCATokens 引用转发的兼容 shim。
export * from './token-icon-map.mjs';
export * from './token-icon-local-map.mjs';
export * from './token-icon-utils.mjs';
export * from './token-chains.mjs';
export * from './token-icons.mjs';
export * from './token-catalog-core.mjs';
export * from './token-catalog-dex.mjs';
export * from './token-catalog-index.mjs';
// 质押/理财池静态表（原 src/parts/chain-contracts/010-staking-pools-data.part.js 的唯一实现）。
// 旧分片只保留 `STAKING_POOLS` 引用转发（同一数组引用，指标回填对旧消费者立即可见）。
export * from './staking-pools.mjs';
export * from './bridges.mjs';
export * from './storage/index.mjs';
export * from './vault/index.mjs';
// 内置 DApp 浏览器的基础设施（原生壳桥 / 连接记录持久化 / NEAR 账户发现）。旧分片 235 只做薄 delegate。
export * from './dapp-native-bridge.mjs';
export * from './dapp-storage.mjs';
export * from './dapp-account-discovery.mjs';
// Hyperliquid 永续实时行情 WS 会话（连接/订阅/心跳/退避重连/轮询节奏）。旧分片 163 只做桌面接线。
export * from './hyperliquid/perp-ws-feed.mjs';
// WalletConnect SDK 生命周期 / 超时 / 元数据 / 会话钱包缓存（旧分片 229/230 只做薄接线）。
// 229/230 是经典脚本，只能通过本 bundle 的 globalThis.NearCAInfra 取用。
export * from './walletconnect/index.mjs';
// Hyperliquid 永续快照刷新执行器（并发去重 / 钱包切换强制新建 / 序号过期丢弃 / 行情 TTL）。
// 旧分片 162 只做按钮 loading、toast 与 state 写入。
export * from './hyperliquid/perp-refresh.mjs';
// 密码学原语（原 src/parts/crypto-engine/ 的唯一实现）。旧分片通过 src/crypto-engine.js 的薄 shim
// 读取 globalThis.NearCAInfra.crypto；新层直接 import '../infra/crypto/index.mjs'，不读全局。
export { crypto, clearPbkdf2Cache } from './crypto/index.mjs';
// 浏览器脚本懒加载调度（缓存 / 并发去重 / 超时 / 失败逐出）与底部面板堆叠 / 滚动锁登记
// （原 ui-controller/000-core 的内联规则）。旧分片 000-core 只保留 DOM 端口适配；
// 浏览器经 globalThis.NearCAInfra 取用，Node 单测直接 require/import 本模块。
export * from './lazy-script-loader.mjs';
export * from './sheet-registry.mjs';

