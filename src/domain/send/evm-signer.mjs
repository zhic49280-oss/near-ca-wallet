// Domain 层 · EVM 签名方式选择：本地私钥 vs NEAR MPC。
// 依赖方向：Domain -> Chains；ethers / MPC 回调由调用方注入，Domain 不保存私钥状态。
import {
  EvmTransferError,
  createLocalEvmSigner,
  createMpcEvmSigner,
  isValidEvmAddress
} from '../../chains/evm/transfer.mjs';

// 旧层历史差异：本地私钥路径 gas 估算放大 20%，MPC 路径放大 25%。迁移期保持数值不变，避免手续费行为回归。
export const EVM_LOCAL_ESTIMATE_BUFFER_BPS = 12000;
export const EVM_MPC_ESTIMATE_BUFFER_BPS = 12500;
export const EVM_MPC_SIGN_PATH = 'ethereum-1';

/** NEAR MPC 返回的 big_r/s/recovery_id → ethers 可用的 { r, s, yParity }。 */
export function normalizeMpcSignature(sigObj) {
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
 * 解析本次交易使用的签名器。
 * - mode='local'：强制本地私钥（旧 sendEvmSignedTransaction 语义）；
 * - mode='mpc'：强制 NEAR MPC（旧 sendEvmMpcSignedTransaction 语义）；
 * - mode='auto'：有本地私钥用本地，否则走 MPC（旧调用点的三元分支语义）。
 * 私钥只在 Chains 签名器内部使用，返回值里不含私钥。
 */
export function resolveEvmSignerForWallet({
  wallet,
  ethers,
  requestMpcSignature,
  mode = 'auto',
  mpcPath = EVM_MPC_SIGN_PATH
} = {}) {
  if (!wallet) throw new EvmTransferError('EVM_WALLET_REQUIRED', 'Wallet is required');
  const localKey = String(wallet.evmPrivateKey || '').trim();
  const resolvedMode = mode === 'auto' ? (localKey ? 'local' : 'mpc') : mode;
  if (resolvedMode !== 'local' && resolvedMode !== 'mpc') {
    throw new EvmTransferError('EVM_SIGN_MODE_INVALID', `Unsupported EVM sign mode: ${mode}`);
  }
  if (resolvedMode === 'local') {
    if (!localKey) throw new EvmTransferError('EVM_PRIVATE_KEY_REQUIRED', 'EVM private key is required');
    const signer = createLocalEvmSigner({ ethers, privateKey: localKey });
    return {
      mode: 'local',
      signer,
      fromAddress: signer.address,
      bufferBps: EVM_LOCAL_ESTIMATE_BUFFER_BPS
    };
  }
  if (typeof requestMpcSignature !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'NEAR Master Account or MPC EVM address unavailable');
  }
  const fromAddress = String(wallet.mpcEvmAddress || wallet.evmAddress || '').trim();
  if (!isValidEvmAddress(fromAddress)) {
    throw new EvmTransferError('EVM_FROM_INVALID', 'MPC EVM address unavailable');
  }
  const signer = createMpcEvmSigner({
    ethers,
    address: fromAddress,
    signDigest: async (digestBytes) => {
      const res = await requestMpcSignature({
        wallet,
        payloadHash32Bytes: digestBytes,
        path: mpcPath,
        domainId: 0
      });
      return normalizeMpcSignature(res && res.mpcSignature);
    }
  });
  if (String(signer.address || '').toLowerCase() !== fromAddress.toLowerCase()) {
    throw new EvmTransferError('EVM_SIGNER_MISMATCH', 'Signer address does not match wallet address', {
      signerAddress: signer.address,
      fromAddress
    });
  }
  return {
    mode: 'mpc',
    signer,
    fromAddress,
    bufferBps: EVM_MPC_ESTIMATE_BUFFER_BPS
  };
}
