// Domain 层 · Earn 模块出口。
// 过渡期：把执行用例发布到 globalThis.NearCAExecution.earn，把池/仓位展示纯函数发布到
// .earnUi，把赎回/退出/持仓整形发布到 .earnRedeem / .earnExit / .earnPositions，
// 供旧分片薄 delegate 调用（src/parts 是经典脚本，无法 import ESM；删除旧分片后移除 publish）。
import * as earnExecution from './execute.mjs';
import * as earnPools from './pools.mjs';
import * as earnAvailable from './available.mjs';
import * as earnRedeem from './redeem.mjs';
import * as earnExit from './exit.mjs';
import * as earnPositions from './positions.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './pools.mjs';
export * from './available.mjs';
export * from './execute.mjs';
export * from './redeem.mjs';
export * from './exit.mjs';
export * from './positions.mjs';

publishExecutionBridge('earn', earnExecution);
publishExecutionBridge('earnUi', { ...earnPools, ...earnAvailable });
publishExecutionBridge('earnRedeem', earnRedeem);
publishExecutionBridge('earnExit', earnExit);
publishExecutionBridge('earnPositions', earnPositions);
