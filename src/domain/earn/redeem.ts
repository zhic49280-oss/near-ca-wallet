// Domain 层 · Earn 赎回 / 解质押步骤计划。
// 依赖规则：不得依赖 UI / Chains / Infra；本文件只输出步骤计划与前置校验（Gas/可提取状态），
// 真实 calldata 编码、签名与广播由 Chains 端口完成。当前 135 分片仍持有旧实现，本模块作为
// 接线目标先行落地并逐条行为测试（计划顺序 / 拒绝路径），不产生任何假执行。
import {
  EarnExecuteError,
  WRAP_NEAR_CONTRACT,
  assertNativeGas,
  toRawUnits
} from './execute.ts';
import { NEAR_LST_CONTRACTS, planLiquidStakeExit } from './exit.ts';
import type { EarnPoolLike } from './types.ts';
import type { EarnStep } from './execute.ts';

export const BURROW_CONTRACT = 'contract.main.burrow.near';
export const NEAR_GAS_RESERVE_VALIDATOR = 0.02;
export const NEAR_GAS_VALIDATOR = '80000000000000';
export const NEAR_GAS_BURROW_EXECUTE = '120000000000000';
/** Ethena sUSDe cooldownDuration() 读取失败时的协议默认值（7 天），仅用于状态判定。 */
export const ETHENA_COOLDOWN_FALLBACK_SEC = 604800;

/** 赎回计划步骤（nearCall / evmCall / swap 等，由旧层按 kind 分派）。 */
export type EarnRedeemStep = Record<string, unknown>;

/** 赎回 / 解质押计划。 */
export interface EarnRedeemPlan {
  poolId: string | undefined;
  kind: string;
  steps: EarnRedeemStep[];
}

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

/** 验证节点解质押计划。 */
export interface ValidatorUnstakePlan {
  validatorId: string;
  steps: EarnRedeemStep[];
}

/** 验证节点提取计划。 */
export interface ValidatorWithdrawPlan {
  validatorId: string;
  claimable: number;
  readinessChecked: boolean;
  steps: EarnRedeemStep[];
}

/** NEAR 验证节点解质押（unstake_all）；提取已在冷却期的余额请用 planValidatorWithdraw。 */
export function planValidatorUnstake({
  validatorId,
  nearBalance = 0,
  chainLabel = 'NEAR'
}: { validatorId?: unknown; nearBalance?: unknown; chainLabel?: string } = {}): ValidatorUnstakePlan {
  const vid = String(validatorId || '').trim();
  if (!vid) throw new EarnExecuteError('EARN_VALIDATOR_REQUIRED', 'Missing validator contract ID');
  assertNativeGas({ chainLabel, available: nearBalance, required: NEAR_GAS_RESERVE_VALIDATOR });
  return {
    validatorId: vid,
    steps: [{
      kind: 'nearCall',
      op: 'unstake_all',
      receiverId: vid,
      methodName: 'unstake_all',
      argsJson: '{}',
      gas: NEAR_GAS_VALIDATOR,
      depositYocto: '0'
    }]
  };
}

/**
 * NEAR 验证节点提取已冷却余额（withdraw_all）：有冷却/余额数据时必须先判定可提取，未解锁/无余额一律拒绝。
 * 调用方拿不到冷却数据（旧层现状）时可省略 canWithdraw / unstakedNear，仅做 Gas 前置校验后发出
 * withdraw_all，由合约自身拒绝无余额提取——不在此处伪造“已就绪”。
 */
