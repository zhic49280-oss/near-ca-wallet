// Domain 层 · 钱包会话（加载 / 保存 / 渲染前归一化）纯判定
// 依赖规则：不 import UI / Chains / Infra；不碰 DOM、localStorage、i18n 词典、私钥。
//
// 红线（fail-closed）：
// - 判定函数输入不完整（缺字段 / 类型不对 / 非对象）时一律返回"拒绝"，绝不返回"允许"；
// - 只有显式 true 的能力位才算"可用"，undefined / null / '1' 都按不可用处理。

export const WALLET_SESSION_ERRORS = Object.freeze({
  LOAD_FAILED: 'WALLET_LOAD_FAILED',
  LEGACY_SECRETS_BLOCKED: 'WALLET_LEGACY_SECRETS_BLOCKED',
  SCAN_INCOMPLETE: 'WALLET_SECRET_SCAN_INCOMPLETE',
  SCAN_UNAVAILABLE: 'WALLET_SECRET_SCAN_UNAVAILABLE',
  SESSION_UNAVAILABLE: 'WALLET_SESSION_DOMAIN_UNAVAILABLE',
  LOAD_PLAN_INVALID: 'WALLET_LOAD_PLAN_INVALID',
  SAVE_INVALID_SESSION: 'WALLET_SAVE_BLOCKED_INVALID_SESSION',
  SAVE_VAULT_UNAVAILABLE: 'WALLET_SAVE_BLOCKED_VAULT_UNAVAILABLE',
  SAVE_VAULT_NOT_READY: 'WALLET_SAVE_BLOCKED_VAULT_NOT_READY',
  SAVE_GUARD_UNAVAILABLE: 'WALLET_SAVE_BLOCKED_GUARD_UNAVAILABLE',
  PUBLIC_PROJECTION_UNAVAILABLE: 'WALLET_PUBLIC_PROJECTION_UNAVAILABLE'
});

/** 加载失败后给用户的提示类别（文案在 UI 层按 i18n 渲染）。 */
export const WALLET_LOAD_TOASTS = Object.freeze({
  LEGACY_SECRETS_BLOCKED: 'legacy_secrets_blocked',
  SCAN_INCOMPLETE: 'scan_incomplete',
  LOAD_FAILED: 'load_failed'
});

/** 保存模式：vault（明密分离）/ public_only（无 vault 时只写公开投影）/ blocked。不存在明文写 secret 的模式。 */
export const WALLET_SAVE_MODES = Object.freeze({
  VAULT: 'vault',
  PUBLIC_ONLY: 'public_only',
  BLOCKED: 'blocked'
});

/** 存储载荷里必须剔除的瞬时余额字段（体积与旧数据兼容用途，不影响安全）。 */
export const WALLET_TRANSIENT_BALANCE_FIELDS = Object.freeze([
  'multiBalances',
  'nearBalance',
  'balance',
  '_needsSelfHealSave'
]);

const KNOWN_LOAD_CODES = new Set<string>([
  WALLET_SESSION_ERRORS.LOAD_FAILED,
  WALLET_SESSION_ERRORS.LEGACY_SECRETS_BLOCKED,
  WALLET_SESSION_ERRORS.SCAN_INCOMPLETE,
  WALLET_SESSION_ERRORS.SCAN_UNAVAILABLE
]);

const LOAD_TOAST_BY_CODE = new Map<string, string>([
  [WALLET_SESSION_ERRORS.LEGACY_SECRETS_BLOCKED, WALLET_LOAD_TOASTS.LEGACY_SECRETS_BLOCKED],
  [WALLET_SESSION_ERRORS.SCAN_INCOMPLETE, WALLET_LOAD_TOASTS.SCAN_INCOMPLETE],
  [WALLET_SESSION_ERRORS.SCAN_UNAVAILABLE, WALLET_LOAD_TOASTS.SCAN_INCOMPLETE],
  [WALLET_SESSION_ERRORS.LOAD_FAILED, WALLET_LOAD_TOASTS.LOAD_FAILED]
]);

/** 保存判定结果。 */
export interface WalletSaveDecision {
  allowed: boolean;
  mode: string;
  writePublic: boolean;
  writeSecret: boolean;
  code: string;
}

/** 加载来源判定结果。 */
export interface WalletLoadPlan {
  source: string;
  available: boolean;
  parseLegacy: boolean;
  migratedFromLegacy: boolean;
  code: string;
}

