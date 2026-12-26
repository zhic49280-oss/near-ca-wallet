// Domain 层 · Earn 质押执行编排（NEAR 池）。
// 依赖规则：不得依赖 UI / Chains / Infra，也不接收私钥；RPC、签名、广播、存储押金与余额读取
// 全部由调用方注入的端口完成。本模块只负责：池子校验、最低质押量/Gas/存储押金前置校验、
// 步骤计划（顺序）与执行（校验真实 txHash，绝不伪造成功）。
import { decimalToBaseUnits } from '../amounts/base-units.ts';
import type { EarnPoolLike, JsonDict } from './types.ts';

import { WRAP_NEAR_CONTRACT } from '../../shared/assets.ts';
export { WRAP_NEAR_CONTRACT };

/** NEAR 合约调用 Gas（yoctoGas，与协议既有常量一致）。 */
export const NEAR_GAS = Object.freeze({
  STORAGE_DEPOSIT: '30000000000000',
  DEPOSIT_AND_STAKE: '80000000000000',
  FT_TRANSFER_CALL: '100000000000000',
  FT_TRANSFER_CALL_BASIC: '80000000000000'
});

/** NEP-141 合约账户 storage_deposit 押金（yoctoNEAR）。 */
export const NEAR_STORAGE_DEPOSIT_YOCTO = Object.freeze({
  LOCK_CONVERT: '3000000000000000000000',
  LOCK_STAKE: '1250000000000000000000',
  SUPPLY: '100000000000000000000000'
});

/** 各分支必须保留的 NEAR Gas 下限（NEAR，非 yocto）。 */
export const NEAR_GAS_RESERVE = Object.freeze({
  TOKEN_STAKE: 0.05,
  SUPPLY: 0.12
});

/**
 * 质押前置校验里的「原生 Gas 预留」（NEAR，非 yocto）：NEAR 统一按 wrap-supply 口径 0.12，
 * ETH 0.005，其余链 0.002（与迁移前 169 的内联三元表达式逐值一致）。
 */
export const STAKE_GAS_RESERVE_BY_CHAIN: Readonly<Record<string, number>> = Object.freeze({
  near: 0.12,
  eth: 0.005,
  fallback: 0.002
});

export function resolveStakeGasReserve(pool: EarnPoolLike | null | undefined): number {
  const chain = String((pool && pool.chain) || '').toLowerCase();
  return STAKE_GAS_RESERVE_BY_CHAIN[chain] ?? STAKE_GAS_RESERVE_BY_CHAIN.fallback;
}

export const EARN_DEFAULT_LOCK_TIERS = Object.freeze([15, 45, 91, 181]);

/** 执行用例稳定错误（code + details，供 UI 按 code 生成中英文文案）。 */
export class EarnExecuteError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'EarnExecuteError';
    this.code = code;
    this.details = details;
  }
}

/** NEAR 合约调用步骤。 */
export interface EarnNearCallStep {
  kind: 'nearCall';
  op?: string;
  receiverId: string;
  methodName: string;
  argsJson?: string;
  gas?: string;
  depositYocto?: string;
  tokenContract?: string;
  max?: boolean;
  [key: string]: unknown;
}

/** 存储押金步骤。 */
export interface EarnStorageStep {
  kind: 'ensureStorage';
  tokenContract: string;
  depositYocto: string;
}

/** 计划步骤联合。 */
export type EarnStep = EarnNearCallStep | EarnStorageStep;

/** 执行端口（由组合根/旧分片注入；Domain 不发请求、不碰私钥）。 */
export interface EarnExecutePorts {
  t?: (zh: string, en: string) => string;
  readChainBalance: (chain: string) => unknown;
  readWrappedBalance: (tokenContract: string) => unknown;
  readTokenBalance: (pool: EarnPoolLike) => unknown;
  validateBalance: (args: Record<string, unknown>) => void;
  ensureSigningKeys: () => Promise<void> | void;
  readWrappedRaw: (tokenContract: string) => Promise<unknown> | unknown;
  fromBaseUnits: (raw: unknown, decimals: number) => unknown;
  findPool?: (poolId: string) => EarnPoolLike | null;
  explorerBase?: string;
  nearCall?: (step: EarnNearCallStep) => Promise<unknown>;
  ensureStorage?: (args: { tokenContract: string; depositYocto: string }) => Promise<void> | void;
  [key: string]: unknown;
}

