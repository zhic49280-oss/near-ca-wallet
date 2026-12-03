// Infra · 在途闪兑订单的分键存储与旧公共键迁移（从 caches.ts 拆出，保持单文件职责）。
//
// 类型口径：订单载荷来自上层（形状由 Domain 决定），这里只按对象读写；emit/assign/clear 三个
// 编排信号与迁移前逐字一致，分键 <=> 公共键的读写次序不变。

import { STORAGE_KEYS, activeSwapOrderKey } from './keys.ts';
import { toStore, parseJson } from './local-store.ts';
import type { StoreLike } from './local-store.ts';

/** 在途订单（Infra 只关心 walletId / createdAt 与整体 JSON 往返）。 */
export interface SwapOrderRecord {
  walletId?: string;
  createdAt?: number | string;
  [key: string]: unknown;
}

/** saveActiveSwapOrderRecord 的编排信号：只有分键写/删时为 true。 */
export interface SwapOrderSaveResult {
  emit: boolean;
}

/** loadActiveSwapOrderRecord 的编排信号。 */
export interface SwapOrderLoadResult {
  order: SwapOrderRecord | null;
  assign: boolean;
  clear: boolean;
  emit: boolean;
}

/** clearSavedSwapOrderRecord 的编排信号。 */
export interface SwapOrderClearResult {
  emit: boolean;
}

/** saveActiveSwapOrderRecord 入参。 */
export interface SaveSwapOrderArgs {
  store?: StoreLike | null;
  order?: SwapOrderRecord | null;
  walletId?: unknown;
}

/** loadActiveSwapOrderRecord 入参。 */
export interface LoadSwapOrderArgs {
  store?: StoreLike | null;
  walletId?: unknown;
  currentWalletId?: unknown;
  now?: number;
}

/** clearSavedSwapOrderRecord 入参。 */
export interface ClearSwapOrderArgs {
  store?: StoreLike | null;
  walletId?: unknown;
}

export const SWAP_ORDER_TTL_MS = 24 * 3600_000;

/** 在途闪兑订单是否过期（createdAt 缺失视为未过期，与旧实现一致）。 */
export function isSwapOrderExpired(order: SwapOrderRecord | null | undefined, now = Date.now()): boolean {
  return Boolean(order && order.createdAt && (now - Number(order.createdAt) > SWAP_ORDER_TTL_MS));
}

/**
 * 写入在途订单（按钱包分键）。order 为空 = 清除当前钱包的订单。
 * 返回 { emit }：调用方据此决定是否 emitStateTopic('swap')（旧实现只在分键路径广播）。
 */
export function saveActiveSwapOrderRecord({ store, order = null, walletId = '' }: SaveSwapOrderArgs = {}): SwapOrderSaveResult {
  const handle = toStore(store);
  const wid = String(walletId === undefined || walletId === null ? '' : walletId).trim();
  if (!order || typeof order !== 'object') {
    const clearKey = activeSwapOrderKey(wid);
    if (clearKey === STORAGE_KEYS.activeSwapOrder) {
      handle.set(clearKey, '');
      return { emit: false };
    }
    handle.remove(clearKey);
    return { emit: true };
  }
  const targetWalletId = String(order.walletId || wid || '').trim();
  const storageKey = activeSwapOrderKey(targetWalletId);
  const payload = targetWalletId && !order.walletId ? { ...order, walletId: targetWalletId } : order;
  handle.set(storageKey, JSON.stringify(payload));
  return { emit: storageKey !== STORAGE_KEYS.activeSwapOrder };
}

/**
 * 读取在途订单，并完成旧公共键 -> 分键的迁移。
 * 返回 { order, assign, clear, emit }：
 * - assign=true 时调用方执行 `state.swap.activeOrder = order`；
 * - clear=true 表示当前内存里的订单属于别的钱包，必须清空；
 * - emit=true 表示发生了分键写/删，需要广播 'swap'。
 */
export function loadActiveSwapOrderRecord({
  store,
  walletId = '',
  currentWalletId = '',
  now = Date.now()
}: LoadSwapOrderArgs = {}): SwapOrderLoadResult {
  const handle = toStore(store);
  const targetWalletId = String(walletId === undefined || walletId === null ? '' : walletId).trim();
  const current = String(currentWalletId === undefined || currentWalletId === null ? '' : currentWalletId).trim();
  const idle: SwapOrderLoadResult = { order: null, assign: false, clear: false, emit: false };

  if (targetWalletId) {
    const perKey = activeSwapOrderKey(targetWalletId);
    const parsed = parseJson<SwapOrderRecord | null>(handle.get(perKey), null);
    if (parsed && typeof parsed === 'object' && parsed.createdAt) {
      if (isSwapOrderExpired(parsed, now)) {
        handle.remove(perKey);
        idle.emit = true;
      } else if (!parsed.walletId || parsed.walletId === targetWalletId) {
        const resolved = parsed.walletId ? parsed : { ...parsed, walletId: targetWalletId };
        return { order: resolved, assign: true, clear: false, emit: false };
      }
    }
  }

  const raw = handle.get(STORAGE_KEYS.activeSwapOrder);
  if (!raw) {
    if (targetWalletId && current && current !== targetWalletId) idle.clear = true;
    return idle;
  }
  const parsed = parseJson<SwapOrderRecord | null>(raw, null);
  if (!parsed || typeof parsed !== 'object' || !parsed.createdAt) return idle;

  if (isSwapOrderExpired(parsed, now)) {
    handle.set(STORAGE_KEYS.activeSwapOrder, '');
    return idle;
  }
  if (parsed.walletId && targetWalletId && parsed.walletId !== targetWalletId) {
    handle.set(activeSwapOrderKey(parsed.walletId), JSON.stringify(parsed));
    handle.set(STORAGE_KEYS.activeSwapOrder, '');
    if (current && current !== targetWalletId) idle.clear = true;
    return idle;
  }
  if (targetWalletId) {
    const migrated = parsed.walletId ? parsed : { ...parsed, walletId: targetWalletId };
    handle.set(activeSwapOrderKey(targetWalletId), JSON.stringify(migrated));
    handle.set(STORAGE_KEYS.activeSwapOrder, '');
    return { order: migrated, assign: true, clear: false, emit: true };
  }
  return { order: parsed, assign: true, clear: false, emit: false };
}

/** 清除当前钱包的在途订单（含公共键里属于本钱包的残留）。返回 { emit }。 */
export function clearSavedSwapOrderRecord({ store, walletId = '' }: ClearSwapOrderArgs = {}): SwapOrderClearResult {
  const handle = toStore(store);
  const targetWalletId = String(walletId === undefined || walletId === null ? '' : walletId).trim();
  const storageKey = activeSwapOrderKey(targetWalletId);
  let emit = false;
  if (storageKey === STORAGE_KEYS.activeSwapOrder) {
    handle.set(STORAGE_KEYS.activeSwapOrder, '');
  } else {
    handle.remove(storageKey);
    emit = true;
  }
  const rawLegacy = handle.get(STORAGE_KEYS.activeSwapOrder);
  if (rawLegacy) {
    const legacy = parseJson<SwapOrderRecord | null>(rawLegacy, null);
    if (!targetWalletId || !legacy || !legacy.walletId || legacy.walletId === targetWalletId) {
      handle.set(STORAGE_KEYS.activeSwapOrder, '');
    }
  }
  return { emit };
}