/** 加载失败分类结果（statePatch 必须清空内存钱包）。 */
export interface WalletLoadErrorClassification {
  code: string;
  blocked: boolean;
  toast: string;
  leakPaths: string[];
  statePatch: {
    wallets: unknown[];
    walletSecrets: null;
    activeWalletId: null;
    walletSecretLeaks: string[] | null;
    walletLoadError: { code: string; leakPaths: string[] };
  };
}

/** ERC-20 余额压缩结果：链键（小写）→ 合约（小写）→ 有限数值。 */
export type CompactedErc20Balances = Record<string, Record<string, number>>;

export class WalletSessionError extends Error {
  declare code: string;
  declare leakPaths: string[];

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'WalletSessionError';
    this.code = code;
    this.leakPaths = [];
  }
}

/** secret 拆分/深扫能力清单：任一缺失都视为"无法确认 public 里没有 secret"。 */
export const WALLET_SECRET_GUARD_FUNCTIONS: readonly string[] = Object.freeze([
  'assertNoSecretFieldLeaks',
  'findSecretLeaks',
  'scrubSecretLeaks',
  'splitWalletRecord'
]);

/** 检查 secret 守卫是否齐全（不抛错，供保存路径做能力位判断）。 */
export function checkWalletSecretGuard(api: Record<string, unknown> | null | undefined): { available: boolean; missing: string[] } {
  const missing = WALLET_SECRET_GUARD_FUNCTIONS.filter((name) => !api || typeof api[name] !== 'function');
  return { available: missing.length === 0, missing };
}

/** 要求 secret 守卫齐全；缺失时 fail-closed 抛 WALLET_SECRET_SCAN_UNAVAILABLE。 */
export function requireWalletSecretGuard(api: Record<string, unknown> | null | undefined): Record<string, unknown> | null | undefined {
  const result = checkWalletSecretGuard(api);
  if (!result.available) {
    throw new WalletSessionError(
      WALLET_SESSION_ERRORS.SCAN_UNAVAILABLE,
      `wallet secret scan unavailable: ${result.missing.join(',')}`
    );
  }
  return api;
}

function leakPathsOf(err: { leakPaths?: unknown } | null): string[] {
  return Array.isArray(err && err.leakPaths)
    ? (err as { leakPaths: unknown[] }).leakPaths.filter((path) => typeof path === 'string' && path) as string[]
    : [];
}

/**
 * 加载失败分类（已知答案表）。
 * - 未知 code / 无 err 一律归入 WALLET_LOAD_FAILED，且 blocked 恒为 true；
 * - statePatch 直接给出"必须清空内存钱包"的状态补丁，调用方不得保留旧 secret。
 */
export function classifyWalletLoadError(err: { code?: unknown; leakPaths?: unknown } | null = null): WalletLoadErrorClassification {
  const rawCode = err && typeof err === 'object' && typeof err.code === 'string' ? err.code : '';
  const code = KNOWN_LOAD_CODES.has(rawCode) ? rawCode : WALLET_SESSION_ERRORS.LOAD_FAILED;
  const leakPaths = leakPathsOf(err);
  const hadPaths = Array.isArray(err && err.leakPaths);
  return {
    code,
    blocked: true,
    toast: LOAD_TOAST_BY_CODE.get(code) || WALLET_LOAD_TOASTS.LOAD_FAILED,
    leakPaths,
    statePatch: {
      wallets: [],
      walletSecrets: null,
      activeWalletId: null,
      walletSecretLeaks: hadPaths ? leakPaths.slice() : null,
      walletLoadError: { code, leakPaths: leakPaths.slice() }
    }
  };
}

/**
 * 是否允许写盘，以及写哪些部分。
 * 输入：
 *   { vaultInitialized, vaultAvailable, guardAvailable, vaultUnlocked, secretWriteAvailable }
 * 规则：
 * - vault 未初始化（迁移未完成 / 安全存储不可用）→ 只允许写公开投影（writeSecret=false），secret 拒绝落盘；
 * - vault 已初始化但 runtime 缺失 / secret 拆分能力缺失 → 拒绝（绝不回退明文）；
 * - vault 锁定时只写 public，不写 secret。
 */
