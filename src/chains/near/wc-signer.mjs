// Chains 层 · WalletConnect NEAR 签名适配（near_signMessage，NEP-413）。
// 边界（安全红线）：seed 只在本模块内交给 Infra 的 NEP-413 签名原语，返回值只含
// { signature, publicKey, accountId, nonceBase64 }，绝不回传 seed / 私钥。
// 交易类 NEAR 请求（near_signAndSendTransaction*）由旧分片转交 NEAR Chains 的
// signAndBroadcastNearActions（action 编码 + 签名 + 广播同属链层），不在本文件重复。
import { crypto as infraCrypto } from '../../infra/crypto/index.mjs';

function nearError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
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
} = {}) {
  if (!wallet) throw nearError('NEAR_WALLET_REQUIRED', 'Wallet is required');
  const seedHex = String(wallet.nearPrivateSeedHex || wallet.nearPrivateKeyHex || '').trim();
  if (!seedHex) throw nearError('NEAR_PRIVATE_KEY_REQUIRED', 'NEAR signing key unavailable');
  const publicKeyStr = String(signerCredentials.publicKeyStr || '').trim();
  const nonceBytes = typeof nonce === 'string'
    ? infraCrypto.base64ToBytes(nonce)
    : (nonce instanceof Uint8Array ? nonce : (Array.isArray(nonce) ? Uint8Array.from(nonce) : undefined));

  const sigRes = await infraCrypto.signNep413IntentMessageAsync({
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
    publicKey: sigRes.publicKey || publicKeyStr || '',
    signature
  };
}
