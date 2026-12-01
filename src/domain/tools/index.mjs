// Domain 层 · 工具类（NEAR 存储押金 / 挖矿收益整形 / Solana 租金回收确认 / UI 编排控制器）出口。
// 过渡期：发布到 globalThis.NearCAExecution.tools / .toolsUi，供旧分片（115 / 190 / 200 / 210）薄 delegate 调用；
// src/parts 是经典脚本无法 import ESM，删除旧分片后移除 publish。
import * as toolsNearStorage from './near-storage.mjs';
import * as toolsMining from './mining.mjs';
import * as toolsSolanaRent from './solana-rent.mjs';
import * as toolsUiController from './tools-ui-controller.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import '../bridge/chains-near-bridge.mjs';

export * from './near-storage.mjs';
export * from './near-storage-contracts.mjs';
export * from './mining.mjs';
export * from './solana-rent.mjs';
export * from './tools-ui-controller.mjs';

publishExecutionBridge('tools', { ...toolsMining, ...toolsSolanaRent, ...toolsNearStorage });
publishExecutionBridge('toolsUi', toolsUiController);
