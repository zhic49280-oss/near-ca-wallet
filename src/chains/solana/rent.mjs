// Chains 层 · Solana 租金回收（空 ATA 关闭 / 粉尘账户销毁）扫描、分批与汇总。
// 归属：账户分类、分批大小、回收结果统计属链语义；价格由调用方注入（本层没有价格源）。
// 不负责：余额前置校验、签名广播（transfer.mjs）、双语文案。

import { SOLANA_TOKEN_2022_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID, SOLANA_WSOL_MINT } from './transfer.mjs';
import { classifyReclaimableAccount, parseOwnedTokenAccounts, summarizeReclaimableAccounts } from './accounts.mjs';

export class SolanaRentError extends Error {
  constructor(code, message, details = {}) {
    super(message || code);
    this.name = 'SolanaRentError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

/** 单笔交易最多关闭的账户数（签名体积与 compute 预算约束）。 */
export const SOLANA_RENT_BATCH_SIZE = 8;
/** 每批交易的网络费预留估值（SOL，用于调用方本地余额预检）。 */
export const SOLANA_RENT_FEE_PER_BATCH_SOL = 0.00001;
/** 扫描时两个 token program 的 RPC 超时。 */
export const SOLANA_RENT_SCAN_TIMEOUT_MS = 6500;

function requireRunRpc(runRpc) {
  if (typeof runRpc !== 'function') throw new SolanaRentError('SOLANA_RPC_REQUIRED', 'runRpc is required');
  return runRpc;
}

/**
 * 扫描 SPL / Token-2022 账户，返回可回收候选（空账户 + 粉尘账户）与汇总。
 * 两个 token program 的请求都失败时抛 `SOLANA_RENT_SCAN_FAILED`（绝不把网络失败当成“没有可回收账户”）。
 */
export async function scanReclaimableTokenAccounts({
  runRpc,
  owner,
  priceResolver = null,
  toUiAmount = (raw, decimals) => Number(raw) / 10 ** Number(decimals),
  timeoutMs = SOLANA_RENT_SCAN_TIMEOUT_MS,
  parseAccounts = parseOwnedTokenAccounts,
  classifyAccount = classifyReclaimableAccount,
  summarizeAccounts = summarizeReclaimableAccounts
} = {}) {
  const rpc = requireRunRpc(runRpc);
  const addr = String(owner || '').trim();
  if (!addr) throw new SolanaRentError('SOLANA_OWNER_REQUIRED', 'Solana owner address is required');

  const [splRes, t22Res] = await Promise.all([
    rpc('getTokenAccountsByOwner', [addr, { programId: SOLANA_TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed' }], timeoutMs).catch(() => null),
    rpc('getTokenAccountsByOwner', [addr, { programId: SOLANA_TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed' }], timeoutMs).catch(() => null)
  ]);
  if (!splRes && !t22Res) {
    throw new SolanaRentError('SOLANA_RENT_SCAN_FAILED', 'Solana rent scan failed for both token programs');
  }

  const classify = (result, fallbackProgramId) =>
    parseAccounts(result)
      .map((account) => classifyAccount({ account, fallbackProgramId, priceResolver, toUiAmount }))
      .filter(Boolean);

  const summary = summarizeAccounts([
    ...classify(splRes, SOLANA_TOKEN_PROGRAM_ID),
    ...classify(t22Res, SOLANA_TOKEN_2022_PROGRAM_ID)
  ]);

  return {
    accounts: summary.accounts,
    emptyCount: summary.emptyCount,
    dustCount: summary.dustCount,
    totalReclaimableSol: summary.totalReclaimableSol
  };
}

/** 删除签名与地址无效的条目（不改写金额），保证后续指令构建拿到的都是可用账户。 */
export function normalizeReclaimTargets(accounts) {
  return (Array.isArray(accounts) ? accounts : []).filter((a) => a && a.ataAddress && a.mint);
}

/**
 * 选择态 → 回收计划（空账户/粉尘计数、选中集合、可回收 SOL、需销毁的代币）。
 * 唯一实现：旧分片 200-solana-rent 曾各自 reduce 一份，口径以这里为准。
 * 需销毁 = 选中且非空且不是 WSOL（WSOL 关账户即解包，不涉及销毁）。
 */
export function selectReclaimAccounts({ accounts = [], selectedAtas = [], wsolMint = SOLANA_WSOL_MINT } = {}) {
  const list = normalizeReclaimTargets(accounts);
  const chosen = new Set(
    (selectedAtas instanceof Set ? Array.from(selectedAtas) : (Array.isArray(selectedAtas) ? selectedAtas : []))
      .map((ata) => String(ata || ''))
      .filter(Boolean)
  );
  const selected = list.filter((account) => chosen.has(String(account.ataAddress)));
  const totalSol = selected.reduce((sum, account) => sum + Number(account.rentSol || 0), 0);
  const burnTargets = selected.filter((account) => !account.isEmpty && String(account.mint || '') !== wsolMint);
  const selectedSol = Number.isFinite(totalSol) ? totalSol : 0;
  return {
    accounts: list,
    emptyCount: list.filter((account) => account.isEmpty).length,
    dustCount: list.filter((account) => account.isDust).length,
    selected,
    selectedCount: selected.length,
    totalSol: selectedSol,
    burnTargets,
    burnCount: burnTargets.length
  };
}

/** 默认勾选集：所有空账户（粉尘默认不勾，避免误销毁有余额代币）。 */
export function defaultRentSelection(accounts = []) {
  return normalizeReclaimTargets(accounts)
    .filter((account) => account.isEmpty)
    .map((account) => String(account.ataAddress));
}

/** 按 batchSize 切分；返回的每个 chunk 顺序稳定，便于上层逐批广播。 */
export function planReclaimBatches(accounts, { batchSize = SOLANA_RENT_BATCH_SIZE } = {}) {
  const list = normalizeReclaimTargets(accounts);
  const size = Math.max(1, Number(batchSize) || SOLANA_RENT_BATCH_SIZE);
  const batches = [];
  for (let i = 0; i < list.length; i += size) batches.push(list.slice(i, i + size));
  return { list, size, batchCount: Math.max(1, Math.ceil(list.length / size)), batches };
}

/** 回收结果汇总：闭合数、销毁数（rawAmount > 0）、回收 SOL 与真实 txHash 列表。 */
export function summarizeReclaimResult({ accounts = [], txHashes = [] } = {}) {
  const list = normalizeReclaimTargets(accounts);
  let burnedCount = 0;
  let reclaimedSol = 0;
  for (const account of list) {
    let raw = 0n;
    try { raw = BigInt(String(account.rawAmount || '0')); } catch (_) { raw = 0n; }
    if (raw > 0n) burnedCount += 1;
    reclaimedSol += Number(account.rentSol || 0);
  }
  return {
    closedCount: list.length,
    burnedCount,
    reclaimedSol,
    txHashes: (Array.isArray(txHashes) ? txHashes : []).filter((hash) => typeof hash === 'string' && hash.length > 0)
  };
}
