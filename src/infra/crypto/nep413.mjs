// Infra 层 · NEP-413 意图消息签名（NEAR Intents 用）。
// 依赖规则：只依赖 ./bytes.mjs / ./hash.mjs / ./encoding.mjs / ./ed25519.mjs；不触网。
// 私钥（seed hex）只作为入参出现，不回传、不落盘、不写日志。

import { concatUint8Arrays, encodeBorshString, encodeU32LE, getRandomBytes, base64ToBytes, bytesToBase64, toUint8Array, bytesToHex } from './bytes.mjs';
import { sha256BytesAsync } from './hash.mjs';
import { base58Encode } from './encoding.mjs';
import { ed25519SignAsync, ed25519PublicKeyFromSeedAsync } from './ed25519.mjs';

const NEP413_TAG_PREFIX = encodeU32LE(2 ** 31 + 413); // [0x9d, 0x01, 0x00, 0x80]

export async function signNep413IntentMessageAsync({
  message,
  recipient = 'intents.near',
  nonceBytes,
  callbackUrl = null,
  nearPrivateSeedHex,
  nearPublicKey
}) {
  if (typeof message !== 'string') {
    throw new Error('NEP-413 message must be a string');
  }
  let nonce;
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
