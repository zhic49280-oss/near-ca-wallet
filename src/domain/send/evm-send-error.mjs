// Domain 层 · EVM 发送错误工厂（不依赖 Chains / UI / State）。
// Chains 适配器抛出的错误带真实 code；Domain 只在自己做编排校验失败时构造同类形状的错误，
// 这样上层 mapEvmSendError 可以按 code 统一映射文案。
export function createEvmSendError(code, message, extra = {}) {
  const err = new Error(message || code);
  err.name = 'EvmSendError';
  err.code = code;
  Object.assign(err, extra);
  return err;
}