function requirePorts(ports: unknown): EarnExecutePorts {
  if (!ports || typeof ports !== 'object') {
    throw new EarnExecuteError('EARN_PORTS_REQUIRED', 'Earn execution ports are required');
  }
  return ports as EarnExecutePorts;
}

/** 用户可见文案由最靠近 UI 的一层注入（本层不做国际化，只使用注入的 t）。 */
export function translate(ports: EarnExecutePorts | null | undefined, zh: string, en: string): string {
  if (ports && typeof ports.t === 'function') return ports.t(zh, en);
  return en;
}

function asFinite(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

/** 十进制金额 -> 最小单位字符串；无效/非正数返回 '0'（与旧层 toBaseUnits 行为一致）。 */
export function toRawUnits(amount: unknown, decimals = 24): string {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  return decimalToBaseUnits(amount as string | number | bigint | null | undefined, dec) || '0';
}

/** 最低质押量校验：pool.minStake 由池子配置提供，缺省 0 表示无下限。 */
export function assertMinimumStake({
  amount,
  minStake = 0,
  symbol = ''
}: { amount?: unknown; minStake?: unknown; symbol?: string } = {}): number {
  const amt = Number(amount);
  const withSymbol = (details: Record<string, unknown>): Record<string, unknown> => (symbol ? { ...details, tokenSymbol: symbol } : details);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new EarnExecuteError('EARN_AMOUNT_INVALID', 'Stake amount must be a positive number', withSymbol({ amount }));
  }
  const min = asFinite(minStake, 0);
  if (min > 0 && amt + 1e-12 < min) {
    throw new EarnExecuteError('EARN_BELOW_MIN_STAKE', `Stake amount below pool minimum (${min})`, withSymbol({ amount: amt, minStake: min }));
  }
  return amt;
}

/** 质押前置校验结果。 */
export interface StakePreconditionsResult {
  amount: number;
  available: unknown;
  isNativeWrapSupply: boolean;
  nativeShortfall: number;
  gasReserve: number;
  nativeAvailable: number;
}

/**
 * 质押前置校验（最低量 + 原生 Gas），返回可直接用于下单的金额与 Gas 预留。
 * 旧分片 169-earn-helpers 曾各自内联一份（minStake / nativeShortfall / gasReserve），口径以这里为准。
 * 只做本地数值判定，不发网络请求、不碰私钥。
 * @throws {EarnExecuteError} EARN_AMOUNT_INVALID / EARN_BELOW_MIN_STAKE / EARN_GAS_RESERVE_SHORTFALL / EARN_GAS_BUFFER_SHORTFALL
 */
export function assertStakePreconditions({
  pool = null,
  amount = 0,
  available = null,
  nativeAvailable = 0,
  wrappedBalance = null,
  gasReserve = 0,
  minNativeBuffer = 0,
  chainLabel = ''
}: {
  pool?: EarnPoolLike | null;
  amount?: unknown;
  available?: unknown;
  nativeAvailable?: unknown;
  wrappedBalance?: unknown;
  gasReserve?: unknown;
  minNativeBuffer?: unknown;
  chainLabel?: string;
} = {}): StakePreconditionsResult {
  const minStake = asFinite(pool && pool.minStake, 0);
  const amt = minStake > 0
    ? assertMinimumStake({ amount, minStake, symbol: (pool && pool.inSymbol) || '' })
    : asFinite(amount, 0);
  const native = asFinite(nativeAvailable, 0);
  const label = chainLabel || (pool && pool.chainLabel) || '';

  if (!pool || !pool.isNativeWrapSupply) {
    const buffer = asFinite(minNativeBuffer, 0);
    if (buffer > 0 && native + 1e-12 < buffer) {
      throw new EarnExecuteError('EARN_GAS_BUFFER_SHORTFALL', 'Native gas below buffer', {
        available: native,
        required: buffer,
        chainLabel: label,
        tokenSymbol: (pool && pool.inSymbol) || ''
      });
    }
    return { amount: amt, available, isNativeWrapSupply: false, nativeShortfall: 0, gasReserve: 0, nativeAvailable: native };
  }

  const reserve = asFinite(gasReserve, 0);
  const wrapped = asFinite(wrappedBalance, 0);
  const nativeShortfall = Math.max(0, amt - Math.max(0, wrapped));
  if (native < nativeShortfall + reserve) {
    throw new EarnExecuteError('EARN_GAS_RESERVE_SHORTFALL', 'Not enough native for wrapped supply + gas', {
      available: native,
      required: nativeShortfall + reserve,
      nativeShortfall,
      gasReserve: reserve,
      chainLabel: label,
      tokenSymbol: (pool && pool.inSymbol) || ''
    });
  }
  return { amount: amt, available, isNativeWrapSupply: true, nativeShortfall, gasReserve: reserve, nativeAvailable: native };
}

