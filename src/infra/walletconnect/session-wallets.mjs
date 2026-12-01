// Infra · WalletConnect 会话 topic → walletId 缓存（localStorage 持久化 + 多标签页变更检测）。
// 边界：归一化与剪枝规则由 Domain 注入（Infra 不依赖上层）；本模块只做读写与变更检测，
// 不碰 UI / 私钥 / 网络。

/**
 * @param {object} opts
 * @param {string} opts.storageKey localStorage 键名
 * @param {object|null} [opts.storage] 注入的 storage（缺省用 localStorage）
 * @param {(raw: object) => object} [opts.normalize] 形状归一（Domain 注入）
 * @param {(map: object, liveTopics: Set<string>) => { removedTopics: string[] }} [opts.prune] 剪枝（Domain 注入）
 */
export function createWcSessionWalletStore({
  storageKey,
  storage = null,
  normalize = (raw) => (raw && typeof raw === 'object' ? raw : {}),
  prune = null
} = {}) {
  const map = {};
  const resolveStorage = () => storage || (typeof localStorage !== 'undefined' ? localStorage : null);

  function readRaw() {
    const s = resolveStorage();
    try {
      return s && typeof s.getItem === 'function' ? (s.getItem(storageKey) || '') : '';
    } catch (_) {
      return '';
    }
  }

  function readPersisted() {
    const raw = readRaw();
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return normalize(parsed) || {};
    } catch (_) {}
    return {};
  }

  let lastStorage = resolveStorage();
  let lastRaw = readRaw();
  Object.assign(map, readPersisted());

  /** 多标签页同步：storage 引用或原文变化时整表重载；返回实时映射（调用方只读遍历）。 */
  function sync() {
    const s = resolveStorage();
    if (!s || typeof s.getItem !== 'function') return map;
    const raw = readRaw();
    if (s !== lastStorage || raw !== lastRaw) {
      lastStorage = s;
      lastRaw = raw;
      for (const key of Object.keys(map)) delete map[key];
      Object.assign(map, readPersisted());
    }
    return map;
  }

  function save() {
    const s = resolveStorage();
    try {
      if (s && typeof s.setItem === 'function') {
        const serialized = JSON.stringify(map);
        s.setItem(storageKey, serialized);
        lastStorage = s;
        lastRaw = serialized;
      }
    } catch (_) {}
  }

  function set(topic, walletId) {
    if (!topic || !walletId) return false;
    map[String(topic)] = String(walletId);
    return true;
  }

  function remove(topic) {
    if (!topic || !Object.prototype.hasOwnProperty.call(map, String(topic))) return false;
    delete map[String(topic)];
    return true;
  }

  /** 按 DApp 侧真实会话列表剪枝；有删除时落盘，返回被删的 topic 列表。 */
  function pruneToLive(liveTopics) {
    if (typeof prune !== 'function') return { removedTopics: [] };
    const result = prune(map, liveTopics instanceof Set ? liveTopics : new Set(liveTopics || [])) || {};
    const removedTopics = Array.isArray(result.removedTopics) ? result.removedTopics : [];
    for (const topic of removedTopics) delete map[topic];
    if (removedTopics.length > 0) save();
    return { removedTopics };
  }

  return { map, sync, save, set, remove, pruneToLive };
}
