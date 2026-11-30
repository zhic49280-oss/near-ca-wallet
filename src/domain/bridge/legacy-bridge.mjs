// 过渡期桥接（迁移用，删除 src/parts 后一并删除）。
// 旧分片（src/parts/chain-contracts/*.part.js）是拼接出来的经典脚本，无法 import ESM；
// 在旧分片彻底删除前，由 Domain 模块出口把执行用例发布到独立命名空间 globalThis.NearCAExecution，
// 供旧分片的薄 delegate 调用。只发布函数/常量引用，绝不发布钱包、私钥或状态。
export const EXECUTION_BRIDGE_KEY = 'NearCAExecution';

export function publishExecutionBridge(name, api) {
  if (!name || !api) return null;
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  if (!host) return null;
  if (!host[EXECUTION_BRIDGE_KEY] || typeof host[EXECUTION_BRIDGE_KEY] !== 'object') {
    host[EXECUTION_BRIDGE_KEY] = {};
  }
  host[EXECUTION_BRIDGE_KEY][name] = api;
  return api;
}

export function getExecutionBridge(name) {
  const host = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridge = host ? host[EXECUTION_BRIDGE_KEY] : null;
  return bridge && name ? (bridge[name] || null) : (bridge || null);
}
