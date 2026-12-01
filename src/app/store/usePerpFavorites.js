import { useState, useEffect } from 'preact/hooks';
import {
  PERP_FAVORITES_STORAGE_KEY,
  DEFAULT_PERP_FAVORITES,
  readPerpFavorites,
  writePerpFavorites,
  togglePerpFavoriteInStorage,
  isPerpFavoriteInList
} from '../../domain/perps/favorites.mjs';

/**
 * Perps 自选（Watchlist）前端单源：Domain 负责存储协议，这里负责注入 localStorage 与变更通知。
 * 读取语义与旧分片一致：每次取 storage 真实值（外部写入/多标签页不会读到旧快照），
 * 只用 JSON 快照避免同一帧重复规范化。
 * 旧分片里的 state.perp.favoriteCoins 只写不读（无消费者），故不再镜像旧全局状态；
 * UI 全局耦合门禁（check:ui-globals）也要求新 UI 代码不新增 NearCA* 全局引用。
 */

let _cache = null;
let _snapshotJson = null;
const _listeners = new Set();

function getStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch (_) {}
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch (_) {}
  return null;
}

function commit(list) {
  _cache = list;
  _snapshotJson = JSON.stringify(list);
  _listeners.forEach((fn) => {
    try {
      fn(list);
    } catch (_) {}
  });
  return list;
}

/** 读取当前自选（真实值来自 storage；损坏/缺失回落默认自选）。 */
export function readPerpFavoritesShared() {
  const list = readPerpFavorites(getStorage()) || [...DEFAULT_PERP_FAVORITES];
  const json = JSON.stringify(list);
  if (json !== _snapshotJson) {
    _snapshotJson = json;
    _cache = list;
  }
  return _cache;
}

/** 覆盖写入自选并通知订阅者（返回规范化后的列表）。 */
export function writePerpFavoritesShared(list) {
  return commit(writePerpFavorites(getStorage(), list));
}

/** 收藏/取消收藏并通知订阅者；新收藏置顶。 */
export function togglePerpFavoriteShared(coin) {
  return commit(togglePerpFavoriteInStorage(getStorage(), coin).list);
}

/** 是否自选（精确 + 忽略大小写，与旧列表渲染口径一致）。 */
export function isPerpFavorite(coin) {
  return isPerpFavoriteInList(readPerpFavoritesShared(), coin);
}

/** 订阅自选变化；返回取消订阅函数。 */
export function subscribePerpFavorites(fn) {
  if (typeof fn !== 'function') return () => {};
  _listeners.add(fn);
  return () => { _listeners.delete(fn); };
}

/** 测试 / 热重载用：清空进程内快照。 */
export function resetPerpFavoritesCache() {
  _cache = null;
  _snapshotJson = null;
}

/**
 * Preact hook：每次渲染读取真实自选，自选变更通知触发重绘
 * （不再是“旧分片整页 renderPerpView 之后才刷出星标”）。
 */
export function usePerpFavorites() {
  const [, bump] = useState(0);
  useEffect(() => subscribePerpFavorites(() => bump((n) => n + 1)), []);
  const favorites = readPerpFavoritesShared();
  return {
    favorites,
    isFavorite: (coin) => isPerpFavoriteInList(favorites, coin),
    toggleFavorite: togglePerpFavoriteShared
  };
}

/** 旧分片 160-perps-core 通过 NearCAFramework.perpFavorites 委托到这里（浏览器侧唯一实现）。 */
export const perpFavoritesApi = {
  storageKey: PERP_FAVORITES_STORAGE_KEY,
  read: readPerpFavoritesShared,
  write: writePerpFavoritesShared,
  toggle: togglePerpFavoriteShared,
  isFavorite: isPerpFavorite,
  subscribe: subscribePerpFavorites
};

export default perpFavoritesApi;
