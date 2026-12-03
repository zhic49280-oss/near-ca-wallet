// Domain 层 · Swap 执行序列/订单状态/执行编排器的静态注册表。
// 供 exec-core 与测试按名字取到同一批函数引用（不再经任何全局桥）。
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

