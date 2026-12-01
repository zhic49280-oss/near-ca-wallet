// Domain 层 · Swap 报价的过渡期桥接。
// 旧分片（src/parts/chain-contracts/120）是经典脚本、无法 import ESM，只能从 globalThis.NearCAExecution.nearRefDex
// 读取 Chains 的 Ref/DCL 报价唯一实现（src/chains/near/ref-dex.mjs）；只发布函数/常量引用，不发布钱包、私钥或状态。
// 删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as nearRefDexChains from '../../chains/near/ref-dex.mjs';

publishExecutionBridge('nearRefDex', nearRefDexChains);
