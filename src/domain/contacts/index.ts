// Domain 层 · 联系人模块出口。
// 过渡期：把联系人纯函数（记录 + 地址校验）发布到 globalThis.NearCAExecution.contacts，
// 供旧分片 220-contacts 的薄 delegate 调用（src/parts 是经典脚本，无法 import ESM；删除旧分片后移除 publish）。
import * as contactRecord from './contact-record.ts';
import * as contactAddress from './address.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.ts';

export * from './contact-record.ts';
export * from './address.ts';

publishExecutionBridge('contacts', { ...contactRecord, ...contactAddress });
