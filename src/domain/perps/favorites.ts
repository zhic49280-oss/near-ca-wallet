// Domain 层 · Perps 自选合约（Watchlist）存储协议
// 纯函数 + 注入 storage 端口（浏览器 localStorage / 测试 fake），
// 依赖规则：不依赖 UI / State / Chains / Infra —— UI 层负责注入 storage 并订阅变化。

import { normalizePerpFavorites, togglePerpFavoriteCoin } from './format.ts';

/** 注入的存储端口（localStorage 兼容，允许缺方法）。 */
export interface PerpFavoritesStorage {
  getItem?: (key: string) => string | null;
  setItem?: (key: string, value: string) => void;
}

/** 与旧分片 160-perps-core 完全一致的自选持久化 key（不可改，否则用户自选丢失）。 */
export const PERP_FAVORITES_STORAGE_KEY = 'near_ca_perp_favorites_v1';

/** 首次使用（无本地存储）时的默认自选，与 010-i18n-dict 的 state 默认值保持一致。 */
export const DEFAULT_PERP_FAVORITES: readonly string[] = Object.freeze(['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:CRCL']);

function safeGetItem(storage: PerpFavoritesStorage | null | undefined): string | null {
  if (!storage || typeof storage.getItem !== 'function') return null;
  try {
    return storage.getItem(PERP_FAVORITES_STORAGE_KEY);
  } catch (_) {
    return null;
  }
}

/**
 * 读取自选：损坏/缺失/非数组一律回落默认自选（绝不抛错阻断列表渲染）。
 */
export function readPerpFavorites(storage: PerpFavoritesStorage | null | undefined): string[] {
  const raw = safeGetItem(storage);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizePerpFavorites(parsed);
    } catch (_) {}
  }
  return [...DEFAULT_PERP_FAVORITES];
}

/**
 * 写自选：统一去重 + 过滤空值后落盘，返回真正写入的列表。
 */
export function writePerpFavorites(storage: PerpFavoritesStorage | null | undefined, list: unknown): string[] {
  const clean = normalizePerpFavorites(list);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(PERP_FAVORITES_STORAGE_KEY, JSON.stringify(clean));
    } catch (_) {}
  }
  return clean;
}

/**
 * 收藏/取消收藏并落盘：新收藏置顶，取消则移除（顺序语义与 togglePerpFavoriteCoin 一致）。
 */
export function togglePerpFavoriteInStorage(
  storage: PerpFavoritesStorage | null | undefined,
  coin: unknown
): { list: string[]; added: boolean } {
  const res = togglePerpFavoriteCoin({ favorites: readPerpFavorites(storage), coin });
  return { list: writePerpFavorites(storage, res.list), added: res.added };
}

/**
 * 判断某合约是否在自选内：精确匹配优先，其次忽略大小写（与旧 162 列表渲染口径一致）。
 */
export function isPerpFavoriteInList(list: unknown, coin: unknown): boolean {
  const target = String(coin || '').trim();
  if (!target) return false;
  const source: unknown[] = Array.isArray(list) ? list : [];
  if (source.includes(target)) return true;
  const upper = target.toUpperCase();
  return source.some((item) => String(item || '').toUpperCase() === upper);
}
