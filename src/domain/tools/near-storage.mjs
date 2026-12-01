/**
 * Domain tools: NEAR NEP-145 storage-deposit scan / reclaim planning.
 *
 * Pure shaping + orchestration only. Chain I/O (RPC view calls, signed function calls),
 * balance reads and token-registry lookups are injected by the caller, so this module
 * never touches wallet secrets, UI globals or a concrete chain adapter.
 * Errors carry a stable `code`; user-facing text is resolved by the caller via t().
 */

import {
  DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS,
  KNOWN_NEAR_STORAGE_META
} from './near-storage-contracts.mjs';

export { DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS, KNOWN_NEAR_STORAGE_META };

export const NEAR_STORAGE_ERROR = Object.freeze({
  ACCOUNT_REQUIRED: 'NEAR_STORAGE_ACCOUNT_REQUIRED',
  NO_CONTRACTS: 'NEAR_STORAGE_NO_CONTRACTS',
  INSUFFICIENT_NEAR_GAS: 'NEAR_STORAGE_INSUFFICIENT_NEAR_GAS',
  STILL_HAS_BALANCE: 'NEAR_STORAGE_STILL_HAS_BALANCE',
  CAPABILITY_MISSING: 'NEAR_STORAGE_CAPABILITY_MISSING'
});

export const NEAR_STORAGE_SCAN_LIMIT = 60;
export const NEAR_STORAGE_SCAN_CONCURRENCY = 6;
export const NEAR_STORAGE_UNREGISTER_GAS = '30000000000000';
export const NEAR_STORAGE_UNREGISTER_DEPOSIT_YOCTO = '1';

export function createToolsError(code, message, details) {
  const err = new Error(message || code);
  err.code = code;
  if (details && typeof details === 'object') err.details = details;
  return err;
}

