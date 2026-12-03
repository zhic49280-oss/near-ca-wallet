// Chains 层 · NEAR Chain Signatures（v1.signer）链适配器。
//
// 归属：这里放**有链语义**的部分——网络枚举、signer 合约名、domain_id 含义、NEAR 账户 ID 合法性、
// 以及给上层（Domain/UI）用的地址聚合视图。派生公式本身只有一份，在
// `src/infra/crypto/near-mpc.mjs`（纯密钥材料，无 RPC）；本模块只做策略与校验，绝不重写公式。
//
// 依赖规则：只依赖 Infra（src/infra/crypto/），不依赖 UI / Domain / 旧全局，不触网。

import {
  crypto,
  NEAR_MPC_MAINNET_ROOT_KEY,
  NEAR_MPC_TESTNET_ROOT_KEY,
  NEAR_MPC_MAINNET_ED25519_ROOT_KEY
} from '../../infra/crypto/index.mjs';

export { NEAR_MPC_MAINNET_ROOT_KEY, NEAR_MPC_TESTNET_ROOT_KEY, NEAR_MPC_MAINNET_ED25519_ROOT_KEY };

/** v1.signer 在 NEAR 上的合约名（网络策略，不是派生参数）。 */
export const NEAR_MPC_SIGNER_CONTRACTS = Object.freeze({
  mainnet: 'v1.signer',
  testnet: 'v1.signer-prod.testnet'
});

/** domain_id 语义：0 = secp256k1 域（EVM/BTC），1 = Ed25519 域（Solana）。 */
export const NEAR_MPC_DOMAINS = Object.freeze({ secp256k1: 0, ed25519: 1 });

/** Solana 派生路径与域（Domain 层可复用的唯一来源，避免各处硬编码 'solana-1' / 1）。 */
export const NEAR_MPC_SOLANA_PATH = 'solana-1';
export const NEAR_MPC_SOLANA_DOMAIN = NEAR_MPC_DOMAINS.ed25519;
export const NEAR_MPC_EVM_PATH = 'ethereum-1';

export class NearMpcError extends Error {
  declare code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'NearMpcError';
    this.code = code;
  }
}

/** 网络归一化：只接受 mainnet / testnet，其它值显式报错（不静默回退到主网）。 */
export function normalizeNearMpcNetwork(network: unknown): string {
  const raw = String(network || 'mainnet').trim().toLowerCase();
  if (raw === 'mainnet' || raw === 'testnet') return raw;
  throw new NearMpcError('NEAR_MPC_NETWORK_INVALID', `Unsupported NEAR network for MPC: ${network}`);
}

/** NEAR 账户 ID 合法性（命名账户 / 64 位隐式账户），MPC 派生前置校验。 */
export function normalizeNearMpcAccountId(accountId: unknown): string {
  const id = String(accountId || '').trim().toLowerCase();
  if (!id) {
    throw new NearMpcError('NEAR_MPC_ACCOUNT_REQUIRED', 'nearAccountId is required for MPC address derivation');
  }
  const isImplicit = /^[a-f0-9]{64}$/.test(id);
  const isNamed = /^(([a-z\d]+[-_])*[a-z\d]+\.)+([a-z\d]+[-_])*[a-z\d]+$/.test(id);
  if (!isImplicit && !isNamed) {
    throw new NearMpcError('NEAR_MPC_ACCOUNT_INVALID', `Invalid NEAR account id: ${accountId}`);
  }
  return id;
}

/** 网络 → v1.signer 合约名。 */
export function resolveNearMpcSignerContract(network: unknown = 'mainnet'): string {
  return NEAR_MPC_SIGNER_CONTRACTS[normalizeNearMpcNetwork(network) as keyof typeof NEAR_MPC_SIGNER_CONTRACTS];
}

/**
 * 派生 NEAR 主账户控制的外部链地址（EVM + Solana）。
 * 返回结构与旧 `deriveNearMpcAllAddresses` 完全一致，便于上层平滑替换。
 */
/** `deriveNearMpcAddresses` 入参（路径可覆盖，网络只允许 mainnet / testnet）。 */
export interface NearMpcAllAddressOptions {
  network?: unknown;
  evmPath?: string;
  solPath?: string;
  includeLegacy?: boolean;
}

export function deriveNearMpcAddresses(accountId: unknown, { network = 'mainnet', evmPath, solPath, includeLegacy = false }: NearMpcAllAddressOptions = {}): Record<string, unknown> {
  const net = normalizeNearMpcNetwork(network);
  const id = normalizeNearMpcAccountId(accountId);
  return crypto.deriveNearMpcAllAddresses(id, {
    network: net,
    signerContract: resolveNearMpcSignerContract(net),
    evmPath: evmPath || NEAR_MPC_EVM_PATH,
    solPath: solPath || NEAR_MPC_SOLANA_PATH,
    includeLegacy
  });
}

