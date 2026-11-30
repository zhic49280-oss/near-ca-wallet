// 基础设施层 · Vault 存储与锁定生命周期
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
//
// 职责边界：
// - 本模块只负责“加密信封的读写 + 解锁/锁定状态”；
// - 钱包记录如何拆成 public/secret 属于 Domain；
// - 生物识别/Keychain/Keystore 由 cipher 实现（原生插件或 Web 降级）。

import { isVaultEnvelope } from './envelope.mjs';

export const VAULT_STORAGE_KEY = 'near_ca_vault_v1';
export const VAULT_META_KEY = 'near_ca_vault_meta_v1';
export const PUBLIC_WALLETS_STORAGE_KEY = 'near_ca_wallet_public_v1';
export const LEGACY_WALLETS_STORAGE_KEY = 'near_ca_wallets_v1';
export const LEGACY_WALLETS_STORAGE_KEY_V4 = 'pearl_user_wallets_v4';

export class VaultStoreError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'VaultStoreError';
    this.code = code;
  }
}

/** 测试/Node 用内存存储；接口与 localStorage 一致。 */
export function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(String(key)) ? map.get(String(key)) : null;
    },
    setItem(key, value) {
      map.set(String(key), String(value));
    },
    removeItem(key) {
      map.delete(String(key));
    },
    dump() {
      return Object.fromEntries(map.entries());
    }
  };
}

/** 浏览器/WebView 的 localStorage 适配器。 */
export function createLocalStorageAdapter(
  storage = typeof globalThis !== 'undefined' ? globalThis.localStorage : null
) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new VaultStoreError('VAULT_STORAGE_UNAVAILABLE', 'localStorage is unavailable');
  }
  return {
    getItem(key) {
      return storage.getItem(String(key));
    },
    setItem(key, value) {
      storage.setItem(String(key), String(value));
    },
    removeItem(key) {
      storage.removeItem(String(key));
    }
  };
}

/**
 * @param {Object} config
 * @param {{getItem(k:string):string|null,setItem(k:string,v:string):void,removeItem(k:string):void}} config.storage
 * @param {{createKey():Promise<any>,getKey():Promise<any>,hasKey?():Promise<boolean>,deleteKey?():Promise<void>,encrypt(key:any,payload:any):Promise<any>,decrypt(key:any,envelope:any):Promise<any>}} config.cipher
 * @param {() => number} [config.now]
 */
export function createVaultStore({
  storage,
  cipher,
  now = () => Date.now(),
  storageKey = VAULT_STORAGE_KEY,
  metaKey = VAULT_META_KEY
} = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new VaultStoreError('VAULT_STORAGE_REQUIRED', 'storage adapter is required');
  }
  if (!cipher || typeof cipher.createKey !== 'function' || typeof cipher.encrypt !== 'function' || typeof cipher.decrypt !== 'function') {
    throw new VaultStoreError('VAULT_CIPHER_REQUIRED', 'cipher is required');
  }

  let cache = null;
  let sessionKey = null;
  let unlockedAt = 0;

  function timestamp() {
    return Number(now()) || Date.now();
  }

  function isInitialized() {
    return Boolean(storage.getItem(storageKey));
  }

  function readEnvelope() {
    const raw = storage.getItem(storageKey);
    if (!raw) {
      throw new VaultStoreError('VAULT_NOT_INITIALIZED', 'vault has not been initialized');
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      throw new VaultStoreError('VAULT_CORRUPTED', 'vault envelope is not valid JSON');
    }
    if (!isVaultEnvelope(parsed)) {
      throw new VaultStoreError('VAULT_CORRUPTED', 'vault envelope is malformed');
    }
    return parsed;
  }

  async function initialize(payload) {
    if (isInitialized()) {
      throw new VaultStoreError('VAULT_ALREADY_INITIALIZED', 'vault already exists');
    }
    const key = await cipher.createKey();
    const envelope = await cipher.encrypt(key, payload);
    const ts = timestamp();
    storage.setItem(storageKey, JSON.stringify(envelope));
    storage.setItem(metaKey, JSON.stringify({ v: 1, createdAt: ts, updatedAt: ts }));
    cache = payload;
    sessionKey = key;
    unlockedAt = ts;
    return envelope;
  }

  async function unlock() {
    if (cache) return cache;
    const envelope = readEnvelope();
    const key = await cipher.getKey();
    let payload;
    try {
      payload = await cipher.decrypt(key, envelope);
    } catch (err) {
      cache = null;
      sessionKey = null;
      unlockedAt = 0;
      if (err && err.code) throw err;
      throw new VaultStoreError('VAULT_DECRYPT_FAILED', err && err.message ? err.message : 'vault decryption failed');
    }
    cache = payload;
    sessionKey = key;
    unlockedAt = timestamp();
    return payload;
  }

  function lock() {
    cache = null;
    sessionKey = null;
    unlockedAt = 0;
    if (typeof cipher.lock === 'function') {
      try {
        const maybePromise = cipher.lock();
        if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(() => {});
      } catch (_) {
        /* ignore */
      }
    }
  }

  function isUnlocked() {
    return Boolean(cache);
  }

  function read() {
    if (!cache) {
      throw new VaultStoreError('VAULT_LOCKED', 'vault is locked');
    }
    return cache;
  }

  async function write(payload) {
    if (!cache) {
      throw new VaultStoreError('VAULT_LOCKED', 'vault is locked');
    }
    const key = sessionKey || await cipher.getKey();
    const envelope = await cipher.encrypt(key, payload);
    const ts = timestamp();
    storage.setItem(storageKey, JSON.stringify(envelope));
    const previous = getMeta();
    storage.setItem(metaKey, JSON.stringify({
      v: 1,
      createdAt: previous && previous.createdAt ? previous.createdAt : ts,
      updatedAt: ts
    }));
    cache = payload;
    sessionKey = key;
    return envelope;
  }

  /**
   * 用当前会话密钥真正解密一次已落盘的信封，确认“写进去的能解回”。
   * 与 unlock() 不同：不调用 cipher.getKey()，所以不会再次触发生物识别。
   */
  async function verifyRoundTrip() {
    if (!cache || !sessionKey) {
      throw new VaultStoreError('VAULT_LOCKED', 'vault is locked');
    }
    const envelope = readEnvelope();
    let decrypted;
    try {
      decrypted = await cipher.decrypt(sessionKey, envelope);
    } catch (err) {
      if (err && err.code) throw err;
      throw new VaultStoreError('VAULT_VERIFY_FAILED', err && err.message ? err.message : 'vault round-trip decrypt failed');
    }
    if (JSON.stringify(decrypted) !== JSON.stringify(cache)) {
      throw new VaultStoreError('VAULT_VERIFY_FAILED', 'vault round-trip payload mismatch');
    }
    return true;
  }

  function getMeta() {
    const raw = storage.getItem(metaKey);
    if (!raw) return null;
    try {
      const meta = JSON.parse(raw);
      return meta && typeof meta === 'object' ? meta : null;
    } catch (_) {
      return null;
    }
  }

  async function destroy() {
    storage.removeItem(storageKey);
    storage.removeItem(metaKey);
    cache = null;
    sessionKey = null;
    unlockedAt = 0;
    if (typeof cipher.deleteKey === 'function') {
      await cipher.deleteKey();
    }
  }

  return {
    storageKey,
    metaKey,
    isInitialized,
    initialize,
    unlock,
    lock,
    isUnlocked,
    read,
    write,
    verifyRoundTrip,
    getMeta,
    destroy,
    get unlockedAt() {
      return unlockedAt;
    }
  };
}
