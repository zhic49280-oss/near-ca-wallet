// Domain 层 · NEAR 访问密钥的展示整形（纯函数，零 DOM / 零网络 / 不 import Chains）。
// 旧分片（ui-controller/180-near-keys）只保留事件与渲染，权限标签、公钥引用解析、
// 可删除判定、账户状态徽标、授权密钥解析全部在这里，便于真实行为测试钉住。
// i18n：文案一律通过注入的 `t(zh, en)` 生成；Domain 不持有词典。

export const NEAR_KEY_PERMISSION_TAG = Object.freeze({ FULL: 'full', APP: 'app' });

/** NEAR 公钥引用解析结果（raw 原样 + 归一化句柄）。 */
export interface NearKeyRef {
  raw: string;
  scheme: string;
  key: string;
  handle: string;
}

/** 密钥列表行（展示字段）。 */
export interface NearKeyItem {
  publicKey: string;
  keyHandle: string;
  scheme: string;
  permissionTag: string;
  permissionLabel: string;
  isFull: boolean;
  isCurrent: boolean;
  canDelete: boolean;
}

/** 密钥条目形状（只声明本模块读取的字段）。 */
export interface NearKeyEntryLike {
  public_key?: unknown;
  publicKey?: unknown;
  isFullAccess?: unknown;
  access_key?: { permission?: string | Record<string, unknown> } | null;
  [key: string]: unknown;
}

/** 账户摘要卡读取的钱包字段。 */
export interface NearAccountWalletLike {
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  nativeBalances?: Record<string, unknown> | null;
  nearBalance?: unknown;
  [key: string]: unknown;
}

/** 双语取值函数（由调用方注入）。 */
export type Translate = (zh: string, en: string) => string;

export class NearKeysViewError extends Error {
  declare code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'NearKeysViewError';
    this.code = code;
  }
}

const ED25519_PREFIX = 'ed25519:';
const SECP256K1_PREFIX = 'secp256k1:';

/**
 * 解析 NEAR 公钥引用：链上返回可能是裸 base58，钱包缓存里常带 `ed25519:` / `secp256k1:` 前缀。
 * 返回统一句柄（handle）用于比较“这把密钥是不是当前钱包在用的那把”。
 */
export function parseNearKeyRef(raw: unknown): NearKeyRef {
  const text = String(raw || '').trim();
  if (!text) return { raw: '', scheme: '', key: '', handle: '' };
  let scheme = '';
  let key = text;
  if (text.startsWith(ED25519_PREFIX)) {
    scheme = 'ed25519';
    key = text.slice(ED25519_PREFIX.length);
  } else if (text.startsWith(SECP256K1_PREFIX)) {
    scheme = 'secp256k1';
    key = text.slice(SECP256K1_PREFIX.length);
  }
  return { raw: text, scheme, key, handle: scheme ? `${scheme}:${key}` : key };
}

function permissionIsFull(permission: string | Record<string, unknown> | null | undefined): boolean {
  if (!permission) return false;
  if (typeof permission === 'string') return permission === 'FullAccess';
  if (typeof permission === 'object') return permission.FullAccess !== undefined || permission.fullAccess !== undefined;
  return false;
}

/** 权限标签：完全权限（full）还是应用授权密钥（app）。 */
export function nearKeyPermissionTag(entry: NearKeyEntryLike | null | undefined): string {
  if (!entry) return NEAR_KEY_PERMISSION_TAG.APP;
  if (typeof entry.isFullAccess === 'boolean') {
    return entry.isFullAccess ? NEAR_KEY_PERMISSION_TAG.FULL : NEAR_KEY_PERMISSION_TAG.APP;
  }
  return permissionIsFull(entry.access_key && entry.access_key.permission)
    ? NEAR_KEY_PERMISSION_TAG.FULL
    : NEAR_KEY_PERMISSION_TAG.APP;
}

export function nearKeyPermissionLabel(t: unknown, tag: unknown): string {
  const translate: Translate = typeof t === 'function' ? (t as Translate) : (zh, en) => String(en || zh || '');
  return tag === NEAR_KEY_PERMISSION_TAG.FULL
    ? translate('完全权限密钥', 'Full Key')
    : translate('应用授权密钥', 'App Key');
}

/**
 * 密钥列表整形（列表渲染的唯一数据源）。
 * 可删除判定：不能删当前密钥；完全权限密钥必须至少留一把。
 */