export function decideWalletSave(session: Record<string, unknown> | null = null): WalletSaveDecision {
  const blocked = (code: string) => ({
    allowed: false,
    mode: WALLET_SAVE_MODES.BLOCKED,
    writePublic: false,
    writeSecret: false,
    code
  });
  if (!session || typeof session !== 'object') return blocked(WALLET_SESSION_ERRORS.SAVE_INVALID_SESSION);
  if (typeof session.vaultInitialized !== 'boolean') return blocked(WALLET_SESSION_ERRORS.SAVE_INVALID_SESSION);
  if (session.vaultInitialized !== true) {
    // 没有 vault 时只允许写「公开投影」（地址/名称等，链上本就公开）；secret 一律由调用方拒绝落盘。
    return {
      allowed: true,
      mode: WALLET_SAVE_MODES.PUBLIC_ONLY,
      writePublic: true,
      writeSecret: false,
      code: ''
    };
  }
  if (session.vaultAvailable !== true) return blocked(WALLET_SESSION_ERRORS.SAVE_VAULT_UNAVAILABLE);
  if (session.guardAvailable !== true) return blocked(WALLET_SESSION_ERRORS.SAVE_GUARD_UNAVAILABLE);
  if (typeof session.vaultUnlocked !== 'boolean') return blocked(WALLET_SESSION_ERRORS.SAVE_INVALID_SESSION);
  return {
    allowed: true,
    mode: WALLET_SAVE_MODES.VAULT,
    writePublic: true,
    writeSecret: session.vaultUnlocked === true && session.secretWriteAvailable === true,
    code: ''
  };
}

/**
 * 加载路径选择：先看 vault public，再退回旧的明文键。
 * 输入：{ vaultInitialized, hasVaultBlob, hasPublicBlob, splitAvailable, hasPrimaryBlob, hasLegacyBlob }
 * 任何字段不是 boolean → 直接拒绝（source='rejected'），绝不猜一个来源继续装配。
 */
export function planWalletLoad(input: Record<string, unknown> | null = null): WalletLoadPlan {
  const rejected = (code: string) => ({
    source: 'rejected',
    available: false,
    parseLegacy: false,
    migratedFromLegacy: false,
    code
  });
  if (!input || typeof input !== 'object') return rejected(WALLET_SESSION_ERRORS.LOAD_PLAN_INVALID);
  const flags = ['vaultInitialized', 'hasVaultBlob', 'hasPublicBlob', 'splitAvailable', 'hasPrimaryBlob', 'hasLegacyBlob'];
  if (flags.some((key) => typeof input[key] !== 'boolean')) return rejected(WALLET_SESSION_ERRORS.LOAD_PLAN_INVALID);
  if (input.vaultInitialized && input.hasVaultBlob && input.hasPublicBlob) {
    if (!input.splitAvailable) return rejected(WALLET_SESSION_ERRORS.SCAN_UNAVAILABLE);
    return {
      source: 'vault_public',
      available: true,
      parseLegacy: false,
      migratedFromLegacy: false,
      code: ''
    };
  }
  if (input.hasPrimaryBlob) {
    return { source: 'legacy_primary', available: true, parseLegacy: true, migratedFromLegacy: false, code: '' };
  }
  if (input.hasLegacyBlob) {
    return { source: 'legacy_fallback', available: true, parseLegacy: true, migratedFromLegacy: true, code: '' };
  }
  return { source: 'empty', available: true, parseLegacy: false, migratedFromLegacy: false, code: '' };
}

/** 旧 erc20 余额表压缩（键统一小写，只留有限数值）。 */
export function compactErc20Balances(rawMap: Record<string, unknown> | null | undefined): CompactedErc20Balances {
  const out: CompactedErc20Balances = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [key, value] of Object.entries(rawMap)) {
    if (value && typeof value === 'object') {
      const chainKey = String(key).toLowerCase();
      out[chainKey] = out[chainKey] || {};
      for (const [contract, balance] of Object.entries(value)) {
        if (typeof balance === 'number' && Number.isFinite(balance)) {
          out[chainKey][String(contract).toLowerCase()] = balance;
        }
      }
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      const sep = key.indexOf('_');
      if (sep > 0) {
        const chainKey = key.slice(0, sep).toLowerCase();
        const contract = key.slice(sep + 1).toLowerCase();
        out[chainKey] = out[chainKey] || {};
        out[chainKey][contract] = value;
      }
    }
  }
  return out;
}

