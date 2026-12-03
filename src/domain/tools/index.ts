// Domain 层 · 工具类（NEAR 存储押金 / 挖矿收益整形 / Solana 租金回收确认 / UI 编排控制器）出口。
// 过渡期：发布到 globalThis.NearCAExecution.tools / .toolsUi，供旧分片（115 / 190 / 200 / 210）薄 delegate 调用；
// src/parts 是经典脚本无法 import ESM，删除旧分片后移除 publish。
import * as toolsNearStorage from './near-storage.ts';
import * as toolsMining from './mining.ts';
import * as toolsSolanaRent from './solana-rent.ts';
import * as toolsUiController from './tools-ui-controller.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import '../bridge/chains-near-bridge.mjs';

export * from './near-storage.ts';
export * from './near-storage-contracts.ts';
export * from './mining.ts';
export * from './solana-rent.ts';
export * from './tools-ui-controller.ts';

publishExecutionBridge('tools', { ...toolsMining, ...toolsSolanaRent, ...toolsNearStorage });
publishExecutionBridge('toolsUi', toolsUiController);
