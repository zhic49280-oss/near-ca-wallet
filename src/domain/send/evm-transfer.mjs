// Domain 层 · EVM 转账用例：钱包/金额校验已在上游完成，这里选择签名方式并交给 Chains 适配器。
// 依赖方向：Domain -> Chains，符合分层规则；ethers / RPC 执行器 / MPC 回调均由调用方（旧层）注入。
import {
  createLocalEvmSigner,
  createMpcEvmSigner,
  encodeErc20TransferData,
  isNativeEvmToken,
  isValidEvmAddress,
  sendEvmTransfer,
  EvmTransferError
} from '../../chains/evm/transfer.mjs';

// 旧层历史差异：本地私钥路径 gas 估算放大 20%，MPC 路径放大 25%。迁移期保持数值不变，避免手续费行为回归。
const LOCAL_ESTIMATE_BUFFER_BPS = 12000;
const MPC_ESTIMATE_BUFFER_BPS = 12500;
const EVM_MPC_SIGN_PATH = 'ethereum-1';

function normalizeMpcSignature(sigObj) {
  if (!sigObj || !sigObj.big_r || !sigObj.big_r.affine_point || !sigObj.s || !sigObj.s.scalar) {
    throw new EvmTransferError('EVM_MPC_SIGNATURE_INVALID', 'EVM MPC did not return a valid secp256k1 signature');
  }
  // NEAR MPC 返回的点通常不带 0x 前缀（04||r），这里同时兼容带前缀的写法。
  const point = String(sigObj.big_r.affine_point).replace(/^0x/i, '');
  return {
    r: `0x${point.slice(2, 66)}`,
    s: `0x${String(sigObj.s.scalar).padStart(64, '0')}`,
    yParity: Number(sigObj.recovery_id || 0) & 1
  };
}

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
  const localKey = String(wallet.evmPrivateKey || '').trim();
  let signer;
  let bufferBps = LOCAL_ESTIMATE_BUFFER_BPS;
  let fromAddress;
  if (localKey) {
    signer = createLocalEvmSigner({ ethers, privateKey: localKey });
    fromAddress = signer.address;
  } else if (typeof requestMpcSignature === 'function') {
    fromAddress = String(wallet.mpcEvmAddress || wallet.evmAddress || '').trim();
    if (!isValidEvmAddress(fromAddress)) {
      throw new EvmTransferError('EVM_FROM_INVALID', 'MPC EVM address unavailable');
    }
    bufferBps = MPC_ESTIMATE_BUFFER_BPS;
    signer = createMpcEvmSigner({
      ethers,
      address: fromAddress,
      signDigest: async (digestBytes) => {
        const res = await requestMpcSignature({
          wallet,
          payloadHash32Bytes: digestBytes,
          path: EVM_MPC_SIGN_PATH,
          domainId: 0
        });
        return normalizeMpcSignature(res && res.mpcSignature);
      }
    });
  } else {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'NEAR Master Account or MPC EVM address unavailable');
  }
  if (String(signer.address || '').toLowerCase() !== fromAddress.toLowerCase()) {
    throw new EvmTransferError('EVM_SIGNER_MISMATCH', 'Signer address does not match wallet address', {
      signerAddress: signer.address,
      fromAddress
    });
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
