// Domain 层 · Swap 执行序列/订单状态的过渡期桥接。
// 旧分片（src/parts 下的经典脚本）无法 import ESM，只能从 globalThis.NearCAExecution.swapExec 读取；
// 只发布纯函数引用，不发布钱包、私钥或状态。删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as execSequence from './exec-sequence.mjs';
import * as execOrder from './exec-order.mjs';
import * as execGuard from './exec-guard.mjs';

publishExecutionBridge('swapExec', { ...execSequence, ...execOrder, ...execGuard });
