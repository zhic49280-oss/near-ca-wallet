// 兼容空桩：旧全局桥已退役，保留导出签名供 Domain index 静默返回 api。
export function publishExecutionBridge(_name, api) {
  return api || null;
}

export function getExecutionBridge() {
  return null;
}