/** 质押前置校验 + 余额校验的入参装配结果。 */
export interface StakePreflightPlan {
  preflight: {
    pool: EarnPoolLike;
    amount: unknown;
    available: unknown;
    nativeAvailable: number;
    wrappedBalance: number | null;
    gasReserve: number;
    minNativeBuffer: number;
  };
  validate: {
    chain: string | undefined;
    tokenSymbol: string | undefined;
    amount: unknown;
    isNative: boolean;
    tokenBalance: unknown;
  };
}

/**
 * 质押前置校验的入参装配（唯一实现）：把钱包快照/池配置/端口能力收敛成
 * `assertStakePreconditions` 与 `validateSufficientChainBalance` 两段可执行参数。
 * 只做本地数值整理，不发请求、不碰私钥；池子缺失返回 null（调用方必须拒绝下单）。
 */
export function buildStakePreflightPlan({
  pool = null,
  amount = 0,
  available = null,
  wallet = null,
  readWrappedBalance = null,
  gasBuffers = null
}: {
  pool?: EarnPoolLike | null;
  amount?: unknown;
  available?: unknown;
  wallet?: JsonDict | null;
  readWrappedBalance?: ((pool: EarnPoolLike) => unknown) | null;
  gasBuffers?: JsonDict | null;
} = {}): StakePreflightPlan | null {
  if (!pool) return null;
  const chain = pool.chain;
  const nativeBalances = ((wallet && wallet.nativeBalances) || {}) as JsonDict;
  const chainKey = chain as string;
  const rawNative = nativeBalances[chainKey] !== undefined && nativeBalances[chainKey] !== null
    ? nativeBalances[chainKey]
    : (chain === 'near' && wallet ? wallet.nearBalance : 0);
  const nativeAvailable = asFinite(rawNative ?? 0, 0);
  const isNativeWrapSupply = Boolean(pool.isNativeWrapSupply);
  const wrappedBalance = isNativeWrapSupply && typeof readWrappedBalance === 'function'
    ? asFinite(readWrappedBalance(pool), 0)
    : null;
  const buffers = gasBuffers && typeof gasBuffers === 'object' ? gasBuffers : {};
  const isTokenSide = Boolean(pool.isTokenStake || isNativeWrapSupply);
  return {
    preflight: {
      pool,
      amount,
      available,
      nativeAvailable,
      wrappedBalance,
      gasReserve: resolveStakeGasReserve(pool),
      minNativeBuffer: asFinite(buffers[String(chain || '').toLowerCase()], 0)
    },
    validate: {
      chain,
      tokenSymbol: pool.inSymbol,
      amount,
      isNative: !pool.isTokenStake && !isNativeWrapSupply,
      tokenBalance: isTokenSide ? available : null
    }
  };
}

/** 锁仓周期校验结果。 */
export interface LockTierDaysResult {
  days: number;
  allowed: number[];
}

/** 锁仓周期校验（仅 isLockConvert 池子）：必须是整数且命中池子的档位。 */
export function resolveLockTierDays({ pool, lockDays }: { pool?: EarnPoolLike | null; lockDays?: unknown } = {}): LockTierDaysResult {
  const tiers = pool && Array.isArray(pool.lockTiers) ? pool.lockTiers : [];
  const configured = tiers.map((tier) => Number(tier && tier.days)).filter((d) => Number.isInteger(d) && d > 0);
  const allowed = configured.length > 0 ? configured : [...EARN_DEFAULT_LOCK_TIERS];
  const parsed = Number(lockDays);
  if (!Number.isInteger(parsed) || !allowed.includes(parsed)) {
    throw new EarnExecuteError('EARN_LOCK_TIER_UNSUPPORTED', `Unsupported lock period: ${lockDays} days`, {
      lockDays,
      allowed
    });
  }
  return { days: parsed, allowed };
}