export function planValidatorWithdraw({
  validatorId,
  canWithdraw,
  unstakedNear,
  nearBalance = 0,
  chainLabel = 'NEAR'
}: {
  validatorId?: unknown;
  canWithdraw?: unknown;
  unstakedNear?: unknown;
  nearBalance?: unknown;
  chainLabel?: string;
} = {}): ValidatorWithdrawPlan {
  const vid = String(validatorId || '').trim();
  if (!vid) throw new EarnExecuteError('EARN_VALIDATOR_REQUIRED', 'Missing validator contract ID');
  const readinessProvided = canWithdraw !== undefined || unstakedNear !== undefined;
  const claimable = asFinite(unstakedNear, 0);
  if (readinessProvided && (!canWithdraw || claimable <= 0)) {
    throw new EarnExecuteError('EARN_WITHDRAW_NOT_READY', 'Validator balance is not withdrawable yet', {
      validatorId: vid,
      canWithdraw: Boolean(canWithdraw),
      unstakedNear: claimable
    });
  }
  assertNativeGas({ chainLabel, available: nearBalance, required: NEAR_GAS_RESERVE_VALIDATOR });
  return {
    validatorId: vid,
    claimable,
    readinessChecked: readinessProvided,
    steps: [{
      kind: 'nearCall',
      op: 'withdraw_all',
      receiverId: vid,
      methodName: 'withdraw_all',
      argsJson: '{}',
      gas: NEAR_GAS_VALIDATOR,
      depositYocto: '0'
    }]
  };
}

/** 赎回（借贷/金库）步骤计划：Burrow（NEAR）/ ERC-4626 / Aave V3。 */
export function planEarnRedeem({
  pool,
  amount = 'max',
  nearBalance = 0,
  chainBalance = 0
}: { pool?: EarnPoolLike | null; amount?: unknown; nearBalance?: unknown; chainBalance?: unknown } = {}): EarnRedeemPlan {
  if (!pool) throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Earn pool is required for redeem');
  const isMax = String(amount).trim().toLowerCase() === 'max';
  if (!isMax) {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Redeem amount must be positive', { amount });
    }
  }
  if (pool.chain === 'near') {
    if (!pool.isBurrowSupply) {
      throw new EarnExecuteError('EARN_REDEEM_UNSUPPORTED', 'Unsupported NEAR redeem pool', { poolId: pool.id });
    }
    assertNativeGas({ chainLabel: pool.chainLabel, available: nearBalance, required: 0.05 });
    return {
      poolId: pool.id,
      kind: 'burrow-withdraw',
      steps: [{
        kind: 'nearCall',
        op: 'burrow-withdraw',
        receiverId: BURROW_CONTRACT,
        methodName: 'execute',
        tokenContract: pool.tokenContract,
        max: isMax,
        gas: NEAR_GAS_BURROW_EXECUTE,
        depositYocto: '1'
      }]
    };
  }
  const requiredGas = pool.chain === 'eth' ? 0.005 : asFinite(pool.minGas, 0.001);
  assertNativeGas({
    chainLabel: pool.chainLabel,
    available: chainBalance,
    required: requiredGas,
    symbol: pool.chainLabel || pool.chain
  });
  if (pool.isErc4626) {
    return {
      poolId: pool.id,
      kind: 'erc4626-redeem',
      steps: [{ kind: 'evmCall', op: 'erc4626-redeem', to: pool.contract, token: pool.tokenContract, amount: isMax ? 'max' : String(amount) }]
    };
  }
  if (pool.isAaveV3) {
    return {
      poolId: pool.id,
      kind: 'aave-withdraw',
      steps: [{ kind: 'evmCall', op: 'aave-withdraw', to: pool.contract, asset: pool.tokenContract, amount: isMax ? 'max' : String(amount) }]
    };
  }
  throw new EarnExecuteError('EARN_REDEEM_UNSUPPORTED', 'Unsupported redeem pool', { poolId: pool.id, chain: pool.chain });
}

/**
 * 解质押 / 流动性质押退出步骤计划。
 * NEAR LST 走 Ref 市价换回 wNEAR；Solana/EVM LST 走各自 DEX 端口。路径选择本身在 exit.ts，
 * 这里只把它包成旧层既有的步骤形状（不含 calldata / 签名）。
 */
