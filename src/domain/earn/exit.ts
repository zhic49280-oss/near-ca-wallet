import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · Earn 退出决策表（NEAR LST / Meta Pool / xRHEA / Jupiter DAO / Rhea oRHEA）。
// 依赖规则：不得依赖 UI / Chains / Infra，也不接收钱包或私钥；RPC 读取、PDA/指令构造、签名广播
// 全部由调用方（旧分片 = Chains 端口的过渡载体）完成。
// 本模块只输出纯决策：选哪条退出路径、参数与最小输出、冷却/到期判定、时间戳单位换算。
import { EarnExecuteError, WRAP_NEAR_CONTRACT, assertNativeGas, toRawUnits } from './execute.ts';
import type { EarnPoolLike, JsonDict } from './types.ts';

/** NEAR 流动性质押池 -> LST 合约（一键退出用）。 */
export const NEAR_LST_CONTRACTS: Readonly<Record<string, string>> = Object.freeze({
  rhea_rnear: 'lst.rhealab.near',
  metapool_stnear: 'meta-pool.near',
  linear_near: 'linear-protocol.near',
  stader_nearx: 'v2-nearx.stader-labs.near'
});

/** 允许直接调用解质押方法的 NEAR LST 合约白名单（含 xRHEA，只能走 planNearLstAction 专用分支）。 */
export const NEAR_LST_ALLOWED_CONTRACTS: readonly string[] = Object.freeze([
  'lst.rhealab.near',
  'meta-pool.near',
  'linear-protocol.near',
  'v2-nearx.stader-labs.near',
  'xtoken.rhealab.near'
]);

export const NEAR_XTOKEN_CONTRACT = 'xtoken.rhealab.near';
export const NEAR_METAPOOL_CONTRACT = 'meta-pool.near';
export const NEAR_LST_GAS = '80000000000000';
export const NEAR_LST_XTOKEN_GAS = '100000000000000';
export const NEAR_LST_QUOTE_METHOD = 'get_near_amount_sell_st_near';
/** Meta Pool liquid_unstake 的最小输出保护：2% 滑点（既有协议口径）。 */
export const NEAR_LST_LIQUID_UNSTAKE_SLIPPAGE_BPS = 200;
/** LST 解质押 / oRHEA 领取前必须保留的 NEAR Gas（NEAR，非 yocto）。 */
export const NEAR_GAS_RESERVE_LST = 0.03;
export const NEAR_GAS_RESERVE_RHEA_CLAIM = 0.03;

export const RHEA_ORHEA_CONTRACT = 'orhea-conv.rhealab.near';
export const RHEA_CLAIM_GAS = '100000000000000';
export const RHEA_CLAIM_BATCH_GAS = '150000000000000';
export const RHEA_UNSTAKE_GAS = '100000000000000';

export const JUPITER_DAO_VOTER_PROGRAM_ID = 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj';
export const JUPITER_DAO_LOCKER_ADDRESS = 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN';
export const JUPITER_JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
/** Jupiter DAO 关掉永久锁仓后的解锁冷却期（天）。 */
export const JUPITER_UNSTAKE_COOLDOWN_DAYS = 30;

const MS_PER_DAY = 86_400_000;