/**
 * 落盘载荷整形：剔除瞬时余额字段 + 压缩 erc20 余额。
 * wallets 不是数组 / 压缩函数缺失 → 返回 null（调用方必须放弃本次写盘，不能写空数组覆盖存储）。
 */
export function buildWalletStoragePayload({
  wallets,
  activeWalletId = null,
  compactErc20 = compactErc20Balances
}: {
  wallets?: unknown;
  activeWalletId?: unknown;
  compactErc20?: unknown;
} = {}): { wallets: unknown[]; activeWalletId: unknown } | null {
  if (!Array.isArray(wallets)) return null;
  if (typeof compactErc20 !== 'function') return null;
  return {
    wallets: wallets.map((wallet) => {
      if (!wallet || typeof wallet !== 'object') return wallet;
      const copy = { ...(wallet as Record<string, unknown>) };
      for (const key of WALLET_TRANSIENT_BALANCE_FIELDS) delete copy[key];
      copy.erc20Balances = (compactErc20 as (rawMap: unknown) => unknown)(wallet.erc20Balances);
      return copy;
    }),
    activeWalletId: activeWalletId === undefined ? null : activeWalletId
  };
}

/**
 * 渲染前的状态归一化：逐条投影成 public 记录、按地址/ID 去重、修正 activeWalletId。
 * - 投影函数缺失 → 抛 PUBLIC_PROJECTION_UNAVAILABLE（不装配未拆分的记录）；
 * - 没有可识别身份的记录直接跳过（宁可不显示，也不装配身份不明记录）。
 */
export function buildPublicWalletIndex({
  records,
  requestedActiveId = '',
  normalizeRecord,
  toPublicRecord
}: {
  records?: unknown;
  requestedActiveId?: unknown;
  normalizeRecord?: unknown;
  toPublicRecord?: unknown;
} = {}): { wallets: Record<string, unknown>[]; activeWalletId: unknown; selfHealed: boolean } {
  if (typeof normalizeRecord !== 'function' || typeof toPublicRecord !== 'function') {
    throw new WalletSessionError(
      WALLET_SESSION_ERRORS.PUBLIC_PROJECTION_UNAVAILABLE,
      'wallet public projection unavailable'
    );
  }
  const list = Array.isArray(records) ? records : [];
  const wallets: Record<string, unknown>[] = [];
  const seen = new Set();
  let selfHealed = false;

  for (const item of list) {
    const normalized = (normalizeRecord as (entry: unknown) => Record<string, unknown> | null | undefined)(item);
    if (!normalized) continue;
    if (normalized._needsSelfHealSave === true) {
      selfHealed = true;
      delete normalized._needsSelfHealSave;
    }
    const projected = (toPublicRecord as (entry: Record<string, unknown>) => { publicRecord?: Record<string, unknown> | null } | null | undefined)(normalized);
    const publicRecord = projected && projected.publicRecord;
    if (!publicRecord || typeof publicRecord !== 'object') continue;
    const dedupeKey = String(
      publicRecord.nearAddress || publicRecord.address || publicRecord.evmAddress || publicRecord.id || ''
    ).trim().toLowerCase();
    if (!dedupeKey || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    wallets.push(publicRecord);
  }

  const requested = requestedActiveId === undefined || requestedActiveId === null ? '' : String(requestedActiveId);
  const activeExists = Boolean(requested) && wallets.some((wallet) => wallet && wallet.id === requested);
  const activeWalletId = activeExists ? requested : (wallets[0] ? wallets[0].id : null);
  return { wallets, activeWalletId, selfHealed };
}

/** 迁移/自愈后是否还需要补写一次存储（空钱包列表不写，避免抹掉用户数据）。 */
export function shouldPersistAfterLoad({
  migratedFromLegacy = false,
  selfHealed = false,
  walletCount = 0
}: {
  migratedFromLegacy?: unknown;
  selfHealed?: unknown;
  walletCount?: unknown;
} = {}): boolean {
  if (typeof migratedFromLegacy !== 'boolean' || typeof selfHealed !== 'boolean') return false;
  const count = Number(walletCount);
  if (!Number.isInteger(count) || count <= 0) return false;
  return migratedFromLegacy === true || selfHealed === true;
}
