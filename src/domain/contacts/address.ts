// Domain 层 · 联系人地址归一与校验（纯函数，唯一实现）。
//
// 归属这里：EVM（EIP-55 校验和）与 Solana（base58 解码后 32 字节公钥）地址格式判定，
// 以及「地址 → 网络」的判定顺序。
// 不在这里：哈希/Base58 原语（Infra 提供，此处注入），其他链（BTC/TRON/PRL/NEAR/QTC）的编码校验
// 仍由调用方注入 fallbackValidate 处理，避免把编码层搬进 Domain。
// 依赖规则：不得依赖 UI / Chains / Infra。

export const CONTACT_NETWORK = Object.freeze({
  EVM: 'evm',
  SOL: 'sol'
});

export const CONTACT_ADDRESS_CODE = Object.freeze({
  EMPTY: 'CONTACT_EMPTY',
  EVM_FORMAT: 'CONTACT_EVM_FORMAT_INVALID',
  EVM_CHECKSUM: 'CONTACT_EVM_CHECKSUM_MISMATCH',
  EVM_CHECKSUM_UNAVAILABLE: 'CONTACT_EVM_CHECKSUM_UNAVAILABLE',
  SOL_FORMAT: 'CONTACT_SOL_FORMAT_INVALID',
  SOL_DECODER_UNAVAILABLE: 'CONTACT_SOL_DECODER_UNAVAILABLE',
  UNKNOWN_NETWORK: 'CONTACT_NETWORK_UNKNOWN'
});

/** Solana 公钥固定 32 字节；base58 编码后长度落在 32~44 之间。 */
export const SOLANA_PUBKEY_BYTES = 32;
const SOLANA_BASE58_LENGTH = { min: 32, max: 44 };
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function utf8Bytes(text: unknown): Uint8Array {
  const str = String(text || '');
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function bytesToHexLower(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i].toString(16).padStart(2, '0');
  return hex;
}

/** 地址判定结果（network 为 null 表示未识别；bytes 只在 Solana 解码成功后出现）。 */
export interface ContactAddressResult {
  network: string | null;
  valid: boolean;
  code: string | null;
  bytes?: number;
}

/** 注入的 keccak256 原语（32 字节摘要）；缺失时调用方按「无法校验」处理。 */
export type Keccak256Fn = (bytes: Uint8Array) => Uint8Array | null;

/** 注入的 base58 解码原语（缺省时 Solana 地址一律判为无法校验）。 */
export type Base58DecodeFn = (value: string) => Uint8Array;

export function isEvmAddressFormat(address: unknown): boolean {
  return EVM_ADDRESS_RE.test(String(address || '').trim());
}

/**
 * EIP-55 校验和地址（已知答案：0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed）。
 * keccak256(bytes) 由调用方注入；缺原语或格式不符时返回 null（不猜校验和）。
 */