export function normalizeNearKeysForDisplay({
  keys = [],
  currentPublicKeys = [],
  t = null
}: {
  keys?: readonly NearKeyEntryLike[] | null;
  currentPublicKeys?: readonly unknown[] | null;
  t?: unknown;
} = {}): { items: NearKeyItem[]; fullAccessCount: number; total: number; hasKeys: boolean } {
  const currentList = (Array.isArray(currentPublicKeys) ? currentPublicKeys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  const currentHandles = new Set();
  for (const value of currentList) {
    const ref = parseNearKeyRef(value);
    // 同时登记原样、带前缀句柄与裸 base58：链上返回的是裸 key，钱包缓存里常带 ed25519: 前缀
    currentHandles.add(value);
    currentHandles.add(ref.handle);
    currentHandles.add(ref.key);
  }

  const rows = (Array.isArray(keys) ? keys : [])
    .map((entry) => {
      const ref = parseNearKeyRef(entry && (entry.public_key || entry.publicKey));
      if (!ref.raw) return null;
      const tag = nearKeyPermissionTag(entry);
      return { ref, tag, isFull: tag === NEAR_KEY_PERMISSION_TAG.FULL };
    })
    .filter(Boolean) as { ref: NearKeyRef; tag: string; isFull: boolean }[];

  const fullAccessCount = rows.filter((row) => row.isFull).length;
  const items = rows.map((row) => {
    const isCurrent = currentHandles.has(row.ref.raw) || currentHandles.has(row.ref.handle) || currentHandles.has(row.ref.key);
    const canDelete = !isCurrent && (!row.isFull || fullAccessCount > 1);
    return {
      publicKey: row.ref.raw,
      keyHandle: row.ref.handle,
      scheme: row.ref.scheme,
      permissionTag: row.tag,
      permissionLabel: nearKeyPermissionLabel(t, row.tag),
      isFull: row.isFull,
      isCurrent,
      canDelete
    };
  });

  return { items, fullAccessCount, total: items.length, hasKeys: items.length > 0 };
}

/** NEAR 账户区域的状态徽标与卡片显隐（未激活 / 已激活 .near / 已激活标准账户）。 */
export function nearAccountKeyStatusBadge({
  namedAccount = '',
  unactivated = false,
  t = null
}: {
  namedAccount?: string;
  unactivated?: boolean;
  t?: unknown;
} = {}): { text: string; className: string; showRotateCard: boolean; showGuide: boolean; showRegisterCard: boolean } {
  const translate: Translate = typeof t === 'function' ? (t as Translate) : (zh, en) => String(en || zh || '');
  if (unactivated) {
    return {
      text: translate('未激活', 'Unactivated'),
      className: 'badge badge-cyan',
      showRotateCard: false,
      showGuide: true,
      showRegisterCard: true
    };
  }
  if (namedAccount) {
    return {
      text: translate('已激活 .near', 'Active .near'),
      className: 'badge badge-emerald',
      showRotateCard: true,
      showGuide: false,
      showRegisterCard: false
    };
  }
  return {
    text: translate('已激活标准账户', 'Active Account'),
    className: 'badge badge-emerald',
    showRotateCard: true,
    showGuide: false,
    showRegisterCard: true
  };
}

/** 删除密钥二次确认文案（含缩短后的公钥）。 */
export function nearKeyDeleteConfirmText({
  publicKey,
  shortenAddr,
  t
}: {
  publicKey?: unknown;
  shortenAddr?: unknown;
  t?: unknown;
} = {}): string {
  const translate: Translate = typeof t === 'function' ? (t as Translate) : (zh, en) => String(en || zh || '');
  const short = typeof shortenAddr === 'function' ? (shortenAddr as (value: unknown) => string)(publicKey) : String(publicKey || '');
  return translate(
    `确认永久删除 NEAR 访问密钥 ${short}？删除后该密钥将立即失效且不可恢复。`,
    `Permanently delete NEAR access key ${short}? This action is irreversible and the key will stop working immediately.`
  );
}

/**
 * 解析“绑定 .near 时粘贴的授权密钥”：ed25519 私钥（可带前缀）或助记词。
 * 私钥解析只做形状判定与切分，返回调用方后续要用的公钥/私钥字符串；不落盘、不签名。
 */
export function classifyNearAuthSecret(
  raw: unknown,
  {
    validateMnemonic,
    base58Decode,
    base58Encode
  }: {
    validateMnemonic?: unknown;
    base58Decode?: unknown;
    base58Encode?: unknown;
  } = {}
): { kind: string; cleanB58: string; publicKeyB58: string; authPub: string; authPriv: string } | { kind: string; phrase: string; words: string[] } {
  const text = String(raw || '').trim();
  if (!text) {
    throw new NearKeysViewError('NEAR_AUTH_SECRET_REQUIRED', 'Missing mnemonic or private key');
  }
  const looksLikeKey = text.startsWith(ED25519_PREFIX) || /^[1-9A-HJ-NP-Za-km-z]{60,95}$/.test(text);
  if (looksLikeKey) {
    const cleanB58 = text.replace(ED25519_PREFIX, '');
    const rawBytes = typeof base58Decode === 'function' ? (base58Decode as (value: string) => Uint8Array | null)(cleanB58) : null;
    if (!rawBytes || typeof rawBytes.length !== 'number' || rawBytes.length < 64) {
      throw new NearKeysViewError('NEAR_AUTH_SECRET_INVALID_PRIVATE_KEY', 'Invalid Ed25519 private key');
    }
    const publicKeyB58 = typeof base58Encode === 'function'
      ? (base58Encode as (bytes: Uint8Array) => string)(rawBytes.slice(32, 64))
      : '';
    return {
      kind: 'privateKey',
      cleanB58,
      publicKeyB58,
      authPub: publicKeyB58 ? `${ED25519_PREFIX}${publicKeyB58}` : '',
      authPriv: `${ED25519_PREFIX}${cleanB58}`
    };
  }
  const check = typeof validateMnemonic === 'function'
    ? (validateMnemonic as (value: string) => { valid?: boolean; error?: string; words?: string[] } | null | undefined)(text)
    : { valid: false };
  if (!check || !check.valid) {
    throw new NearKeysViewError(
      'NEAR_AUTH_SECRET_INVALID_MNEMONIC',
      (check && check.error) || 'Invalid original mnemonic or private key'
    );
  }
  return { kind: 'mnemonic', phrase: (check.words as string[]).join(' '), words: check.words as string[] };
}

/**
 * 账户摘要卡展示：账户名、余额文案与引导/注册卡显隐。
 * 余额未知（未同步 / 查询失败）一律显示 `--`，绝不用 0 冒充真实余额。
 */
export function nearAccountSummaryDisplay({
  wallet = {},
  formatBal,
  shortenAddr,
  t = null
}: {
  wallet?: NearAccountWalletLike;
  formatBal?: unknown;
  shortenAddr?: unknown;
  t?: unknown;
} = {}): { accountLabel: string; balanceText: string; showGuide: boolean; showRegisterCard: boolean } {
  const translate: Translate = typeof t === 'function' ? (t as Translate) : (zh, en) => String(en || zh || '');
  const accountId = (wallet.nearNamedAccount as string) || (wallet.nearAddress as string) || '';
  const short = typeof shortenAddr === 'function' ? (shortenAddr as (value: unknown, lead?: number, tail?: number) => string)(accountId, 12, 8) : accountId;
  const named = String(wallet.nearNamedAccount || '').trim();
  const accountLabel = named || short || '--';

  const rawBalance = wallet.nativeBalances && typeof wallet.nativeBalances.near === 'number'
    ? wallet.nativeBalances.near
    : (typeof wallet.nearBalance === 'number' ? wallet.nearBalance : null);
  const balanceText = rawBalance !== null && Number.isFinite(rawBalance)
    ? `${typeof formatBal === 'function' ? (formatBal as (value: unknown, decimals?: number) => unknown)(rawBalance, 5) : rawBalance} NEAR`
    : translate('--', '--');

  return { accountLabel, balanceText, showGuide: !named, showRegisterCard: !named };
}

/** 命名账户可用性文案与颜色（可注册 / 已被占用）。 */
export function nearDomainAvailabilityStatus({
  result = {},
  t = null
}: {
  result?: Record<string, unknown>;
  t?: unknown;
} = {}): { color: string; text: string } {
  const translate: Translate = typeof t === 'function' ? (t as Translate) : (zh, en) => String(en || zh || '');
  const accountId = String(result.accountId || '');
  if (result.available) {
    return { color: 'var(--near-emerald)', text: `\u2713 ${accountId} ${translate('可注册', 'is available')}` };
  }
  return {
    color: 'var(--rose-alert)',
    text: `\u2715 ${accountId} ${translate('已被占用（若为您本人账号可点击下方绑定）', 'is already taken (bind below if yours)')}`
  };
}
