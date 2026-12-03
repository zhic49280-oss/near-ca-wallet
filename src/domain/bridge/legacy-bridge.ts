// 兼容空桩：旧全局桥已退役，保留导出签名供 Domain index 静默返回 api。
/** 发布执行桥（已退役）：原样返回 api；不写任何全局，也绝不返回钱包/私钥。 */
export function publishExecutionBridge<T>(_name: string, api: T | null | undefined): T | null {
  return api || null;
}

export function getExecutionBridge(): null {
  return null;
}
