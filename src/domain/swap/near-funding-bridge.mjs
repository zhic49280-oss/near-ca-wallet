// Domain 层 · NEAR 兑换资金准备（wNEAR 充值 / NEP-141 存储押金）的过渡期桥接。
// 旧分片（src/parts/chain-contracts/120）是经典脚本、无法 import ESM，只能从
// globalThis.NearCAExecution.nearSwapFunding 读取 Chains 唯一实现（src/chains/near/swap-funding.mjs）。
// 只发布函数/常量引用，不发布钱包、私钥或状态。删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as nearSwapFundingChains from '../../chains/near/swap-funding.mjs';

publishExecutionBridge('nearSwapFunding', nearSwapFundingChains);
