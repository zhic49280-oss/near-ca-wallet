// Chains 层 · NEAR 质押协议调用构造（原生质押 / NEP-141 ft_transfer_call / near_deposit / 锁仓消息）。
// 归属：Gas 预算、action 参数形状、RHEA Oneshot 锁仓消息与档位校验属 NEAR 链语义。
// 不负责：余额/预算前置校验、签名广播（调用方注入）、池子展示字段、双语文案。
// 说明：这里只构造 `signAndSendNearFunctionCall` 的调用参数（纯函数），不发起任何网络请求。

import { NEAR_EXPLORER_TX } from './transfer.ts';

/** 文案翻译端口。 */
type NearTranslateFn = (zh: string, en: string) => string;

/** 质押会话使用的链上池配置（只读取本模块用到的字段）。 */
interface NearStakePool {
  chain?: unknown;
  id?: unknown;
  decimals?: unknown;
  tokenContract?: unknown;
  contract?: unknown;
  method?: unknown;
  isBurrowSupply?: unknown;
  isNativeWrapSupply?: unknown;
  isTokenStake?: unknown;
  isLockConvert?: unknown;
  lockTiers?: unknown;
  [field: string]: unknown;
}

/** `nearCall` 端口入参（签名 + 广播由调用方完成）。 */
interface NearStakeCallParams {
  receiverId?: unknown;
  methodName?: unknown;
  argsJson?: unknown;
  gas?: unknown;
  depositYocto?: unknown;
  [field: string]: unknown;
}

/** 质押会话注入端口（余额/Gas 前置校验、签名广播全部由调用方给）。 */
interface NearStakeSessionPorts {
  nearCall: (call: NearStakeCallParams) => Promise<unknown>;
  translate?: unknown;
  readChainBalance?: ((chain: string) => unknown) | null;
  fromBaseUnits?: ((value: string, decimals: number) => unknown) | null;
  readWrappedRaw?: ((tokenContract: string) => Promise<unknown>) | null;
  ensureStorage?: ((params: { tokenContract: string; depositYocto: string }) => Promise<unknown>) | null;
  [field: string]: unknown;
}

export class NearStakeError extends Error {
  declare code: string;
  declare details: Record<string, unknown>;
  [key: string]: unknown;