export function planEarnUnstake({
  pool,
  amount,
  nearBalance = 0
}: { pool?: EarnPoolLike | null; amount?: unknown; nearBalance?: unknown } = {}): EarnRedeemPlan {
  if (!pool) throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Earn pool is required for unstake');
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Unstake amount must be positive', { amount });
  }
  if (pool.chain === 'near') {
    if (!NEAR_LST_CONTRACTS[String(pool.id)]) {
      throw new EarnExecuteError('EARN_UNSTAKE_UNSUPPORTED', 'Instant unstake unsupported for this NEAR pool', { poolId: pool.id });
    }
    assertNativeGas({ chainLabel: pool.chainLabel, available: nearBalance, required: 0.05 });
  } else if (!(pool.chain === 'sol' && pool.mintOut) && pool.chain !== 'eth' && pool.chain !== 'hype') {
    throw new EarnExecuteError('EARN_UNSTAKE_UNSUPPORTED', 'Unsupported unstake pool', { poolId: pool.id, chain: pool.chain });
  }

  const exit = planLiquidStakeExit({ pool, amount: amt });
  if (exit.venue === 'near-ref') {
    return {
      poolId: pool.id,
      kind: 'near-lst-exit',
      steps: [{
        kind: 'nearSwap',
        op: 'ref-swap',
        tokenIn: exit.tokenIn,
        tokenOut: exit.tokenOut,
        amount: exit.amount,
        inputDecimals: exit.decimals,
        amountRaw: exit.amountRaw
      }]
    };
  }
  if (exit.venue === 'sol-jupiter') {
    return {
      poolId: pool.id,
      kind: 'solana-lst-exit',
      steps: [{
        kind: 'solanaSwap',
        op: 'jupiter-swap',
        inputMint: exit.inputMint,
        amount: exit.amount,
        inputDecimals: exit.decimals,
        amountRaw: exit.amountRaw
      }]
    };
  }
  return {
    poolId: pool.id,
    kind: 'evm-lst-exit',
    steps: [{ kind: 'evmSwap', op: 'evm-dex-swap', chain: exit.chain, tokenOut: WRAP_NEAR_CONTRACT, amount: exit.amount, amountRaw: exit.amountRaw }]
  };
}

/** Aave V3 提取计划。 */
export interface AaveWithdrawPlan {
  poolId: string | undefined;
  op: string;
  asset: string | undefined;
  to: string | undefined;
  isMax: boolean;
  rawAmount: string;
  decimals: number;
}

/**
 * Aave V3 提取计划：Gas 前置校验 + 提取数量换算（'max' 交给调用方映射成 MaxUint256）。
 * calldata（withdraw(address,uint256,address)）编码与广播由 Chains 端口完成。
 */
export function planAaveWithdraw({
  pool,
  amount = 'max',
  chainBalance = 0,
  minGas = 0.001
}: { pool?: EarnPoolLike | null; amount?: unknown; chainBalance?: unknown; minGas?: unknown } = {}): AaveWithdrawPlan {
  if (!pool || !pool.isAaveV3) {
    throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Aave V3 pool not found', { poolId: pool && pool.id });
  }
  assertNativeGas({
    chainLabel: pool.chainLabel,
    available: chainBalance,
    required: asFinite(minGas, 0.001),
    symbol: pool.chainLabel || pool.chain
  });
  const decimals = pool.decimals || 6;
  const isMax = String(amount).trim().toLowerCase() === 'max';
  let rawAmount = 'max';
  if (!isMax) {
    rawAmount = toRawUnits(amount, decimals);
    if (!/^\d+$/.test(rawAmount) || BigInt(rawAmount) <= 0n) {
      throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Withdraw amount must be positive', { amount, decimals });
    }
  }
  return {
    poolId: pool.id,
    op: 'aave-withdraw',
    asset: pool.tokenContract,
    to: pool.contract,
    isMax,
    rawAmount,
    decimals
  };
}

/**
 * Burrow 提取计划：'max' 省略 max_amount（提取全部），否则按 extra_decimals 换算内部记账精度。
 * assetInfo 由调用方通过 get_asset view 读取后注入（本层不发 RPC）。
 */
