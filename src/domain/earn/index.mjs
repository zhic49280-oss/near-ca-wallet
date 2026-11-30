// Domain 层 · Earn 模块出口。
// 过渡期：把执行用例发布到 globalThis.NearCAExecution.earn，供旧分片薄 delegate 调用
// （src/parts 是经典脚本，无法 import ESM；删除旧分片后移除这里的 publish）。
import * as earnExecution from './execute.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './pools.mjs';
export * from './available.mjs';
export * from './execute.mjs';
export * from './redeem.mjs';

publishExecutionBridge('earn', earnExecution);
