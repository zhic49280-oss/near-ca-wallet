// Infra · 钱包 / 联系人 / 自选表的存储载荷整形。
// 只负责“哪一段字节该读、读到的东西该怎么解析、写盘时该拆成哪几段”，
// 业务判定（能否写、写哪个模式、投影是否安全）全部留在 Domain（src/domain/wallet/session.ts）。
// 这里绝不把 secret 暂存到任何模块级变量；secret 只作为参数透传给调用方注入的写入函数。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 解析结果统一按 unknown 返回，由 Domain 侧判定形状；`!== null` / Boolean() 的判定口径一字未改；
// - secret 仍然只在本函数调用期内透传，不进入任何模块级状态或返回值。

import { STORAGE_KEYS } from './keys.ts';
import { toStore, safeGet, readJson, writeJson, isPlainObject } from './local-store.ts';
import type { StoreLike } from './local-store.ts';

/** 钱包相关原始块快照（hasPrimaryBlob / hasLegacyBlob 用 `!== null` 判定）。 */
export interface WalletSnapshot {
  publicRaw: string | null | undefined;
  primaryRaw: string | null | undefined;
  legacyRaw: string | null | undefined;
  hasVaultBlob: boolean;
  hasPublicBlob: boolean;
  hasPrimaryBlob: boolean;
  hasLegacyBlob: boolean;
}

/** vault 拆分写盘入参。 */
export interface VaultSplitArgs {
  publicState?: unknown;
  secretPayload?: unknown;
  writeSecret?: boolean;
  writeSecretPayload?: ((payload: unknown) => unknown) | null;
}

/**
 * 一次性读出钱包相关的全部原始块，供 Domain 的 planWalletLoad 判定来源。
 * hasPrimaryBlob / hasLegacyBlob 用 `!== null`（空串也算“有块”），与旧实现一致。
 */
export function readWalletSnapshot(store: StoreLike | null | undefined): WalletSnapshot {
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
export function selectWalletRaw(snapshot: unknown, source: string): string | null | undefined {
  if (!isPlainObject(snapshot)) return null;
  const snap = snapshot as WalletSnapshot;
  if (source === 'vault_public') return snap.publicRaw === undefined ? null : snap.publicRaw;
  if (source === 'legacy_fallback') return snap.legacyRaw === undefined ? null : snap.legacyRaw;
  if (source === 'legacy_primary') return snap.primaryRaw === undefined ? null : snap.primaryRaw;
  return null;
}

/** 旧明文解析：非法 JSON 视为“没有数据”（catching 在 Domain 的 fail-closed 判定之前完成）。 */
export function parseWalletPayload(rawJson: unknown, parse = true): unknown {
  if (parse !== true || typeof rawJson !== 'string' || rawJson === '') return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return parsed === undefined ? null : parsed;
  } catch (_) {
    return null;
  }
}

/** 记录列表归一：{ wallets: [...] } 或裸数组都接受，其余返回空数组。 */
export function walletRecordsOf(parsed: unknown): unknown[] {
  if (parsed && Array.isArray((parsed as { wallets?: unknown }).wallets)) return (parsed as { wallets: unknown[] }).wallets;
  if (Array.isArray(parsed)) return parsed;
  return [];
}

/** 旧明文里声明的 activeWalletId（裸数组没有该字段）。 */
export function requestedWalletIdOf(parsed: unknown): unknown {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  return (parsed as { activeWalletId?: unknown }).activeWalletId;
}

/**
 * vault 模式的 public 块拆分：严格 JSON.parse（与旧实现一致，损坏的 public 块必须整体失败而不是静默清空），
 * 然后由 Domain 的 splitWalletState 拆成 public 投影，这里只取出 wallets / activeWalletId。
 */