function asFinite(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function asBigInt(value: unknown): bigint {
  try {
    return BigInt(String(value === undefined || value === null ? '0' : value));
  } catch (_) {
    return 0n;
  }
}

function requireSupportedLstContract(contractId: unknown): string {
  const cid = String(contractId || '').trim();
  if (!NEAR_LST_ALLOWED_CONTRACTS.includes(cid)) {
    throw new EarnExecuteError('EARN_LST_UNSUPPORTED', `Unsupported NEAR LST contract: ${cid}`, { contractId: cid });
  }
  return cid;
}

/** 供旧层在签名/密钥整理之前先做合约白名单校验（保持原有错误优先级）。 */
export function assertSupportedNearLstContract(contractId: unknown): string {
  return requireSupportedLstContract(contractId);
}

/** LST 解质押的 NEAR Gas 下限校验（0.03 NEAR）。 */
export function assertNearLstGas(nearBalance: unknown): number {
  return assertNativeGas({ chainLabel: 'NEAR', available: nearBalance, required: NEAR_GAS_RESERVE_LST });
}

/** oRHEA 领取的 NEAR Gas 下限校验（0.03 NEAR）。 */
export function assertRheaClaimGas(nearBalance: unknown): number {
  return assertNativeGas({ chainLabel: 'NEAR', available: nearBalance, required: NEAR_GAS_RESERVE_RHEA_CLAIM });
}

function requirePositiveRawAmount(amount: unknown, decimals: number, label: string): string {
  const raw = toRawUnits(amount, decimals);
  if (!/^\d+$/.test(raw) || BigInt(raw) <= 0n) {
    throw new EarnExecuteError('EARN_AMOUNT_INVALID', `${label} must be positive`, { amount, decimals });
  }
  return raw;
}

/**
 * 最小输出：按滑点向下取整（与既有 Ref/CLMM 报价口径一致）；无有效报价时退回 '1'（旧层既有行为，
 * 不由本层伪造更“安全”的数字）。
 */
export function applySlippageFloor(amountRaw: unknown, slippageBps: unknown = 100): string {
  const out = asBigInt(amountRaw);
  if (out <= 0n) return '0';
  const clamped = Math.max(1, Math.min(5000, asFinite(slippageBps, 100)));
  return ((out * BigInt(10000 - clamped)) / 10000n).toString();
}

/** Meta Pool liquid_unstake 报价计划。 */
export interface NearLstQuote {
  receiverId: string;
  methodName: string;
  argsObj: { st_near_amount: string };
  contractId: string;
  action: string;
}

/** Meta Pool liquid_unstake 需要先 view 报价；返回 null 表示该动作不需要报价（旧层据此决定是否发 RPC）。 */
export function planNearLstQuote({
  contractId,
  action = 'unstake_all',
  amount = null
}: { contractId?: unknown; action?: unknown; amount?: unknown } = {}): NearLstQuote | null {
  const cid = requireSupportedLstContract(contractId);
  if (cid === NEAR_XTOKEN_CONTRACT) return null;
  if (String(action || 'unstake_all') !== 'liquid_unstake') return null;
  if (cid !== NEAR_METAPOOL_CONTRACT) {
    throw new EarnExecuteError('EARN_LST_LIQUID_UNSUPPORTED', 'Only Meta Pool supports liquid_unstake', { contractId: cid });
  }
  const rawAmt = requirePositiveRawAmount(amount, 24, 'Unstake amount');
  return {
    receiverId: cid,
    methodName: NEAR_LST_QUOTE_METHOD,
    argsObj: { st_near_amount: rawAmt },
    contractId: cid,
    action: 'liquid_unstake'
  };
}

/** NEAR LST 解质押/提取动作计划。 */
export interface NearLstAction {
  contractId: string;
  requestedAction: string;
  methodName: string;
  argsObj: Record<string, unknown>;
  argsJson: string;
  gas: string;
  depositYocto: string;
  minExpectedNearRaw: string | null;
}

/**
 * NEAR LST 解质押/提取决策：返回要调用的方法、参数、Gas 与存储押金。
 * estimateNearRaw 为 planNearLstQuote 换回的报价（无报价命中兜底 '1'，与旧行为一致）。
 */
export function planNearLstAction({
  contractId,
  action = 'unstake_all',
  amount = null,
  requestId = null,
  estimateNearRaw = null
}: {
  contractId?: unknown;
  action?: unknown;
  amount?: unknown;
  requestId?: unknown;
  estimateNearRaw?: unknown;
} = {}): NearLstAction {
  const cid = requireSupportedLstContract(contractId);
  const requested = String(action || 'unstake_all');
  let methodName = requested;
  let argsObj: Record<string, unknown> = {};
  let depositYocto = '0';
  let gas = NEAR_LST_GAS;
  let minExpectedNearRaw: string | null = null;

  if (cid === NEAR_XTOKEN_CONTRACT) {
    // xtoken.rhealab.near 的方法都是 #[payable]，需要 1 yocto 押金。
    depositYocto = '1';
    gas = NEAR_LST_XTOKEN_GAS;
    if (requested === 'claim_unstake') {
      if (!requestId) {
        throw new EarnExecuteError('EARN_LST_REQUEST_ID_REQUIRED', 'Missing xRHEA unstake request ID', { contractId: cid });
      }
      methodName = 'claim_unstake';
      argsObj = { request_id: String(requestId) };
    } else {
      methodName = 'unstake';
      const rawAmt = requirePositiveRawAmount(amount, 18, 'Unstake amount');
      argsObj = { amount: rawAmt, client_echo: null };
    }
  } else if (requested === 'liquid_unstake') {
    if (cid !== NEAR_METAPOOL_CONTRACT) {
      throw new EarnExecuteError('EARN_LST_LIQUID_UNSUPPORTED', 'Only Meta Pool supports liquid_unstake', { contractId: cid });
    }
    const rawAmt = requirePositiveRawAmount(amount, 24, 'Unstake amount');
    minExpectedNearRaw = estimateNearRaw !== null && /^\d+$/.test(String(estimateNearRaw))
      ? applySlippageFloor(estimateNearRaw, NEAR_LST_LIQUID_UNSTAKE_SLIPPAGE_BPS)
      : '1';
    argsObj = { st_near_to_burn: rawAmt, min_expected_near: minExpectedNearRaw };
  } else if (requested === 'unstake') {
    const rawAmt = requirePositiveRawAmount(amount, 24, 'Unstake amount');
    argsObj = { amount: rawAmt };
  } else if (requested === 'withdraw_all' || requested === 'unstake_all') {
    argsObj = {};
  } else {
    throw new EarnExecuteError('EARN_LST_ACTION_UNSUPPORTED', `Unsupported action: ${requested}`, { action: requested });
  }

  return {
    contractId: cid,
    requestedAction: requested,
    methodName,
    argsObj,
    argsJson: JSON.stringify(argsObj),
    gas,
    depositYocto,
    minExpectedNearRaw
  };
}

/** NEAR LST 退出路径（Ref 市价换回 wNEAR）。 */
export interface NearRefExit {
  venue: 'near-ref';
  poolId: string | undefined;
  tokenIn: string;
  tokenOut: string;
  amount: number;
  amountRaw: string;
  decimals: number;
  slippageBps: number;
}

/** Solana LST 退出路径（Jupiter）。 */
export interface SolJupiterExit {
  venue: 'sol-jupiter';
  poolId: string | undefined;
  inputMint: string;
  amount: number;
  amountRaw: string;
  decimals: number;
  slippageBps: number;
}

/** EVM / HyperEVM LST 退出路径（DEX 聚合）。 */
export interface EvmDexExit {
  venue: 'evm-dex';
  poolId: string | undefined;
  chain: string | undefined;
  srcToken: string | undefined;
  amount: number;
  amountRaw: string;
  decimals: number;
  slippageBps: number;
}

/**
 * 流动性质押代币极速退出的路径选择：NEAR 走 Ref、Solana 走 Jupiter、EVM/HyperEVM 走 DEX 聚合。
 * 目标代币常量（wNEAR / WSOL / 原生哨兵）由调用方按链补齐，本层只决定路径与金额。
 */
export function planLiquidStakeExit({
  pool,
  amount,
  slippageBps = DEFAULT_SLIPPAGE_BPS
}: { pool?: EarnPoolLike | null; amount?: unknown; slippageBps?: unknown } = {}): NearRefExit | SolJupiterExit | EvmDexExit {
  if (!pool) throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Staking pool is required for exit');
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Enter a valid positive exit amount', { amount });
  }
  const bps = asFinite(slippageBps, 100);

  if (pool.chain === 'near') {
    const lstContract = NEAR_LST_CONTRACTS[String(pool.id)];
    if (!lstContract) {
      throw new EarnExecuteError('EARN_UNSTAKE_UNSUPPORTED', 'Instant swap exit unsupported for this NEAR pool', { poolId: pool.id });
    }
    const decimals = pool.decimals || 24;
    return {
      poolId: pool.id,
      venue: 'near-ref',
      tokenIn: lstContract,
      tokenOut: WRAP_NEAR_CONTRACT,
      amount: amt,
      amountRaw: toRawUnits(amt, decimals),
      decimals,
      slippageBps: bps
    };
  }
  if (pool.chain === 'sol' && pool.mintOut) {
    const decimals = pool.decimals || 9;
    return {
      poolId: pool.id,
      venue: 'sol-jupiter',
      inputMint: pool.mintOut,
      amount: amt,
      amountRaw: toRawUnits(amt, decimals),
      decimals,
      slippageBps: bps
    };
  }
  if (pool.chain === 'eth' || pool.chain === 'hype') {
    const decimals = pool.decimals || 18;
    return {
      poolId: pool.id,
      venue: 'evm-dex',
      chain: pool.chain,
      srcToken: pool.contract,
      amount: amt,
      amountRaw: toRawUnits(amt, decimals),
      decimals,
      slippageBps: bps
    };
  }
  throw new EarnExecuteError('EARN_UNSTAKE_UNSUPPORTED', 'Exit not supported for this pool', { poolId: pool.id, chain: pool.chain });
}

