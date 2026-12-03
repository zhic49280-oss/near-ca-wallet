// Infra · 本地存储最小适配层（浏览器 localStorage / 内存实现 / 上层注入句柄）。
// 只认识“键 -> 字符串”，不认识任何业务字段；任何异常都降级为 null / false，绝不把
// QuotaExceeded、SecurityError 之类抛给 Domain 或 UI。
//
// Store 句柄接口：{ get(key) -> string|null, set(key, value) -> boolean, remove(key) -> boolean,
//                   keys() -> string[], adapter }
// 旧分片把自己的 safeStorageGet/Set/Remove 包成句柄传进来，从而保留原有的
// 配额回收与 STORAGE_TOPIC_MAP 主题广播语义。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 值域固定为字符串：写入前 String() 归一化，读取只返回 string | null（与迁移前一致）。
// - 形参用 StoreLike 描述「Store 句柄 or 裸 Storage」，两种历史入参都可传入，运行期仍靠 typeof 判定。
// - 所有 try/catch 降级路径原样保留：存储不可用绝不抛给上层。

export const WC_SESSION_KEY_PREFIX = 'wc@2:';

/** 裸存储适配器（localStorage 或形状一致的对象）。 */
export interface StorageAdapterLike {
  getItem(key: string): string | null | undefined;
  setItem?(key: string, value: string): unknown;
  removeItem?(key: string): unknown;
  readonly length?: number;
  key?(index: number): string | null;
}

/** Store 句柄：本地存储的唯一内部契约。 */
export interface StoreHandle {
  isAvailable(): boolean;
  /** 与迁移前一致：直接返回 adapter.getItem 的结果（历史 adapter 可能给 undefined）。 */
  get(key: string): string | null | undefined;
  set(key: string, value: string): boolean;
  remove(key: string): boolean;
  keys(): string[];
  adapter: StorageAdapterLike | null;
}

/** 内存句柄（单测用）：形状与迁移前一致（无 isAvailable），额外暴露 _map 便于断言。 */
export interface MemoryStore {
  get(key: string): string | null;
  set(key: string, value: string): boolean;
  remove(key: string): boolean;
  keys(): string[];
  adapter: StorageAdapterLike | null;
  _map: Map<string, string>;
}

/** 可接受的存储入参：完整句柄、裸 adapter，或二者混合的历史对象。 */
export interface StoreLike {
  get?(key: string): string | null | undefined;
  set?(key: string, value: string): boolean;
  remove?(key: string): boolean;
  getItem?(key: string): string | null;
  setItem?(key: string, value: string): unknown;
  removeItem?(key: string): unknown;
  length?: number;
  key?(index: number): string | null;
  adapter?: StorageAdapterLike | null;
}

function emptyStore(): StoreHandle {
  return {
    isAvailable: () => false,
    get: () => null,
    set: () => false,
    remove: () => false,
    keys: () => [],
    adapter: null
  };
}

function buildStore(adapter: StorageAdapterLike | null | undefined): StoreHandle {
  if (!adapter || typeof adapter.getItem !== 'function') return emptyStore();
  return {
    isAvailable() {
      return true;
    },
    get(key: string) {
      try {
        return adapter.getItem(key);
      } catch (_) {
        return null;
      }
    },
    set(key: string, value: string) {
      try {
        if (typeof adapter.setItem !== 'function') return false;
        const result = adapter.setItem(key, value);
        return result === undefined ? true : result !== false;
      } catch (_) {
        return false;
      }
    },
    remove(key: string) {
      try {
        if (typeof adapter.removeItem !== 'function') return false;
        adapter.removeItem(key);
        return true;
      } catch (_) {
        return false;
      }
    },
    keys() {
      try {
        if (typeof adapter.length !== 'number' || typeof adapter.key !== 'function') return [];
        const out: string[] = [];
        for (let i = 0; i < adapter.length; i += 1) {
          const key = adapter.key(i);
          if (typeof key === 'string') out.push(key);
        }
        return out;
      } catch (_) {
        return [];
      }
    },
    adapter
  };
}

function globalAdapter(): StorageAdapterLike | null {
  try {
    if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
      return localStorage;
    }
  } catch (_) {
    // 隐私模式 / 沙箱里访问 localStorage 会抛，直接当作不可用。
  }
  return null;
}

