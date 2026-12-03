// 基础设施层 · Vault 运行时组合
// 依赖规则：不得依赖 UI / Domain / Chains。wallet 拆分函数由组合根注入。
//
// 生产路径：NativeVault plugin（Keystore/Keychain + 生物识别）。
// 浏览器开发路径：IndexedDB 非导出 CryptoKey（只避免明文，不是硬件保护）。
//
// 类型口径：模式判定（native 优先 / web 降级）、写入顺序与“旧明文只在成功后删除”的语义逐字保留。

import { createNativeCipher } from './native-cipher.ts';
import type { NativeVaultPlugin } from './native-cipher.ts';
import { createIndexedDbKeyProvider, createWebCipher } from './key-provider.ts';
import { createLegacyWalletMigration } from './legacy-migration.ts';
import type { WalletSplit } from './legacy-migration.ts';
import {
  LEGACY_WALLETS_STORAGE_KEY,
  LEGACY_WALLETS_STORAGE_KEY_V4,
  PUBLIC_WALLETS_STORAGE_KEY,
  createVaultStore
} from './vault-store.ts';
import type { StorageAdapter, VaultCipher } from './vault-store.ts';

export class VaultRuntimeError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'VaultRuntimeError';
    this.code = code;
  }
}

/** createVaultRuntime 配置（nativePlugin 缺省即走 Web 降级）。 */
export interface VaultRuntimeOptions {
  nativePlugin?: NativeVaultPlugin | null;
  storage?: StorageAdapter;
  splitWalletState?: (state: unknown) => WalletSplit;
  cipher?: VaultCipher | null;
  now?: () => number;
  unlockReason?: string;
}

/**
 * Vault 运行时入口：nativePlugin 有则走 NativeVault，否则 Web 降级（IndexedDB 非导出密钥）；
 * storage 为 localStorage 形状适配器，splitWalletState 由 Domain 注入，cipher 仅测试注入。
 */
export function createVaultRuntime({
  nativePlugin = null,
  storage,
  splitWalletState,
  cipher = null,
  now = () => Date.now(),
  unlockReason = 'Unlock Nexus Wallet'
}: VaultRuntimeOptions = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new VaultRuntimeError('VAULT_STORAGE_REQUIRED', 'storage adapter is required');
  }
  if (typeof splitWalletState !== 'function') {
    throw new VaultRuntimeError('VAULT_SPLITTER_REQUIRED', 'splitWalletState must be injected');
  }

  // 参数收窄不进闭包：固化已校验的端口（纯类型处理，行为不变）。
  const adapter: StorageAdapter = storage;
  const splitter: (state: unknown) => WalletSplit = splitWalletState;

  let mode = 'web';
  let activeCipher: VaultCipher | null = cipher;
  if (!activeCipher) {
    if (nativePlugin) {
      mode = 'native';
      activeCipher = createNativeCipher({ plugin: nativePlugin, unlockReason });
    } else {
      try {
        activeCipher = createWebCipher({
          keyProvider: createIndexedDbKeyProvider(),
          now
        });
      } catch (err) {
        throw new VaultRuntimeError('VAULT_WEB_UNAVAILABLE', err && (err as Error).message ? (err as Error).message : 'web vault key provider unavailable');
      }
    }
  }

  const store = createVaultStore({ storage: adapter, cipher: activeCipher, now });
  const migration = createLegacyWalletMigration({ storage: adapter, vaultStore: store, splitWalletState: splitter, now });
  let secretPayloadCache: unknown = null;

  async function migrateFromLegacy() {
    const result = await migration.migrate();
    if (result && result.migrated) {
      secretPayloadCache = store.read();
    }
    return result;
  }

  /**
   * 新用户 onboarding（创建/导入钱包）用：把当前状态里的 secret 加密进 Vault，
   * 只把 public 写进 PUBLIC_WALLETS_STORAGE_KEY，然后删掉旧明文 key。
   * 与 migrateFromLegacy 的区别：不读旧明文，直接以当前内存状态为源。
   */
  async function initializeFromState(state: unknown) {
    const { publicState, secretPayload } = splitter(state);
    if (store.isInitialized()) {
      if (!store.isUnlocked()) {
        throw new VaultRuntimeError('VAULT_LOCKED', 'vault must be unlocked before writing secrets');
      }
      await store.write(secretPayload);
    } else {
      await store.initialize(secretPayload);
    }
    // 真解密一次落盘信封，确认 secret 没有在写入过程中丢字段。
    await store.verifyRoundTrip();
    adapter.setItem(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(publicState));
    secretPayloadCache = secretPayload;
    // Vault 已是唯一真源：旧明文不能留着（否则“加密了但明文还在”等于没加密）。
    adapter.removeItem(LEGACY_WALLETS_STORAGE_KEY);
    adapter.removeItem(LEGACY_WALLETS_STORAGE_KEY_V4);
    return {
      initialized: true,
      mode,
      walletCount: Array.isArray(publicState.wallets) ? publicState.wallets.length : 0,
      activeWalletId: publicState.activeWalletId || null
    };
  }

  async function unlock() {
    const payload = await store.unlock();
    secretPayloadCache = payload;
    return payload;
  }

  function lock(): void {
    store.lock();
    secretPayloadCache = null;
  }

  async function writeSecretPayload(payload: unknown) {
    const envelope = await store.write(payload);
    secretPayloadCache = payload;
    return envelope;
  }

  return {
    mode,
    isInitialized: () => store.isInitialized(),
    isUnlocked: () => store.isUnlocked(),
    getStatus: () => migration.getStatus(),
    migrateFromLegacy,
    initializeFromState,
    confirm: () => migration.confirm(),
    unlock,
    lock,
    getSecretPayload: () => secretPayloadCache,
    writeSecretPayload,
    destroy: async () => {
      await store.destroy();
      secretPayloadCache = null;
    }
  };
}
