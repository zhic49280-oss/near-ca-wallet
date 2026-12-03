// Domain 层 · 内置 DApp 浏览器业务服务出口（终局目录 src/domain/dapp/）。
//
// 会话 / 连接 / 授权裁决 / 只读上下文 / 结果整形的唯一实现仍是 wallet/dapp-*.mjs（早期已在 Domain 落地），
// 本目录把它们与协议聚合、钱包视图整形一起作为 DApp 业务服务的统一静态入口，供 UI 层 import。
// 注意：Domain 不得依赖 UI/Infra；注入脚本、origin 持久化、原生桥一律由 UI 组合根注入实现。
export * from '../wallet/dapp-policy.ts';
export * from '../wallet/dapp-catalog.ts';
export * from '../wallet/dapp-connections.ts';
export * from '../wallet/dapp-context.ts';
export * from '../wallet/dapp-results.ts';
export * from '../wallet/dapp-accounts.ts';
export * from '../wallet/dapp-browser-flow.ts';
export { DAPP_PROTOCOL, sanitizeDAppUrlWithLocalhost } from './protocol.ts';
export { toDappWalletView } from './view.ts';
// 同名类型在 wallet/dapp-* 与 dapp-browser-flow 各有一份声明（JS 时代无类型、不冲突）；显式再导出消除歧义，纯类型。
export type { ConnectedOriginView } from '../wallet/dapp-connections.ts';
export type { TrustedDappOrigin } from '../wallet/dapp-browser-flow.ts';
