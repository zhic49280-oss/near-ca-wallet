// Chains 层 · EVM 费用字段与 gas 策略：EIP-1559 vs legacy 选择、gasLimit 缓冲、余额不足前置预检。
// 依赖规则：纯函数，不触网、不 import UI / Domain。构建字段的底层实现见 ./transfer.ts。
import { EvmTransferError, type EvmAmountInput } from './erc20.ts';

export const EVM_FEE_MODE_EIP1559 = 'eip1559';
export const EVM_FEE_MODE_LEGACY = 'legacy';

/** 费用模式（判别联合的字面量类型）。 */
export type EvmFeeMode = typeof EVM_FEE_MODE_EIP1559 | typeof EVM_FEE_MODE_LEGACY;

function toBigIntOrNull(value: unknown): bigint | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const big = BigInt(value as EvmAmountInput);
    return big < 0n ? null : big;
  } catch (_) {
    return null;
  }
}

/** 调用方 gas 覆盖值归一结果。 */
export interface EvmGasOverrides {
  gasPriceWei: bigint | null;
  gasLimit: bigint | null;
  maxFeePerGas: bigint | null;
  maxPriorityFeePerGas: bigint | null;
}

/**
 * 调用方显式给的 gas 覆盖值归一（数字/十进制串/0x 串都接受）：
 * 非法输入直接抛错，绝不静默当成 0 或默认价。
 */
export function normalizeEvmGasOverrides({
  gasPriceWei = null,
  gasLimit = null,
  maxFeePerGas = null,
  maxPriorityFeePerGas = null
}: {
  gasPriceWei?: EvmAmountInput | null;
  gasLimit?: EvmAmountInput | null;
  maxFeePerGas?: EvmAmountInput | null;
  maxPriorityFeePerGas?: EvmAmountInput | null;
} = {}): EvmGasOverrides {
  const price = toBigIntOrNull(gasPriceWei);
  if (gasPriceWei !== null && gasPriceWei !== undefined && gasPriceWei !== '' && price === null) {
    throw new EvmTransferError('EVM_GAS_PRICE_INVALID', 'Invalid EIP-1559/legacy gas price override');
  }
  const limit = toBigIntOrNull(gasLimit);
  if (gasLimit !== null && gasLimit !== undefined && gasLimit !== '' && (limit === null || limit === 0n)) {
    throw new EvmTransferError('EVM_GAS_LIMIT_INVALID', 'Invalid gasLimit override');
  }
  const maxFee = toBigIntOrNull(maxFeePerGas);
  const maxPriority = toBigIntOrNull(maxPriorityFeePerGas);
  return {
    gasPriceWei: price,
    gasLimit: limit,
    maxFeePerGas: maxFee,
    maxPriorityFeePerGas: maxPriority === null ? null : (maxFee !== null && maxPriority > maxFee ? maxFee : maxPriority)
  };
}

/** 费用模式：显式 gasPrice → legacy(type 0)；显式 maxFeePerGas → EIP-1559(type 2)；否则由 feeData 决定。 */
export function resolveEvmFeeMode({
  gasPriceWei = null,
  maxFeePerGas = null,
  feeData = null
}: {
  gasPriceWei?: EvmAmountInput | null;
  maxFeePerGas?: EvmAmountInput | null;
  feeData?: { maxFeePerGas?: EvmAmountInput | null } | null;
} = {}): EvmFeeMode {
  const price = toBigIntOrNull(gasPriceWei);
  if (price !== null) return EVM_FEE_MODE_LEGACY;
  const maxFee = toBigIntOrNull(maxFeePerGas);
  if (maxFee !== null) return EVM_FEE_MODE_EIP1559;
  const dataMaxFee = feeData ? toBigIntOrNull(feeData.maxFeePerGas) : null;
  return dataMaxFee !== null ? EVM_FEE_MODE_EIP1559 : EVM_FEE_MODE_LEGACY;
}

/** 单笔交易的费用上限（wei）：legacy 用 gasPrice；EIP-1559 用 maxFeePerGas。 */
export function computeEvmMaxFeeWei({
  gasLimit,
  gasPriceWei = null,
  maxFeePerGas = null
}: {
  gasLimit?: EvmAmountInput | null;
  gasPriceWei?: EvmAmountInput | null;
  maxFeePerGas?: EvmAmountInput | null;
} = {}): bigint {
  const limit = toBigIntOrNull(gasLimit);
  if (limit === null || limit <= 0n) {
    throw new EvmTransferError('EVM_GAS_LIMIT_MISSING', 'EVN gasLimit is required to compute fee');
  }
  const price = toBigIntOrNull(gasPriceWei) !== null ? toBigIntOrNull(gasPriceWei) : toBigIntOrNull(maxFeePerGas);
  if (price === null) {
    throw new EvmTransferError('EVM_GAS_PRICE_MISSING', 'EVM gas price is required to compute fee');
  }
  return limit * price;
}

/** 余额预检结果（checked=false 表示余额未知，调用方不得据此放行/拦截）。 */
export interface EvmNativeBalanceCheck {
  checked: boolean;
  requiredWei?: bigint | null;
  feeWei?: bigint;
  balanceWei?: bigint | null;
}

/**
 * 余额不足前置预检（链层，只看原生币）：可用原生余额必须覆盖 金额 + 费用上限。
 * 不覆盖则抛 EVM_INSUFFICIENT_FUNDS_FOR_GAS，外部错误文案由旧分片按 code 映射，
 * 绝不把请求打到 RPC 换取 HTTP 400。
 */
export function assertEvmNativeBalanceCoversFee({
  balanceRaw = null,
  valueWei = 0n,
  gasLimit,
  gasPriceWei = null,
  maxFeePerGas = null
}: {
  balanceRaw?: EvmAmountInput | null;
  valueWei?: EvmAmountInput;
  gasLimit?: EvmAmountInput | null;
  gasPriceWei?: EvmAmountInput | null;
  maxFeePerGas?: EvmAmountInput | null;
} = {}): EvmNativeBalanceCheck {
  const balance = toBigIntOrNull(balanceRaw);
  if (balance === null) return { checked: false, requiredWei: null, balanceWei: null };
  const value = toBigIntOrNull(valueWei) || 0n;
  const fee = computeEvmMaxFeeWei({ gasLimit, gasPriceWei, maxFeePerGas });
  const required = value + fee;
  if (balance < required) {
    throw new EvmTransferError('EVM_INSUFFICIENT_FUNDS_FOR_GAS', 'Insufficient balance for amount and network fee', {
      requiredWei: required.toString(),
      feeWei: fee.toString(),
      balanceWei: balance.toString(),
      shortfallWei: (required - balance).toString()
    });
  }
  return { checked: true, requiredWei: required, feeWei: fee, balanceWei: balance };
}