/** Mirrors the legacy integer-base formatter (no rounding, trailing zeros trimmed). */
export function formatBaseUnits(baseStr, decimals) {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : (Number(decimals) || 0);
  const raw = String(baseStr === undefined || baseStr === null ? '0' : baseStr).trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const splitIdx = padded.length - dec;
  const whole = padded.slice(0, splitIdx).replace(/^0+/, '') || '0';
  const frac = padded.slice(splitIdx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * Merge the default contract list with the account's FastNEAR token list.
 * Order is defaults-first, extras appended, lower-cased, de-duplicated, then truncated.
 */
export function buildStorageScanCandidates({ fastnearTokens = null, defaults = DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS, limit = NEAR_STORAGE_SCAN_LIMIT } = {}) {
  const candidateSet = new Set(defaults);
  if (Array.isArray(fastnearTokens)) {
    for (const tok of fastnearTokens) {
      if (!tok || !tok.contract_id) continue;
      const cid = String(tok.contract_id).trim().toLowerCase();
      if (cid && cid !== 'near') candidateSet.add(cid);
    }
  }
  const max = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : NEAR_STORAGE_SCAN_LIMIT;
  return Array.from(candidateSet).slice(0, max);
}

/** Resolve symbol/decimals: known table -> DEX list -> token registry -> heuristic fallback. */
export function resolveStorageTokenMeta({
  contractId,
  knownMeta = KNOWN_NEAR_STORAGE_META,
  dexTokens = [],
  findTokenByAssetId = null
} = {}) {
  const cid = String(contractId || '').trim().toLowerCase();
  if (knownMeta && knownMeta[cid]) return { ...knownMeta[cid] };
  const dexMatch = (Array.isArray(dexTokens) ? dexTokens : [])
    .find((tk) => tk && String(tk.contractAddress || '').toLowerCase() === cid);
  if (dexMatch) {
    return { symbol: dexMatch.symbol, decimals: typeof dexMatch.decimals === 'number' ? dexMatch.decimals : 18 };
  }
  if (typeof findTokenByAssetId === 'function') {
    const regMatch = findTokenByAssetId(`nep141:${cid}`, 'near');
    if (regMatch) {
      return { symbol: regMatch.symbol, decimals: typeof regMatch.decimals === 'number' ? regMatch.decimals : 18 };
    }
  }
  return { symbol: (cid.split('.')[0] || cid).toUpperCase(), decimals: 18 };
}

/**
 * Turn one contract's `storage_balance_of` / `ft_balance_of` pair into a reclaimable row.
 * Returns null when the account holds no storage deposit (missing / non-positive total).
 */
export function classifyStorageAccount({
  contractId,
  storageBalance,
  ftBalance,
  meta = null,
  resolveMeta = null,
  fromBaseUnits = formatBaseUnits
} = {}) {
  if (!storageBalance || typeof storageBalance !== 'object') return null;
  const totalYocto = String(storageBalance.total || '0').trim();
  if (!/^\d+$/.test(totalYocto) || BigInt(totalYocto) <= 0n) return null;

  const depositNear = Number(fromBaseUnits(totalYocto, 24));
  const hasValidBal = ftBalance !== null && ftBalance !== undefined && /^\d+$/.test(String(ftBalance).trim());
  const rawAmount = hasValidBal ? String(ftBalance).trim() : '0';
  const isEmpty = hasValidBal && BigInt(rawAmount) === 0n;
  const cid = String(contractId || '').trim().toLowerCase();
  const resolvedMeta = meta || (typeof resolveMeta === 'function' ? resolveMeta(cid) : resolveStorageTokenMeta({ contractId: cid }));
  const uiAmount = Number(fromBaseUnits(rawAmount, resolvedMeta.decimals));

  return {
    contractId: cid,
    symbol: resolvedMeta.symbol,
    decimals: resolvedMeta.decimals,
    totalYocto,
    depositNear: Number.isFinite(depositNear) ? depositNear : 0,
    rawAmount,
    uiAmount: Number.isFinite(uiAmount) ? uiAmount : 0,
    isEmpty,
    canReclaim: isEmpty
  };
}

/** Sort reclaimable-first (then by deposit desc) and aggregate counters. */
export function summarizeStorageAccounts(accounts = []) {
  const rows = (Array.isArray(accounts) ? accounts : []).slice().sort((a, b) => {
    if (a.isEmpty !== b.isEmpty) return a.isEmpty ? -1 : 1;
    return b.depositNear - a.depositNear;
  });
  const emptyAccounts = rows.filter((a) => a.isEmpty);
  const totalReclaimableNear = emptyAccounts.reduce((sum, a) => sum + Number(a.depositNear || 0), 0);
  return {
    ok: true,
    accounts: rows,
    emptyCount: emptyAccounts.length,
    lockedCount: rows.length - emptyAccounts.length,
    totalReclaimableNear
  };
}

/** Gas reserved before unregistering N contracts (same rule as the legacy guard). */
export function minNearGasForReclaim(contractCount) {
  const count = Number.isFinite(Number(contractCount)) ? Math.max(0, Math.floor(Number(contractCount))) : 0;
  return Math.max(0.002, 0.0005 * count);
}

/** Normalize contract input (string | {contractId}) and reject an empty selection. */
export function normalizeReclaimContracts(contracts = []) {
  const list = (Array.isArray(contracts) ? contracts : [])
    .map((item) => (typeof item === 'string' ? { contractId: item } : item))
    .filter((item) => item && item.contractId)
    .map((item) => ({ ...item, contractId: String(item.contractId).trim() }))
    .filter((item) => item.contractId);
  if (list.length === 0) {
    throw createToolsError(NEAR_STORAGE_ERROR.NO_CONTRACTS, 'Select at least one contract to reclaim');
  }
  return list;
}

/**
 * Scan every candidate contract for storage deposits.
 * `viewContractCall(contractId, methodName, args)` must return decoded JSON or null.
 */
export async function scanNearStorageDeposits({
  accountId,
  fetchAccountTokens = null,
  viewContractCall,
  resolveTokenMeta = null,
  fromBaseUnits = formatBaseUnits,
  limit = NEAR_STORAGE_SCAN_LIMIT,
  concurrency = NEAR_STORAGE_SCAN_CONCURRENCY
} = {}) {
  const acct = String(accountId || '').trim().toLowerCase();
  if (!acct) throw createToolsError(NEAR_STORAGE_ERROR.ACCOUNT_REQUIRED, 'NEAR account address unavailable');
  if (typeof viewContractCall !== 'function') {
    throw createToolsError(NEAR_STORAGE_ERROR.CAPABILITY_MISSING, 'viewContractCall capability missing', { capability: 'viewContractCall' });
  }

  const fnResp = typeof fetchAccountTokens === 'function'
    ? await Promise.resolve().then(() => fetchAccountTokens(acct)).catch(() => null)
    : null;
  const fastnearTokens = fnResp && Array.isArray(fnResp.tokens)
    ? fnResp.tokens
    : (fnResp && fnResp.data && Array.isArray(fnResp.data.tokens) ? fnResp.data.tokens : null);

  const candidates = buildStorageScanCandidates({ fastnearTokens, limit });
  const accounts = [];
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, Math.floor(Number(concurrency) || 1)), candidates.length || 1);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < candidates.length) {
      const cid = candidates[cursor++];
      const [storageBal, ftBal] = await Promise.all([
        Promise.resolve().then(() => viewContractCall(cid, 'storage_balance_of', { account_id: acct })).catch(() => null),
        Promise.resolve().then(() => viewContractCall(cid, 'ft_balance_of', { account_id: acct })).catch(() => null)
      ]);
      const row = classifyStorageAccount({
        contractId: cid,
        storageBalance: storageBal,
        ftBalance: ftBal,
        resolveMeta: resolveTokenMeta,
        fromBaseUnits
      });
      if (row) accounts.push(row);
    }
  });
  await Promise.all(workers);
  return summarizeStorageAccounts(accounts);
}

