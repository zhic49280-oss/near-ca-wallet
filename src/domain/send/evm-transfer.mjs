// Domain 层 · EVM 转账用例：金额/地址校验已在上游完成，这里只通过注入的 ChainAdapter 发送。
// 依赖规则：本模块不 import src/chains；ethers / RPC / signer / wallet 都由旧层在 Chains 边界
// 组装进 createEvmCallAdapter，Domain 只拿到非敏感的适配器端口与 fromAddress。
import { createEvmSendError } from './evm-send-error.mjs';

/**
 * 执行 EVM 原生或 ERC-20 转账（真实构建/签名/广播）。
 * 返回 { txHash, explorerUrl, receipt }，与旧 executeEvmTransfer 形状一致。
 */
export async function executeEvmTransferOnChain({
  adapter,
  toAddress,
  amountRaw,
  tokenContract = null,
  gasPriceWei = null,
  gasLimit = null,
  timeoutMs,
  pollMs,
  sleep
} = {}) {
  if (!adapter || typeof adapter.sendTransfer !== 'function' || typeof adapter.validateAddress !== 'function') {
    throw createEvmSendError('EVM_SIGNER_REQUIRED', 'A real EVM signer capability is required');
  }
  const senderAddress = String(adapter.fromAddress || '').trim();
  if (!adapter.validateAddress(senderAddress)) {
    throw adapter.error('EVM_FROM_INVALID', 'Invalid EVM sender address');
  }
  const recipient = String(toAddress || '').trim();
  if (!adapter.validateAddress(recipient)) {
    throw adapter.error('EVM_TO_INVALID', 'Invalid EVM recipient address');
  }

  const isNative = adapter.isNativeToken(tokenContract);
  const value = isNative ? String(amountRaw) : '0';
  const data = isNative ? '0x' : adapter.encodeTransferData({ to: recipient, amountRaw });
  const txTo = isNative ? recipient : String(tokenContract).trim();
  const overrides = {};
  if (timeoutMs !== undefined) overrides.timeoutMs = timeoutMs;
  if (pollMs !== undefined) overrides.pollMs = pollMs;
  if (sleep !== undefined) overrides.sleep = sleep;

  return adapter.sendTransfer({
    to: txTo,
    data,
    value,
    gasPriceWei,
    gasLimit,
    bufferBps: adapter.bufferBps,
    ...overrides
  });
}
