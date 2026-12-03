// Chains 层 · WalletConnect NEAR 签名适配（near_signMessage，NEP-413）。
// 边界（安全红线）：seed 只在本模块内交给 Infra 的 NEP-413 签名原语，返回值只含
// { signature, publicKey, accountId, nonceBase64 }，绝不回传 seed / 私钥。
// 交易类 NEAR 请求（near_signAndSendTransaction*）由旧分片转交 NEAR Chains 的
// signAndBroadcastNearActions（action 编码 + 签名 + 广播同属链层），不在本文件重复。
import { crypto as infraCrypto } from '../../infra/crypto/index.mjs';

/** 带稳定 `code` 的错误（WC 请求失败时 DApp 侧按 code 分支）。 */
interface NearWcError extends Error {
  code: string;
}

function nearError(code: string, message?: string): NearWcError {
  const err = new Error(message || code) as NearWcError;
  err.code = code;
  return err;
}

/** NEP-413 签名结果（DApp 侧消费；不含任何密钥材料）。 */
export interface WcNearSignedMessage {
  signature: string;
  publicKey: string;
  accountId: string;
  nonceBase64?: string;
  [field: string]: unknown;
}

/** Infra NEP-413 签名原语入参（该模块为未类型化 JS，这里给出本层实际使用的形状）。 */
export interface Nep413IntentParams {
  message: string;
  recipient: string;
  nonceBytes?: string | Uint8Array | number[] | null;
  callbackUrl?: string | null;
  nearPrivateSeedHex: string;
  nearPublicKey: string;
}

/** `signWcNearMessage` 入参（wallet 只读取 NEAR 私钥种子字段）。 */
export interface WcNearSignMessageParams {
  wallet?: unknown;
  message?: unknown;
  recipient?: unknown;
  nonce?: string | Uint8Array | number[] | null;
  callbackUrl?: unknown;
  signerCredentials?: { publicKeyStr?: unknown; accountId?: unknown };
}

/**
 * NEP-413 意图消息签名。
 * nonce 缺省时由签名原语生成 32 字节随机数；传入字符串按 base64 解析（DApp 语义）。
 */
export async function signWcNearMessage({
  wallet,
  message,
  recipient = '',
  nonce = null,
  callbackUrl = '',
  signerCredentials = {}
}: WcNearSignMessageParams = {}): Promise<WcNearSignedMessage> {
  if (!wallet) throw nearError('NEAR_WALLET_REQUIRED', 'Wallet is required');
  const seedHex = String((wallet as { nearPrivateSeedHex?: unknown; nearPrivateKeyHex?: unknown }).nearPrivateSeedHex || (wallet as { nearPrivateSeedHex?: unknown; nearPrivateKeyHex?: unknown }).nearPrivateKeyHex || '').trim();
  if (!seedHex) throw nearError('NEAR_PRIVATE_KEY_REQUIRED', 'NEAR signing key unavailable');
  const publicKeyStr = String(signerCredentials.publicKeyStr || '').trim();
  const nonceBytes = typeof nonce === 'string'
    ? infraCrypto.base64ToBytes(nonce)
    : (nonce instanceof Uint8Array ? nonce : (Array.isArray(nonce) ? Uint8Array.from(nonce) : undefined));

  const sigRes = await (infraCrypto.signNep413IntentMessageAsync as unknown as (params: Nep413IntentParams) => Promise<Record<string, unknown>>)({
    message: String(message === undefined || message === null ? '' : message),
    recipient: String(recipient || ''),
    nonceBytes,
    callbackUrl: callbackUrl ? String(callbackUrl) : '',
    nearPrivateSeedHex: seedHex,
    nearPublicKey: publicKeyStr
  });

  // DApp 侧期望 base64 签名；签名原语返回 `ed25519:<base58>`。
  let signature = String(sigRes.signature || '');
  if (signature.startsWith('ed25519:')) {
    try {
      signature = infraCrypto.bytesToBase64(infraCrypto.base58Decode(signature.slice(8)));
    } catch (_) {}
  }
  return {
    ...sigRes,
    accountId: String(signerCredentials.accountId || ''),
    publicKey: (sigRes.publicKey as string | undefined) || publicKeyStr || '',
    signature
  };
}
