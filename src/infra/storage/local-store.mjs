// Infra · 本地存储最小适配层（浏览器 localStorage / 内存实现 / 上层注入句柄）。
// 只认识“键 -> 字符串”，不认识任何业务字段；任何异常都降级为 null / false，绝不把
// QuotaExceeded、SecurityError 之类抛给 Domain 或 UI。
//
// Store 句柄接口：{ get(key) -> string|null, set(key, value) -> boolean, remove(key) -> boolean,
//                   keys() -> string[], adapter }
// 旧分片把自己的 safeStorageGet/Set/Remove 包成句柄传进来，从而保留原有的
// 配额回收与 STORAGE_TOPIC_MAP 主题广播语义。

export const WC_SESSION_KEY_PREFIX = 'wc@2:';

function emptyStore() {
  return {
    isAvailable: () => false,
    get: () => null,
    set: () => false,
    remove: () => false,
    keys: () => [],
    adapter: null
  };
}

function buildStore(adapter) {
  if (!adapter || typeof adapter.getItem !== 'function') return emptyStore();
  return {
    isAvailable() {
      return true;
    },
    get(key) {
      try {
        return adapter.getItem(key);
      } catch (_) {
        return null;
      }
    },
    set(key, value) {
      try {
        if (typeof adapter.setItem !== 'function') return false;
        const result = adapter.setItem(key, value);
        return result === undefined ? true : result !== false;
      } catch (_) {
        return false;
      }
    },
    remove(key) {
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
        const out = [];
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

function globalAdapter() {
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
export function createLocalStore(adapter = undefined) {
  return buildStore(adapter === undefined ? globalAdapter() : adapter);
}

/**
 * 动态 localStorage 句柄：每次读写都重新探测全局（与旧经典脚本 `typeof localStorage !== 'undefined'`
 * 的逐调用判定一致）。经典脚本迁移到 ESM 单例后必须用它，否则模块求值早于测试/宿主注入 storage 时会永久降级内存。
 */
export function createDynamicLocalStore() {
  return {
    isAvailable() {
      return Boolean(globalAdapter());
    },
    get(key) {
      return buildStore(globalAdapter()).get(key);
    },
    set(key, value) {
      return buildStore(globalAdapter()).set(key, value);
    },
    remove(key) {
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
export function createMemoryStore(initial = null) {
  const map = new Map();
  if (initial && typeof initial === 'object') {
    for (const [key, value] of Object.entries(initial)) map.set(String(key), String(value));
  }
  return {
    get: (key) => (map.has(key) ? map.get(key) : null),
    set: (key, value) => {
      map.set(String(key), String(value));
      return true;
    },
    remove: (key) => {
      map.delete(String(key));
      return true;
    },
    keys: () => Array.from(map.keys()),
    adapter: null,
    _map: map
  };
}

/** 接受 Store 句柄或裸 adapter（getItem/setItem），返回 Store 句柄；null 返回空句柄。 */
export function toStore(candidate) {
  if (!candidate) return emptyStore();
  if (typeof candidate.get === 'function' && typeof candidate.set === 'function' && typeof candidate.remove === 'function') {
    return candidate;
  }
  if (typeof candidate.getItem === 'function') return buildStore(candidate);
  return emptyStore();
}

export function safeGet(store, key) {
  if (!key) return null;
  return toStore(store).get(key);
}

export function safeSet(store, key, value) {
  if (!key) return false;
  return toStore(store).set(key, value);
}

export function safeRemove(store, key) {
  if (!key) return false;
  return toStore(store).remove(key);
}

/** JSON 容错解析：空串 / 非法 JSON / 'null' 一律返回 fallback，绝不抛。 */
export function parseJson(raw, fallback = null) {
  if (typeof raw !== 'string' || raw === '') return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch (_) {
    return fallback;
  }
}

export function readJson(store, key, fallback = null) {
  return parseJson(safeGet(store, key), fallback);
}

export function writeJson(store, key, value) {
  if (value === undefined) return false;
  let raw;
  try {
    raw = JSON.stringify(value);
  } catch (_) {
    return false;
  }
  if (raw === undefined) return false;
  return safeSet(store, key, raw);
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 是否存在真实 WalletConnect 会话（'{}' / '[]' 这类空壳不算）。 */
export function hasWalletConnectSessions(store = undefined) {
  const handle = toStore(store === undefined ? createLocalStore() : store);
  for (const key of handle.keys()) {
    if (!key.startsWith(WC_SESSION_KEY_PREFIX) || !key.includes('session')) continue;
    const value = handle.get(key);
    if (value && value !== '{}' && value !== '[]') return true;
  }
  return false;
}
