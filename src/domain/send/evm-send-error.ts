// Domain 层 · EVM 发送错误工厂（不依赖 Chains / UI / State）。
// Chains 适配器抛出的错误带真实 code；Domain 只在自己做编排校验失败时构造同类形状的错误，
// 这样上层 mapEvmSendError 可以按 code 统一映射文案。
// 类型口径：错误对象保留运行时附加字段（Object.assign(extra)），index signature 只做读取声明。

/** EVM 发送错误（name/code 固定，其余字段由 extra 原样附加）。 */
export interface EvmSendError extends Error {
  name: string;
  code: string;
  [field: string]: unknown;
}

export function createEvmSendError(code: string, message?: string, extra: Record<string, unknown> = {}): EvmSendError {
  const err = new Error(message || code) as EvmSendError;
  err.name = 'EvmSendError';
  err.code = code;
  Object.assign(err, extra);
  return err;
}