export function splitPublicWalletState(
  splitWalletState: (raw: unknown) => unknown,
  publicRaw: string
): { publicState: unknown; wallets: unknown[]; activeWalletId: unknown } {
  if (typeof splitWalletState !== 'function') throw new TypeError('splitWalletState unavailable');
  const split = splitWalletState(JSON.parse(publicRaw));
  const publicState = split && (split as { publicState?: unknown }).publicState ? (split as { publicState: unknown }).publicState : null;
  const wallets = publicState && Array.isArray((publicState as { wallets?: unknown }).wallets)
    ? (publicState as { wallets: unknown[] }).wallets
    : [];
  const activeWalletId =
    (publicState && (publicState as { activeWalletId?: unknown }).activeWalletId) ||
    (wallets[0] && (wallets[0] as { id?: unknown }).id) ||
    null;
  return { publicState, wallets, activeWalletId };
}

/** 无 vault 时的公开投影写盘：只允许写 secret-free 的公开记录（调用方负责剥离并校验）。 */
export function writePublicWalletPayload(store: StoreLike | null | undefined, payload: unknown): boolean {
  if (!isPlainObject(payload)) return false;
  return writeJson(toStore(store), STORAGE_KEYS.wallets, payload);
}

/**
 * vault 模式写盘：public 块落盘，secret 块按调用方判定（writeSecret）异步交给注入的写入函数。
 * secret 不经过任何返回值/模块状态，只在本次调用内透传；写入失败不抛给 UI（与旧实现同）。
 */
export function writeVaultWalletSplit(
  store: StoreLike | null | undefined,
  { publicState, secretPayload = null, writeSecret = false, writeSecretPayload = null }: VaultSplitArgs = {}
): boolean {
  const savedPublic = writeJson(toStore(store), STORAGE_KEYS.publicWallets, publicState);
  if (writeSecret === true && secretPayload && typeof writeSecretPayload === 'function') {
    Promise.resolve(writeSecretPayload(secretPayload)).catch(() => {});
  }
  return savedPublic;
}

/** 迁移成功后清掉旧明文钱包块（只有 Domain 判定 shouldPersist 且写盘成功时才调用）。 */
export function pruneLegacyWalletBlob(store: StoreLike | null | undefined): boolean {
  return toStore(store).remove(STORAGE_KEYS.legacyWallets);
}

/**
 * 联系人读取：优先新键，缺失时回退旧键并标记 migrated。
 * 空串按“有块但内容为空”处理（旧实现用 `raw === null` 判断，这里保持同一口径）。
 */
export function readContactsSnapshot(store: StoreLike | null | undefined): { raw: string | null | undefined; migrated: boolean } {
  const handle = toStore(store);
  const primary = safeGet(handle, STORAGE_KEYS.contacts);
  if (primary !== null) return { raw: primary, migrated: false };
  const legacy = safeGet(handle, STORAGE_KEYS.legacyContacts);
  return { raw: legacy, migrated: Boolean(legacy) };
}

export function writeContactsPayload(store: StoreLike | null | undefined, contacts: unknown): boolean {
  return writeJson(toStore(store), STORAGE_KEYS.contacts, contacts || []);
}

export function pruneLegacyContactsBlob(store: StoreLike | null | undefined): boolean {
  return toStore(store).remove(STORAGE_KEYS.legacyContacts);
}

/** 自选代币：非数组 / 空块 / 损坏块一律回到默认列表（每次返回新数组，调用方可直接改）。 */
export function readFavoriteTokenIds(store: StoreLike | null | undefined, defaults: string[] = []): string[] {
  const fallback = (): string[] => (Array.isArray(defaults) ? [...defaults] : []);
  const parsed = readJson<unknown>(toStore(store), STORAGE_KEYS.favoriteTokens, null);
  if (!Array.isArray(parsed)) return fallback();
  return parsed.map((item) => String(item || '').trim()).filter(Boolean);
}

export function writeFavoriteTokenIds(store: StoreLike | null | undefined, ids: unknown): boolean {
  return writeJson(toStore(store), STORAGE_KEYS.favoriteTokens, Array.isArray(ids) ? ids : []);
}
