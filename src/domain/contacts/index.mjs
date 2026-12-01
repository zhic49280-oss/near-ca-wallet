// Domain 层 · 联系人模块出口。
// 过渡期：把联系人纯函数（记录 + 地址校验）发布到 globalThis.NearCAExecution.contacts，
// 供旧分片 220-contacts 的薄 delegate 调用（src/parts 是经典脚本，无法 import ESM；删除旧分片后移除 publish）。
import * as contactRecord from './contact-record.mjs';
import * as contactAddress from './address.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './contact-record.mjs';
export * from './address.mjs';

publishExecutionBridge('contacts', { ...contactRecord, ...contactAddress });