export function resolveBurrowInternalDecimals({
  tokenId,
  decimals = 24,
  assetInfo = null
}: { tokenId?: string; decimals?: unknown; assetInfo?: Record<string, unknown> | null } = {}): number {
  const baseDec = Number(decimals) || (tokenId === 'wrap.near' ? 24 : 6);
  const config = assetInfo && assetInfo.config ? assetInfo.config as Record<string, unknown> : undefined;
  const rawExtra = config ? config.extra_decimals : undefined;
  const extraDec = rawExtra === undefined || rawExtra === null ? null : Number(rawExtra);
  if (extraDec !== null && Number.isFinite(extraDec)) return baseDec + extraDec;
  return (tokenId === 'wrap.near' || baseDec === 24) ? 24 : 18;
}

/** Burrow 提取的 NEAR Gas 下限（0.05 NEAR）。 */
export const NEAR_GAS_RESERVE_BURROW_WITHDRAW = 0.05;

/** EVM 赎回的链原生 Gas 前置校验（Aave / ERC-4626 共用）。 */
export function assertEarnEvmGas({
  pool,
  chainBalance = 0,
  minGas = 0.001,
  symbol
}: { pool?: EarnPoolLike | null; chainBalance?: unknown; minGas?: unknown; symbol?: string } = {}): number {
  const label = (pool && pool.chainLabel) || (pool && pool.chain) || '';
  return assertNativeGas({
    chainLabel: label,
    available: chainBalance,
    required: asFinite(minGas, 0.001),
    symbol: symbol || label || 'ETH'
  });
}

/** Burrow 提取计划结果。 */
export interface BurrowWithdrawPlan {
  tokenId: string;
  isMax: boolean;
  internalDecimals: number;
  maxAmountRaw: string | null;
  withdrawAction: Record<string, unknown>;
  receiverId: string;
  methodName: string;
  argsJson: string;
  gas: string;
  depositYocto: string;
}

export function planBurrowWithdraw({
  tokenContract,
  amount = 'max',
  decimals = 24,
  assetInfo = null,
  nearBalance = null
}: {
  tokenContract?: unknown;
  amount?: unknown;
  decimals?: unknown;
  assetInfo?: Record<string, unknown> | null;
  nearBalance?: unknown;
} = {}): BurrowWithdrawPlan {
  const tokenId = String(tokenContract || '').trim();
  if (!tokenId) throw new EarnExecuteError('EARN_TOKEN_REQUIRED', 'Missing Burrow token contract', {});
  const isMax = typeof amount === 'string' && amount.trim().toLowerCase() === 'max';
  const internalDecimals = resolveBurrowInternalDecimals({ tokenId, decimals, assetInfo });
  if (nearBalance !== null && nearBalance !== undefined) {
    assertNativeGas({ chainLabel: 'NEAR', available: nearBalance, required: NEAR_GAS_RESERVE_BURROW_WITHDRAW });
  }
  let withdrawAction: Record<string, unknown> = { token_id: tokenId };
  let maxAmountRaw: string | null = null;
  if (!isMax) {
    maxAmountRaw = toRawUnits(amount, internalDecimals);
    if (!/^\d+$/.test(maxAmountRaw) || BigInt(maxAmountRaw) <= 0n) {
      throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Withdraw amount must be positive', { amount, internalDecimals });
    }
    withdrawAction = { token_id: tokenId, max_amount: maxAmountRaw };
  }
  return {
    tokenId,
    isMax,
    internalDecimals,
    maxAmountRaw,
    withdrawAction,
    receiverId: BURROW_CONTRACT,
    methodName: 'execute',
    argsJson: JSON.stringify({ actions: [{ Withdraw: withdrawAction }] }),
    gas: NEAR_GAS_BURROW_EXECUTE,
    depositYocto: '1'
  };
}

