// Infra · WalletConnect 会话 topic → walletId 缓存（localStorage 持久化 + 多标签页变更检测）。
// 边界：归一化与剪枝规则由 Domain 注入（Infra 不依赖上层）；本模块只做读写与变更检测，
// 不碰 UI / 私钥 / 网络。
//
// 类型口径：映射表按 Record<string, unknown> 存（walletId 由 Domain 决定形状）；
// 多标签页判定（storage 引用或原文变化才整表重载）与迁移前逐字一致。

/** 会话钱包缓存表的读取/剪枝端口（Domain 注入）。 */
export interface WcSessionWalletMap {
  [topic: string]: unknown;
}

/** 归一化端口：把落盘 JSON 修成 Domain 认可的形状。 */
export type WcSessionNormalize = (raw: WcSessionWalletMap) => WcSessionWalletMap;

/** 剪枝端口：按 DApp 真实会话列表删掉过期 topic。 */
export type WcSessionPrune = (
  map: WcSessionWalletMap,
  liveTopics: Set<string>
) => { removedTopics?: string[] };

/** 最小存储端口（浏览器为 localStorage，测试可注入 Map 适配器）。 */
interface SessionStorageLike {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
}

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
  normalize = (raw: WcSessionWalletMap) => (raw && typeof raw === 'object' ? raw : {}),
  prune = null
}: {
  storageKey?: string;
  storage?: SessionStorageLike | null;
  normalize?: WcSessionNormalize;
  prune?: WcSessionPrune | null;
} = {}) {
  // 调用方必传键名；缺省时保持迁移前语义（undefined 直接透传给 storage）。
  const key: string = storageKey as string;
  const map: WcSessionWalletMap = {};
  const resolveStorage = (): SessionStorageLike | null =>
    storage || (typeof localStorage !== 'undefined' ? localStorage : null);

  function readRaw(): string {
    const s = resolveStorage();
    try {
      return s && typeof s.getItem === 'function' ? (s.getItem(key) || '') : '';
    } catch (_) {
      return '';
    }
  }

  function readPersisted(): WcSessionWalletMap {
    const raw = readRaw();
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return normalize(parsed as WcSessionWalletMap) || {};
      }
    } catch (_) {}
    return {};
  }

  let lastStorage = resolveStorage();
  let lastRaw = readRaw();
  Object.assign(map, readPersisted());

  /** 多标签页同步：storage 引用或原文变化时整表重载；返回实时映射（调用方只读遍历）。 */
  function sync(): WcSessionWalletMap {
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

  function save(): void {
    const s = resolveStorage();
    try {
      if (s && typeof s.setItem === 'function') {
        const serialized = JSON.stringify(map);
        s.setItem(key, serialized);
        lastStorage = s;
        lastRaw = serialized;
      }
    } catch (_) {}
  }

  function set(topic: unknown, walletId: unknown): boolean {
    if (!topic || !walletId) return false;
    map[String(topic)] = String(walletId);
    return true;
  }

  function remove(topic: unknown): boolean {
    if (!topic || !Object.prototype.hasOwnProperty.call(map, String(topic))) return false;
    delete map[String(topic)];
    return true;
  }

  /** 按 DApp 侧真实会话列表剪枝；有删除时落盘，返回被删的 topic 列表。 */
  function pruneToLive(liveTopics: unknown): { removedTopics: string[] } {
    if (typeof prune !== 'function') return { removedTopics: [] };
    const live = liveTopics instanceof Set ? (liveTopics as Set<string>) : new Set((liveTopics || []) as Iterable<string>);
    const result = prune(map, live) || {};
    const removedTopics = Array.isArray(result.removedTopics) ? result.removedTopics : [];
    for (const topic of removedTopics) delete map[topic];
    if (removedTopics.length > 0) save();
    return { removedTopics };
  }

  return { map, sync, save, set, remove, pruneToLive };
}