export function assertNativeGas({
  chainLabel,
  available,
  required,
  symbol = 'NEAR'
}: { chainLabel?: string; available?: unknown; required?: unknown; symbol?: string } = {}): number {
  const avail = asFinite(available, 0);
  const need = asFinite(required, 0);
  if (avail + 1e-9 < need) {
    throw new EarnExecuteError(
      'EARN_GAS_INSUFFICIENT',
      `Insufficient ${symbol} for contract gas + storage${chainLabel ? ` on ${chainLabel}` : ''}`,
      { required: need, available: avail, symbol, chainLabel: chainLabel || '' }
    );
  }
  return avail;
}

/** 原生资产 vs 包装代币供给的校验口径。 */
export interface EffectiveStakeSource {
  isNative: boolean;
  tokenBalance: number;
}

/** 原生资产 vs 包装代币供给：决定校验口径与可动用余额（与旧层分支一致）。 */
export function resolveEffectiveStakeSource({
  pool,
  amount,
  tokenBalance = 0,
  nativeBalance = 0,
  wrappedBalance = 0
}: {
  pool?: EarnPoolLike | null;
  amount?: unknown;
  tokenBalance?: unknown;
  nativeBalance?: unknown;
  wrappedBalance?: unknown;
} = {}): EffectiveStakeSource {
  let isNative = !pool || !pool.isTokenStake || Boolean(pool.useNativeOrPrecompile);
  let effectiveTokenBalance = asFinite(tokenBalance, 0);
  if (pool && (pool.isBurrowSupply || pool.isAaveV3) && pool.isNativeWrapSupply) {
    const wrapped = asFinite(wrappedBalance, 0);
    const amt = asFinite(amount, 0);
    if (wrapped >= amt) {
      isNative = false;
      effectiveTokenBalance = wrapped;
    } else if (wrapped > 0) {
      const native = asFinite(nativeBalance, 0);
      if (wrapped + native >= amt) {
        isNative = false;
        effectiveTokenBalance = wrapped + native;
      } else {
        isNative = true;
      }
    } else {
      isNative = true;
    }
  }
  return { isNative, tokenBalance: effectiveTokenBalance };
}

function ftTransferCallStep({
  tokenContract,
  receiverId,
  amountRaw,
  msg = '',
  gas
}: { tokenContract: string; receiverId: string; amountRaw: string; msg?: string; gas?: string }): EarnNearCallStep {
  return {
    kind: 'nearCall',
    op: 'ft_transfer_call',
    receiverId: tokenContract,
    methodName: 'ft_transfer_call',
    argsJson: JSON.stringify({ receiver_id: receiverId, amount: amountRaw, msg }),
    gas: gas || NEAR_GAS.FT_TRANSFER_CALL_BASIC,
    depositYocto: '1'
  };
}

/** NEAR 质押计划结果。 */
export interface NearStakePlan {
  poolId: string | undefined;
  chain: string | undefined;
  kind: string;
  amount: number;
  nearBalance: number;
  steps: EarnStep[];
}

