// Domain 层 · Earn 池可用余额与可花上限、质押仓位金额分区（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；合约余额查询由调用方注入。
import type { EarnPoolLike, JsonDict } from './types.ts';

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveOrZero(value: unknown): number {
  const num = numberOrNull(value);
  return num !== null && num > 0 ? num : 0;
}

/** 合约端口：读取钱包内池代币余额（由调用方注入，缺省不查）。 */
export interface EarnPoolContracts {
  resolveWalletPoolTokenBalance?: (wallet: JsonDict, pool: EarnPoolLike) => unknown;
}

/** 各链原生 Gas 预留（Max 一键填数用，不含假价格）；Burrow 需要单独的 wrap + 存储预留。 */
export const EARN_GAS_RESERVES: Readonly<Record<string, number>> = Object.freeze({
  burrow: 0.12,
  near: 0.05,
  sol: 0.002,
  arc: 0.02,
  eth: 0.005,
  fallback: 0.002
});

export function resolveEarnPoolAvailableBalance({
  wallet,
  pool,
  contracts = null
}: { wallet?: JsonDict | null; pool?: EarnPoolLike | null; contracts?: EarnPoolContracts | null } = {}): number | null {
  if (!wallet || !pool) return null;
  if (pool.isBurrowSupply && pool.isNativeWrapSupply) {
    const nativeBalances = wallet.nativeBalances as JsonDict | undefined;
    const nativeNear = nativeBalances ? numberOrNull(nativeBalances.near) : null;
    const nep = wallet.nearNep141Balances as JsonDict | undefined;
    const wnearRaw = nep && nep[String(pool.tokenContract)]
      ? ((nep[String(pool.tokenContract)] as JsonDict).formatted)
      : null;
    const wnear = numberOrNull(wnearRaw);
    if (nativeNear === null && wnear === null) return null;
    return (nativeNear || 0) + (wnear || 0);
  }
  if (pool.isAaveV3 && pool.isNativeWrapSupply) {
    const nativeBalances = wallet.nativeBalances as JsonDict | undefined;
    const nativeEth = nativeBalances ? numberOrNull(nativeBalances[String(pool.chain)]) : null;
    const weth = contracts && typeof contracts.resolveWalletPoolTokenBalance === 'function'
      ? contracts.resolveWalletPoolTokenBalance(wallet, { ...pool, useNativeOrPrecompile: false })
      : 0;
    const wethNum = numberOrNull(weth);
    if (nativeEth === null && !(Number(wethNum) > 0)) return null;
    return (nativeEth || 0) + (wethNum || 0);
  }
  if (contracts && typeof contracts.resolveWalletPoolTokenBalance === 'function' && (pool.isTokenStake && !pool.useNativeOrPrecompile)) {
    return numberOrNull(contracts.resolveWalletPoolTokenBalance(wallet, pool));
  }
  if (!pool.isTokenStake || pool.useNativeOrPrecompile) {
    const nativeBalances = wallet.nativeBalances as JsonDict | undefined;
    return nativeBalances ? numberOrNull(nativeBalances[String(pool.chain)]) : null;
  }
  return 0;
}

/** 仓位金额分区状态码（文案由 UI 按 code 映射，中英各自维护）。 */
export const EARN_POSITION_MODE = Object.freeze({
  MIXED: 'mixed',
  STAKED: 'staked',
  WITHDRAWABLE: 'withdrawable',
  UNSTAKING: 'unstaking',
  NONE: 'none'
});

/** 仓位金额分区结果。 */
export interface EarnPositionPartition {
  staked: number;
  unstaking: number;
  withdrawable: number;
  total: number;
  ready: boolean;
  mode: string;
  hasPosition: boolean;
}

/**
 * 校验人仓位金额分区：已质押 / 解锁冷却中 / 可提取 三个桶互斥，且都来自真实快照。
 * 冷却期未到（canWithdraw=false）时解锁金额只能算「解锁中」，不能算「可提取」。
 */
export function partitionStakingPositionAmounts(position: JsonDict = {}): EarnPositionPartition {
  const staked = positiveOrZero(position.stakedNear);
  const unstaked = positiveOrZero(position.unstakedNear);
  const ready = Boolean(position.canWithdraw) && unstaked > 0;
  const withdrawable = ready ? unstaked : 0;
  const unstaking = ready ? 0 : unstaked;
  const declaredTotal = positiveOrZero(position.totalNear);
  const total = declaredTotal > 0 ? declaredTotal : staked + unstaked;
  let mode: string = EARN_POSITION_MODE.NONE;
  if (total > 0) {
    if (staked > 0 && unstaked > 0) mode = EARN_POSITION_MODE.MIXED;
    else if (staked > 0) mode = EARN_POSITION_MODE.STAKED;
    else if (ready) mode = EARN_POSITION_MODE.WITHDRAWABLE;
    else mode = EARN_POSITION_MODE.UNSTAKING;
  }
  return { staked, unstaking, withdrawable, total, ready, mode, hasPosition: total > 0 };
}

/** Max 一键填数结果。 */
export interface EarnMaxSpend {
  ok: boolean;
  reserve: number;
  maxAmount: number;
  floored: number;
  value: string;
}

/**
 * Max 一键填数：可用余额扣除原生 Gas 预留后向下取整到 decimals 位。
 * 可用为 null/<=0 时 ok=false（UI 不回填 0 冒充余额）；预留表按链 + Burrow 特例。
 */
export function resolveEarnMaxSpend({
  pool,
  available,
  decimals = 6
}: { pool?: EarnPoolLike | null; available?: unknown; decimals?: number } = {}): EarnMaxSpend {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 6;
  const empty: EarnMaxSpend = { ok: false, reserve: 0, maxAmount: 0, floored: 0, value: '0' };
  if (!pool) return empty;
  const avail = numberOrNull(available);
  if (avail === null || avail <= 0) return empty;
  const needsGasReserve = !pool.isTokenStake || Boolean(pool.isNativeWrapSupply);
  const chainKey = String(pool.chain || '').toLowerCase();
  const reserve = needsGasReserve
    ? (pool.isBurrowSupply ? EARN_GAS_RESERVES.burrow : (EARN_GAS_RESERVES[chainKey] ?? EARN_GAS_RESERVES.fallback))
    : 0;
  const maxAmount = Math.max(0, avail - reserve);
  const factor = 10 ** dec;
  const floored = maxAmount > 0 ? Math.floor(maxAmount * factor) / factor : 0;
  return { ok: true, reserve, maxAmount, floored, value: floored > 0 ? String(floored) : '0' };
}
