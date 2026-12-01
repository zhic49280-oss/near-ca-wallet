// Infra 层 · DApp 连接/断开记录的持久化（只碰 storage，不认识钱包也不认识连接语义）。
// 传进来的 storage 由调用方注入（生产用 localStorage，测试用内存桩）。
// 边界：本模块不校验业务含义，只做「读→数组 / 写→JSON」，非法键由 Domain 的 normalizer 过滤。

const DEFAULT_CONNECTED_KEY = 'near_ca_dapp_connections_v1';
const DEFAULT_DISCONNECTED_KEY = 'near_ca_dapp_disconnected_v1';

function safeGetItem(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const raw = storage.getItem(key);
    return raw === undefined ? null : raw;
  } catch (_) {
    return null;
  }
}

function safeSetItem(storage, key, value) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(key, value);
    return true;
  } catch (_) {
    return false;
  }
}

function parseArray(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
  } catch (_) {
    return [];
  }
}

/**
 * 连接记录仓库：读出的永远是字符串数组（脏 JSON 退化成空数组，不抛错、不兜底造假数据）。
 */
export function createDappOriginStore({
  storage = null,
  connectedKey = DEFAULT_CONNECTED_KEY,
  disconnectedKey = DEFAULT_DISCONNECTED_KEY
} = {}) {
  return {
    connectedKey,
    disconnectedKey,
    load() {
      return {
        connected: parseArray(safeGetItem(storage, connectedKey)),
        disconnected: parseArray(safeGetItem(storage, disconnectedKey))
      };
    },
    save({ connected = [], disconnected = [] } = {}) {
      const okConnected = safeSetItem(storage, connectedKey, JSON.stringify((Array.isArray(connected) ? connected : []).map((x) => String(x))));
      const okDisconnected = safeSetItem(storage, disconnectedKey, JSON.stringify((Array.isArray(disconnected) ? disconnected : []).map((x) => String(x))));
      return okConnected && okDisconnected;
    }
  };
}

/** 运行时 storage 失效（隐私模式/原生 WebView 重建）时用：引用变了才需要重读。 */
export function resolveDappStorage(host, lastRef) {
  const candidate = host && host.localStorage ? host.localStorage : null;
  if (!candidate) return { storage: null, changed: false };
  return { storage: candidate, changed: candidate !== lastRef };
}
