// Chains 层 · Solana 租金回收（空 ATA 关闭 / 粉尘账户销毁）扫描、分批与汇总。
// 归属：账户分类、分批大小、回收结果统计属链语义；价格由调用方注入（本层没有价格源）。
// 不负责：余额前置校验、签名广播（transfer.ts）、双语文案。

import { SOLANA_TOKEN_2022_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID, SOLANA_WSOL_MINT } from './transfer.ts';
import { classifyReclaimableAccount, parseOwnedTokenAccounts, summarizeReclaimableAccounts } from './accounts.ts';

/** 可回收代币账户（旧层整形结果，只声明本模块读写的字段）。 */
export interface SolanaReclaimTarget {
  ataAddress?: string;
  mint?: string;
  isEmpty?: boolean;
  isDust?: boolean;
  rentSol?: number;
  rawAmount?: string | number | bigint | null;
  [field: string]: unknown;
}

/** 分类汇总（旧层 summarizeReclaimableAccounts 的形状）。 */
export interface SolanaReclaimSummary {
  accounts: SolanaReclaimTarget[];
  emptyCount: number;
  dustCount: number;
  totalReclaimableSol: number;
  [field: string]: unknown;
}

/** 注入的 RPC 执行端口（method + params + timeoutMs）。 */
export type SolanaRentRunRpc = (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;

/** `scanReclaimableTokenAccounts` 入参。 */
export interface SolanaRentScanArgs {
  runRpc?: SolanaRentRunRpc | null;
  owner?: unknown;
  priceResolver?: ((mint: string) => number | null | undefined) | null;
  toUiAmount?: (raw: string, decimals: number) => number;
  timeoutMs?: number;
  parseAccounts?: (result: unknown) => SolanaReclaimTarget[];
  classifyAccount?: (args: {
    account: SolanaReclaimTarget;
    fallbackProgramId: string;
    priceResolver: ((mint: string) => number | null | undefined) | null;
    toUiAmount: (raw: string, decimals: number) => number;
  }) => SolanaReclaimTarget | null;
  summarizeAccounts?: (accounts: SolanaReclaimTarget[]) => SolanaReclaimSummary;
}

export class SolanaRentError extends Error {
  code: string;
  details: Record<string, unknown>;
  [field: string]: unknown;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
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

function requireRunRpc(runRpc: SolanaRentRunRpc | null | undefined): SolanaRentRunRpc {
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
  parseAccounts = parseOwnedTokenAccounts as unknown as (result: unknown) => SolanaReclaimTarget[],
  classifyAccount = classifyReclaimableAccount as unknown as (args: {
    account: SolanaReclaimTarget;
    fallbackProgramId: string;
    priceResolver: ((mint: string) => number | null | undefined) | null;
    toUiAmount: (raw: string, decimals: number) => number;
  }) => SolanaReclaimTarget | null,
  summarizeAccounts = summarizeReclaimableAccounts as unknown as (accounts: SolanaReclaimTarget[]) => SolanaReclaimSummary
}: SolanaRentScanArgs = {}) {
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

  const classify = (result: unknown, fallbackProgramId: string) =>
    parseAccounts(result)
      .map((account) => classifyAccount({ account, fallbackProgramId, priceResolver, toUiAmount }))
      .filter((account): account is SolanaReclaimTarget => Boolean(account));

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
export function normalizeReclaimTargets(accounts: unknown): SolanaReclaimTarget[] {
  return (Array.isArray(accounts) ? accounts : []).filter((a: SolanaReclaimTarget) => a && a.ataAddress && a.mint);
}

/** `selectReclaimAccounts` 入参。 */
export interface SolanaReclaimSelectArgs {
  accounts?: unknown;
  selectedAtas?: unknown;
  wsolMint?: string;
}

/**
 * 选择态 → 回收计划（空账户/粉尘计数、选中集合、可回收 SOL、需销毁的代币）。
 * 唯一实现：旧分片 200-solana-rent 曾各自 reduce 一份，口径以这里为准。
 * 需销毁 = 选中且非空且不是 WSOL（WSOL 关账户即解包，不涉及销毁）。
 */
export function selectReclaimAccounts({
  accounts = [],
  selectedAtas = [],
  wsolMint = SOLANA_WSOL_MINT
}: SolanaReclaimSelectArgs = {}) {
  const list = normalizeReclaimTargets(accounts);
  const chosen = new Set(
    (selectedAtas instanceof Set ? Array.from(selectedAtas as Set<unknown>) : (Array.isArray(selectedAtas) ? selectedAtas : []))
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
export function defaultRentSelection(accounts: unknown = []): string[] {
  return normalizeReclaimTargets(accounts)
    .filter((account) => account.isEmpty)
    .map((account) => String(account.ataAddress));
}

/** 按 batchSize 切分；返回的每个 chunk 顺序稳定，便于上层逐批广播。 */
export function planReclaimBatches(
  accounts: unknown,
  { batchSize = SOLANA_RENT_BATCH_SIZE }: { batchSize?: number } = {}
) {
  const list = normalizeReclaimTargets(accounts);
  const size = Math.max(1, Number(batchSize) || SOLANA_RENT_BATCH_SIZE);
  const batches: SolanaReclaimTarget[][] = [];
  for (let i = 0; i < list.length; i += size) batches.push(list.slice(i, i + size));
  return { list, size, batchCount: Math.max(1, Math.ceil(list.length / size)), batches };
}

/** 回收结果汇总：闭合数、销毁数（rawAmount > 0）、回收 SOL 与真实 txHash 列表。 */
export function summarizeReclaimResult({
  accounts = [],
  txHashes = []
}: { accounts?: unknown; txHashes?: unknown } = {}) {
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
    txHashes: (Array.isArray(txHashes) ? txHashes : []).filter((hash): hash is string => typeof hash === 'string' && hash.length > 0)
  };
}
