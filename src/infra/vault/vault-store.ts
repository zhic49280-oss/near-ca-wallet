// 基础设施层 · Vault 存储与锁定生命周期
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
//
// 职责边界：
// - 本模块只负责“加密信封的读写 + 解锁/锁定状态”；
// - 钱包记录如何拆成 public/secret 属于 Domain；
// - 生物识别/Keychain/Keystore 由 cipher 实现（原生插件或 Web 降级）。
//
// 类型口径：storageKey/metaKey、meta 字段（v/createdAt/updatedAt）与 all 错误码逐字保留；
// cipher 由调用方注入，密钥句柄按 unknown 透传（不同 cipher 返回 CryptoKey 或原生会话句柄）。

import { isVaultEnvelope } from './envelope.ts';

export const VAULT_STORAGE_KEY = 'near_ca_vault_v1';
export const VAULT_META_KEY = 'near_ca_vault_meta_v1';
export const PUBLIC_WALLETS_STORAGE_KEY = 'near_ca_wallet_public_v1';
export const LEGACY_WALLETS_STORAGE_KEY = 'near_ca_wallets_v1';
export const LEGACY_WALLETS_STORAGE_KEY_V4 = 'pearl_user_wallets_v4';

export class VaultStoreError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'VaultStoreError';
    this.code = code;
  }
}

/** 存储适配器端口（与 localStorage 一致；Node 侧由内存实现喂给测试）。 */
export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Vault 元信息（读盘后不保证形状，只透传给调用方）。 */
export interface VaultMeta {
  v?: number;
  createdAt?: number;
  updatedAt?: number;
  [key: string]: unknown;
}

/** cipher 端口：密钥句柄与信封都按 unknown 透传（Web= CryptoKey / Native= 会话句柄）。 */
export interface VaultCipher {
  createKey(): Promise<unknown>;
  getKey(): Promise<unknown>;
  hasKey?(): Promise<boolean>;
  deleteKey?(): Promise<void>;
  encrypt(key: unknown, payload: unknown): Promise<unknown>;
  decrypt(key: unknown, envelope: unknown): Promise<unknown>;
  lock?(): unknown;
}

/** VaultStore 配置（缺 storage/cipher 时与原实现一样抛稳定错误码）。 */
export interface VaultStoreOptions {
  storage?: StorageAdapter;
  cipher?: VaultCipher | null;
  now?: () => number;
  storageKey?: string;
  metaKey?: string;
}

/** 可吞掉 async 副作用的判定：只有真带 catch 的 thenable 才挂空拒绝处理器。 */
function hasCatch(value: unknown): value is { catch(handler: () => void): unknown } {
  return Boolean(value) && typeof (value as { catch?: unknown }).catch === 'function';
}

/** 测试/Node 用内存存储；接口与 localStorage 一致。 */
export function createMemoryStorage(initial: Record<string, string> = {}): StorageAdapter & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(String(key)) ? (map.get(String(key)) as string) : null;
    },
    setItem(key: string, value: string) {
      map.set(String(key), String(value));
    },
    removeItem(key: string) {
      map.delete(String(key));
    },
    dump() {
      return Object.fromEntries(map.entries());
    }
  };
}

/** 浏览器/WebView 的 localStorage 适配器。 */
export function createLocalStorageAdapter(
  storage: StorageAdapter | null = typeof globalThis !== 'undefined' ? globalThis.localStorage : null
): StorageAdapter {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new VaultStoreError('VAULT_STORAGE_UNAVAILABLE', 'localStorage is unavailable');
  }
  return {
    getItem(key: string) {
      return storage.getItem(String(key));
    },
    setItem(key: string, value: string) {
      storage.setItem(String(key), String(value));
    },
    removeItem(key: string) {
      storage.removeItem(String(key));
    }
  };
}

/**
 * VaultStore 入口：storage 为 localStorage 形状适配器，cipher 至少实现 createKey/encrypt/decrypt，
 * 可选 getKey/hasKey/deleteKey/lock（与 native-cipher / key-provider 的端口一致）。
 */
