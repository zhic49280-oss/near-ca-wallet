// 基础设施层 · Vault 运行时组合
// 依赖规则：不得依赖 UI / Domain / Chains。wallet 拆分函数由组合根注入。
//
// 生产路径：NativeVault plugin（Keystore/Keychain + 生物识别）。
// 浏览器开发路径：IndexedDB 非导出 CryptoKey（只避免明文，不是硬件保护）。

import { createNativeCipher } from './native-cipher.mjs';
import { createIndexedDbKeyProvider, createWebCipher } from './key-provider.mjs';
import { createLegacyWalletMigration } from './legacy-migration.mjs';
import { createVaultStore } from './vault-store.mjs';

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
  let secretPayload = null;

  async function migrateFromLegacy() {
    const result = await migration.migrate();
    if (result && result.migrated) {
      secretPayload = store.read();
    }
    return result;
  }

  async function unlock() {
    const payload = await store.unlock();
    secretPayload = payload;
    return payload;
  }

  function lock() {
    store.lock();
    secretPayload = null;
  }

  async function writeSecretPayload(payload) {
    const envelope = await store.write(payload);
    secretPayload = payload;
    return envelope;
  }

  return {
    mode,
    isInitialized: () => store.isInitialized(),
    isUnlocked: () => store.isUnlocked(),
    getStatus: () => migration.getStatus(),
    migrateFromLegacy,
    confirm: () => migration.confirm(),
    unlock,
    lock,
    getSecretPayload: () => secretPayload,
    writeSecretPayload,
    destroy: async () => {
      await store.destroy();
      secretPayload = null;
    }
  };
}
