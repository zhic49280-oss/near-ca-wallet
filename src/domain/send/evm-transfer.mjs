// Domain 层 · EVM 转账用例：金额/地址校验已在上游完成，这里只把不透明签名能力交给 Chains 适配器。
// 依赖方向：Domain -> Chains，符合分层规则；ethers / RPC 执行器 / 签名能力均由调用方（旧层）注入。
// signer / fromAddress / bufferBps 是 Chains 边界解析好的 opaque capability，Domain 不持有 wallet 或私钥。
import {
  encodeErc20TransferData,
  isNativeEvmToken,
  isValidEvmAddress,
  sendEvmTransfer,
  EvmTransferError
} from '../../chains/evm/transfer.mjs';
import { EVM_LOCAL_ESTIMATE_BUFFER_BPS } from '../../chains/evm/signer.mjs';

/**
 * 执行 EVM 原生或 ERC-20 转账（真实构建/签名/广播）。
 * 返回 { txHash, explorerUrl, receipt }，与旧 executeEvmTransfer 形状一致。
 */
export async function executeEvmTransferOnChain({
  signer,
  fromAddress = '',
  bufferBps = EVM_LOCAL_ESTIMATE_BUFFER_BPS,
  chainKey,
  chainId,
  explorerBase = '',
  toAddress,
  amountRaw,
  tokenContract = null,
  gasPriceWei = null,
  gasLimit = null,
  ethers,
  runWithProvider,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep
} = {}) {
  if (!ethers) throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  if (!signer || typeof signer.signTransaction !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'A real EVM signer capability is required');
  }
  const senderAddress = String(fromAddress || signer.address || '').trim();
  if (!isValidEvmAddress(senderAddress)) {
    throw new EvmTransferError('EVM_FROM_INVALID', 'Invalid EVM sender address');
  }
  const recipient = String(toAddress || '').trim();
  if (!isValidEvmAddress(recipient)) {
    throw new EvmTransferError('EVM_TO_INVALID', 'Invalid EVM recipient address');
  }

  const isNative = isNativeEvmToken(tokenContract);
  const value = isNative ? String(amountRaw) : '0';
  const data = isNative
    ? '0x'
    : encodeErc20TransferData({ ethers, to: recipient, amountRaw });
  const txTo = isNative ? recipient : String(tokenContract).trim();

  return sendEvmTransfer({
    ethers,
    chainKey,
    chainId,
    explorerBase,
    fromAddress: senderAddress,
    to: txTo,
    data,
    value,
    gasPriceWei,
    gasLimit,
    bufferBps,
    signer,
    runWithProvider,
    getReceipt,
    timeoutMs,
    pollMs,
    sleep
  });
}
