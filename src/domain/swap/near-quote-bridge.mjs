// Domain 层 · NEAR 兑换报价的过渡期桥接（删除 src/parts 后随 legacy-bridge 一起删除）。
// 旧分片（src/parts/near-intents/030、050）是经典脚本、无法 import ESM，只能从
// globalThis.NearCAExecution.nearPair / .nearSmartRouter 读取 Domain 的唯一实现；只发布函数引用。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as nearPair from './near-pair.mjs';
import * as nearSmartRouter from './near-smart-router.mjs';

publishExecutionBridge('nearPair', nearPair);
publishExecutionBridge('nearSmartRouter', nearSmartRouter);
