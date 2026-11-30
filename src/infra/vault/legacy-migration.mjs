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

import {
  LEGACY_WALLETS_STORAGE_KEY,
  LEGACY_WALLETS_STORAGE_KEY_V4,
  PUBLIC_WALLETS_STORAGE_KEY
} from './vault-store.mjs';

export const VAULT_MIGRATION_MARKER_KEY = 'near_ca_vault_migration_v1';

export class LegacyMigrationError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'LegacyMigrationError';
    this.code = code;
  }
}

function parseLegacyJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new LegacyMigrationError('MIGRATION_LEGACY_EMPTY', 'legacy wallet storage is empty');
  }
  try {
    return JSON.parse(raw);
  } catch (_) {
    throw new LegacyMigrationError('MIGRATION_LEGACY_JSON_INVALID', 'legacy wallet storage is not valid JSON');
  }
}

function normalizeLegacyState(parsed) {
  if (Array.isArray(parsed)) {
    return {
      wallets: parsed,
      activeWalletId: parsed[0] && parsed[0].id ? parsed[0].id : null
    };
  }
  if (parsed && typeof parsed === 'object' && Array.isArray(parsed.wallets)) {
    return parsed;
  }
  throw new LegacyMigrationError('MIGRATION_LEGACY_SHAPE_INVALID', 'legacy wallet state must contain a wallets array');
}

function walletId(wallet) {
  return wallet && wallet.id !== undefined && wallet.id !== null ? String(wallet.id) : '';
}

function assertSameSecrets(actual, expected) {
  const actualWallets = actual && Array.isArray(actual.wallets) ? actual.wallets : [];
  const expectedWallets = expected && Array.isArray(expected.wallets) ? expected.wallets : [];
  if (actualWallets.length !== expectedWallets.length) {
    throw new LegacyMigrationError('MIGRATION_VERIFY_FAILED', 'wallet count changed after encryption round-trip');
  }
  for (let i = 0; i < expectedWallets.length; i += 1) {
    const a = actualWallets[i] || {};
    const e = expectedWallets[i] || {};
    if (walletId(a) !== walletId(e)) {
      throw new LegacyMigrationError('MIGRATION_VERIFY_FAILED', 'wallet id changed after encryption round-trip');
    }
    const keys = new Set([...Object.keys(a), ...Object.keys(e)]);
    for (const key of keys) {
      if (key === 'id') continue;
      if (JSON.stringify(a[key]) !== JSON.stringify(e[key])) {
        throw new LegacyMigrationError('MIGRATION_VERIFY_FAILED', `wallet secret changed after encryption round-trip: ${walletId(e)}.${key}`);
      }
    }
  }
}

/**
 * @param {Object} config
 * @param {{getItem(k:string):string|null,setItem(k:string,v:string):void,removeItem(k:string):void}} config.storage
 * @param {ReturnType<import('./vault-store.mjs').createVaultStore>} config.vaultStore
 * @param {(state:any) => {publicState:any, secretPayload:any}} config.splitWalletState Domain 注入
 * @param {() => number} [config.now]
 */
export function createLegacyWalletMigration({ storage, vaultStore, splitWalletState, now = () => Date.now() } = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new LegacyMigrationError('MIGRATION_STORAGE_REQUIRED', 'storage adapter is required');
  }
  if (!vaultStore) {
    throw new LegacyMigrationError('MIGRATION_VAULT_REQUIRED', 'vaultStore is required');
  }
  if (typeof splitWalletState !== 'function') {
    throw new LegacyMigrationError('MIGRATION_SPLITTER_REQUIRED', 'splitWalletState must be injected');
  }

  function readLegacy() {
    const primary = storage.getItem(LEGACY_WALLETS_STORAGE_KEY);
    if (primary) return { raw: primary, sourceKey: LEGACY_WALLETS_STORAGE_KEY };
    const legacy = storage.getItem(LEGACY_WALLETS_STORAGE_KEY_V4);
    if (legacy) return { raw: legacy, sourceKey: LEGACY_WALLETS_STORAGE_KEY_V4 };
    return null;
  }

  function plan() {
    const legacy = readLegacy();
    if (!legacy) {
      throw new LegacyMigrationError('MIGRATION_NO_LEGACY', 'no legacy wallet storage found');
    }
    const parsed = parseLegacyJson(legacy.raw);
    const state = normalizeLegacyState(parsed);
    const { publicState, secretPayload } = splitWalletState(state);
    return {
      sourceKey: legacy.sourceKey,
      publicState,
      secretPayload,
      activeWalletId: publicState.activeWalletId || null,
      walletCount: Array.isArray(publicState.wallets) ? publicState.wallets.length : 0
    };
  }

  function getStatus() {
    return {
      vaultInitialized: vaultStore.isInitialized(),
      publicStateExists: Boolean(storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)),
      legacyExists: Boolean(storage.getItem(LEGACY_WALLETS_STORAGE_KEY) || storage.getItem(LEGACY_WALLETS_STORAGE_KEY_V4)),
      confirmed: Boolean(storage.getItem(VAULT_MIGRATION_MARKER_KEY))
    };
  }

  async function migrate() {
    if (vaultStore.isInitialized()) {
      if (storage.getItem(PUBLIC_WALLETS_STORAGE_KEY)) {
        return { alreadyMigrated: true, ...getStatus() };
      }
      throw new LegacyMigrationError('MIGRATION_STATE_INCONSISTENT', 'vault exists but public state is missing');
    }

    const migrationPlan = plan();
    try {
      await vaultStore.initialize(migrationPlan.secretPayload);
      // 真正验证“密文能解回”，而不是只看 initialize 成功。
      vaultStore.lock();
      const decrypted = await vaultStore.unlock();
      assertSameSecrets(decrypted, migrationPlan.secretPayload);
      storage.setItem(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(migrationPlan.publicState));
      storage.setItem(VAULT_MIGRATION_MARKER_KEY, JSON.stringify({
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
        await vaultStore.destroy();
      } catch (_) {
        /* ignore rollback errors */
      }
      storage.removeItem(PUBLIC_WALLETS_STORAGE_KEY);
      storage.removeItem(VAULT_MIGRATION_MARKER_KEY);
      if (err instanceof LegacyMigrationError || (err && err.code)) throw err;
      throw new LegacyMigrationError('MIGRATION_FAILED', err && err.message ? err.message : 'legacy migration failed');
    }
  }

  /** App 启动确认迁移成功后调用；只有这里才删除旧明文。 */
  function confirm() {
    if (!storage.getItem(VAULT_MIGRATION_MARKER_KEY)) {
      throw new LegacyMigrationError('MIGRATION_NOT_READY', 'migration marker is missing; run migrate() first');
    }
    storage.removeItem(LEGACY_WALLETS_STORAGE_KEY);
    storage.removeItem(LEGACY_WALLETS_STORAGE_KEY_V4);
    storage.removeItem(VAULT_MIGRATION_MARKER_KEY);
    return { confirmed: true, legacyRemoved: true };
  }

  return {
    plan,
    getStatus,
    migrate,
    confirm
  };
}
