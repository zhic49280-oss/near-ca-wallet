// 基础设施层 · Vault 信封加密（AES-256-GCM + JSON）
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
// 说明：本模块只负责“加解密一个 JSON 载荷”，不负责密钥托管、生物识别、存储与锁定生命周期。
//
// 类型口径：信封字段名、iv/aad 的 base64 编码、AES-GCM 参数与派生参数逐字保留；
// 类型只做编译期收窄，运行时判定顺序（版本/算法/iv/ct/aad）与迁移前一致。

export const VAULT_ENVELOPE_VERSION = 1;
export const VAULT_ALG = 'AES-256-GCM';
export const VAULT_KEY_BYTES = 32;
export const VAULT_IV_BYTES = 12;

export class VaultCryptoError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'VaultCryptoError';
    this.code = code;
  }
}

/** 信封形状（解密入口只认这几项；createdAt/updatedAt 仅加密时写入）。 */
interface VaultEnvelopeLike {
  v: number;
  alg: string;
  iv: string;
  ct: string;
  aad?: string | null;
}

/** 写入磁盘的完整信封。 */
interface VaultEnvelope extends VaultEnvelopeLike {
  aad: string | null;
  createdAt: number;
  updatedAt: number;
}

/** base64 编解码端口（Node 优先用 Buffer，浏览器用 btoa/atob）。 */
interface Base64Codec {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
}

/** Node 侧 Buffer（无 Node 环境为 undefined；tsconfig 未引入 @types/node）。 */
interface BufferLike {
  from(data: Uint8Array | string, encoding?: string): Uint8Array & { toString(encoding?: string): string };
}
declare const Buffer: BufferLike;

function getWebCrypto(): Crypto {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (!c || !c.subtle) {
    throw new VaultCryptoError('VAULT_CRYPTO_UNAVAILABLE', 'WebCrypto subtle API unavailable');
  }
  return c;
}

const HAS_BUFFER = typeof Buffer !== 'undefined';

const BASE64: Base64Codec = HAS_BUFFER
  ? {
      encode(bytes: Uint8Array): string {
        return Buffer.from(bytes).toString('base64');
      },
      decode(text: string): Uint8Array {
        return new Uint8Array(Buffer.from(String(text), 'base64'));
      }
    }
  : {
      encode(bytes: Uint8Array): string {
        let binary = '';
        for (const b of bytes) binary += String.fromCharCode(b);
        return btoa(binary);
      },
      decode(text: string): Uint8Array {
        const binary = atob(String(text));
        const out = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
        return out;
      }
    };

function utf8(value: unknown): Uint8Array {
  return new TextEncoder().encode(String(value));
}

/**
 * WebCrypto 边界：DOM lib 把 BufferSource 收窄成 Uint8Array<ArrayBuffer>，而运行时视图可能
 * 基于共享 ArrayBuffer。这里只做类型收窄，不复制字节（与 src/infra/crypto/hash.ts 同一口径）。
 */
const asBufferSource = (bytes: Uint8Array): BufferSource => bytes as unknown as BufferSource;

function toAdditionalData(aad: unknown): Uint8Array | null {
  if (aad === undefined || aad === null) return null;
  if (typeof aad === 'string') return utf8(aad);
  if (aad instanceof Uint8Array) return aad;
  throw new VaultCryptoError('VAULT_AAD_INVALID', 'additionalData must be a string or Uint8Array');
}

/** 生成 32 字节随机主密钥材料（仅在需要导入 Keychain/Keystore 时使用）。 */
export function createVaultKeyBytes(): Uint8Array {
  const out = new Uint8Array(VAULT_KEY_BYTES);
  getWebCrypto().getRandomValues(out);
  return out;
}

