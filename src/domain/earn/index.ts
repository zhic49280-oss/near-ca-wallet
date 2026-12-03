// Domain 层 · Earn 模块出口。
// 过渡期：把执行用例发布到 globalThis.NearCAExecution.earn，把池/余额/持仓/动作/锁仓文案纯函数及
// 控制器发布到 .earnUi，把赎回/退出/持仓整形发布到 .earnRedeem / .earnExit / .earnPositions，
// 错误文案表发布到 .earnErrors，供旧分片薄 delegate 调用（删除旧分片后移除 publish）。
import * as earnExecution from './execute.ts';
import * as earnPools from './pools.ts';
import * as earnAvailable from './available.ts';
import * as earnPositionItems from './position-items.ts';
import * as earnActions from './actions.ts';
import * as earnController from './earn-controller.ts';
import * as earnRedeem from './redeem.ts';
import * as earnExit from './exit.ts';
import * as earnPositions from './positions.ts';
import * as earnErrors from './errors.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import '../bridge/chains-near-bridge.mjs';

export * from './pools.ts';
export * from './available.ts';
export * from './position-items.ts';
export * from './actions.ts';
export * from './earn-controller.ts';
export * from './execute.ts';
export * from './redeem.ts';
export * from './exit.ts';
export * from './positions.ts';
export * from './errors.ts';

publishExecutionBridge('earn', earnExecution);
publishExecutionBridge('earnUi', { ...earnPools, ...earnAvailable, ...earnPositionItems, ...earnActions, ...earnController });
publishExecutionBridge('earnRedeem', earnRedeem);
publishExecutionBridge('earnExit', earnExit);
publishExecutionBridge('earnPositions', earnPositions);
publishExecutionBridge('earnErrors', earnErrors);
