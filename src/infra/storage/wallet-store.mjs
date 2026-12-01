// Infra · 钱包 / 联系人 / 自选表的存储载荷整形。
// 只负责“哪一段字节该读、读到的东西该怎么解析、写盘时该拆成哪几段”，
// 业务判定（能否写、写哪个模式、投影是否安全）全部留在 Domain（src/domain/wallet/session.mjs）。
// 这里绝不把 secret 暂存到任何模块级变量；secret 只作为参数透传给调用方注入的写入函数。

import { STORAGE_KEYS } from './keys.mjs';
import { toStore, safeGet, readJson, writeJson, isPlainObject } from './local-store.mjs';

/**
 * 一次性读出钱包相关的全部原始块，供 Domain 的 planWalletLoad 判定来源。
 * hasPrimaryBlob / hasLegacyBlob 用 `!== null`（空串也算“有块”），与旧实现一致。
 */
export function readWalletSnapshot(store) {
  const handle = toStore(store);
  const publicRaw = safeGet(handle, STORAGE_KEYS.publicWallets);
  const vaultRaw = safeGet(handle, STORAGE_KEYS.vault);
  const primaryRaw = safeGet(handle, STORAGE_KEYS.wallets);
  const legacyRaw = safeGet(handle, STORAGE_KEYS.legacyWallets);
  return {
    publicRaw,
    primaryRaw,
    legacyRaw,
    hasVaultBlob: Boolean(vaultRaw),
    hasPublicBlob: Boolean(publicRaw),
    hasPrimaryBlob: primaryRaw !== null,
    hasLegacyBlob: legacyRaw !== null
  };
}

/** 按 Domain 计划的来源挑原始串：vault_public / legacy_fallback / legacy_primary，其余一律 null。 */
export function selectWalletRaw(snapshot, source) {
  if (!isPlainObject(snapshot)) return null;
  if (source === 'vault_public') return snapshot.publicRaw === undefined ? null : snapshot.publicRaw;
  if (source === 'legacy_fallback') return snapshot.legacyRaw === undefined ? null : snapshot.legacyRaw;
  if (source === 'legacy_primary') return snapshot.primaryRaw === undefined ? null : snapshot.primaryRaw;
  return null;
}

/** 旧明文解析：非法 JSON 视为“没有数据”（catching 在 Domain 的 fail-closed 判定之前完成）。 */
export function parseWalletPayload(rawJson, parse = true) {
  if (parse !== true || typeof rawJson !== 'string' || rawJson === '') return null;
  try {
    const parsed = JSON.parse(rawJson);
    return parsed === undefined ? null : parsed;
  } catch (_) {
    return null;
  }
}

/** 记录列表归一：{ wallets: [...] } 或裸数组都接受，其余返回空数组。 */
export function walletRecordsOf(parsed) {
  if (parsed && Array.isArray(parsed.wallets)) return parsed.wallets;
  if (Array.isArray(parsed)) return parsed;
  return [];
}

/** 旧明文里声明的 activeWalletId（裸数组没有该字段）。 */
export function requestedWalletIdOf(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  return parsed.activeWalletId;
}

/**
 * vault 模式的 public 块拆分：严格 JSON.parse（与旧实现一致，损坏的 public 块必须整体失败而不是静默清空），
 * 然后由 Domain 的 splitWalletState 拆成 public 投影，这里只取出 wallets / activeWalletId。
 */
export function splitPublicWalletState(splitWalletState, publicRaw) {
  if (typeof splitWalletState !== 'function') throw new TypeError('splitWalletState unavailable');
  const split = splitWalletState(JSON.parse(publicRaw));
  const publicState = split && split.publicState ? split.publicState : null;
  const wallets = publicState && Array.isArray(publicState.wallets) ? publicState.wallets : [];
  const activeWalletId = (publicState && publicState.activeWalletId) || (wallets[0] && wallets[0].id) || null;
  return { publicState, wallets, activeWalletId };
}

/** 旧明文模式写盘（浏览器无原生 vault 时的既有路径）。 */
export function writePlaintextWalletPayload(store, payload) {
  if (!isPlainObject(payload)) return false;
  return writeJson(toStore(store), STORAGE_KEYS.wallets, payload);
}

/**
 * vault 模式写盘：public 块落盘，secret 块按调用方判定（writeSecret）异步交给注入的写入函数。
 * secret 不经过任何返回值/模块状态，只在本次调用内透传；写入失败不抛给 UI（与旧实现同）。
 */
export function writeVaultWalletSplit(store, { publicState, secretPayload = null, writeSecret = false, writeSecretPayload = null } = {}) {
  const savedPublic = writeJson(toStore(store), STORAGE_KEYS.publicWallets, publicState);
  if (writeSecret === true && secretPayload && typeof writeSecretPayload === 'function') {
    Promise.resolve(writeSecretPayload(secretPayload)).catch(() => {});
  }
  return savedPublic;
}

/** 迁移成功后清掉旧明文钱包块（只有 Domain 判定 shouldPersist 且写盘成功时才调用）。 */
export function pruneLegacyWalletBlob(store) {
  return toStore(store).remove(STORAGE_KEYS.legacyWallets);
}

/**
 * 联系人读取：优先新键，缺失时回退旧键并标记 migrated。
 * 空串按“有块但内容为空”处理（旧实现用 `raw === null` 判断，这里保持同一口径）。
 */
export function readContactsSnapshot(store) {
  const handle = toStore(store);
  const primary = safeGet(handle, STORAGE_KEYS.contacts);
  if (primary !== null) return { raw: primary, migrated: false };
  const legacy = safeGet(handle, STORAGE_KEYS.legacyContacts);
  return { raw: legacy, migrated: Boolean(legacy) };
}

export function writeContactsPayload(store, contacts) {
  return writeJson(toStore(store), STORAGE_KEYS.contacts, contacts || []);
}

export function pruneLegacyContactsBlob(store) {
  return toStore(store).remove(STORAGE_KEYS.legacyContacts);
}

/** 自选代币：非数组 / 空块 / 损坏块一律回到默认列表（每次返回新数组，调用方可直接改）。 */
export function readFavoriteTokenIds(store, defaults = []) {
  const fallback = () => (Array.isArray(defaults) ? [...defaults] : []);
  const parsed = readJson(toStore(store), STORAGE_KEYS.favoriteTokens, null);
  if (!Array.isArray(parsed)) return fallback();
  return parsed.map((item) => String(item || '').trim()).filter(Boolean);
}

export function writeFavoriteTokenIds(store, ids) {
  return writeJson(toStore(store), STORAGE_KEYS.favoriteTokens, Array.isArray(ids) ? ids : []);
}