/** Jupiter DAO 退出决策结果。 */
export interface JupiterDaoExitPlan {
  poolId: string;
  step: string;
  instruction: string;
  cooldownDays?: number;
  endsAtSec?: number;
}

/**
 * Jupiter DAO 解锁/提取决策：
 * - 永久锁仓中 -> 先 toggle_max_lock(false) 开启 30 天冷却；
 * - 已关闭锁仓并到期 -> withdraw；
 * - 冷却未结束 -> 明确拒绝并给出剩余天数（不做假执行）。
 * escrowEndsAtSec 由旧层从 escrow 账户数据按 i64 小端读出（秒），本层只比较时间。
 */
export function planJupiterDaoExit({
  action = 'auto',
  amountRaw = '0',
  escrowEndsAtSec = 0,
  isMaxLock = false,
  nowSec = 0
}: {
  action?: string;
  amountRaw?: unknown;
  escrowEndsAtSec?: unknown;
  isMaxLock?: boolean;
  nowSec?: unknown;
} = {}): JupiterDaoExitPlan {
  const amount = asBigInt(amountRaw);
  if (amount <= 0n) {
    throw new EarnExecuteError('EARN_JUP_EMPTY', 'No locked JUP in Jupiter DAO escrow', { amountRaw: String(amountRaw) });
  }
  const now = asFinite(nowSec, 0);
  const endsAt = asFinite(escrowEndsAtSec, 0);
  if (action === 'toggle_max_lock' || (action === 'auto' && isMaxLock)) {
    if (!isMaxLock) {
      throw new EarnExecuteError('EARN_JUP_MAX_LOCK_OFF', 'Max lock is already disabled', { action });
    }
    return { poolId: 'jupiter_jup', step: 'cooldown_started', instruction: 'toggle_max_lock', cooldownDays: JUPITER_UNSTAKE_COOLDOWN_DAYS };
  }
  if (!isMaxLock && now >= endsAt) {
    return { poolId: 'jupiter_jup', step: 'withdrawn', instruction: 'withdraw', endsAtSec: endsAt };
  }
  const remainDays = Math.max(1, Math.ceil((endsAt - now) / (MS_PER_DAY / 1000)));
  throw new EarnExecuteError(
    'EARN_JUP_COOLDOWN',
    `JUP unstaking cooldown active (~${remainDays} days remaining)`,
    { remainDays, escrowEndsAtSec: endsAt, nowSec: now }
  );
}

