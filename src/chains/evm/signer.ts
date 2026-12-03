// Chains 层 · EVM 签名器解析：本地私钥 vs NEAR MPC。
// 依赖规则：ethers / MPC 回调由调用方注入；私钥只在本模块内读取并交给 createLocalEvmSigner，
// 任何返回值 / 回调参数都不携带私钥，MPC 请求只包含 32 字节摘要、path 与 domainId。
import {
  EvmTransferError,
  createLocalEvmSigner,
  createMpcEvmSigner,
  isValidEvmAddress,
  type EthersLib,
  type EvmTxSignerLike
} from './transfer.ts';

// 旧层历史差异：本地私钥路径 gas 估算放大 20%，MPC 路径放大 25%。迁移期保持数值不变，避免手续费行为回归。
export const EVM_LOCAL_ESTIMATE_BUFFER_BPS = 12000;
export const EVM_MPC_ESTIMATE_BUFFER_BPS = 12500;
export const EVM_MPC_SIGN_PATH = 'ethereum-1';

/** 注入的钱包对象：本模块只读取以下字段，私钥不随返回值外泄。 */
export interface EvmSignerWallet {
  evmPrivateKey?: string | null;
  mpcEvmAddress?: string | null;
  evmAddress?: string | null;
}

/** NEAR MPC 回调的请求体（只含摘要 / path / domainId）。 */
export interface EvmMpcSignRequest {
  payloadHash32Bytes: Uint8Array;
  path: string;
  domainId: number;
}

/** NEAR MPC 回调的返回体（真实实现来自 NEAR 签名器）。 */
export interface EvmMpcSignResponse {
  mpcSignature?: unknown;
  [field: string]: unknown;
}

export type EvmMpcSignCallback = (request: EvmMpcSignRequest) => Promise<EvmMpcSignResponse | null | undefined>;

/** NEAR MPC 返回的 big_r/s/recovery_id 形状。 */
export interface EvmMpcRawSignature {
  big_r?: { affine_point?: unknown } | null;
  s?: { scalar?: unknown } | null;
  recovery_id?: unknown;
}

/** 归一后的 secp256k1 签名（r/s 带 0x，yParity 0/1）。 */
export interface EvmNormalizedMpcSignature {
  r: string;
  s: string;
  yParity: number;
}

/** 在 Chains 边界解析出的不透明签名能力（私钥被闭包在 Chains 内部）。 */
export interface EvmSignerCapability {
  mode: 'local' | 'mpc';
  signer: EvmTxSignerLike;
  fromAddress: string;
  bufferBps: number;
}

/** NEAR MPC 返回的 big_r/s/recovery_id → ethers 可用的 { r, s, yParity }。 */
export function normalizeMpcSignature(sigObj: unknown): EvmNormalizedMpcSignature {
  const sig = (sigObj || null) as EvmMpcRawSignature | null;
  if (!sig || !sig.big_r || !sig.big_r.affine_point || !sig.s || !sig.s.scalar) {
    throw new EvmTransferError('EVM_MPC_SIGNATURE_INVALID', 'EVM MPC did not return a valid secp256k1 signature');
  }
  // NEAR MPC 返回的点通常不带 0x 前缀（04||r），这里同时兼容带前缀的写法。
  const point = String(sig.big_r.affine_point).replace(/^0x/i, '');
  return {
    r: `0x${point.slice(2, 66)}`,
    s: `0x${String(sig.s.scalar).padStart(64, '0')}`,
    yParity: Number(sig.recovery_id || 0) & 1
  };
}

/**
 * 在 Chains 边界把钱包解析为「不透明签名能力」（opaque signer capability）：
 * 返回 { mode, signer, fromAddress, bufferBps }，其中 signer 只有 address 与
 * signTransaction(txRequest)，私钥被闭包在 Chains 内部，不随返回值外泄。
 * 旧层（070-evm / DApp / WalletConnect 桥接）在一次发送开始时调用本函数，
 * 然后只把 signer / fromAddress / mode / bufferBps 交给 Domain；Domain 永远看不到 wallet。
 * - mode='local'：强制本地私钥（旧 sendEvmSignedTransaction 语义）；
 * - mode='mpc'：强制 NEAR MPC（旧 sendEvmMpcSignedTransaction 语义）；
 * - mode='auto'：有本地私钥用本地，否则走 MPC（旧调用点的三元分支语义）。
 * MPC 回调由调用方（旧层）绑定钱包，Domain / Chains 只传 { payloadHash32Bytes, path, domainId }。
 */
export function createEvmSignerCapability({
  wallet,
  ethers,
  requestMpcSignature,
  mode = 'auto',
  mpcPath = EVM_MPC_SIGN_PATH
}: {
  wallet?: EvmSignerWallet | null;
  ethers?: EthersLib | null;
  requestMpcSignature?: EvmMpcSignCallback | null;
  mode?: 'auto' | 'local' | 'mpc' | string;
  mpcPath?: string;
} = {}): EvmSignerCapability {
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
      fromAddress: String(signer.address || ''),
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
    signDigest: async (digestBytes: Uint8Array) => {
      // 只传 NEAR 签名所需的最小字段：钱包由旧层注入绑定，绝不经过本层。
      const res = await requestMpcSignature({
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