/** 派生单个链的 MPC 地址（EVM / Solana / 历史 Pearl、BTC）。 */
/** `deriveNearMpcChainAddress` 入参（path 省略时按链取默认路径）。 */
export interface NearMpcChainAddressOptions {
  network?: unknown;
  path?: string;
}

export function deriveNearMpcChainAddress(chain: unknown, accountId: unknown, { network = 'mainnet', path }: NearMpcChainAddressOptions = {}): Record<string, unknown> {
  const net = normalizeNearMpcNetwork(network);
  const id = normalizeNearMpcAccountId(accountId);
  const options = { network: net, signerContract: resolveNearMpcSignerContract(net) };
  switch (String(chain || '').trim().toLowerCase()) {
    case 'evm':
      return crypto.deriveNearMpcEvmAddress(id, path || NEAR_MPC_EVM_PATH, options);
    case 'sol':
    case 'solana':
      return crypto.deriveNearMpcSolanaAddress(id, path || NEAR_MPC_SOLANA_PATH, options);
    case 'pearl':
      return crypto.deriveNearMpcPearlAddress(id, path || 'pearl-1', options);
    case 'btc':
    case 'bitcoin':
      return crypto.deriveNearMpcBitcoinAddress(id, path || 'bitcoin-1', options);
    default:
      throw new NearMpcError('NEAR_MPC_CHAIN_UNSUPPORTED', `Unsupported MPC chain: ${chain}`);
  }
}

// ==================== v1.signer 签名载荷归一（链语义，不触网） ====================

/** Ed25519 域单次签名载荷上限（Solana 交易消息 1232 字节）。 */
export const NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES = 1232;
/** secp256k1 域摘要固定 32 字节。 */
export const NEAR_MPC_ECDSA_DIGEST_BYTES = 32;

const HEX_RE = /^[0-9a-fA-F]*$/;

