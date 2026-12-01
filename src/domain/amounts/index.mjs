// Domain 层 · 金额模块出口。
export * from './fee-plan.mjs';
export * from './balance-guard.mjs';
export * from './gas-plan.mjs';
export * from './gas-estimate-service.mjs';

// 过渡期桥接（旧分片 030/135 的薄 delegate 用；删除 src/parts 后一并移除）。
// 只发布函数引用，绝不发布钱包、私钥或状态。浏览器从 globalThis.NearCAExecution.{amounts,gas} 读取；
// Node 旧测试走 safeRequire 直接加载真实模块，不依赖这里的发布。
import * as amountsBalanceGuard from './balance-guard.mjs';
import * as amountsGasPlan from './gas-plan.mjs';
import * as amountsGasService from './gas-estimate-service.mjs';
import * as chainsGasEstimator from '../../chains/gas/index.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

publishExecutionBridge('amounts', amountsBalanceGuard);
publishExecutionBridge('gas', {
  ...amountsGasPlan,
  ...amountsGasService,
  createGasEstimator: chainsGasEstimator.createGasEstimator
});
