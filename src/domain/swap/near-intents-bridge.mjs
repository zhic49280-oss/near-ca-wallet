// Domain 层 · near-intents 纯函数过渡桥（浏览器可见面）。
// 旧分片（src/parts/near-intents/*）是经典脚本，无法 import ESM；main.jsx 的 NearCAFramework
// 在浏览器里最终是命名导出集合，挂在 index 上的新导出不会出现在 globalThis.NearCAFramework。
// 因此这里把唯一实现（中继/组合路由/金额换算/意图构造）发布到 globalThis.NearCAExecution.nearIntents。
// 只发布纯函数，不发布钱包、私钥、状态；删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as relay from './relay.mjs';
import * as relayExec from './relay-exec.mjs';
import * as amounts from './amounts.mjs';
import * as intents from './intents.mjs';

publishExecutionBridge('nearIntents', { ...relay, ...relayExec, ...amounts, ...intents });
