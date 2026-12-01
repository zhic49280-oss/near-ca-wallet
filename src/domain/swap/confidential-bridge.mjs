// Domain 层 · near.com 机密意图（1CS）的过渡期桥接。
// 旧分片（src/parts/near-intents/045）是经典脚本、无法 import ESM，浏览器只能从
// globalThis.NearCAExecution.nearConfidential 取到 Chains 唯一实现（src/chains/near/confidential.mjs）；
// 只发布函数/常量引用，不发布钱包、私钥或状态。删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as nearConfidentialChains from '../../chains/near/confidential.mjs';

publishExecutionBridge('nearConfidential', nearConfidentialChains);
