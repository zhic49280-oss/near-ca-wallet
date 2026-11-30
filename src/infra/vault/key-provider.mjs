// 基础设施层 · Vault 密钥提供者
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
//
// Web 端：把不可导出的 CryptoKey 存进 IndexedDB（同源 JS 仍可在解锁时使用它，属于浏览器降级方案）。
// 原生端：后续由 NativeVault 插件用 Keychain/Keystore + 生物识别实现同一个 cipher 接口。

import { VaultCryptoError, decryptJson, encryptJson, generateVaultKey } from './envelope.mjs';

export class VaultKeyProviderError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'VaultKeyProviderError';
    this.code = code;
  }
}

/** 仅用于测试与受控场景：密钥只保存在内存里。 */
export function createMemoryKeyProvider(initialKey = null) {
  let key = initialKey || null;
  return {
    async getKey() {
      return key;
    },
    async setKey(next) {
      key = next || null;
    },
    async deleteKey() {
      key = null;
    },
    async hasKey() {
      return Boolean(key);
    }
  };
}

/**
 * 浏览器降级密钥提供者：IndexedDB 存 CryptoKey（不可导出）。
 * 这不是硬件保护；它只避免把原始密钥以明文写进 localStorage。
 */
export function createIndexedDbKeyProvider({
  indexedDB = typeof globalThis !== 'undefined' ? globalThis.indexedDB : null,
  dbName = 'near_ca_vault',
  storeName = 'keys',
  keyId = 'master'
} = {}) {
  if (!indexedDB) {
    throw new VaultKeyProviderError('VAULT_KEY_PROVIDER_UNAVAILABLE', 'IndexedDB is unavailable');
  }

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new VaultKeyProviderError('VAULT_KEY_DB_OPEN_FAILED', 'failed to open vault key database'));
    });
    return dbPromise;
  }

  async function withStore(mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      try {
        result = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(result && result.__request ? result.__request.result : result);
      tx.onerror = () => reject(new VaultKeyProviderError('VAULT_KEY_DB_IO_FAILED', 'vault key database operation failed'));
      tx.onabort = () => reject(new VaultKeyProviderError('VAULT_KEY_DB_IO_FAILED', 'vault key database operation aborted'));
    });
  }

  function requestResult(request) {
    return { __request: request };
  }

  return {
    async getKey() {
      const result = await withStore('readonly', (store) => requestResult(store.get(keyId)));
      return result || null;
    },
    async setKey(key) {
      await withStore('readwrite', (store) => requestResult(store.put(key, keyId)));
    },
    async deleteKey() {
      await withStore('readwrite', (store) => requestResult(store.delete(keyId)));
    },
    async hasKey() {
      return Boolean(await this.getKey());
    }
  };
}

/**
 * Web cipher：实现 VaultStore 需要的 createKey / getKey / encrypt / decrypt / deleteKey。
 * NativeVault 之后实现同一组方法即可替换。
 */
export function createWebCipher({ keyProvider, now = () => Date.now() } = {}) {
  if (!keyProvider) throw new VaultKeyProviderError('VAULT_KEY_PROVIDER_REQUIRED', 'keyProvider is required');

  return {
    async createKey() {
      const key = await generateVaultKey({ extractable: false });
      await keyProvider.setKey(key);
      return key;
    },
    async getKey() {
      const key = await keyProvider.getKey();
      if (!key) throw new VaultCryptoError('VAULT_KEY_NOT_FOUND', 'vault key is not available');
      return key;
    },
    async hasKey() {
      return keyProvider.hasKey();
    },
    async deleteKey() {
      return keyProvider.deleteKey();
    },
    async encrypt(key, payload) {
      return encryptJson(key, payload, { now });
    },
    async decrypt(key, envelope) {
      return decryptJson(key, envelope);
    }
  };
}