/**
 * Rhea oRHEA 释放时间戳单位归一：< 1e10 视为秒，< 1e13 视为毫秒，其余视为纳秒。
 * 返回毫秒；无法识别返回 0（调用方据此判定不可领取，绝不猜一个到期时间）。
 */
export function normalizeRheaReleaseTimestampMs(raw: unknown): number {
  const value = asBigInt(raw);
  if (value <= 0n) return 0;
  if (value < 10_000_000_000n) return Number(value) * 1000;
  if (value < 10_000_000_000_000n) return Number(value);
  return Number(value / 1_000_000n);
}

function rheaEntryMatured(entry: JsonDict, detail: JsonDict, nowMs: number): boolean {
  const strategy = entry.conversion_strategy as JsonDict | undefined;
  const oneshot = strategy && strategy.Oneshot ? strategy.Oneshot as JsonDict : undefined;
  const lockDays = asFinite(oneshot
    ? oneshot.lock_period_days
    : detail.lock_period_days, 0);
  const startMs = asFinite(detail.start_time_ms, 0) || asFinite(entry.start_time_ms, 0);
  if (startMs > 0 && lockDays > 0) return startMs + lockDays * MS_PER_DAY <= nowMs;
  const rawRelease = detail.release_timestamp ?? detail.unlock_time ?? detail.end_timestamp;
  const fallbackRelease = entry.release_timestamp ?? entry.unlock_time ?? entry.end_timestamp;
  const releaseMs = normalizeRheaReleaseTimestampMs(rawRelease ?? fallbackRelease ?? '0');
  if (releaseMs <= 0) return false;
  return releaseMs <= nowMs;
}

