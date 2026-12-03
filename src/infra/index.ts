// Infra 层统一出口（四层架构最底层；不依赖 app / domain / chains）。
export * from './http.ts';
export * from './rpc-pool.ts';
export * from './balance-fanout.ts';
export * from './prices.ts';
export * from './prices-catalog.ts';
export * from './prices-arc.ts';
export * from './oneclick.ts';
export * from './token-catalog.ts';
// 代币注册表（原 src/parts/token-registry/ 六片的唯一实现）：图标数据 / 本地图标 / 图标工具 /
// 链元信息 / 图标解析渲染 / 代币表 / 索引。旧分片只保留 window.NearCATokens 引用转发的兼容 shim。
export * from './token-icon-map.ts';
export * from './token-icon-local-map.ts';
export * from './token-icon-utils.ts';
export * from './token-chains.ts';
export * from './token-icons.ts';
export * from './token-catalog-core.ts';
export * from './token-catalog-dex.ts';
export * from './token-catalog-index.ts';
// 质押/理财池静态表（原 src/parts/chain-contracts/010-staking-pools-data.part.js 的唯一实现）。
// 旧分片只保留 `STAKING_POOLS` 引用转发（同一数组引用，指标回填对旧消费者立即可见）。
export * from './staking-pools.ts';
export * from './bridges.ts';
export * from './storage/index.ts';
export * from './vault/index.ts';
// 内置 DApp 浏览器的基础设施（原生壳桥 / 连接记录持久化 / NEAR 账户发现）。旧分片 235 只做薄 delegate。
export * from './dapp-native-bridge.ts';
export * from './dapp-storage.ts';
export * from './dapp-account-discovery.ts';
// Hyperliquid 永续实时行情 WS 会话（连接/订阅/心跳/退避重连/轮询节奏）。旧分片 163 只做桌面接线。
export * from './hyperliquid/perp-ws-feed.ts';
// WalletConnect SDK 生命周期 / 超时 / 元数据 / 会话钱包缓存（UI 侧只做薄接线）。
export * from './walletconnect/index.ts';
// Hyperliquid 永续快照刷新执行器（并发去重 / 钱包切换强制新建 / 序号过期丢弃 / 行情 TTL）。
// 旧分片 162 只做按钮 loading、toast 与 state 写入。
export * from './hyperliquid/perp-refresh.ts';
// 密码学原语（唯一实现）；各层直接 import './crypto/index.ts'，不经任何全局。
export { crypto, clearPbkdf2Cache } from './crypto/index.ts';
// 浏览器脚本懒加载调度（缓存 / 并发去重 / 超时 / 失败逐出）与底部面板堆叠 / 滚动锁登记；
// UI 侧只做 DOM 端口适配，Node 单测直接 require/import 本模块。
export * from './lazy-script-loader.ts';
export * from './sheet-registry.ts';

