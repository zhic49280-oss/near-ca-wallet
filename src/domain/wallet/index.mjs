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
import * as balanceSync from './balance-sync.mjs';
import * as walletBalances from './balances.mjs';
import * as nearKeysChains from '../../chains/near/keys.mjs';
import * as nearAccountChains from '../../chains/near/account.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './wallet-record.mjs';
export * from './secret-scan.mjs';
export * from './receive-addresses.mjs';
export * from './session.mjs';
export * from './lifecycle.mjs';
export * from './boot-plan.mjs';
export * from './near-keys.mjs';
export * from './balance-sync.mjs';
export * from './balances.mjs';

publishExecutionBridge('walletSession', walletSession);
publishExecutionBridge('walletLifecycle', walletLifecycle);
publishExecutionBridge('walletBootPlan', walletBootPlan);
publishExecutionBridge('nearKeysView', nearKeysView);
publishExecutionBridge('balanceSync', balanceSync);
publishExecutionBridge('balanceAggregate', walletBalances);
publishExecutionBridge('nearKeys', nearKeysChains);
// NEAR 账户 Chains 唯一实现（080 的薄 delegate 用；删除 src/parts 后一并删除）。
publishExecutionBridge('nearAccount', nearAccountChains);
