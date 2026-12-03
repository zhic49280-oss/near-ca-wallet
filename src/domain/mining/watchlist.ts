// Domain 层 · 矿工收藏（Watchlist）读写协议。
// 纯整形 + 注入 storage 端口（浏览器 localStorage 句柄 / 测试 fake）；无 localStorage 时
// 退化为进程内内存（与旧 src/mining-pro.js 的 memoryWatchlist 行为一致）。
// 地址清洗/校验由 Chains 注入，Domain 不 import 链。

import { SAVED_MINERS_STORAGE_KEY } from './constants.ts';

/** 注入的字符串键值端口（localStorage 动态句柄 / 测试 fake）。 */
export interface MiningWatchlistStorage {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
  isAvailable?: () => unknown;
}

/** 收藏条目（落盘形态）。 */
export interface MinerWatchlistEntry {
  address: string;
  label: string;
  poolHint: string;
  addedAt: string | null;
  updatedAt: string | null;
}

/** 链侧地址校验结果。 */
export interface PearlAddressCheck {
  valid: boolean;
  error?: string;
}

/** 收藏模块依赖（地址清洗/校验由 Chains 注入）。 */
export interface MiningWatchlistDeps {
  storage?: MiningWatchlistStorage | null;
  cleanMinerAddress: (address: unknown) => string;
  validatePearlAddress: (address: unknown) => PearlAddressCheck;
  now?: () => Date;
}

/** 收藏模块对外面。 */
export interface MiningWatchlist {
  getSavedMinerAddresses: () => MinerWatchlistEntry[];
  addSavedMinerAddress: (address: unknown, label?: unknown, poolHint?: unknown) => MinerWatchlistEntry[];
  removeSavedMinerAddress: (address: unknown) => MinerWatchlistEntry[];
}

/** 落盘原始条目（脏数据原样透传，读取时过滤）。 */
interface MinerWatchlistRawEntry {
  address?: unknown;
  label?: unknown;
  poolHint?: unknown;
  addedAt?: unknown;
  updatedAt?: unknown;
}

function safeParseList(raw: string): MinerWatchlistRawEntry[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as MinerWatchlistRawEntry[] : [];
  } catch (_) {
    return null; // 损坏 JSON：交给调用方回落内存（旧行为）
  }
}

/**
 * @param deps.storage 字符串键值端口
 * @param deps.cleanMinerAddress Chains
 * @param deps.validatePearlAddress Chains
 * @param deps.now
 */
export function createMiningWatchlist(deps: MiningWatchlistDeps = {} as MiningWatchlistDeps): MiningWatchlist {
  const storage = deps.storage || null;
  const cleanMinerAddress = deps.cleanMinerAddress;
  const validatePearlAddress = deps.validatePearlAddress;
  const now = typeof deps.now === 'function' ? deps.now : () => new Date();
  let memoryWatchlist: MinerWatchlistEntry[] = [];

  function storageAvailable(): boolean {
    if (!storage) return false;
    if (typeof storage.isAvailable === 'function') {
      try {
        return Boolean(storage.isAvailable());
      } catch (_) {
        return false;
      }
    }
    return true;
  }

  function readRawList(): MinerWatchlistRawEntry[] {
    if (storageAvailable() && storage) {
      let raw = null;
      try {
        raw = storage.get(SAVED_MINERS_STORAGE_KEY);
      } catch (_) {
        return memoryWatchlist.slice();
      }
      if (!raw) return [];
      const parsed = safeParseList(raw);
      if (parsed === null) return memoryWatchlist.slice();
      return parsed;
    }
    return memoryWatchlist.slice();
  }

  function writeRawList(items: unknown): void {
    const cleanList: MinerWatchlistEntry[] = Array.isArray(items) ? items : [];
    memoryWatchlist = cleanList.slice();
    if (storageAvailable() && storage && typeof storage.set === 'function') {
      try {
        storage.set(SAVED_MINERS_STORAGE_KEY, JSON.stringify(cleanList));
      } catch (_) {
        // 配额/隐私模式：保留内存副本即可，绝不抛给 UI
      }
    }
  }

  /** 读取收藏：过滤非法地址，地址小写归一，补齐 label/poolHint/时间字段。 */
  function getSavedMinerAddresses(): MinerWatchlistEntry[] {
    return readRawList()
      .filter((item) => item && typeof item.address === 'string' && validatePearlAddress(item.address).valid)
      .map((item) => ({
        address: cleanMinerAddress(item.address).toLowerCase(),
        label: typeof item.label === 'string' ? item.label : '',
        poolHint: typeof item.poolHint === 'string' ? item.poolHint : 'auto',
        addedAt: (item.addedAt || null) as string | null,
        updatedAt: (item.updatedAt || item.addedAt || null) as string | null
      }));
  }

  /** 新增/更新收藏：已存在则更新 label/poolHint 并保留 addedAt；新地址置顶。 */
  function addSavedMinerAddress(address: unknown, label: unknown = '', poolHint: unknown = 'auto'): MinerWatchlistEntry[] {
    const rawClean = cleanMinerAddress(address);
    const check = validatePearlAddress(rawClean);
    if (!check.valid) {
      const err = new Error(`Invalid Pearl miner address: ${check.error}`) as Error & { code: string };
      err.code = 'INVALID_PEARL_ADDRESS';
      throw err;
    }
    const normalizedAddr = rawClean.toLowerCase();
    const cleanLabel = typeof label === 'string' ? label.trim() : '';
    const nowIso = now().toISOString();

    const list = getSavedMinerAddresses();
    const idx = list.findIndex((item) => item.address === normalizedAddr);
    if (idx >= 0) {
      list[idx] = {
        address: normalizedAddr,
        label: cleanLabel || list[idx].label,
        poolHint: (poolHint as string) || list[idx].poolHint || 'auto',
        addedAt: list[idx].addedAt || nowIso,
        updatedAt: nowIso
      };
    } else {
      list.unshift({
        address: normalizedAddr,
        label: cleanLabel,
        poolHint: (poolHint as string) || 'auto',
        addedAt: nowIso,
        updatedAt: nowIso
      });
    }

    writeRawList(list);
    return list;
  }

  /** 删除收藏（地址小写归一后精确匹配）。 */
  function removeSavedMinerAddress(address: unknown): MinerWatchlistEntry[] {
    const normalizedAddr = cleanMinerAddress(address).toLowerCase();
    const list = getSavedMinerAddresses().filter((item) => item.address !== normalizedAddr);
    writeRawList(list);
    return list;
  }

  return { getSavedMinerAddresses, addSavedMinerAddress, removeSavedMinerAddress };
}
