// 基础设施层 · 旧明文钱包迁移编排
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
// 因此 wallet 拆分函数由调用方注入（组合根传 Domain 的 splitWalletState），本模块只负责存储编排。
//
// 安全顺序：
// 1) 只读旧明文，生成迁移计划；
// 2) 初始化 Vault（加密 secret）；
// 3) 锁定再解锁，验证密文能正确解回；
// 4) 写 public 状态；
// 5) 写迁移标记，但**不立即删旧明文**；
// 6) App 成功启动后再 confirm() 删除旧明文，失败可保留旧数据回滚。
//
// 类型口径：判定顺序（先 near_ca_wallets_v1 再 pearl_user_wallets_v4）、标记字段（v/migratedAt/sourceKey/walletCount）
// 与回滚顺序逐字保留；public/secret 形状由 Domain 注入，Infra 只按 unknown 透传。

import {
  LEGACY_WALLETS_STORAGE_KEY,
  LEGACY_WALLETS_STORAGE_KEY_V4,
  PUBLIC_WALLETS_STORAGE_KEY
} from './vault-store.ts';
import type { StorageAdapter } from './vault-store.ts';

export const VAULT_MIGRATION_MARKER_KEY = 'near_ca_vault_migration_v1';

export class LegacyMigrationError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'LegacyMigrationError';
    this.code = code;
  }
}

/** public 钱包状态（Domain 注入；Infra 只读 activeWalletId / wallets）。 */
export interface WalletPublicState {
  activeWalletId?: string | null;
  wallets?: unknown[];
  [key: string]: unknown;
}

/** 拆分结果（Domain 注入的 splitWalletState 返回）。 */
export interface WalletSplit {
  publicState: WalletPublicState;
  secretPayload: unknown;
}

/** VaultStore 端口（只声明迁移编排用到的成员）。 */
export interface VaultStoreLike {
  isInitialized(): boolean;
  initialize(payload: unknown): Promise<unknown>;
  unlock(): Promise<unknown>;
  lock(): void;
  destroy(): Promise<void>;
}

/** 迁移状态快照。 */
export interface LegacyMigrationStatus {
  vaultInitialized: boolean;
  publicStateExists: boolean;
  legacyExists: boolean;
  confirmed: boolean;
}

/** 迁移结果（migrate 两条分支共用；字段按路径出现）。 */
export interface LegacyMigrationResult extends Partial<LegacyMigrationStatus> {
  alreadyMigrated?: boolean;
  migrated?: boolean;
  sourceKey?: string;
  walletCount?: number;
  activeWalletId?: string | null;
}

/** 迁移计划（只读旧明文得出，未落盘）。 */
export interface LegacyMigrationPlan {
  sourceKey: string;
  publicState: WalletPublicState;
  secretPayload: unknown;
  activeWalletId: string | null;
  walletCount: number;
}

/** 迁移编排配置（缺字段时与原实现一样抛稳定错误码）。 */
export interface LegacyWalletMigrationOptions {
  storage?: StorageAdapter;
  vaultStore?: VaultStoreLike;
  splitWalletState?: (state: unknown) => WalletSplit;
  now?: () => number;
}

function parseLegacyJson(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new LegacyMigrationError('MIGRATION_LEGACY_EMPTY', 'legacy wallet storage is empty');
  }
  try {
    return JSON.parse(raw);
  } catch (_) {
    throw new LegacyMigrationError('MIGRATION_LEGACY_JSON_INVALID', 'legacy wallet storage is not valid JSON');
  }
}

function normalizeLegacyState(parsed: unknown): unknown {
  if (Array.isArray(parsed)) {
    const first = parsed[0] as { id?: unknown } | undefined;
    return {
      wallets: parsed,
      activeWalletId: first && first.id ? first.id : null
    };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { wallets?: unknown }).wallets)) {
    return parsed;
  }
  throw new LegacyMigrationError('MIGRATION_LEGACY_SHAPE_INVALID', 'legacy wallet state must contain a wallets array');
}

/** 旧钱包 id 归一（缺 id 视为空串；类型处理不改运行时分毫）。 */
function walletId(wallet: unknown): string {
  const id = wallet && (wallet as { id?: unknown }).id;
  return id !== undefined && id !== null ? String(id) : '';
}

function readWallets(value: unknown): unknown[] {
  return value && Array.isArray((value as { wallets?: unknown }).wallets)
    ? ((value as { wallets: unknown[] }).wallets)
    : [];
}

function assertSameSecrets(actual: unknown, expected: unknown): void {
  const actualWallets = readWallets(actual);
  const expectedWallets = readWallets(expected);
  if (actualWallets.length !== expectedWallets.length) {
    throw new LegacyMigrationError('MIGRATION_VERIFY_FAILED', 'wallet count changed after encryption round-trip');
  }
  for (let i = 0; i < expectedWallets.length; i += 1) {
    const a: unknown = actualWallets[i] || {};
    const e: unknown = expectedWallets[i] || {};
    if (walletId(a) !== walletId(e)) {
      throw new LegacyMigrationError('MIGRATION_VERIFY_FAILED', 'wallet id changed after encryption round-trip');
    }
    const keys = new Set([...Object.keys(a as object), ...Object.keys(e as object)]);
    for (const key of keys) {
      if (key === 'id') continue;
      if (JSON.stringify((a as Record<string, unknown>)[key]) !== JSON.stringify((e as Record<string, unknown>)[key])) {
        throw new LegacyMigrationError(
          'MIGRATION_VERIFY_FAILED',
          `wallet secret changed after encryption round-trip: ${walletId(e)}.${key}`
        );
      }
    }
  }
}

