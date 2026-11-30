// 基础设施层 · Vault 运行时组合
// 依赖规则：不得依赖 UI / Domain / Chains。wallet 拆分函数由组合根注入。
//
// 生产路径：NativeVault plugin（Keystore/Keychain + 生物识别）。
// 浏览器开发路径：IndexedDB 非导出 CryptoKey（只避免明文，不是硬件保护）。

import { createNativeCipher } from './native-cipher.mjs';
import { createIndexedDbKeyProvider, createWebCipher } from './key-provider.mjs';
import { createLegacyWalletMigration } from './legacy-migration.mjs';
import {
  LEGACY_WALLETS_STORAGE_KEY,
  LEGACY_WALLETS_STORAGE_KEY_V4,
  PUBLIC_WALLETS_STORAGE_KEY,
  createVaultStore
} from './vault-store.mjs';

export class VaultRuntimeError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'VaultRuntimeError';
    this.code = code;
  }
}

/**
 * @param {Object} config
 * @param {Object|null} [config.nativePlugin] Capacitor NativeVault plugin
 * @param {{getItem(k:string):string|null,setItem(k:string,v:string):void,removeItem(k:string):void}} config.storage
 * @param {(state:any) => {publicState:any, secretPayload:any}} config.splitWalletState
 * @param {Object|null} [config.cipher] 仅测试注入；生产不传
 * @param {() => number} [config.now]
 * @param {string} [config.unlockReason]
 */
export function createVaultRuntime({
  nativePlugin = null,
  storage,
  splitWalletState,
  cipher = null,
  now = () => Date.now(),
  unlockReason = 'Unlock Nexus Wallet'
} = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new VaultRuntimeError('VAULT_STORAGE_REQUIRED', 'storage adapter is required');
  }
  if (typeof splitWalletState !== 'function') {
    throw new VaultRuntimeError('VAULT_SPLITTER_REQUIRED', 'splitWalletState must be injected');
  }

  let mode = 'web';
  let activeCipher = cipher;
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
        throw new VaultRuntimeError('VAULT_WEB_UNAVAILABLE', err && err.message ? err.message : 'web vault key provider unavailable');
      }
    }
  }

  const store = createVaultStore({ storage, cipher: activeCipher, now });
  const migration = createLegacyWalletMigration({ storage, vaultStore: store, splitWalletState, now });
  let secretPayloadCache = null;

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
  async function initializeFromState(state) {
    const { publicState, secretPayload } = splitWalletState(state);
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
    storage.setItem(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(publicState));
    secretPayloadCache = secretPayload;
    // Vault 已是唯一真源：旧明文不能留着（否则“加密了但明文还在”等于没加密）。
    storage.removeItem(LEGACY_WALLETS_STORAGE_KEY);
    storage.removeItem(LEGACY_WALLETS_STORAGE_KEY_V4);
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

  function lock() {
    store.lock();
    secretPayloadCache = null;
  }

  async function writeSecretPayload(payload) {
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