/**
 * Unregister zero-balance contracts (`storage_unregister(force:false)`) and collect tx hashes.
 * `ensureGas(contractCount, requiredNear)` keeps the legacy balance guard (and its wording) in charge;
 * the local check below is the fail-closed backstop.
 */
export async function reclaimNearStorageDeposits({
  accountId,
  contracts = [],
  nearBalance = null,
  viewContractCall = null,
  sendFunctionCall,
  ensureGas = null
} = {}) {
  const list = normalizeReclaimContracts(contracts);
  const requiredNear = minNearGasForReclaim(list.length);
  if (typeof sendFunctionCall !== 'function') {
    throw createToolsError(NEAR_STORAGE_ERROR.CAPABILITY_MISSING, 'sendFunctionCall capability missing', { capability: 'sendFunctionCall' });
  }
  if (typeof ensureGas === 'function') ensureGas(list.length, requiredNear);

  const bal = Number(nearBalance);
  if (Number.isFinite(bal) && bal < requiredNear) {
    throw createToolsError(NEAR_STORAGE_ERROR.INSUFFICIENT_NEAR_GAS, 'Insufficient NEAR for storage reclaim gas', {
      requiredNear,
      availableNear: bal
    });
  }

  const txHashes = [];
  for (const item of list) {
    const cid = item.contractId;
    const liveBal = typeof viewContractCall === 'function'
      ? await Promise.resolve().then(() => viewContractCall(cid, 'ft_balance_of', { account_id: accountId })).catch(() => null)
      : null;
    if (liveBal !== null && liveBal !== undefined && /^\d+$/.test(String(liveBal).trim()) && BigInt(String(liveBal).trim()) > 0n) {
      throw createToolsError(NEAR_STORAGE_ERROR.STILL_HAS_BALANCE, 'Token still has balance; cannot unregister safely', { contractId: cid });
    }
    const txHash = await sendFunctionCall({
      accountId,
      receiverId: cid,
      methodName: 'storage_unregister',
      argsJson: JSON.stringify({ force: false }),
      gas: NEAR_STORAGE_UNREGISTER_GAS,
      depositYocto: NEAR_STORAGE_UNREGISTER_DEPOSIT_YOCTO
    });
    if (txHash) txHashes.push(txHash);
  }
  return { ok: true, txHashes, reclaimedCount: txHashes.length };
}

