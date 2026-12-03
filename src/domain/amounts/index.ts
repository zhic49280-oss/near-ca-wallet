// Domain 层 · 金额模块出口。
export * from './fee-plan.ts';
export * from './balance-guard.ts';
export * from './gas-plan.ts';
export * from './gas-estimate-service.ts';
// baseUnitsToNumber 同时存在两套语义（base-units 的展示版 / gas-plan 的精确版），
// 因此不整体 export *，只显式导出十进制↔最小单位的换算入口。
export { normalizeDecimalInput, toBaseUnits, fromBaseUnits, decimalToBaseUnits } from './base-units.ts';

// 同名类型在 fee-plan 与 gas-plan 各有一份声明（JS 时代无类型、`export *` 冲突时被静默丢弃）；
// 显式指定唯一来源消除编译期歧义，纯类型、运行期导出集合不变。
export type { DecimalsInput } from './fee-plan.ts';

// 过渡期桥接（旧分片 030/135 的薄 delegate 用；删除 src/parts 后一并移除）。
// 只发布函数引用，绝不发布钱包、私钥或状态。浏览器从 globalThis.NearCAExecution.{amounts,gas} 读取；
// Node 旧测试走 运行期 require 直接加载真实模块，不依赖这里的发布。
import * as amountsBalanceGuard from './balance-guard.ts';
import * as amountsGasPlan from './gas-plan.ts';
import * as amountsGasService from './gas-estimate-service.ts';
import * as amountsBaseUnits from './base-units.ts';
import * as chainsGasEstimator from '../../chains/gas/index.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.ts';

// baseUnits：020-utils-crypto 的 toBaseUnits / fromBaseUnits 薄 delegate 在这里取唯一实现。
publishExecutionBridge('amounts', { ...amountsBalanceGuard, ...amountsBaseUnits });
publishExecutionBridge('gas', {
  ...amountsGasPlan,
  ...amountsGasService,
  createGasEstimator: chainsGasEstimator.createGasEstimator
});
