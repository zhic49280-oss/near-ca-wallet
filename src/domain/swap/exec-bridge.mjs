// Domain 层 · Swap 执行序列/订单状态/执行编排器的过渡期桥接。
// 旧分片（src/parts 下的经典脚本）无法 import ESM，只能从 globalThis.NearCAExecution.swapExec 读取；
// 只发布纯函数引用，不发布钱包、私钥或状态。删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as execSequence from './exec-sequence.mjs';
import * as execOrder from './exec-order.mjs';
import * as execGuard from './exec-guard.mjs';
import * as execPorts from './exec-ports.mjs';
import * as execRunnerShared from './exec-runner-shared.mjs';
import * as execRunnerSmart from './exec-runner-smart.mjs';
import * as execRunnerCore from './exec-runner-core.mjs';
import * as execRunnerPrl from './exec-runner-prl.mjs';
import * as execRunnerArc from './exec-runner-arc.mjs';
import * as execRunnerRelay from './exec-runner-relay.mjs';

export const SWAP_EXEC_DOMAIN = {
  ...execSequence,
  ...execOrder,
  ...execGuard,
  ...execPorts,
  ...execRunnerShared,
  ...execRunnerSmart,
  ...execRunnerCore,
  ...execRunnerPrl,
  ...execRunnerArc,
  ...execRunnerRelay
};

publishExecutionBridge('swapExec', SWAP_EXEC_DOMAIN);
