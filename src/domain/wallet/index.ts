// Domain 层 · 钱包会话 / 密钥视图 / 余额整形 出口。
// 过渡期桥接（删除 src/parts 后一并删除）：旧分片是拼接出的经典脚本，浏览器里通过
// globalThis.NearCAExecution.* 取到同一份实现；Node 旧测试走 运行期 require 直接加载 ESM。
// - walletSession / walletLifecycle → 020-i18n-render、240-lifecycle
// - nearKeysView / balanceSync / balanceAggregate → ui-controller/180、040
// - nearKeys → chain-contracts/090（Chains 的 NEAR 访问密钥适配，按 domain/send 的既有做法由组合根转发，
//   Domain 用例模块本身不 import src/chains）
// - nearAccount → chain-contracts/080（Chains 的 NEAR 账户/RPC 分类/action 编码/签名广播适配）
import * as walletSession from './session.ts';
import * as walletLifecycle from './lifecycle.ts';
import * as walletBootPlan from './boot-plan.ts';
import * as nearKeysView from './near-keys.ts';
import * as nearKeysFlow from './near-keys-flow.ts';
import * as balanceSync from './balance-sync.ts';
import * as balanceSyncFlow from './balance-sync-flow.ts';
import * as walletBalances from './balances.ts';
import * as tokenList from './token-list.ts';
import * as tokenPicker from './token-picker.ts';
import * as nearKeysChains from '../../chains/near/keys.ts';
import * as nearKeysOpsChains from '../../chains/near/keys-ops.ts';
import * as nearAccountChains from '../../chains/near/account.ts';
// WalletConnect：Domain 只做「请求→计划→交链层签名」编排，签名能力全部在 Chains 的 wc-signer 内，
// 私钥不经过 Domain。这里按 nearKeys/nearAccount 的既有做法由组合根转发，Domain 用例模块本身不 import src/chains。
import * as wcPairing from './wc-pairing.ts';
import * as wcSession from './wc-session.ts';
import * as wcRequest from './wc-request.ts';
import * as wcRequestFlow from './wc-request-flow.ts';
import * as wcEvmSigner from '../../chains/evm/wc-signer.ts';
import * as wcSolanaSigner from '../../chains/solana/wc-signer.ts';
import * as wcNearSigner from '../../chains/near/wc-signer.ts';
// WalletConnect 端口工厂（Domain↔Chains 组合根的唯一实现）：由本出口转发给旧分片 230，
// 与 wcChains 同一模式，Domain 用例模块本身不 import src/chains。
import * as wcEvmPorts from '../../chains/evm/wc-ports.ts';
import * as wcSolanaPorts from '../../chains/solana/wc-ports.ts';
import * as wcNearPorts from '../../chains/near/wc-ports.ts';
import * as onboarding from './onboarding.ts';
import * as txFlow from './tx-flow.ts';
import * as txFlowPlan from './tx-flow-plan.ts';
// 内置 DApp 浏览器（235 的薄 delegate）：URL 策略 / 方法分类 / 授权裁决 / 书签连接 / 降权上下文 / 结果整形。
// 全部是纯函数，不 import chains 与 infra；签名仍由 230 的 WC 端口交给 chains/*/wc-signer。
import * as dappPolicy from './dapp-policy.ts';
import * as dappConnections from './dapp-connections.ts';
import * as dappContext from './dapp-context.ts';
import * as dappResults from './dapp-results.ts';
import * as dappAccounts from './dapp-accounts.ts';
import * as dappBrowserFlow from './dapp-browser-flow.ts';
import * as tokenDetailHistory from './token-detail-history.ts';
import * as tokenDetailFlow from './token-detail-flow.ts';
import * as onboardingFlow from './onboarding-flow.ts';
import * as navigationFlow from './navigation-flow.ts';
import * as pickerQrController from './picker-qr-controller.ts';
// 应用解锁闸门 / 敏感操作二次验证 / 设备能力整形（010-security 的薄 delegate 用）。
// 只发布纯函数引用：Vault 载荷与私钥始终留在旧分片与 src/infra/vault 之间，不经过这里。
import * as walletSecurity from './security.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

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

publishExecutionBridge('walletSession', walletSession);
publishExecutionBridge('walletLifecycle', walletLifecycle);
publishExecutionBridge('walletBootPlan', walletBootPlan);
publishExecutionBridge('nearKeysView', nearKeysView);
publishExecutionBridge('nearKeysFlow', nearKeysFlow);
publishExecutionBridge('nearKeysOps', nearKeysOpsChains);
publishExecutionBridge('balanceSync', balanceSync);
publishExecutionBridge('balanceAggregate', walletBalances);
// 旧分片 050（首页聚合资产列表）/ 140（换币选择器）的搜索/筛选/排序薄 delegate。
publishExecutionBridge('tokenList', tokenList);
publishExecutionBridge('tokenPicker', tokenPicker);
publishExecutionBridge('nearKeys', nearKeysChains);
// NEAR 账户 Chains 唯一实现（080 的薄 delegate 用；删除 src/parts 后一并删除）。
publishExecutionBridge('nearAccount', nearAccountChains);
// WalletConnect：Domain 纯函数 + Chains 签名能力（229/230/231 的薄 delegate 用；删除 src/parts 后一并删除）。
publishExecutionBridge('wcDomain', { ...wcPairing, ...wcSession, ...wcRequest, ...wcRequestFlow });
publishExecutionBridge('wcChains', { evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner });
// WalletConnect 端口工厂（Domain 计划对象 → Chains 签名/广播）；230 的 buildWcPorts 只做组合。
publishExecutionBridge('wcChainPorts', { evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts });
// 首屏创建/导入钱包到 Domain 的过渡桥（030 的薄 delegate 用；删除 src/parts 后一并删除）。
// 只发布纯函数引用：助记词/私钥不经过这里，Domain 也不保存任何输入。
publishExecutionBridge('onboarding', onboarding);
// 交易流程弹窗（预览/步骤条状态机 + 兑换预览计划）的过渡桥（115 的薄 delegate 用）。
publishExecutionBridge('txFlow', { ...txFlow, ...txFlowPlan });
// 内置 DApp 浏览器：URL/方法分类/授权裁决/书签连接规则/降权上下文/结果整形（235 的薄 delegate 用）。
// 只发布纯函数引用：签名一律经 wcRequest → Chains wc-signer，本桥不含任何签名或密钥能力。
publishExecutionBridge('dappBrowser', { ...dappPolicy, ...dappConnections, ...dappContext, ...dappResults, ...dappAccounts, ...dappBrowserFlow });
publishExecutionBridge('balanceSyncFlow', balanceSyncFlow);
publishExecutionBridge('tokenDetail', { ...tokenDetailHistory, ...tokenDetailFlow });
publishExecutionBridge('onboardingFlow', onboardingFlow);
publishExecutionBridge('navigationFlow', navigationFlow);
publishExecutionBridge('pickerQrController', pickerQrController);
publishExecutionBridge('walletSecurity', walletSecurity);
