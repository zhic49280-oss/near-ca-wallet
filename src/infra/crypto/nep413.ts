// Infra 层 · NEP-413 意图消息签名（NEAR Intents 用）。
// 依赖规则：只依赖 ./bytes.ts / ./hash.ts / ./encoding.ts / ./ed25519.ts；不触网。
// 私钥（seed hex）只作为入参出现，不回传、不落盘、不写日志。
//
// 类型口径：载荷顺序（message, nonce, recipient, callback）与哈希前缀逐字不变；nonce 仍是 32 字节硬约束。

import { concatUint8Arrays, encodeBorshString, encodeU32LE, getRandomBytes, base64ToBytes, bytesToBase64, toUint8Array, bytesToHex } from './bytes.ts';
import { sha256BytesAsync } from './hash.ts';
import { base58Encode } from './encoding.ts';
import { ed25519SignAsync, ed25519PublicKeyFromSeedAsync } from './ed25519.ts';

/** NEP-413 签名入参（nearPrivateSeedHex 支持 hex / ed25519:base58 / 32 字节）。 */
interface Nep413IntentParams {
  message: string;
  recipient?: string;
  nonceBytes?: Uint8Array | ArrayBuffer | ArrayBufferView | number[] | string | null;
  callbackUrl?: string | null;
  nearPrivateSeedHex?: string | Uint8Array;
  nearPublicKey?: string;
}

/** NEP-413 签名结果（形状与迁移前逐字一致）。 */
interface Nep413Signed {
  signature: string;
  publicKey: string | undefined;
  nonceBase64: string;
  message: string;
  recipient: string;
  payloadHashHex: string;
}

const NEP413_TAG_PREFIX = encodeU32LE(2 ** 31 + 413); // [0x9d, 0x01, 0x00, 0x80]

export async function signNep413IntentMessageAsync({
  message,
  recipient = 'intents.near',
  nonceBytes,
  callbackUrl = null,
  nearPrivateSeedHex,
  nearPublicKey
}: Nep413IntentParams): Promise<Nep413Signed> {
  if (typeof message !== 'string') {
    throw new Error('NEP-413 message must be a string');
  }
  let nonce: Uint8Array;
  if (nonceBytes === undefined || nonceBytes === null) {
    nonce = getRandomBytes(32);
  } else if (typeof nonceBytes === 'string') {
    nonce = base64ToBytes(nonceBytes);
  } else {
    nonce = toUint8Array(nonceBytes);
  }
  if (nonce.length !== 32) {
    throw new Error(`NEP-413 nonce must be exactly 32 bytes, got ${nonce.length}`);
  }

  const callbackPart = callbackUrl
    ? concatUint8Arrays([new Uint8Array([1]), encodeBorshString(callbackUrl)])
    : new Uint8Array([0]);

  const payload = concatUint8Arrays([encodeBorshString(message), nonce, encodeBorshString(recipient), callbackPart]);

  const toHash = concatUint8Arrays([NEP413_TAG_PREFIX, payload]);
  const digest = await sha256BytesAsync(toHash);
  const sigBytes = await ed25519SignAsync(digest, nearPrivateSeedHex);

  let resolvedPublicKey = nearPublicKey;
  if (!resolvedPublicKey) {
    const pubBytes = await ed25519PublicKeyFromSeedAsync(nearPrivateSeedHex);
    resolvedPublicKey = `ed25519:${base58Encode(pubBytes)}`;
  }

  return {
    signature: `ed25519:${base58Encode(sigBytes)}`,
    publicKey: resolvedPublicKey,
    nonceBase64: bytesToBase64(nonce),
    message,
    recipient,
    payloadHashHex: bytesToHex(digest)
  };
}
