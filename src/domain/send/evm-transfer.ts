// Domain 层 · EVM 转账用例：金额/地址校验已在上游完成，这里只通过注入的 ChainAdapter 发送。
// 依赖规则：本模块不 import src/chains；ethers / RPC / signer / wallet 都由旧层在 Chains 边界
// 组装进 createEvmCallAdapter，Domain 只拿到非敏感的适配器端口与 fromAddress。
//
// 类型口径：adapter 是不透明签名能力的端口（真实实现由 Chains 组装），这里只声明调用到的成员。
import { createEvmSendError } from './evm-send-error.ts';

/** 转账附加的等待/轮询覆盖（原样透传给 adapter.sendTransfer）。 */
export interface EvmTxTuning {
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => unknown;
}

/** adapter.sendTransfer 的入参（原生/ERC-20 统一形状）。 */
export interface EvmTransferRequest extends EvmTxTuning {
  to: string;
  data: string;
  value: string;
  gasPriceWei?: string | number | null;
  gasLimit?: string | number | null;
  bufferBps?: number;
}

/** 转账回执（Chains evm adapter 的返回，至少带 txHash）。 */
export interface EvmTransferReceipt {
  txHash: string;
  explorerUrl?: string;
  receipt?: unknown;
  [field: string]: unknown;
}

/** 不透明 EVM 签名/发送适配器端口（createEvmCallAdapter 的真实契约子集）。 */
export interface EvmTransferAdapter {
  fromAddress?: string | null;
  bufferBps?: number;
  sendTransfer: (args: EvmTransferRequest) => Promise<EvmTransferReceipt>;
  validateAddress: (address: string) => boolean;
  error: (code: string, message: string) => Error;
  isNativeToken: (tokenContract: string | null | undefined) => boolean;
  encodeTransferData: (args: { to: string; amountRaw: string | number | null | undefined }) => string;
  [field: string]: unknown;
}

/** executeEvmTransferOnChain 入参。 */
export interface ExecuteEvmTransferArgs extends EvmTxTuning {
  adapter?: EvmTransferAdapter | null;
  toAddress?: string | null;
  amountRaw?: string | number | null;
  tokenContract?: string | null;
  gasPriceWei?: string | number | null;
  gasLimit?: string | number | null;
}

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
}: ExecuteEvmTransferArgs = {}): Promise<EvmTransferReceipt> {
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
  const overrides: EvmTxTuning = {};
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
