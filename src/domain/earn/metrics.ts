// Domain 层 · Earn 指标出口（旧分片只认这一个桥接命名空间 NearCAExecution.earnMetrics）。
// 唯一实现分布（单向依赖，无循环）：
//   metrics-core.ts        APY/年化/奖励率/锁仓档位/DeFiLlama 筛选/精度换算/并发与超时工具
//   format-metrics.ts      展示格式化（亿/万 · K/M/B · TVL 文本 · 费率区间）
//   metrics-pools.ts       39 个上游读取的编排（端口注入）+ 结果整形分派
//   metrics-pools-near.ts  NEAR / Solana 池整形
//   metrics-pools-evm.ts   EVM / 借贷池整形
// 本文件只是 barrel：保持 `from './metrics.ts'` 的既有 import 全部可用。
export * from './metrics-core.ts';
export * from './format-metrics.ts';
export * from './metrics-pools.ts';
export * from './metrics-pools-near.ts';
export * from './metrics-pools-evm.ts';
