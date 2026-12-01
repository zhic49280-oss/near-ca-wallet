// Domain 层 · 钱包模块出口。
export * from './wallet-record.mjs';
export * from './secret-scan.mjs';
export * from './receive-addresses.mjs';
export * from './near-keys.mjs';
export * from './balance-sync.mjs';

// 过渡期桥接（删除 src/parts 后一并删除）。
// 旧分片（ui-controller/180、040、chain-contracts/090）是拼接出来的经典脚本，浏览器里
// 通过 globalThis.NearCAExecution.* 取到同一份实现；Node 旧测试走 safeRequire 直接加载 ESM。
// nearKeys 是 Chains 的 NEAR 访问密钥适配：按 domain/send/index.mjs 的既有做法，
// 由这个“组合根转发出口”发布给旧分片，Domain 用例模块本身不 import src/chains。
import * as nearKeysView from './near-keys.mjs';
import * as balanceSync from './balance-sync.mjs';
import * as nearKeysChains from '../../chains/near/keys.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

publishExecutionBridge('nearKeysView', nearKeysView);
publishExecutionBridge('balanceSync', balanceSync);
publishExecutionBridge('nearKeys', nearKeysChains);
