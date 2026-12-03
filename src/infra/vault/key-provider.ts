// 基础设施层 · Vault 密钥提供者
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
//
// Web 端：把不可导出的 CryptoKey 存进 IndexedDB（同源 JS 仍可在解锁时使用它，属于浏览器降级方案）。
// 原生端：后续由 NativeVault 插件用 Keychain/Keystore + 生物识别实现同一个 cipher 接口。
//
// 类型口径：IndexedDB 库名/表名/键名（near_ca_vault/keys/master）与错误码逐字保留；
// 密钥句柄按 unknown 透传（Web= CryptoKey / Native= 会话句柄），不下沉任何私有密钥算法。

import { VaultCryptoError, decryptJson, encryptJson, generateVaultKey } from './envelope.ts';

export class VaultKeyProviderError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'VaultKeyProviderError';
    this.code = code;
  }
}

/** 密钥提供者端口（内存/IndexedDB/原生都可实现）。 */
export interface VaultKeyProvider {
  getKey(): Promise<unknown>;
  setKey(key: unknown): Promise<void>;
  deleteKey(): Promise<void>;
  hasKey(): Promise<boolean>;
}

/** 只包一层 IndexedDB 请求，让事务完成回调能取到 request.result。 */
interface RequestWrapper {
  __request: { result: unknown };
}

function isRequestWrapper(value: unknown): value is RequestWrapper {
  return Boolean(value) && Boolean((value as { __request?: unknown }).__request);
}

/** 仅用于测试与受控场景：密钥只保存在内存里。 */
export function createMemoryKeyProvider(initialKey: unknown = null) {
  let key: unknown = initialKey || null;
  return {
    async getKey(): Promise<unknown> {
      return key;
    },
    async setKey(next: unknown): Promise<void> {
      key = next || null;
    },
    async deleteKey(): Promise<void> {
      key = null;
    },
    async hasKey(): Promise<boolean> {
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
}: {
  indexedDB?: IDBFactory | null;
  dbName?: string;
  storeName?: string;
  keyId?: string;
} = {}): VaultKeyProvider {
  if (!indexedDB) {
    throw new VaultKeyProviderError('VAULT_KEY_PROVIDER_UNAVAILABLE', 'IndexedDB is unavailable');
  }

  // 参数收窄不进闭包：固化已校验的工厂（纯类型处理，行为不变）。
  const factory: IDBFactory = indexedDB;
  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = factory.open(dbName, 1);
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

  async function withStore(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => unknown): Promise<unknown> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result: unknown;
      try {
        result = fn(store);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(isRequestWrapper(result) ? result.__request.result : result);
      tx.onerror = () => reject(new VaultKeyProviderError('VAULT_KEY_DB_IO_FAILED', 'vault key database operation failed'));
      tx.onabort = () => reject(new VaultKeyProviderError('VAULT_KEY_DB_IO_FAILED', 'vault key database operation aborted'));
    });
  }

  function requestResult(request: { result: unknown }): RequestWrapper {
    return { __request: request };
  }

  return {
    async getKey(): Promise<unknown> {
      const result = await withStore('readonly', (store) => requestResult(store.get(keyId)));
      return result || null;
    },
    async setKey(key: unknown): Promise<void> {
      await withStore('readwrite', (store) => requestResult(store.put(key, keyId)));
    },
    async deleteKey(): Promise<void> {
      await withStore('readwrite', (store) => requestResult(store.delete(keyId)));
    },
    async hasKey(): Promise<boolean> {
      return Boolean(await this.getKey());
    }
  };
}

/**
 * Web cipher：实现 VaultStore 需要的 createKey / getKey / encrypt / decrypt / deleteKey。
 * NativeVault 之后实现同一组方法即可替换。
 */
export function createWebCipher({
  keyProvider,
  now = () => Date.now()
}: { keyProvider?: VaultKeyProvider | null; now?: () => number } = {}) {
  if (!keyProvider) throw new VaultKeyProviderError('VAULT_KEY_PROVIDER_REQUIRED', 'keyProvider is required');

  const provider: VaultKeyProvider = keyProvider;

  return {
    async createKey(): Promise<CryptoKey> {
      const key = await generateVaultKey({ extractable: false });
      await provider.setKey(key);
      return key;
    },
    async getKey(): Promise<CryptoKey> {
      const key = await provider.getKey();
      if (!key) throw new VaultCryptoError('VAULT_KEY_NOT_FOUND', 'vault key is not available');
      return key as CryptoKey;
    },
    async hasKey(): Promise<boolean> {
      return provider.hasKey();
    },
    async deleteKey(): Promise<void> {
      return provider.deleteKey();
    },
    async encrypt(key: CryptoKey, payload: unknown): Promise<unknown> {
      return encryptJson(key, payload, { now });
    },
    async decrypt(key: CryptoKey, envelope: unknown): Promise<unknown> {
      return decryptJson(key, envelope);
    }
  };
}