/**
 * 迁移编排入口。config.storage 为 localStorage 形状的适配器、config.vaultStore 为 createVaultStore 结果、
 * config.splitWalletState 由 Domain 注入（输入旧钱包状态，返回 public/secret 拆分）。
 */
export function createLegacyWalletMigration({
  storage,
  vaultStore,
  splitWalletState,
  now = () => Date.now()
}: LegacyWalletMigrationOptions = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new LegacyMigrationError('MIGRATION_STORAGE_REQUIRED', 'storage adapter is required');
  }
  if (!vaultStore) {
    throw new LegacyMigrationError('MIGRATION_VAULT_REQUIRED', 'vaultStore is required');
  }
  if (typeof splitWalletState !== 'function') {
    throw new LegacyMigrationError('MIGRATION_SPLITTER_REQUIRED', 'splitWalletState must be injected');
  }

  // 参数收窄不进闭包：固化已校验的端口（纯类型处理，行为不变）。
  const adapter: StorageAdapter = storage;
  const store: VaultStoreLike = vaultStore;
  const splitter: (state: unknown) => WalletSplit = splitWalletState;

  function readLegacy(): { raw: string; sourceKey: string } | null {
    const primary = adapter.getItem(LEGACY_WALLETS_STORAGE_KEY);
    if (primary) return { raw: primary, sourceKey: LEGACY_WALLETS_STORAGE_KEY };
    const legacy = adapter.getItem(LEGACY_WALLETS_STORAGE_KEY_V4);
    if (legacy) return { raw: legacy, sourceKey: LEGACY_WALLETS_STORAGE_KEY_V4 };
    return null;
  }

  function plan(): LegacyMigrationPlan {
    const legacy = readLegacy();
    if (!legacy) {
      throw new LegacyMigrationError('MIGRATION_NO_LEGACY', 'no legacy wallet storage found');
    }
    const parsed = parseLegacyJson(legacy.raw);
    const state = normalizeLegacyState(parsed);
    const { publicState, secretPayload } = splitter(state);
    return {
      sourceKey: legacy.sourceKey,
      publicState,
      secretPayload,
      activeWalletId: publicState.activeWalletId || null,
      walletCount: Array.isArray(publicState.wallets) ? publicState.wallets.length : 0
    };
  }

  function getStatus(): LegacyMigrationStatus {
    return {
      vaultInitialized: store.isInitialized(),
      publicStateExists: Boolean(adapter.getItem(PUBLIC_WALLETS_STORAGE_KEY)),
      legacyExists: Boolean(adapter.getItem(LEGACY_WALLETS_STORAGE_KEY) || adapter.getItem(LEGACY_WALLETS_STORAGE_KEY_V4)),
      confirmed: Boolean(adapter.getItem(VAULT_MIGRATION_MARKER_KEY))
    };
  }

  async function migrate(): Promise<LegacyMigrationResult> {
    if (store.isInitialized()) {
      if (adapter.getItem(PUBLIC_WALLETS_STORAGE_KEY)) {
        return { alreadyMigrated: true, ...getStatus() };
      }
      throw new LegacyMigrationError('MIGRATION_STATE_INCONSISTENT', 'vault exists but public state is missing');
    }

    const migrationPlan = plan();
    try {
      await store.initialize(migrationPlan.secretPayload);
      // 真正验证“密文能解回”，而不是只看 initialize 成功。
      store.lock();
      const decrypted = await store.unlock();
      assertSameSecrets(decrypted, migrationPlan.secretPayload);
      adapter.setItem(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(migrationPlan.publicState));
      adapter.setItem(VAULT_MIGRATION_MARKER_KEY, JSON.stringify({
        v: 1,
        migratedAt: Number(now()) || Date.now(),
        sourceKey: migrationPlan.sourceKey,
        walletCount: migrationPlan.walletCount
      }));
      return {
        alreadyMigrated: false,
        migrated: true,
        sourceKey: migrationPlan.sourceKey,
        walletCount: migrationPlan.walletCount,
        activeWalletId: migrationPlan.activeWalletId
      };
    } catch (err) {
      // 失败回滚：删掉半成品 vault/public/marker，旧明文保持不动。
      try {
        await store.destroy();
      } catch (_) {
        /* ignore rollback errors */
      }
      adapter.removeItem(PUBLIC_WALLETS_STORAGE_KEY);
      adapter.removeItem(VAULT_MIGRATION_MARKER_KEY);
      if (err instanceof LegacyMigrationError || (err && (err as { code?: unknown }).code)) throw err;
      throw new LegacyMigrationError('MIGRATION_FAILED', err && (err as Error).message ? (err as Error).message : 'legacy migration failed');
    }
  }

  /** App 启动确认迁移成功后调用；只有这里才删除旧明文。 */
  function confirm(): { confirmed: boolean; legacyRemoved: boolean } {
    if (!adapter.getItem(VAULT_MIGRATION_MARKER_KEY)) {
      throw new LegacyMigrationError('MIGRATION_NOT_READY', 'migration marker is missing; run migrate() first');
    }
    adapter.removeItem(LEGACY_WALLETS_STORAGE_KEY);
    adapter.removeItem(LEGACY_WALLETS_STORAGE_KEY_V4);
    adapter.removeItem(VAULT_MIGRATION_MARKER_KEY);
    return { confirmed: true, legacyRemoved: true };
  }

  return {
    plan,
    getStatus,
    migrate,
    confirm
  };
}
