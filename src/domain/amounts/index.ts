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

