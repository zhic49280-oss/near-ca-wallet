// Domain 层 · 内置 DApp 浏览器业务服务出口（终局目录 src/domain/dapp/）。
//
// 会话 / 连接 / 授权裁决 / 只读上下文 / 结果整形的唯一实现仍是 wallet/dapp-*.mjs（早期已在 Domain 落地），
// 本目录把它们与协议聚合、钱包视图整形一起作为 DApp 业务服务的统一静态入口，供 UI 层 import。
// 注意：Domain 不得依赖 UI/Infra；注入脚本、origin 持久化、原生桥一律由 UI 组合根注入实现。
export * from '../wallet/dapp-policy.mjs';
export * from '../wallet/dapp-catalog.mjs';
export * from '../wallet/dapp-connections.mjs';
export * from '../wallet/dapp-context.mjs';
export * from '../wallet/dapp-results.mjs';
export * from '../wallet/dapp-accounts.mjs';
export * from '../wallet/dapp-browser-flow.mjs';
export { DAPP_PROTOCOL, sanitizeDAppUrlWithLocalhost } from './protocol.mjs';
export { toDappWalletView } from './view.mjs';