  constructor(code: string, message?: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'NearStakeError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

/** NEAR 质押相关调用 Gas（yoctoGas）。 */
export const NEAR_STAKE_GAS = Object.freeze({
  STORAGE_DEPOSIT: '30000000000000',
  DEPOSIT_AND_STAKE: '80000000000000',
  FT_TRANSFER_CALL: '100000000000000',
  FT_TRANSFER_CALL_BASIC: '80000000000000'
});

/** RHEA 锁仓默认档位（池子配置缺省时使用）。 */
export const NEAR_STAKE_LOCK_TIERS = Object.freeze([15, 45, 91, 181]);

/** RHEA 锁仓目标代币（Oneshot 消息里的 target_token_id）。 */
export const NEAR_LOCK_CONVERT_TARGET = 'token.rhealab.near';

function positiveAmount(amountYocto: unknown): string {
  const text = String(amountYocto === undefined || amountYocto === null ? '' : amountYocto).trim();
  if (!/^\d+$/.test(text) || BigInt(text) <= 0n) {
    throw new NearStakeError('NEAR_STAKE_AMOUNT_INVALID', 'Stake amount must be a positive integer string');
  }
  return text;
}

/** 锁仓档位校验：必须是整数且命中池子配置（缺省 15/45/91/181）。 */
export function resolveStakeLockTier({ lockTiers = null, lockDays }: { lockTiers?: unknown; lockDays?: unknown } = {}): { days: number; allowed: number[] } {
  const configured = Array.isArray(lockTiers)
    ? lockTiers.map((tier: Record<string, unknown>) => Number(tier && tier.days)).filter((d) => Number.isInteger(d) && d > 0)
    : [];
  const allowed = configured.length > 0 ? configured : [...NEAR_STAKE_LOCK_TIERS];
  const parsed = Number(lockDays);
  if (!Number.isInteger(parsed) || !allowed.includes(parsed)) {
    throw new NearStakeError('NEAR_STAKE_LOCK_TIER_UNSUPPORTED', `Unsupported lock period: ${lockDays} days`, {
      lockDays,
      allowed
    });
  }
  return { days: parsed, allowed };
}

/** RHEA Oneshot 锁仓消息（ft_transfer_call 的 msg）。 */
export function buildLockConvertMsg({ tokenContract, days, targetTokenId = NEAR_LOCK_CONVERT_TARGET }: { tokenContract?: unknown; days?: unknown; targetTokenId?: string } = {}): string {
  if (!tokenContract) throw new NearStakeError('NEAR_TOKEN_CONTRACT_REQUIRED', 'tokenContract is required');
  if (!Number.isInteger(Number(days)) || Number(days) <= 0) {
    throw new NearStakeError('NEAR_STAKE_LOCK_TIER_UNSUPPORTED', `Unsupported lock period: ${days} days`, { days });
  }
  return JSON.stringify({
    Oneshot: {
      lock_period_days: Number(days),
      source_token_id: tokenContract,
      target_token_id: targetTokenId
    }
  });
}

/** 原生质押：validator.pool 的 deposit_and_stake（或池子自定义方法），value = 质押金额。 */
export function buildNativeStakeCall({ contract, method = 'deposit_and_stake', amountYocto }: { contract?: unknown; method?: string; amountYocto?: unknown } = {}): NearStakeCallParams {
  if (!contract) throw new NearStakeError('NEAR_CONTRACT_REQUIRED', 'Staking contract is required');
  return {
    receiverId: contract,
    methodName: method || 'deposit_and_stake',
    argsJson: '{}',
    gas: NEAR_STAKE_GAS.DEPOSIT_AND_STAKE,
    depositYocto: positiveAmount(amountYocto)
  };
}

/** wrap.near `near_deposit`：把 NEAR 差额包成 wNEAR（deposit = 差额）。 */
export function buildNearDepositCall({ tokenContract, shortfallYocto }: { tokenContract?: unknown; shortfallYocto?: unknown } = {}): NearStakeCallParams {
  if (!tokenContract) throw new NearStakeError('NEAR_TOKEN_CONTRACT_REQUIRED', 'tokenContract is required');
  return {
    receiverId: tokenContract,
    methodName: 'near_deposit',
    argsJson: '{}',
    gas: NEAR_STAKE_GAS.STORAGE_DEPOSIT,
    depositYocto: positiveAmount(shortfallYocto)
  };
}

/** NEP-141 `ft_transfer_call`：把代币转给质押/借贷合约（deposit 固定 1 yocto）。 */
export function buildFtTransferCallCall({ tokenContract, receiverId, amountRaw, msg = '', gas }: { tokenContract?: unknown; receiverId?: unknown; amountRaw?: unknown; msg?: string; gas?: string } = {}): NearStakeCallParams {
  if (!tokenContract || !receiverId) {
    throw new NearStakeError('NEAR_CONTRACT_REQUIRED', 'tokenContract and receiverId are required');
  }
  return {
    receiverId: tokenContract,
    methodName: 'ft_transfer_call',
    argsJson: JSON.stringify({ receiver_id: receiverId, amount: positiveAmount(amountRaw), msg }),
    gas: gas || NEAR_STAKE_GAS.FT_TRANSFER_CALL_BASIC,
    depositYocto: '1'
  };
}

// ==================== 质押会话（NEAR 池：wrap-supply / token-stake / lock-convert / native） ====================

/** 各分支 NEP-141 账户 storage_deposit 押金（yoctoNEAR，与协议既有池子配置逐值一致）。 */
export const NEAR_STAKE_STORAGE_DEPOSIT = Object.freeze({
  LOCK_STAKE: '1250000000000000000000',
  LOCK_CONVERT: '3000000000000000000000',
  SUPPLY: '100000000000000000000000'
});

/** 各分支必须保留的 NEAR Gas 下限（NEAR，非 yocto）。 */
export const NEAR_STAKE_GAS_RESERVE = Object.freeze({
  TOKEN_STAKE: 0.05,
  SUPPLY: 0.12
});

const defaultTranslateFn = (zh: string, en: string): string => String(en || zh || '');

function sayWith(translate: unknown): NearTranslateFn {
  return typeof translate === 'function' ? translate as NearTranslateFn : defaultTranslateFn;
}

/** 十进制金额 → 最小单位整数字符串（按精度截断，非法/零返回 '0'）。 */
export function toRawStakeUnits(amountInput: unknown, decimals: unknown): string {
  const dec = Number.isInteger(decimals as number) && (decimals as number) >= 0 ? decimals as number : (Number(decimals) || 0);
  const text = String(amountInput === undefined || amountInput === null ? '' : amountInput).trim();
  if (!text || /^-/.test(text) || !/^\d*(\.\d*)?$/.test(text.replace(/^\+/, ''))) return '0';
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const [whole, fracRaw = ''] = text.replace(/^\+/, '').split('.');
  const frac = fracRaw.replace(/\D/g, '').slice(0, dec).padEnd(dec, '0');
  const combined = ((whole || '0').replace(/\D/g, '') + frac).replace(/^0+/, '');
  return combined || '0';
}

function requireSessionPorts(ports: NearStakeSessionPorts | null | undefined): NearStakeSessionPorts {
  if (!ports || typeof ports !== 'object' || typeof ports.nearCall !== 'function') {
    throw new NearStakeError('NEAR_STAKE_PORTS_REQUIRED', 'NEAR stake session requires nearCall port');
  }
  return ports;
}

async function readWrappedRaw(ports: NearStakeSessionPorts, tokenContract: unknown): Promise<bigint> {
  if (!tokenContract) return 0n;
  if (typeof ports.readWrappedRaw !== 'function') return 0n;
  const raw = await ports.readWrappedRaw(tokenContract as string);
  if (raw === null || raw === undefined) return 0n;
  try {
    return BigInt(String(raw));
  } catch (_) {
    return 0n;
  }
}

function ensureStorageStep(ports: NearStakeSessionPorts, tokenContract: string, depositYocto: string): Promise<unknown> | undefined {
  if (typeof ports.ensureStorage !== 'function' || !tokenContract) return;
  return ports.ensureStorage({ tokenContract, depositYocto });
}

/**
 * NEAR 质押会话：按池子类型决定步骤顺序（存储押金 → 包装差额 → ft_transfer_call / 原生质押），
 * 每一步都真实广播；返回最后一步的 txHash。余额/Gas 前置校验由调用方端口 `readChainBalance` 提供，
 * 本函数只判「该分支要求的最低 Gas」。签名与广播全部走注入的 `nearCall`。
 */
export async function executeNearStakeSession({ pool, amount, lockDays = 181, ports }: { pool?: NearStakePool | null; amount?: unknown; lockDays?: unknown; ports?: NearStakeSessionPorts | null } = {}): Promise<unknown> {
  const p = requireSessionPorts(ports);
  if (!pool || pool.chain !== 'near') {
    throw new NearStakeError('NEAR_POOL_REQUIRED', 'NEAR stake session requires a NEAR pool', { chain: pool && pool.chain });
  }
  const say = sayWith(p.translate);
  const decimals = pool.decimals || 24;
  const nearGas = Number(typeof p.readChainBalance === 'function' ? p.readChainBalance('near') : 0) || 0;
  const nearCall = (call: NearStakeCallParams) => p.nearCall(call);

  if (pool.isBurrowSupply && pool.isNativeWrapSupply) {
    if (nearGas < NEAR_STAKE_GAS_RESERVE.SUPPLY) {
      throw new NearStakeError(
        'NEAR_STAKE_GAS_INSUFFICIENT',
        say(
          `NEAR 余额不足以支付合约 Gas 与存储押金 (需 >= 0.12 NEAR，当前: ${nearGas.toFixed(4)} NEAR)`,
          `Insufficient NEAR for contract gas + storage (need >= 0.12, available: ${nearGas.toFixed(4)} NEAR)`
        ),
        { available: nearGas, required: NEAR_STAKE_GAS_RESERVE.SUPPLY }
      );
    }
    const rawAmt = toRawStakeUnits(amount, decimals);
    const wnearRaw = await readWrappedRaw(p, pool.tokenContract);
    const needed = BigInt(rawAmt);
    if (wnearRaw < needed) {
      const shortfall = (needed - wnearRaw).toString();
      const shortfallNear = typeof p.fromBaseUnits === 'function'
        ? Number(p.fromBaseUnits(shortfall, 24))
        : Number(shortfall) / 1e24;
      if (nearGas < shortfallNear + NEAR_STAKE_GAS_RESERVE.SUPPLY) {
        throw new NearStakeError(
          'NEAR_STAKE_GAS_INSUFFICIENT',
          say(
            `NEAR 余额不足以完成 Wrap 与合约存储押金 (需 >= ${(shortfallNear + NEAR_STAKE_GAS_RESERVE.SUPPLY).toFixed(4)} NEAR，当前: ${nearGas.toFixed(4)})`,
            `Insufficient NEAR for wrap + storage deposit (need >= ${(shortfallNear + NEAR_STAKE_GAS_RESERVE.SUPPLY).toFixed(4)}, available: ${nearGas.toFixed(4)})`
          ),
          { available: nearGas, required: shortfallNear + NEAR_STAKE_GAS_RESERVE.SUPPLY }
        );
      }
      await ensureStorageStep(p, pool.tokenContract as string, NEAR_STAKE_STORAGE_DEPOSIT.LOCK_STAKE);
      await nearCall(buildNearDepositCall({ tokenContract: pool.tokenContract, shortfallYocto: shortfall }));
    }
    await ensureStorageStep(p, pool.contract as string, NEAR_STAKE_STORAGE_DEPOSIT.SUPPLY);
    return nearCall(buildFtTransferCallCall({
      tokenContract: pool.tokenContract,
      receiverId: pool.contract,
      amountRaw: rawAmt,
      msg: '',
      gas: NEAR_STAKE_GAS.FT_TRANSFER_CALL
    }));
  }

  if (pool.isTokenStake && pool.tokenContract) {
    const minGas = (pool.isBurrowSupply || pool.id === 'rhea_xrhea')
      ? NEAR_STAKE_GAS_RESERVE.SUPPLY
      : NEAR_STAKE_GAS_RESERVE.TOKEN_STAKE;
    if (nearGas < minGas) {
      throw new NearStakeError(
        'NEAR_STAKE_GAS_INSUFFICIENT',
        say(
          `NEAR 余额不足以支付合约 Gas (当前: ${nearGas.toFixed(4)} NEAR)`,
          `Insufficient NEAR for contract gas (Available: ${nearGas.toFixed(4)} NEAR)`
        ),
        { available: nearGas, required: minGas }
      );
    }
    const storageDeposit = pool.id === 'rhea_xrhea'
      ? NEAR_STAKE_STORAGE_DEPOSIT.LOCK_STAKE
      : (pool.isBurrowSupply
        ? NEAR_STAKE_STORAGE_DEPOSIT.SUPPLY
        : (pool.isLockConvert ? NEAR_STAKE_STORAGE_DEPOSIT.LOCK_CONVERT : null));
    // 锁仓档位先于任何链上调用校验：非法周期必须零广播拒绝。
    let msg = '';
    if (pool.isLockConvert) {
      const tier = resolveStakeLockTier({ lockTiers: pool.lockTiers, lockDays });
      msg = buildLockConvertMsg({ tokenContract: pool.tokenContract, days: tier.days });
    }
    if (storageDeposit) await ensureStorageStep(p, pool.contract as string, storageDeposit);
    return nearCall(buildFtTransferCallCall({
      tokenContract: pool.tokenContract,
      receiverId: pool.contract,
      amountRaw: toRawStakeUnits(amount, pool.decimals || 18),
      msg,
      gas: (pool.isLockConvert || pool.isBurrowSupply) ? NEAR_STAKE_GAS.FT_TRANSFER_CALL : NEAR_STAKE_GAS.FT_TRANSFER_CALL_BASIC
    }));
  }

  return nearCall(buildNativeStakeCall({
    contract: pool.contract,
    method: (pool.method as string | undefined) || 'deposit_and_stake',
    amountYocto: toRawStakeUnits(amount, decimals)
  }));
}

/**
 * 验证人 unstake_all / withdraw_all：Domain 只给步骤计划，调用形状（receiver/method/gas/deposit）
 * 与广播在本模块完成。txHash 缺失一律抛错（绝不返回假成功）。
 */
/** `runValidatorAction` 入参（Domain 只给步骤计划）。 */
interface NearValidatorActionParams {
  plan?: { steps?: Array<Record<string, unknown>> | null } | null;
  accountId?: unknown;
  publicKeyStr?: unknown;
  privateKeyStr?: unknown;
  signCall?: ((params: NearStakeCallParams) => Promise<unknown>) | null;
  explorerBase?: string;
}

export async function runValidatorAction({
  plan,
  accountId,
  publicKeyStr,
  privateKeyStr,
  signCall,
  explorerBase = NEAR_EXPLORER_TX
}: NearValidatorActionParams = {}): Promise<{ txHash: string; explorerUrl: string; validatorId: unknown }> {
  const step: Record<string, unknown> | null = plan && Array.isArray(plan.steps) ? plan.steps[0] : null;
  if (!step || !step.receiverId || !step.methodName) {
    throw new NearStakeError('NEAR_VALIDATOR_STEP_REQUIRED', 'Validator plan has no callable step');
  }
  if (typeof signCall !== 'function') {
    throw new NearStakeError('NEAR_SIGN_CALL_REQUIRED', 'signCall is required');
  }
  if (!accountId || !publicKeyStr || !privateKeyStr) {
    throw new NearStakeError('NEAR_TX_PARAMS_MISSING', 'Missing NEAR signing credentials');
  }
  const txHash = await signCall!({
    accountId,
    publicKeyStr,
    privateKeyStr,
    receiverId: step.receiverId,
    methodName: step.methodName,
    argsJson: step.argsJson,
    gas: step.gas,
    depositYocto: step.depositYocto
  });
  if (typeof txHash !== 'string' || !txHash.trim()) {
    throw new NearStakeError('NEAR_TX_HASH_MISSING', `Validator action returned no tx hash: ${step.methodName}`);
  }
  return { txHash, explorerUrl: `${explorerBase}${txHash}`, validatorId: step.receiverId };
}
