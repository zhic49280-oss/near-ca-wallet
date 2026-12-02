// Domain 层 · 矿工收藏（Watchlist）读写协议。
// 纯整形 + 注入 storage 端口（浏览器 localStorage 句柄 / 测试 fake）；无 localStorage 时
// 退化为进程内内存（与旧 src/mining-pro.js 的 memoryWatchlist 行为一致）。
// 地址清洗/校验由 Chains 注入，Domain 不 import 链。

import { SAVED_MINERS_STORAGE_KEY } from './constants.mjs';

function safeParseList(raw) {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return null; // 损坏 JSON：交给调用方回落内存（旧行为）
  }
}

/**
 * @param {object} deps
 * @param {{get:Function,set:Function}|null} deps.storage 字符串键值端口
 * @param {(addr:string)=>string} deps.cleanMinerAddress Chains
 * @param {(addr:string)=>{valid:boolean,error?:string}} deps.validatePearlAddress Chains
 * @param {() => Date} [deps.now]
 */
export function createMiningWatchlist(deps = {}) {
  const storage = deps.storage || null;
  const cleanMinerAddress = deps.cleanMinerAddress;
  const validatePearlAddress = deps.validatePearlAddress;
  const now = typeof deps.now === 'function' ? deps.now : () => new Date();
  let memoryWatchlist = [];

  function storageAvailable() {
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

  function readRawList() {
    if (storageAvailable()) {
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

  function writeRawList(items) {
    const cleanList = Array.isArray(items) ? items : [];
    memoryWatchlist = cleanList.slice();
    if (storageAvailable() && typeof storage.set === 'function') {
      try {
        storage.set(SAVED_MINERS_STORAGE_KEY, JSON.stringify(cleanList));
      } catch (_) {
        // 配额/隐私模式：保留内存副本即可，绝不抛给 UI
      }
    }
  }

  /** 读取收藏：过滤非法地址，地址小写归一，补齐 label/poolHint/时间字段。 */
  function getSavedMinerAddresses() {
    return readRawList()
      .filter((item) => item && typeof item.address === 'string' && validatePearlAddress(item.address).valid)
      .map((item) => ({
        address: cleanMinerAddress(item.address).toLowerCase(),
        label: typeof item.label === 'string' ? item.label : '',
        poolHint: typeof item.poolHint === 'string' ? item.poolHint : 'auto',
        addedAt: item.addedAt || null,
        updatedAt: item.updatedAt || item.addedAt || null
      }));
  }

  /** 新增/更新收藏：已存在则更新 label/poolHint 并保留 addedAt；新地址置顶。 */
  function addSavedMinerAddress(address, label = '', poolHint = 'auto') {
    const rawClean = cleanMinerAddress(address);
    const check = validatePearlAddress(rawClean);
    if (!check.valid) {
      const err = new Error(`Invalid Pearl miner address: ${check.error}`);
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
        poolHint: poolHint || list[idx].poolHint || 'auto',
        addedAt: list[idx].addedAt || nowIso,
        updatedAt: nowIso
      };
    } else {
      list.unshift({
        address: normalizedAddr,
        label: cleanLabel,
        poolHint: poolHint || 'auto',
        addedAt: nowIso,
        updatedAt: nowIso
      });
    }

    writeRawList(list);
    return list;
  }

  /** 删除收藏（地址小写归一后精确匹配）。 */
  function removeSavedMinerAddress(address) {
    const normalizedAddr = cleanMinerAddress(address).toLowerCase();
    const list = getSavedMinerAddresses().filter((item) => item.address !== normalizedAddr);
    writeRawList(list);
    return list;
  }

  return { getSavedMinerAddresses, addSavedMinerAddress, removeSavedMinerAddress };
}
