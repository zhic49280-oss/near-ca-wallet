// Domain 层 · 钱包会话 / 密钥视图 / 余额整形 出口。
// Domain 用例模块本身不 import src/chains；Chains 的 NEAR 密钥/账户与 WalletConnect 签名能力由组合根转发使用，
// 签名私钥不经过 Domain；DApp 浏览器全部是纯函数（URL 策略 / 方法分类 / 授权裁决 / 连接与结果整形）。

export * from './wallet-record.ts';
export * from './secret-scan.ts';
export * from './receive-addresses.ts';
export * from './session.ts';
export * from './lifecycle.ts';
export * from './boot-plan.ts';
export * from './near-keys.ts';
export * from './near-keys-flow.ts';
export * from './balance-sync.ts';
export * from './balance-sync-flow.ts';
export * from './balances.ts';
// 类型歧义消解（仅编译期；运行时导出名不变）：WalletLike / CodedError 在多个 flow 模块里各自声明。
export type { WalletLike } from './balance-sync-flow.ts';
export type { CodedError } from './balances.ts';
export * from './token-list.ts';
export * from './token-picker.ts';
export * from './wc-pairing.ts';
export * from './wc-session.ts';
export * from './wc-request.ts';
export * from './onboarding.ts';
export * from './tx-flow.ts';
export * from './tx-flow-plan.ts';
export * from './dapp-policy.ts';
export * from './dapp-connections.ts';
export * from './dapp-context.ts';
export * from './dapp-results.ts';
export * from './dapp-accounts.ts';
export * from './dapp-browser-flow.ts';
export * from './token-detail-history.ts';
export * from './token-detail-flow.ts';
export * from './onboarding-flow.ts';
export * from './navigation-flow.ts';
export * from './picker-qr-controller.ts';
// 同名类型歧义消解（仅编译期；运行时导出名不变）：wc-request 与 wc-session、dapp-browser-flow 与 dapp-* 各声明一份。
export type { WalletRef, WalletRefInput, WcSessionLike } from './wc-session.ts';
export type { ConnectedOriginView } from './dapp-connections.ts';
export type { TrustedDappOrigin } from './dapp-browser-flow.ts';