/** NEAR 质押步骤计划：纯计算 + 端口读余额，不发起任何写链请求。 */
export async function planNearStake({
  pool,
  amount,
  lockDays = 181,
  tokenBalance = null,
  ports
}: {
  pool?: EarnPoolLike | null;
  amount?: unknown;
  lockDays?: unknown;
  tokenBalance?: unknown;
  ports?: EarnExecutePorts;
} = {}): Promise<NearStakePlan> {
  const p = requirePorts(ports);
  if (!pool || pool.chain !== 'near') {
    throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', 'Earn stake planning requires a NEAR pool', {
      poolId: pool && pool.id,
      chain: pool && pool.chain
    });
  }
  const amt = assertMinimumStake({ amount, minStake: pool.minStake });
  const nearBalance = asFinite(p.readChainBalance('near'), 0);
  const wrappedBalance = pool.tokenContract ? asFinite(p.readWrappedBalance(pool.tokenContract), 0) : 0;
  const source = resolveEffectiveStakeSource({
    pool,
    amount: amt,
    tokenBalance: tokenBalance !== null && tokenBalance !== undefined ? tokenBalance : p.readTokenBalance(pool),
    nativeBalance: nearBalance,
    wrappedBalance
  });
  p.validateBalance({
    chain: 'near',
    tokenSymbol: pool.inSymbol,
    amount: amt,
    isNative: source.isNative,
    tokenBalance: source.isNative ? null : source.tokenBalance
  });
  await p.ensureSigningKeys();

  const steps: EarnStep[] = [];
  let kind: string;

  if (pool.isBurrowSupply && pool.isNativeWrapSupply) {
    kind = 'wrap-supply';
    assertNativeGas({ chainLabel: pool.chainLabel, available: nearBalance, required: NEAR_GAS_RESERVE.SUPPLY });
    const rawAmt = toRawUnits(amt, pool.decimals || 24);
    const wrappedRaw = await p.readWrappedRaw(pool.tokenContract as string);
    const wnearRaw = wrappedRaw === null || wrappedRaw === undefined ? 0n : BigInt(String(wrappedRaw));
    const needed = BigInt(rawAmt);
    if (wnearRaw < needed) {
      const shortfall = (needed - wnearRaw).toString();
      const shortfallNear = asFinite(p.fromBaseUnits(shortfall, 24), 0);
      assertNativeGas({
        chainLabel: pool.chainLabel,
        available: nearBalance,
        required: shortfallNear + NEAR_GAS_RESERVE.SUPPLY
      });
      steps.push({ kind: 'ensureStorage', tokenContract: pool.tokenContract as string, depositYocto: NEAR_STORAGE_DEPOSIT_YOCTO.LOCK_STAKE });
      steps.push({
        kind: 'nearCall',
        op: 'near_deposit',
        receiverId: pool.tokenContract as string,
        methodName: 'near_deposit',
        argsJson: '{}',
        gas: NEAR_GAS.STORAGE_DEPOSIT,
        depositYocto: shortfall
      });
    }
    steps.push({ kind: 'ensureStorage', tokenContract: pool.contract as string, depositYocto: NEAR_STORAGE_DEPOSIT_YOCTO.SUPPLY });
    steps.push(ftTransferCallStep({
      tokenContract: pool.tokenContract as string,
      receiverId: pool.contract as string,
      amountRaw: rawAmt,
      msg: '',
      gas: NEAR_GAS.FT_TRANSFER_CALL
    }));
  } else if (pool.isTokenStake && pool.tokenContract) {
    kind = pool.isLockConvert ? 'lock-convert' : (pool.isBurrowSupply ? 'supply' : 'token-stake');
    const minGas = (pool.isBurrowSupply || pool.id === 'rhea_xrhea')
      ? NEAR_GAS_RESERVE.SUPPLY
      : NEAR_GAS_RESERVE.TOKEN_STAKE;
    assertNativeGas({ chainLabel: pool.chainLabel, available: nearBalance, required: minGas });
    const storageDeposit = pool.id === 'rhea_xrhea'
      ? NEAR_STORAGE_DEPOSIT_YOCTO.LOCK_STAKE
      : (pool.isBurrowSupply
        ? NEAR_STORAGE_DEPOSIT_YOCTO.SUPPLY
        : (pool.isLockConvert ? NEAR_STORAGE_DEPOSIT_YOCTO.LOCK_CONVERT : null));
    if (storageDeposit) steps.push({ kind: 'ensureStorage', tokenContract: pool.contract as string, depositYocto: storageDeposit });
    let msg = '';
    if (pool.isLockConvert) {
      const tier = resolveLockTierDays({ pool, lockDays });
      msg = JSON.stringify({
        Oneshot: {
          lock_period_days: tier.days,
          source_token_id: pool.tokenContract,
          target_token_id: 'token.rhealab.near'
        }
      });
    }
    const rawAmt = toRawUnits(amt, pool.decimals || 18);
    steps.push(ftTransferCallStep({
      tokenContract: pool.tokenContract as string,
      receiverId: pool.contract as string,
      amountRaw: rawAmt,
      msg,
      gas: (pool.isLockConvert || pool.isBurrowSupply) ? NEAR_GAS.FT_TRANSFER_CALL : NEAR_GAS.FT_TRANSFER_CALL_BASIC
    }));
  } else {
    kind = 'native-stake';
    steps.push({
      kind: 'nearCall',
      op: 'deposit_and_stake',
      receiverId: pool.contract as string,
      methodName: pool.method || 'deposit_and_stake',
      argsJson: '{}',
      gas: NEAR_GAS.DEPOSIT_AND_STAKE,
      depositYocto: toRawUnits(amt, pool.decimals || 24)
    });
  }

  return { poolId: pool.id, chain: pool.chain, kind, amount: amt, nearBalance, steps };
}

