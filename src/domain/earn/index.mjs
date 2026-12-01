// Domain 层 · Earn 模块出口。
// 过渡期：把执行用例发布到 globalThis.NearCAExecution.earn，把池/余额/持仓/动作/锁仓文案纯函数及
// 控制器发布到 .earnUi，把赎回/退出/持仓整形发布到 .earnRedeem / .earnExit / .earnPositions，
// 错误文案表发布到 .earnErrors，供旧分片薄 delegate 调用（删除旧分片后移除 publish）。
import * as earnExecution from './execute.mjs';
import * as earnPools from './pools.mjs';
import * as earnAvailable from './available.mjs';
import * as earnPositionItems from './position-items.mjs';
import * as earnActions from './actions.mjs';
import * as earnController from './earn-controller.mjs';
import * as earnRedeem from './redeem.mjs';
import * as earnExit from './exit.mjs';
import * as earnPositions from './positions.mjs';
import * as earnErrors from './errors.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import '../bridge/chains-near-bridge.mjs';

export * from './pools.mjs';
export * from './available.mjs';
export * from './position-items.mjs';
export * from './actions.mjs';
export * from './earn-controller.mjs';
export * from './execute.mjs';
export * from './redeem.mjs';
export * from './exit.mjs';
export * from './positions.mjs';
export * from './errors.mjs';

publishExecutionBridge('earn', earnExecution);
publishExecutionBridge('earnUi', { ...earnPools, ...earnAvailable, ...earnPositionItems, ...earnActions, ...earnController });
publishExecutionBridge('earnRedeem', earnRedeem);
publishExecutionBridge('earnExit', earnExit);
publishExecutionBridge('earnPositions', earnPositions);
publishExecutionBridge('earnErrors', earnErrors);