/**
 * Map a domain error `code` to user-facing text. Returns null for unknown errors so the
 * caller keeps its existing error mapping. `t(zh, en)` is injected by the UI/legacy layer.
 */
export function describeNearStorageError(err, t) {
  const code = err && err.code;
  const details = (err && err.details) || {};
  switch (code) {
    case NEAR_STORAGE_ERROR.ACCOUNT_REQUIRED:
      return t('NEAR 账户地址不可用', 'NEAR account address unavailable');
    case NEAR_STORAGE_ERROR.NO_CONTRACTS:
      return t('请选择至少一个可回收合约', 'Select at least one contract to reclaim');
    case NEAR_STORAGE_ERROR.STILL_HAS_BALANCE:
      return t(
        `${details.contractId} 仍有代币余额，禁止强制注销`,
        `${details.contractId} still has token balance; cannot unregister safely`
      );
    case NEAR_STORAGE_ERROR.INSUFFICIENT_NEAR_GAS:
      return t(
        `NEAR 余额不足以支付存储回收 Gas (需要 ${Number(details.requiredNear || 0).toFixed(4)} NEAR，当前: ${Number(details.availableNear || 0).toFixed(4)} NEAR)`,
        `Insufficient NEAR for storage reclaim gas (required ${Number(details.requiredNear || 0).toFixed(4)} NEAR, available ${Number(details.availableNear || 0).toFixed(4)} NEAR)`
      );
    case NEAR_STORAGE_ERROR.CAPABILITY_MISSING:
      return t('链上能力暂不可用，请刷新页面后重试', 'On-chain capability unavailable, please refresh and retry');
    default:
      return null;
  }
}

// ==================== NEP-145 存储押金换算（字节 → yoctoNEAR） ====================

/**
 * 协议存储单价：1 字节 = 10^19 yoctoNEAR（NEAR `storage_byte_cost` 口径，与 domain/amounts/gas-plan.mjs
 * 的 NEAR_STORAGE_BYTES_YOCTO 同值同义；这里再导出一份常量名以便存储模块自洽，值只有一处真实来源）。
 */
export const NEAR_STORAGE_BYTE_COST_YOCTO = 10n ** 19n;

/**
 * 字节数 → 存储押金（yoctoNEAR 十进制串）。
 * 非法/负数返回 null（不返回 0 冒充「不需要押金」）。
 */
export function storageDepositYoctoForBytes(bytes) {
  // 严格十进制整数：空串/负数/小数/非数字一律 null（`BigInt('')` 会静默变成 0，不能给它机会）。
  const raw = String(bytes === undefined || bytes === null ? '' : bytes).trim();
  if (!/^\d+$/.test(raw)) return null;
  return (BigInt(raw) * NEAR_STORAGE_BYTE_COST_YOCTO).toString();
}

/**
 * 批量 key 的存储押金计划（如 NEP-141 账户记录、白名单 key）。纯计算、不触网。
 * `bytesPerKey` 必须由调用方给出实测值（链上 `storage_balance_bounds.min` 或已测量占用），本模块不猜协议布局。
 * 已知答案口径：1 字节 = 10^19 yoctoNEAR。
 * @returns {{ addedKeys:number, addedBytes:number, depositYocto:string }|null}
 */
export function planStorageKeyDeposits({ keys = [], bytesPerKey, existingKeys = [] } = {}) {
  const perKey = Number(bytesPerKey);
  if (!Number.isFinite(perKey) || perKey <= 0) return null;
  const toKey = (item) => String(item === undefined || item === null ? '' : item).trim().toLowerCase();
  const existing = new Set((Array.isArray(existingKeys) ? existingKeys : []).map(toKey).filter(Boolean));
  const wanted = Array.from(new Set((Array.isArray(keys) ? keys : []).map(toKey).filter(Boolean)));
  const addedKeys = wanted.filter((key) => !existing.has(key)).length;
  const addedBytes = addedKeys * perKey;
  const depositYocto = storageDepositYoctoForBytes(addedBytes);
  return depositYocto === null ? null : { addedKeys, addedBytes, depositYocto };
}