/** 浏览器 localStorage 句柄（每次调用重新探测，方便测试替换 globalThis.localStorage）。 */
export function createLocalStore(adapter: StorageAdapterLike | null | undefined = undefined): StoreHandle {
  return buildStore(adapter === undefined ? globalAdapter() : adapter);
}

/**
 * 动态 localStorage 句柄：每次读写都重新探测全局（与旧经典脚本 `typeof localStorage !== 'undefined'`
 * 的逐调用判定一致）。经典脚本迁移到 ESM 单例后必须用它，否则模块求值早于测试/宿主注入 storage 时会永久降级内存。
 */
export function createDynamicLocalStore(): StoreHandle {
  return {
    isAvailable() {
      return Boolean(globalAdapter());
    },
    get(key: string) {
      return buildStore(globalAdapter()).get(key);
    },
    set(key: string, value: string) {
      return buildStore(globalAdapter()).set(key, value);
    },
    remove(key: string) {
      return buildStore(globalAdapter()).remove(key);
    },
    keys() {
      return buildStore(globalAdapter()).keys();
    },
    get adapter() {
      return globalAdapter();
    }
  };
}

/** 内存句柄：单测与迁移演练用，形状与 localStorage 完全一致（值为字符串）。 */
export function createMemoryStore(initial: Record<string, unknown> | null = null): MemoryStore {
  const map = new Map<string, string>();
  if (initial && typeof initial === 'object') {
    for (const [key, value] of Object.entries(initial)) map.set(String(key), String(value));
  }
  return {
    get: (key: string) => (map.has(key) ? (map.get(key) as string) : null),
    set: (key: string, value: string) => {
      map.set(String(key), String(value));
      return true;
    },
    remove: (key: string) => {
      map.delete(String(key));
      return true;
    },
    keys: () => Array.from(map.keys()),
    adapter: null,
    _map: map
  };
}

/** 接受 Store 句柄或裸 adapter（getItem/setItem），返回 Store 句柄；null 返回空句柄。 */
export function toStore(candidate: StoreLike | null | undefined): StoreHandle {
  if (!candidate) return emptyStore();
  if (typeof candidate.get === 'function' && typeof candidate.set === 'function' && typeof candidate.remove === 'function') {
    return candidate as unknown as StoreHandle;
  }
  if (typeof candidate.getItem === 'function') return buildStore(candidate as StorageAdapterLike);
  return emptyStore();
}

export function safeGet(
  store: StoreLike | null | undefined,
  key: string | null | undefined
): string | null | undefined {
  if (!key) return null;
  return toStore(store).get(key);
}

export function safeSet(
  store: StoreLike | null | undefined,
  key: string | null | undefined,
  value: string
): boolean {
  if (!key) return false;
  return toStore(store).set(key, value);
}

export function safeRemove(store: StoreLike | null | undefined, key: string | null | undefined): boolean {
  if (!key) return false;
  return toStore(store).remove(key);
}

/** JSON 容错解析：空串 / 非法 JSON / 'null' 一律返回 fallback，绝不抛。 */
export function parseJson<T>(raw: unknown, fallback: T = null as unknown as T): T {
  if (typeof raw !== 'string' || raw === '') return fallback;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch (_) {
    return fallback;
  }
}

export function readJson<T>(
  store: StoreLike | null | undefined,
  key: string | null | undefined,
  fallback: T = null as unknown as T
): T {
  return parseJson(safeGet(store, key), fallback);
}

export function writeJson(store: StoreLike | null | undefined, key: string | null | undefined, value: unknown): boolean {
  if (value === undefined) return false;
  let raw: string | undefined;
  try {
    raw = JSON.stringify(value);
  } catch (_) {
    return false;
  }
  if (raw === undefined) return false;
  return safeSet(store, key, raw);
}

export function isPlainObject(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 是否存在真实 WalletConnect 会话（'{}' / '[]' 这类空壳不算）。 */
export function hasWalletConnectSessions(store: StoreLike | null | undefined = undefined): boolean {
  const handle = toStore(store === undefined ? createLocalStore() : store);
  for (const key of handle.keys()) {
    if (!key.startsWith(WC_SESSION_KEY_PREFIX) || !key.includes('session')) continue;
    const value = handle.get(key);
    if (value && value !== '{}' && value !== '[]') return true;
  }
  return false;
}
