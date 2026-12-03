// Chains 层 · WalletConnect EVM 签名适配（personal_sign / eth_sign / eth_signTypedData*）。
// 边界（安全红线）：私钥只在本地签名分支内被读取并交给 ethers.Wallet，函数返回值只含
// { signature, address, mode }；MPC 分支只把 32 字节摘要 + path + domainId 交给注入回调，
// 且必须能复原出钱包地址才返回签名（复原失败 = 报错，绝不回退成假签名）。
// 依赖规则：不 import UI / Domain / 旧分片；ethers 与 MPC 回调全部由调用方注入。
import { EvmTransferError, hexToBytes, isValidEvmAddress } from './transfer.ts';
import {
  EVM_MPC_SIGN_PATH,
  normalizeMpcSignature,
  type EvmMpcSignCallback,
  type EvmSignerWallet
} from './signer.ts';
import {
  signEvmTypedData,
  type EvmEip712Domain,
  type EvmEip712Types,
  type EvmEip712Value,
  type EvmTypedDataEthersLib
} from './typed-data.ts';

/** WalletConnect 签名结果（只含签名与地址，不含私钥）。 */
export interface EvmWcSignatureResult {
  signature: string;
  address: string;
  mode: 'local' | 'mpc';
}

/** 注入的 ethers 表面：只声明 WalletConnect 签名真正调用的成员。 */
export interface EvmWcSignerEthersLib {
  Wallet?: new (privateKey: string) => {
    address: string;
    signMessage(message: string | Uint8Array): Promise<string>;
  };
  Signature?: Function & {
    from(signature: { r: string; s: string; yParity: number }): { serialized: string };
  };
  getBytes?: (hex: string) => Uint8Array;
  hashMessage?: (message: string | Uint8Array) => string;
  recoverAddress?: (digest: string, signature: unknown) => string;
}

function normalizeMessageBytes(ethers: EvmWcSignerEthersLib, message: unknown): string | Uint8Array {
  if (message instanceof Uint8Array) return message;
  const raw = String(message === undefined || message === null ? '' : message);
  if (raw.startsWith('0x')) {
    try {
      if (typeof ethers.getBytes !== 'function') {
        throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'EVM signer library ethers unavailable');
      }
      return ethers.getBytes(raw);
    } catch (err) {
      if (err instanceof EvmTransferError) throw err;
      throw new EvmTransferError('EVM_MESSAGE_HEX_INVALID', 'WalletConnect message hex is invalid');
    }
  }
  if (!raw) throw new EvmTransferError('EVM_MESSAGE_REQUIRED', 'WalletConnect signing request has no message payload');
  return raw;
}

function resolveLocalPrivateKey(wallet: EvmSignerWallet | null | undefined): string {
  const raw = String((wallet && wallet.evmPrivateKey) || '').trim();
  if (!raw) return '';
  return /^0x[0-9a-fA-F]{64}$/.test(raw) || /^[0-9a-fA-F]{64}$/.test(raw) ? raw : '';
}

/**
 * EIP-191 personal_sign / eth_sign（eth_sign 传入的是 32 字节摘要，同样按 personal_sign 语义签）。
 */
export async function signWcPersonalMessage({
  ethers,
  wallet,
  message,
  path = EVM_MPC_SIGN_PATH,
  requestMpcSignature = null
}: {
  ethers?: EvmWcSignerEthersLib | null;
  wallet?: EvmSignerWallet | null;
  message?: unknown;
  path?: string;
  requestMpcSignature?: EvmMpcSignCallback | null;
} = {}): Promise<EvmWcSignatureResult> {
  if (!wallet) throw new EvmTransferError('EVM_WALLET_REQUIRED', 'Wallet is required');
  if (!ethers || typeof ethers.Wallet !== 'function' || typeof ethers.hashMessage !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'EVM signer library ethers unavailable');
  }
  const messageBytes = normalizeMessageBytes(ethers, message);
  const localKey = resolveLocalPrivateKey(wallet);
  if (localKey) {
    const signer = new ethers.Wallet(localKey.startsWith('0x') ? localKey : `0x${localKey}`);
    const signature = await signer.signMessage(messageBytes);
    return { signature, address: signer.address, mode: 'local' };
  }

  const fromAddress = String((wallet && (wallet.mpcEvmAddress || wallet.evmAddress)) || '').trim();
  if (!isValidEvmAddress(fromAddress)) {
    throw new EvmTransferError('EVM_FROM_INVALID', 'MPC EVM address unavailable');
  }
  if (typeof requestMpcSignature !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'NEAR MPC signature callback is required');
  }
  const digestHex = ethers.hashMessage(messageBytes);
  const mpcRes = await requestMpcSignature({
    payloadHash32Bytes: hexToBytes(String(digestHex).replace(/^0x/i, '')),
    path,
    domainId: 0
  });
  const base = normalizeMpcSignature(mpcRes && mpcRes.mpcSignature);
  if (!ethers.Signature || typeof ethers.recoverAddress !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'EVM signer library ethers unavailable');
  }
  for (const yParity of [base.yParity, base.yParity ^ 1]) {
    const sig = ethers.Signature.from({ r: base.r, s: base.s, yParity });
    const recovered = String(ethers.recoverAddress(digestHex, sig));
    if (recovered.toLowerCase() === fromAddress.toLowerCase()) {
      return { signature: sig.serialized, address: fromAddress, mode: 'mpc' };
    }
  }
  throw new EvmTransferError('EVM_SIGNER_MISMATCH', 'MPC signature recovered address mismatch', { fromAddress });
}

/**
 * EIP-712 typed data（eth_signTypedData / _v3 / _v4）。实现复用 Chains 的 typed-data.ts：
 * 本地私钥或 MPC，MPC 必须通过 verifyTypedData 复原地址。
 */
export async function signWcTypedData({
  ethers,
  wallet,
  domain = {},
  types = {},
  value = {},
  path = EVM_MPC_SIGN_PATH,
  requestMpcSignature = null
}: {
  ethers?: EvmWcSignerEthersLib | null;
  wallet?: EvmSignerWallet | null;
  domain?: EvmEip712Domain;
  types?: EvmEip712Types;
  value?: EvmEip712Value;
  path?: string;
  requestMpcSignature?: EvmMpcSignCallback | null;
} = {}): Promise<EvmWcSignatureResult> {
  // 真实运行时是同一份 ethers 库；两个接口只是按各自调用面裁剪的静态视图。
  const lib = ethers as unknown as EvmTypedDataEthersLib | null | undefined;
  const signed = await signEvmTypedData({ ethers: lib, wallet, domain, types, value, path, requestMpcSignature });
  return { signature: signed.signature, address: signed.signerAddress, mode: signed.mode };
}
