// Domain 层 · EVM 转账用例：钱包/金额校验已在上游完成，这里选择签名方式并交给 Chains 适配器。
// 依赖方向：Domain -> Chains，符合分层规则；ethers / RPC 执行器 / MPC 回调均由调用方（旧层）注入。
import {
  encodeErc20TransferData,
  isNativeEvmToken,
  isValidEvmAddress,
  sendEvmTransfer,
  EvmTransferError
} from '../../chains/evm/transfer.mjs';
import { EVM_MPC_SIGN_PATH, resolveEvmSignerForWallet } from '../../chains/evm/signer.mjs';

/**
 * 执行 EVM 原生或 ERC-20 转账（真实构建/签名/广播）。
 * 返回 { txHash, explorerUrl, receipt }，与旧 executeEvmTransfer 形状一致。
 */
export async function executeEvmTransferOnChain({
  wallet,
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
  requestMpcSignature,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep
} = {}) {
  if (!wallet) throw new EvmTransferError('EVM_WALLET_REQUIRED', 'Wallet is required');
  if (!ethers) throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  const recipient = String(toAddress || '').trim();
  if (!isValidEvmAddress(recipient)) {
    throw new EvmTransferError('EVM_TO_INVALID', 'Invalid EVM recipient address');
  }

  // 本地私钥路径沿用旧行为：发送地址以私钥派生地址为准（钱包记录里的 mpcEvmAddress 与此无关）。
  const { signer, fromAddress, bufferBps } = resolveEvmSignerForWallet({
    wallet,
    ethers,
    requestMpcSignature,
    mode: 'auto',
    mpcPath: EVM_MPC_SIGN_PATH
  });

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
    fromAddress,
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