export function eip55ChecksumAddressWithKeccak(address: unknown, keccak256: Keccak256Fn | null = null): string | null {
  const clean = String(address || '').trim();
  if (!EVM_ADDRESS_RE.test(clean) || typeof keccak256 !== 'function') return null;
  const lower = clean.slice(2).toLowerCase();
  const hash = keccak256(utf8Bytes(lower));
  if (!hash || typeof hash.length !== 'number' || hash.length < 20) return null;
  const hashHex = bytesToHexLower(hash);
  let out = '0x';
  for (let i = 0; i < lower.length; i += 1) {
    const nibble = parseInt(hashHex[i], 16);
    out += nibble >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

/** EVM：全小写/全大写视为无校验和（历史行为），混合大小写必须命中 EIP-55。 */
export function validateEvmAddress(
  address: unknown,
  { keccak256 = null }: { keccak256?: Keccak256Fn | null } = {}
): ContactAddressResult {
  const clean = String(address || '').trim();
  if (!EVM_ADDRESS_RE.test(clean)) {
    return { network: CONTACT_NETWORK.EVM, valid: false, code: CONTACT_ADDRESS_CODE.EVM_FORMAT };
  }
  const body = clean.slice(2);
  const isMixedCase = /[a-f]/.test(body) && /[A-F]/.test(body);
  if (!isMixedCase) return { network: CONTACT_NETWORK.EVM, valid: true, code: null };
  const checksummed = eip55ChecksumAddressWithKeccak(clean, keccak256);
  if (checksummed === null) {
    return { network: CONTACT_NETWORK.EVM, valid: false, code: CONTACT_ADDRESS_CODE.EVM_CHECKSUM_UNAVAILABLE };
  }
  return checksummed === clean
    ? { network: CONTACT_NETWORK.EVM, valid: true, code: null }
    : { network: CONTACT_NETWORK.EVM, valid: false, code: CONTACT_ADDRESS_CODE.EVM_CHECKSUM };
}

export function isSolanaAddressFormat(address: unknown): boolean {
  const clean = String(address || '').trim();
  if (clean.length < SOLANA_BASE58_LENGTH.min || clean.length > SOLANA_BASE58_LENGTH.max) return false;
  return SOLANA_BASE58_RE.test(clean);
}

/** Solana：base58 解码必须正好 32 字节（长度/字符集任一不符都不合法）。 */
export function validateSolanaAddress(
  address: unknown,
  { base58Decode = null }: { base58Decode?: Base58DecodeFn | null } = {}
): ContactAddressResult {
  const clean = String(address || '').trim();
  if (!isSolanaAddressFormat(clean)) {
    return { network: CONTACT_NETWORK.SOL, valid: false, code: CONTACT_ADDRESS_CODE.SOL_FORMAT };
  }
  if (typeof base58Decode !== 'function') {
    return { network: CONTACT_NETWORK.SOL, valid: false, code: CONTACT_ADDRESS_CODE.SOL_DECODER_UNAVAILABLE };
  }
  let decoded = null;
  try {
    decoded = base58Decode(clean);
  } catch (_) {
    decoded = null;
  }
  const byteLength = decoded && typeof decoded.length === 'number' ? decoded.length : -1;
  return byteLength === SOLANA_PUBKEY_BYTES
    ? { network: CONTACT_NETWORK.SOL, valid: true, code: null, bytes: byteLength }
    : { network: CONTACT_NETWORK.SOL, valid: false, code: CONTACT_ADDRESS_CODE.SOL_FORMAT, bytes: byteLength };
}

/**
 * 地址 → {network, valid, code}。EVM / Solana 由本模块判定；
 * 其余链（BTC/TRON/PRL/NEAR/QTC）交给注入的 fallbackValidate，缺失时明确判为未知网络。
 * @param {{address?:string, keccak256?:Function, base58Decode?:Function, fallbackValidate?:Function}} params
 */
export function validateContactAddress({
  address = '',
  keccak256 = null,
  base58Decode = null,
  fallbackValidate = null
}: {
  address?: unknown;
  keccak256?: Keccak256Fn | null;
  base58Decode?: Base58DecodeFn | null;
  fallbackValidate?: ((value: string) => { network?: unknown; valid?: unknown; code?: string | null } | null | undefined) | null;
} = {}): ContactAddressResult {
  const clean = String(address || '').trim();
  if (!clean) return { network: null, valid: false, code: CONTACT_ADDRESS_CODE.EMPTY };
  if (isEvmAddressFormat(clean)) return validateEvmAddress(clean, { keccak256 });
  if (isSolanaAddressFormat(clean)) return validateSolanaAddress(clean, { base58Decode });
  if (typeof fallbackValidate === 'function') {
    const res = fallbackValidate(clean);
    if (res && res.network) {
      return { network: String(res.network).toLowerCase(), valid: Boolean(res.valid), code: res.valid ? null : (res.code || null) };
    }
  }
  return { network: null, valid: false, code: CONTACT_ADDRESS_CODE.UNKNOWN_NETWORK };
}

/** 多语言提示映射（未知 code 返回 null，调用方保留自己的兜底文案）。 */
export function describeContactAddressError(
  err: string | { code?: string | null } | null | undefined,
  t: (zh: string, en: string) => string
): string | null {
  const code = typeof err === 'string' ? err : (err && err.code);
  if (!code || typeof t !== 'function') return null;
  switch (code) {
    case CONTACT_ADDRESS_CODE.EMPTY:
      return t('请输入联系人地址', 'Enter a contact address');
    case CONTACT_ADDRESS_CODE.EVM_FORMAT:
      return t('EVM 地址应为 0x 开头的 42 位地址', 'EVM address must be a 42-character address starting with 0x');
    case CONTACT_ADDRESS_CODE.EVM_CHECKSUM:
      return t('EVM 地址大小写校验未通过，请仔细核对地址', 'EVM address checksum mismatch; please double-check');
    case CONTACT_ADDRESS_CODE.EVM_CHECKSUM_UNAVAILABLE:
      return t('暂无法校验该 EVM 地址，请刷新页面后重试', 'Unable to verify this EVM address; refresh and retry');
    case CONTACT_ADDRESS_CODE.SOL_FORMAT:
      return t('Solana 地址格式无效，请核对后重试', 'Invalid Solana address format');
    case CONTACT_ADDRESS_CODE.SOL_DECODER_UNAVAILABLE:
      return t('暂无法校验该 Solana 地址，请刷新页面后重试', 'Unable to verify this Solana address; refresh and retry');
    default:
      return null;
  }
}

/** 兼容别名：eip55ChecksumAddress（语义名 eip55ChecksumAddressWithKeccak）。 */
export { eip55ChecksumAddressWithKeccak as eip55ChecksumAddress };