/** 冷却剩余小时数（向上取整，最小 1 小时，用于“还要等多久”的提示）。 */
export function resolveCooldownRemainHours(cooldownEnd: unknown, nowSec: unknown): number {
  return Math.max(1, Math.ceil((asFinite(cooldownEnd) - asFinite(nowSec)) / 3600));
}

/** Ethena sUSDe 冷却读取结果（Chains 端口解码后注入）。 */
export interface SusdeCooldownState {
  duration?: unknown;
  end?: unknown;
  underlyingRaw?: unknown;
}

/** ERC-4626 赎回决策结果。 */
export interface Erc4626RedeemPlan {
  poolId: string | undefined;
  op: string;
  step: string;
  sharesRaw: string | null;
}

/**
 * ERC-4626 / Ethena sUSDe 赎回决策：
 * - sUSDe 且 cooldownDuration > 0：已到期 -> unstake；未到期且有待领取 -> 明确拒绝；有份额 -> cooldownShares；
 * - 其余走标准 redeem(shares, receiver, owner)。
 * 返回 op + 份额原始值；calldata 编码与广播在 Chains 端口。
 */
export function planErc4626Redeem({
  pool,
  shares = 'max',
  currentSharesRaw = '0',
  sharesDecimals = null,
  mode = 'auto',
  nowSec = 0,
  cooldown = null
}: {
  pool?: EarnPoolLike | null;
  shares?: unknown;
  currentSharesRaw?: unknown;
  sharesDecimals?: number | null;
  mode?: string;
  nowSec?: unknown;
  cooldown?: SusdeCooldownState | null;
} = {}): Erc4626RedeemPlan {
  if (!pool || !pool.isErc4626) {
    throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'ERC-4626 vault pool not found', { poolId: pool && pool.id });
  }
  const dec = Number.isInteger(sharesDecimals) ? (sharesDecimals as number) : (pool.outDecimals || 18);
  const requestedShares = String(shares).trim().toLowerCase() === 'max'
    ? asBigInt(currentSharesRaw)
    : asBigInt(toRawUnits(shares, dec));

  if (pool.id === 'ethena_susde' && cooldown) {
    const duration = Number(cooldown.duration === undefined ? ETHENA_COOLDOWN_FALLBACK_SEC : cooldown.duration);
    const endsAt = asFinite(cooldown.end, 0);
    const underlying = asBigInt(cooldown.underlyingRaw);
    const now = asFinite(nowSec, 0);
    if (duration > 0) {
      if (mode === 'unstake') {
        if (underlying <= 0n || now < endsAt) {
          if (underlying > 0n && now < endsAt) {
            throw new EarnExecuteError('EARN_COOLDOWN_ACTIVE', 'sUSDe cooldown active', {
              remainHours: resolveCooldownRemainHours(endsAt, now)
            });
          }
          throw new EarnExecuteError('EARN_NO_MATURED_COOLDOWN', 'No matured USDe cooldown to unstake', {});
        }
        return { poolId: pool.id, op: 'unstake', step: 'unstaked', sharesRaw: null };
      }
      if (underlying > 0n && now >= endsAt) {
        return { poolId: pool.id, op: 'unstake', step: 'unstaked', sharesRaw: null };
      }
      if (requestedShares > 0n) {
        return { poolId: pool.id, op: 'cooldownShares', step: 'cooldown_started', sharesRaw: requestedShares.toString() };
      }
      if (underlying > 0n && now < endsAt) {
        throw new EarnExecuteError('EARN_COOLDOWN_ACTIVE', 'sUSDe cooldown active', {
          remainHours: resolveCooldownRemainHours(endsAt, now)
        });
      }
      throw new EarnExecuteError('EARN_NO_SUSDE_POSITION', 'No sUSDe balance or matured cooldown to claim', {});
    }
  }

  if (requestedShares <= 0n) {
    throw new EarnExecuteError('EARN_NO_REDEEMABLE_SHARES', 'No vault shares available to redeem', { poolId: pool.id });
  }
  return { poolId: pool.id, op: 'redeem', step: 'redeemed', sharesRaw: requestedShares.toString() };
}