/** 把原始字节导入为不可导出的 AES-GCM CryptoKey。 */
export async function importVaultKey(
  rawBytes: unknown,
  { extractable = false }: { extractable?: boolean } = {}
): Promise<CryptoKey> {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.length !== VAULT_KEY_BYTES) {
    throw new VaultCryptoError('VAULT_KEY_INVALID', `vault key must be ${VAULT_KEY_BYTES} bytes`);
  }
  return getWebCrypto().subtle.importKey(
    'raw',
    asBufferSource(rawBytes),
    { name: 'AES-GCM' },
    Boolean(extractable),
    ['encrypt', 'decrypt']
  );
}

/** 生成一个不可导出的 AES-256-GCM CryptoKey。 */
export async function generateVaultKey({ extractable = false }: { extractable?: boolean } = {}): Promise<CryptoKey> {
  return getWebCrypto().subtle.generateKey(
    { name: 'AES-GCM', length: VAULT_KEY_BYTES * 8 },
    Boolean(extractable),
    ['encrypt', 'decrypt']
  );
}

/**
 * 加密任意 JSON 可序列化载荷。
 * @returns {{v:number,alg:string,iv:string,ct:string,aad:string|null,createdAt:number,updatedAt:number}}
 */
export async function encryptJson(
  key: CryptoKey,
  value: unknown,
  { aad = null, now = () => Date.now() }: { aad?: unknown; now?: () => number } = {}
): Promise<VaultEnvelope> {
  if (value === undefined) {
    throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'vault payload must be JSON-serializable (undefined is not allowed)');
  }
  let plaintext: Uint8Array;
  try {
    plaintext = utf8(JSON.stringify(value));
  } catch (err) {
    throw new VaultCryptoError(
      'VAULT_PAYLOAD_INVALID',
      `vault payload is not JSON-serializable: ${err && (err as Error).message ? (err as Error).message : err}`
    );
  }
  const iv = new Uint8Array(VAULT_IV_BYTES);
  getWebCrypto().getRandomValues(iv);
  const additionalData = toAdditionalData(aad);
  const params: AesGcmParams = { name: 'AES-GCM', iv };
  if (additionalData) params.additionalData = asBufferSource(additionalData);
  const ciphertext = await getWebCrypto().subtle.encrypt(params, key, asBufferSource(plaintext));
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
export async function decryptJson(
  key: CryptoKey,
  envelope: unknown,
  { aad = null }: { aad?: unknown } = {}
): Promise<unknown> {
  if (!isVaultEnvelope(envelope)) {
    throw new VaultCryptoError('VAULT_ENVELOPE_INVALID', 'vault envelope is malformed');
  }
  const iv = BASE64.decode(envelope.iv);
  const ciphertext = BASE64.decode(envelope.ct);
  const additionalData = aad === null || aad === undefined
    ? (envelope.aad ? BASE64.decode(envelope.aad) : null)
    : toAdditionalData(aad);
  const params: AesGcmParams = { name: 'AES-GCM', iv: asBufferSource(iv) };
  if (additionalData) params.additionalData = asBufferSource(additionalData);

  let plaintext: ArrayBuffer;
  try {
    plaintext = await getWebCrypto().subtle.decrypt(params, key, asBufferSource(ciphertext));
  } catch (_) {
    throw new VaultCryptoError('VAULT_DECRYPT_FAILED', 'vault decryption failed (wrong key, tampered data, or mismatched AAD)');
  }

  let text: string;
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
export function isVaultEnvelope(value: unknown): value is VaultEnvelopeLike {
  return Boolean(
    value &&
    typeof value === 'object' &&
    (value as VaultEnvelopeLike).v === VAULT_ENVELOPE_VERSION &&
    (value as VaultEnvelopeLike).alg === VAULT_ALG &&
    typeof (value as VaultEnvelopeLike).iv === 'string' &&
    (value as VaultEnvelopeLike).iv.length > 0 &&
    typeof (value as VaultEnvelopeLike).ct === 'string' &&
    (value as VaultEnvelopeLike).ct.length > 0 &&
    ((value as VaultEnvelopeLike).aad === null ||
      (value as VaultEnvelopeLike).aad === undefined ||
      typeof (value as VaultEnvelopeLike).aad === 'string')
  );
}