/** 执行结果。 */
export interface EarnStepsResult {
  txHash: string;
  sent: Array<{ methodName: string; txHash: string }>;
}

/** 顺序执行计划：storage 步骤走端口，nearCall 必须返回真实 txHash。 */
export async function runEarnSteps({ steps, ports }: { steps?: unknown; ports?: EarnExecutePorts } = {}): Promise<EarnStepsResult> {
  const p = requirePorts(ports);
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new EarnExecuteError('EARN_PLAN_EMPTY', 'Earn step plan is empty');
  }
  const sent: Array<{ methodName: string; txHash: string }> = [];
  for (const step of steps as EarnStep[]) {
    if (step.kind === 'ensureStorage') {
      await p.ensureStorage!({ tokenContract: step.tokenContract, depositYocto: step.depositYocto });
      continue;
    }
    if (step.kind !== 'nearCall') {
      throw new EarnExecuteError('EARN_STEP_UNSUPPORTED', `Unsupported earn step: ${String((step as EarnStep).kind)}`, { kind: (step as EarnStep).kind });
    }
    const txHash = await p.nearCall!(step);
    if (typeof txHash !== 'string' || !txHash.trim()) {
      throw new EarnExecuteError('EARN_STEP_NO_TX_HASH', `NEAR call did not return a tx hash: ${step.methodName}`, {
        methodName: step.methodName,
        receiverId: step.receiverId
      });
    }
    sent.push({ methodName: step.methodName, txHash });
  }
  if (sent.length === 0) {
    throw new EarnExecuteError('EARN_STEP_NO_TX_HASH', 'Earn plan produced no on-chain call');
  }
  return { txHash: sent[sent.length - 1].txHash, sent };
}

/** 质押执行结果（旧层既有形状）。 */
export interface EarnStakeExecutionResult {
  txHash: string;
  explorerUrl: string;
  poolId: string | undefined;
  inSymbol: string | undefined;
  outSymbol: string | undefined;
  amount: number;
}

/** 质押请求。 */
export interface EarnStakeRequest {
  poolId?: string;
  amount?: unknown;
  lockDays?: unknown;
  tokenBalance?: unknown;
}

/** 质押执行（NEAR 池）：池子校验 -> 前置校验/计划 -> 真实调用，返回旧层既有形状。 */
export async function executeEarnStake({
  request = {},
  ports
}: { request?: EarnStakeRequest; ports?: EarnExecutePorts } = {}): Promise<EarnStakeExecutionResult> {
  const p = requirePorts(ports);
  const { poolId, amount, lockDays = 181, tokenBalance = null } = request || {};
  if (typeof p.findPool !== 'function') {
    throw new EarnExecuteError('EARN_POOL_LOOKUP_REQUIRED', 'Earn pool lookup port is required');
  }
  const pool = p.findPool(poolId as string);
  if (!pool) {
    throw new EarnExecuteError('EARN_POOL_UNSUPPORTED', translate(p, `不支持的质押池: ${String(poolId)}`, `Unsupported staking pool: ${String(poolId)}`), { poolId });
  }
  const plan = await planNearStake({ pool, amount, lockDays, tokenBalance, ports: p });
  const executed = await runEarnSteps({ steps: plan.steps, ports: p });
  const explorerBase = String(p.explorerBase || '');
  return {
    txHash: executed.txHash,
    explorerUrl: explorerBase ? `${explorerBase}${executed.txHash}` : '',
    poolId: pool.id,
    inSymbol: pool.inSymbol,
    outSymbol: pool.outSymbol,
    amount: Number(amount)
  };
}
