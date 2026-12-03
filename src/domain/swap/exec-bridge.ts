// Domain 层 · Swap 执行序列/订单状态/执行编排器的过渡期桥接。
// 旧分片（src/parts 下的经典脚本）无法 import ESM，只能从 globalThis.NearCAExecution.swapExec 读取；
// 只发布纯函数引用，不发布钱包、私钥或状态。删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as execSequence from './exec-sequence.ts';
import * as execOrder from './exec-order.ts';
import * as execGuard from './exec-guard.ts';
import * as execPorts from './exec-ports.ts';
import * as execRunnerShared from './exec-runner-shared.ts';
import * as execRunnerSmart from './exec-runner-smart.ts';
import * as execRunnerCore from './exec-runner-core.ts';
import * as execRunnerPrl from './exec-runner-prl.ts';
import * as execRunnerArc from './exec-runner-arc.ts';
import * as execRunnerRelay from './exec-runner-relay.ts';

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