function hexToByteArray(hex: unknown): number[] | null {
  const clean = String(hex || '');
  if (!HEX_RE.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHexString(bytes: number[]): string {
  return bytes.map((b) => Number(b).toString(16).padStart(2, '0')).join('');
}

/**
 * 归一到 32 字节摘要（hex 字符串 / Uint8Array / number[]）。
 * 长度或格式不对一律抛稳定 code：绝不 padding、绝不截断成“看起来对”的载荷。
 */
export function normalizeMpcDigest32(payloadHash32Bytes: unknown): number[] {
  if (typeof payloadHash32Bytes === 'string') {
    const bytes = hexToByteArray(payloadHash32Bytes);
    if (!bytes || bytes.length !== NEAR_MPC_ECDSA_DIGEST_BYTES) {
      throw new NearMpcError('NEAR_MPC_PAYLOAD_LENGTH_INVALID', 'payloadHash32Bytes must be exactly 32 bytes');
    }
    return bytes;
  }
  if (payloadHash32Bytes instanceof Uint8Array || Array.isArray(payloadHash32Bytes)) {
    if (payloadHash32Bytes.length !== NEAR_MPC_ECDSA_DIGEST_BYTES) {
      throw new NearMpcError('NEAR_MPC_PAYLOAD_LENGTH_INVALID', 'payloadHash32Bytes must be exactly 32 bytes');
    }
    return Array.from(payloadHash32Bytes, (b) => Number(b) & 0xff);
  }
  throw new NearMpcError('NEAR_MPC_PAYLOAD_FORMAT_INVALID', 'Invalid payloadHash32Bytes format');
}

/** 归一到 EdDSA 载荷 hex（≤1232 字节）：返回不带 0x 的小写十六进制。 */
export function normalizeMpcEddsaPayload(payloadInput: unknown): string {
  let bytes = null;
  if (typeof payloadInput === 'string') {
    bytes = hexToByteArray(payloadInput);
    if (!bytes) throw new NearMpcError('NEAR_MPC_PAYLOAD_FORMAT_INVALID', 'Invalid EdDSA payload format');
  } else if (payloadInput instanceof Uint8Array || Array.isArray(payloadInput)) {
    bytes = Array.from(payloadInput, (b) => Number(b) & 0xff);
  } else {
    throw new NearMpcError('NEAR_MPC_PAYLOAD_FORMAT_INVALID', 'Invalid EdDSA payload format');
  }
  if (bytes.length === 0) {
    throw new NearMpcError('NEAR_MPC_PAYLOAD_FORMAT_INVALID', 'Invalid EdDSA payload format');
  }
  if (bytes.length > NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES) {
    throw new NearMpcError(
      'NEAR_MPC_EDDSA_PAYLOAD_TOO_LARGE',
      `EdDSA payload must not exceed ${NEAR_MPC_MAX_EDDSA_PAYLOAD_BYTES} bytes`
    );
  }
  return bytesToHexString(bytes);
}

/**
 * 组装 v1.signer `sign` 调用的 requestBody（唯一实现）。
 * - domainId = 1（Ed25519/Solana）：payload_v2.Eddsa（hex，hex 字符串原样规范化）
 * - domainId = 0（secp256k1）：payload_v2.Ecdsa（32 字节 hex）
 * - domainId 省略：历史格式 { payload: [..bytes], path, key_version }（主网兼容）
 */
/** `buildMpcSignRequest` 入参（domainId 省略时走历史 payload 格式）。 */
export interface MpcSignRequestParams {
  payloadHash32Bytes?: unknown;
  payloadBytes?: unknown;
  path?: string;
  domainId?: number | string | null;
  keyVersion?: number;
}

/** v1.signer `sign` 调用参数（`requestBody` 原样序列化进合约调用）。 */
export interface MpcSignRequest {
  isEddsa: boolean;
  domainId: number;
  path: string;
  keyVersion: number;
  requestBody: Record<string, unknown>;
}

export function buildMpcSignRequest({ payloadHash32Bytes, payloadBytes = null, path = 'ethereum-1', domainId = null, keyVersion = 0 }: MpcSignRequestParams = {}): MpcSignRequest {
  const numericalDomain = domainId === null || domainId === undefined ? null : Number(domainId);
  if (numericalDomain === NEAR_MPC_DOMAINS.ed25519) {
    const raw = payloadBytes !== null && payloadBytes !== undefined ? payloadBytes : payloadHash32Bytes;
    return {
      isEddsa: true,
      domainId: NEAR_MPC_DOMAINS.ed25519,
      path: path || NEAR_MPC_SOLANA_PATH,
      keyVersion,
      requestBody: {
        request: {
          path: path || NEAR_MPC_SOLANA_PATH,
          domain_id: NEAR_MPC_DOMAINS.ed25519,
          payload_v2: { Eddsa: normalizeMpcEddsaPayload(raw) }
        }
      }
    };
  }
  if (numericalDomain === NEAR_MPC_DOMAINS.secp256k1) {
    const digest = normalizeMpcDigest32(payloadHash32Bytes);
    return {
      isEddsa: false,
      domainId: NEAR_MPC_DOMAINS.secp256k1,
      path: path || NEAR_MPC_EVM_PATH,
      keyVersion,
      requestBody: {
        request: {
          path: path || NEAR_MPC_EVM_PATH,
          domain_id: NEAR_MPC_DOMAINS.secp256k1,
          payload_v2: { Ecdsa: bytesToHexString(digest) }
        }
      }
    };
  }
  if (numericalDomain !== null) {
    throw new NearMpcError('NEAR_MPC_DOMAIN_UNSUPPORTED', `Unsupported MPC domain id: ${domainId}`);
  }
  const digest = normalizeMpcDigest32(payloadHash32Bytes);
  return {
    isEddsa: false,
    domainId: NEAR_MPC_DOMAINS.secp256k1,
    path: path || NEAR_MPC_EVM_PATH,
    keyVersion,
    requestBody: {
      request: {
        payload: digest,
        path: path || NEAR_MPC_EVM_PATH,
        key_version: keyVersion
      }
    }
  };
}

/** v1.signer 回执 SuccessValue(base64) → JSON（非 JSON/空值返回 null，绝不猜测签名内容）。 */
/** `decodeMpcSuccessValueJson` 的 base64 / 文本解码注入端口。 */
export interface MpcSuccessDecodeOptions {
  decodeBase64?: ((b64: string) => Uint8Array) | null;
  decodeText?: ((bytes: Uint8Array) => string) | null;
}

export function decodeMpcSuccessValueJson(successValueB64: unknown, { decodeBase64 = null, decodeText = null }: MpcSuccessDecodeOptions = {}): unknown {
  if (!successValueB64 || typeof successValueB64 !== 'string') return null;
  try {
    const toBytes = typeof decodeBase64 === 'function'
      ? decodeBase64
      : (b64: string) => {
          const binary = atob(b64);
          const out = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
          return out;
        };
    const toText = typeof decodeText === 'function' ? decodeText : (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    return JSON.parse(toText(toBytes(successValueB64)));
  } catch (_) {
    return null;
  }
}
