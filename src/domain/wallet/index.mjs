// Domain 层 · 钱包模块出口。
// 过渡期：把钱包会话/生命周期纯判定发布到 globalThis.NearCAExecution.{walletSession,walletLifecycle}，
// 供旧分片（020-i18n-render / 240-lifecycle）薄 delegate 调用；删除 src/parts 后移除这里的 publish。
import * as walletSession from './session.mjs';
import * as walletLifecycle from './lifecycle.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './wallet-record.mjs';
export * from './secret-scan.mjs';
export * from './receive-addresses.mjs';
export * from './session.mjs';
export * from './lifecycle.mjs';

publishExecutionBridge('walletSession', walletSession);
publishExecutionBridge('walletLifecycle', walletLifecycle);