/**
 * 从 orhea-conv get_account 结果里挑出已到期未领取的 conversion id。
 * 已领取 / 已撤回 / 已领完（source - claimed <= 0）一律跳过；结构异常条目静默忽略（不猜 id）。
 */
export function resolveRheaClaimableIds({ account, nowMs = 0 }: { account?: unknown; nowMs?: unknown } = {}): string[] {
  let entries: Array<[unknown, unknown]> = [];
  if (Array.isArray(account)) {
    entries = (account as JsonDict[]).map((c, idx) => [
      c && (c.conversion_id ?? c.id) !== undefined ? (c.conversion_id ?? c.id) : idx,
      c
    ]);
  } else if (account && typeof account === 'object') {
    const acc = account as JsonDict;
    if (Array.isArray(acc.conversions)) {
      entries = (acc.conversions as JsonDict[]).map((c, idx) => [
        c && (c.conversion_id ?? c.id) !== undefined ? (c.conversion_id ?? c.id) : idx,
        c
      ]);
    } else if (acc.conversions && typeof acc.conversions === 'object') {
      entries = Object.entries(acc.conversions as JsonDict);
    }
  }
  const now = asFinite(nowMs, 0);
  const ids: string[] = [];
  for (const [entryId, rawEntry] of entries) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const entry = rawEntry as JsonDict;
    const statusLower = String(entry.status || '').toLowerCase();
    if (entry.is_withdrawn === true || entry.withdrawn === true || statusLower === 'withdrawn' || statusLower === 'claimed') {
      continue;
    }
    const detail = (entry.conversion_detail && typeof entry.conversion_detail === 'object') ? entry.conversion_detail as JsonDict : entry;
    const cid = entry.conversion_id ?? entry.id ?? entryId;
    if (cid === undefined || cid === null) continue;
    try {
      const sourceBig = asBigInt(detail.source_amount ?? detail.amount ?? detail.locked_amount ?? detail.source_token_amount ?? '0');
      const claimedBig = asBigInt(detail.claimed_amount ?? '0');
      if (sourceBig - claimedBig <= 0n) continue;
      if (rheaEntryMatured(entry, detail, now)) ids.push(String(cid));
    } catch (_) {}
  }
  return ids;
}

/** oRHEA 领取计划。 */
export interface RheaClaimPlan {
  contractId: string;
  methodName: string;
  argsJson: string;
  gas: string;
  depositYocto: string;
  claimedCount: number;
  conversionIds: string[];
}

/** 领取调用计划：多条走 batch_claim（Gas 更高），单条走 claim。 */
export function planRheaClaim({ accountId, conversionIds = [] }: { accountId?: unknown; conversionIds?: unknown[] } = {}): RheaClaimPlan {
  const ids = (Array.isArray(conversionIds) ? conversionIds : [])
    .filter((x) => x !== undefined && x !== null && x !== '')
    .map((x) => String(x));
  if (ids.length === 0) {
    throw new EarnExecuteError('EARN_RHEA_NOTHING_TO_CLAIM', 'No matured oRHEA conversions ready to claim');
  }
  const useBatch = ids.length > 1;
  return {
    contractId: RHEA_ORHEA_CONTRACT,
    methodName: useBatch ? 'batch_claim' : 'claim',
    argsJson: useBatch
      ? JSON.stringify({ account_id: accountId, conversion_ids: ids })
      : JSON.stringify({ account_id: accountId, conversion_id: ids[0] }),
    gas: useBatch ? RHEA_CLAIM_BATCH_GAS : RHEA_CLAIM_GAS,
    depositYocto: '0',
    claimedCount: ids.length,
    conversionIds: ids
  };
}
