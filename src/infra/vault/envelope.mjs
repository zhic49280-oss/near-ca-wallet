// 基础设施层 · Vault 信封加密（AES-256-GCM + JSON）
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
// 说明：本模块只负责“加解密一个 JSON 载荷”，不负责密钥托管、生物识别、存储与锁定生命周期。

export const VAULT_ENVELOPE_VERSION = 1;
export const VAULT_ALG = 'AES-256-GCM';
export const VAULT_KEY_BYTES = 32;
export const VAULT_IV_BYTES = 12;

export class VaultCryptoError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'VaultCryptoError';
    this.code = code;
  }
}

function getWebCrypto() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (!c || !c.subtle) {
    throw new VaultCryptoError('VAULT_CRYPTO_UNAVAILABLE', 'WebCrypto subtle API unavailable');
  }
  return c;
}

const BASE64 = typeof Buffer !== 'undefined'
  ? {
      encode(bytes) {
        return Buffer.from(bytes).toString('base64');
      },
      decode(text) {
        return new Uint8Array(Buffer.from(String(text), 'base64'));
      }
    }
  : {
      encode(bytes) {
        let binary = '';
        for (const b of bytes) binary += String.fromCharCode(b);
        return btoa(binary);
      },
      decode(text) {
        const binary = atob(String(text));
        const out = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
        return out;
      }
    };

function utf8(value) {
  return new TextEncoder().encode(String(value));
}

function toAdditionalData(aad) {
  if (aad === undefined || aad === null) return null;
  if (typeof aad === 'string') return utf8(aad);
  if (aad instanceof Uint8Array) return aad;
  throw new VaultCryptoError('VAULT_AAD_INVALID', 'additionalData must be a string or Uint8Array');
}

/** 生成 32 字节随机主密钥材料（仅在需要导入 Keychain/Keystore 时使用）。 */
export function createVaultKeyBytes() {
  const out = new Uint8Array(VAULT_KEY_BYTES);
  getWebCrypto().getRandomValues(out);
  return out;
}

/** 把原始字节导入为不可导出的 AES-GCM CryptoKey。 */
export async function importVaultKey(rawBytes, { extractable = false } = {}) {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.length !== VAULT_KEY_BYTES) {
    throw new VaultCryptoError('VAULT_KEY_INVALID', `vault key must be ${VAULT_KEY_BYTES} bytes`);
  }
  return getWebCrypto().subtle.importKey(
    'raw',
    rawBytes,
    { name: 'AES-GCM' },
    Boolean(extractable),
    ['encrypt', 'decrypt']
  );
}

/** 生成一个不可导出的 AES-256-GCM CryptoKey。 */
export async function generateVaultKey({ extractable = false } = {}) {
  return getWebCrypto().subtle.generateKey(
    { name: 'AES-GCM', length: VAULT_KEY_BYTES * 8 },
    Boolean(extractable),
    ['encrypt', 'decrypt']
  );
}

/**
 * 加密任意 JSON 可序列化载荷。
 * @returns {Promise<{v:number,alg:string,iv:string,ct:string,aad:string|null,createdAt:number,updatedAt:number}>}
 */
export async function encryptJson(key, value, { aad = null, now = () => Date.now() } = {}) {
  if (value === undefined) {
    throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'vault payload must be JSON-serializable (undefined is not allowed)');
  }
  let plaintext;
  try {
    plaintext = utf8(JSON.stringify(value));
  } catch (err) {
    throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', `vault payload is not JSON-serializable: ${err && err.message ? err.message : err}`);
  }
  const iv = new Uint8Array(VAULT_IV_BYTES);
  getWebCrypto().getRandomValues(iv);
  const additionalData = toAdditionalData(aad);
  const params = { name: 'AES-GCM', iv };
  if (additionalData) params.additionalData = additionalData;
  const ciphertext = await getWebCrypto().subtle.encrypt(params, key, plaintext);
  const ts = Number(now()) || Date.now();
  return {
    v: VAULT_ENVELOPE_VERSION,
    alg: VAULT_ALG,
    iv: BASE64.encode(iv),
    ct: BASE64.encode(new Uint8Array(ciphertext)),
    aad: additionalData ? BASE64.encode(additionalData) : null,
    createdAt: ts,
    updatedAt: ts
  };
}

/** 解密信封；密钥错误、篡改、AAD 不匹配都会抛出 VAULT_DECRYPT_FAILED。 */
export async function decryptJson(key, envelope, { aad = null } = {}) {
  if (!isVaultEnvelope(envelope)) {
    throw new VaultCryptoError('VAULT_ENVELOPE_INVALID', 'vault envelope is malformed');
  }
  const iv = BASE64.decode(envelope.iv);
  const ciphertext = BASE64.decode(envelope.ct);
  const additionalData = aad === null || aad === undefined
    ? (envelope.aad ? BASE64.decode(envelope.aad) : null)
    : toAdditionalData(aad);
  const params = { name: 'AES-GCM', iv };
  if (additionalData) params.additionalData = additionalData;

  let plaintext;
  try {
    plaintext = await getWebCrypto().subtle.decrypt(params, key, ciphertext);
  } catch (_) {
    throw new VaultCryptoError('VAULT_DECRYPT_FAILED', 'vault decryption failed (wrong key, tampered data, or mismatched AAD)');
  }

  let text;
  try {
    text = new TextDecoder().decode(plaintext);
  } catch (_) {
    throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'vault plaintext is not valid UTF-8');
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'vault plaintext is not valid JSON');
  }
}

/** 判断一个对象是否像 Vault 信封（用于迁移/损坏检测，不验证密钥）。 */
export function isVaultEnvelope(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    value.v === VAULT_ENVELOPE_VERSION &&
    value.alg === VAULT_ALG &&
    typeof value.iv === 'string' &&
    value.iv.length > 0 &&
    typeof value.ct === 'string' &&
    value.ct.length > 0 &&
    (value.aad === null || value.aad === undefined || typeof value.aad === 'string')
  );
}
