// Domain 层 · 钱包会话 / 密钥视图 / 余额整形 出口。
// 过渡期桥接（删除 src/parts 后一并删除）：旧分片是拼接出的经典脚本，浏览器里通过
// globalThis.NearCAExecution.* 取到同一份实现；Node 旧测试走 safeRequire 直接加载 ESM。
// - walletSession / walletLifecycle → 020-i18n-render、240-lifecycle
// - nearKeysView / balanceSync / balanceAggregate → ui-controller/180、040
// - nearKeys → chain-contracts/090（Chains 的 NEAR 访问密钥适配，按 domain/send 的既有做法由组合根转发，
//   Domain 用例模块本身不 import src/chains）
// - nearAccount → chain-contracts/080（Chains 的 NEAR 账户/RPC 分类/action 编码/签名广播适配）
import * as walletSession from './session.mjs';
import * as walletLifecycle from './lifecycle.mjs';
import * as walletBootPlan from './boot-plan.mjs';
import * as nearKeysView from './near-keys.mjs';
import * as nearKeysFlow from './near-keys-flow.mjs';
import * as balanceSync from './balance-sync.mjs';
import * as balanceSyncFlow from './balance-sync-flow.mjs';
import * as walletBalances from './balances.mjs';
import * as tokenList from './token-list.mjs';
import * as tokenPicker from './token-picker.mjs';
import * as nearKeysChains from '../../chains/near/keys.mjs';
import * as nearKeysOpsChains from '../../chains/near/keys-ops.mjs';
import * as nearAccountChains from '../../chains/near/account.mjs';
// WalletConnect：Domain 只做「请求→计划→交链层签名」编排，签名能力全部在 Chains 的 wc-signer 内，
// 私钥不经过 Domain。这里按 nearKeys/nearAccount 的既有做法由组合根转发，Domain 用例模块本身不 import src/chains。
import * as wcPairing from './wc-pairing.mjs';
import * as wcSession from './wc-session.mjs';
import * as wcRequest from './wc-request.mjs';
import * as wcRequestFlow from './wc-request-flow.mjs';
import * as wcEvmSigner from '../../chains/evm/wc-signer.mjs';
import * as wcSolanaSigner from '../../chains/solana/wc-signer.mjs';
import * as wcNearSigner from '../../chains/near/wc-signer.mjs';
// WalletConnect 端口工厂（Domain↔Chains 组合根的唯一实现）：由本出口转发给旧分片 230，
// 与 wcChains 同一模式，Domain 用例模块本身不 import src/chains。
import * as wcEvmPorts from '../../chains/evm/wc-ports.mjs';
import * as wcSolanaPorts from '../../chains/solana/wc-ports.mjs';
import * as wcNearPorts from '../../chains/near/wc-ports.mjs';
import * as onboarding from './onboarding.mjs';
import * as txFlow from './tx-flow.mjs';
import * as txFlowPlan from './tx-flow-plan.mjs';
// 内置 DApp 浏览器（235 的薄 delegate）：URL 策略 / 方法分类 / 授权裁决 / 书签连接 / 降权上下文 / 结果整形。
// 全部是纯函数，不 import chains 与 infra；签名仍由 230 的 WC 端口交给 chains/*/wc-signer。
import * as dappPolicy from './dapp-policy.mjs';
import * as dappConnections from './dapp-connections.mjs';
import * as dappContext from './dapp-context.mjs';
import * as dappResults from './dapp-results.mjs';
import * as dappAccounts from './dapp-accounts.mjs';
import * as dappBrowserFlow from './dapp-browser-flow.mjs';
import * as tokenDetailHistory from './token-detail-history.mjs';
import * as tokenDetailFlow from './token-detail-flow.mjs';
import * as onboardingFlow from './onboarding-flow.mjs';
import * as navigationFlow from './navigation-flow.mjs';
import * as pickerQrController from './picker-qr-controller.mjs';
// 应用解锁闸门 / 敏感操作二次验证 / 设备能力整形（010-security 的薄 delegate 用）。
// 只发布纯函数引用：Vault 载荷与私钥始终留在旧分片与 src/infra/vault 之间，不经过这里。
import * as walletSecurity from './security.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './wallet-record.mjs';
export * from './secret-scan.mjs';
export * from './receive-addresses.mjs';
export * from './session.mjs';
export * from './lifecycle.mjs';
export * from './boot-plan.mjs';
export * from './near-keys.mjs';
export * from './near-keys-flow.mjs';
export * from './balance-sync.mjs';
export * from './balance-sync-flow.mjs';
export * from './balances.mjs';
export * from './token-list.mjs';
export * from './token-picker.mjs';
export * from './wc-pairing.mjs';
export * from './wc-session.mjs';
export * from './wc-request.mjs';
export * from './onboarding.mjs';
export * from './tx-flow.mjs';
export * from './tx-flow-plan.mjs';
export * from './dapp-policy.mjs';
export * from './dapp-connections.mjs';
export * from './dapp-context.mjs';
export * from './dapp-results.mjs';
export * from './dapp-accounts.mjs';
export * from './dapp-browser-flow.mjs';
export * from './token-detail-history.mjs';
export * from './token-detail-flow.mjs';
export * from './onboarding-flow.mjs';
export * from './navigation-flow.mjs';
export * from './picker-qr-controller.mjs';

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