export function createVaultStore({
  storage,
  cipher,
  now = () => Date.now(),
  storageKey = VAULT_STORAGE_KEY,
  metaKey = VAULT_META_KEY
}: VaultStoreOptions = {}) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new VaultStoreError('VAULT_STORAGE_REQUIRED', 'storage adapter is required');
  }
  if (!cipher || typeof cipher.createKey !== 'function' || typeof cipher.encrypt !== 'function' || typeof cipher.decrypt !== 'function') {
    throw new VaultStoreError('VAULT_CIPHER_REQUIRED', 'cipher is required');
  }

  // 参数收窄不会带进内部闭包，这里用别名固化已校验过的适配器与 cipher（纯类型处理，行为不变）。
  const adapter: StorageAdapter = storage;
  const cipherPort: VaultCipher = cipher;

  let cache: unknown = null;
  let sessionKey: unknown = null;
  let unlockedAt = 0;

  function timestamp(): number {
    return Number(now()) || Date.now();
  }

  function isInitialized(): boolean {
    return Boolean(adapter.getItem(storageKey));
  }

  function readEnvelope(): unknown {
    const raw = adapter.getItem(storageKey);
    if (!raw) {
      throw new VaultStoreError('VAULT_NOT_INITIALIZED', 'vault has not been initialized');
    }
    let parsed: unknown;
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

  async function initialize(payload: unknown): Promise<unknown> {
    if (isInitialized()) {
      throw new VaultStoreError('VAULT_ALREADY_INITIALIZED', 'vault already exists');
    }
    const key = await cipherPort.createKey();
    const envelope = await cipherPort.encrypt(key, payload);
    const ts = timestamp();
    adapter.setItem(storageKey, JSON.stringify(envelope));
    adapter.setItem(metaKey, JSON.stringify({ v: 1, createdAt: ts, updatedAt: ts }));
    cache = payload;
    sessionKey = key;
    unlockedAt = ts;
    return envelope;
  }

  async function unlock(): Promise<unknown> {
    if (cache) return cache;
    const envelope = readEnvelope();
    const key = await cipherPort.getKey();
    let payload: unknown;
    try {
      payload = await cipherPort.decrypt(key, envelope);
    } catch (err) {
      cache = null;
      sessionKey = null;
      unlockedAt = 0;
      if (err && (err as { code?: unknown }).code) throw err;
      throw new VaultStoreError('VAULT_DECRYPT_FAILED', err && (err as Error).message ? (err as Error).message : 'vault decryption failed');
    }
    cache = payload;
    sessionKey = key;
    unlockedAt = timestamp();
    return payload;
  }

  function lock(): void {
    cache = null;
    sessionKey = null;
    unlockedAt = 0;
    if (typeof cipherPort.lock === 'function') {
      try {
        const maybePromise = cipherPort.lock();
        if (hasCatch(maybePromise)) maybePromise.catch(() => {});
      } catch (_) {
        /* ignore */
      }
    }
  }

  function isUnlocked(): boolean {
    return Boolean(cache);
  }

  function read(): unknown {
    if (!cache) {
      throw new VaultStoreError('VAULT_LOCKED', 'vault is locked');
    }
    return cache;
  }

  async function write(payload: unknown): Promise<unknown> {
    if (!cache) {
      throw new VaultStoreError('VAULT_LOCKED', 'vault is locked');
    }
    const key = sessionKey || await cipherPort.getKey();
    const envelope = await cipherPort.encrypt(key, payload);
    const ts = timestamp();
    adapter.setItem(storageKey, JSON.stringify(envelope));
    const previous = getMeta();
    adapter.setItem(metaKey, JSON.stringify({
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
   * 与 unlock() 不同：不调用 cipherPort.getKey()，所以不会再次触发生物识别。
   */
  async function verifyRoundTrip(): Promise<boolean> {
    if (!cache || !sessionKey) {
      throw new VaultStoreError('VAULT_LOCKED', 'vault is locked');
    }
    const envelope = readEnvelope();
    let decrypted: unknown;
    try {
      decrypted = await cipherPort.decrypt(sessionKey, envelope);
    } catch (err) {
      if (err && (err as { code?: unknown }).code) throw err;
      throw new VaultStoreError('VAULT_VERIFY_FAILED', err && (err as Error).message ? (err as Error).message : 'vault round-trip decrypt failed');
    }
    if (JSON.stringify(decrypted) !== JSON.stringify(cache)) {
      throw new VaultStoreError('VAULT_VERIFY_FAILED', 'vault round-trip payload mismatch');
    }
    return true;
  }

  function getMeta(): VaultMeta | null {
    const raw = adapter.getItem(metaKey);
    if (!raw) return null;
    try {
      const meta: unknown = JSON.parse(raw);
      return meta && typeof meta === 'object' ? (meta as VaultMeta) : null;
    } catch (_) {
      return null;
    }
  }

  async function destroy(): Promise<void> {
    adapter.removeItem(storageKey);
    adapter.removeItem(metaKey);
    cache = null;
    sessionKey = null;
    unlockedAt = 0;
    if (typeof cipherPort.deleteKey === 'function') {
      await cipherPort.deleteKey();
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
