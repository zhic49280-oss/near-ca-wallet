// Chains 层 · EVM 基础原语与 ERC-20 ABI 的唯一实现。
// 内容：EVM 统一错误类型、地址校验/归一、原生币哨兵、ERC-20 transfer/approve calldata 编码、
// 转账金额校验、兑换授权目标规划。
// 依赖规则：纯函数，不触网、不 import ethers / UI / Domain / 旧全局。
// ABI 编码不再依赖 ethers：按 transfer(address,uint256)=0xa9059cbb / approve(address,uint256)=0x095ea7b3
// 手写 32 字节字（测试用真实 ethers Interface 逐字节对照），因此本地/MPC 两条路径共用同一份 calldata。
// transfer.ts / call.ts 只做 re-export 与薄封装，不得再写第二份 ABI 编码。

/** 最小单位金额（十进制字符串、number 或 bigint，交由 BigInt() 解析）。 */
export type EvmAmountInput = string | number | bigint;

import { ARC_USDC_PRECOMPILE, EVM_NATIVE_SENTINEL } from '../../shared/assets.ts';
export { ARC_USDC_PRECOMPILE };
export const EVM_NATIVE_TOKEN_SENTINEL = EVM_NATIVE_SENTINEL;
/** Arc 主网 USDC 既暴露 18 位原生余额，也暴露 6 位 ERC-20 预编译地址。 */
export const ERC20_TRANSFER_SELECTOR = '0xa9059cbb';
export const ERC20_APPROVE_SELECTOR = '0x095ea7b3';
export const EVM_ERC20_TRANSFER_ABI: ReadonlyArray<string> = Object.freeze([
  'function transfer(address to, uint256 value) returns (bool)'
]);
export const EVM_APPROVE_ABI: ReadonlyArray<string> = Object.freeze([
  'function approve(address spender, uint256 amount) returns (bool)'
]);

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const UINT256_LIMIT = 1n << 256n;

/** Chains 层统一错误：带稳定 code，额外字段由调用方按需附加（txHash / requiredWei …）。 */
export class EvmTransferError extends Error {
  code: string;
  [key: string]: unknown;

  constructor(code: string, message?: string, extra: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'EvmTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

export function isValidEvmAddress(value: unknown): boolean {
  return EVM_ADDRESS_RE.test(String(value === undefined || value === null ? '' : value).trim());
}

/** 合法 EVM 地址原样返回（去空白）；非法直接抛确定性错误，绝不返回占位地址。 */
export function assertEvmAddress(
  value: unknown,
  { code = 'EVM_TO_INVALID', message = 'Invalid EVM recipient address' }: { code?: string; message?: string } = {}
): string {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!isValidEvmAddress(raw)) throw new EvmTransferError(code, message);
  return raw;
}

/** 最小单位金额必须是正整数字符串/BigInt；0、负数、小数、非法串一律拒绝。 */
export function assertPositiveBaseUnits(
  amountRaw: unknown,
  { code = 'EVM_AMOUNT_TOO_SMALL', message = 'Transfer amount too small' }: { code?: string; message?: string } = {}
): bigint {
  let raw: bigint;
  try {
    raw = BigInt(amountRaw as EvmAmountInput);
  } catch (_) {
    throw new EvmTransferError('EVM_AMOUNT_INVALID', 'Invalid EVM transfer amount');
  }
  if (raw <= 0n) throw new EvmTransferError(code, message);
  if (raw >= UINT256_LIMIT) throw new EvmTransferError('EVM_AMOUNT_OUT_OF_RANGE', 'EVM amount exceeds uint256');
  return raw;
}

function encodeUint256Word(value: EvmAmountInput): string {
  const big = BigInt(value);
  if (big < 0n) throw new EvmTransferError('EVM_AMOUNT_INVALID', 'EVM ABI amount cannot be negative');
  if (big >= UINT256_LIMIT) throw new EvmTransferError('EVM_AMOUNT_OUT_OF_RANGE', 'EVM ABI amount exceeds uint256');
  return big.toString(16).padStart(64, '0');
}

function encodeAddressWord(address: unknown): string {
  const raw = String(address === undefined || address === null ? '' : address).trim();
  if (!isValidEvmAddress(raw)) throw new EvmTransferError('EVM_TO_INVALID', 'Invalid EVM recipient address');
  // 地址字 = 12 字节左补零 + 20 字节地址；ABI 编码与大小写无关，统一输出小写。
  return '0'.repeat(24) + raw.slice(2).toLowerCase();
}

/** ERC-20 transfer(address,uint256) calldata；金额必须是正整数最小单位。 */
export function encodeErc20TransferCalldata({ to, amountRaw }: { to?: unknown; amountRaw?: EvmAmountInput } = {}): string {
  const amount = assertPositiveBaseUnits(amountRaw);
  return `${ERC20_TRANSFER_SELECTOR}${encodeAddressWord(to)}${encodeUint256Word(amount)}`;
}

/** ERC-20 approve(address,uint256) calldata；amountRaw 允许 '0'（USDT 归零授权）。 */
export function encodeErc20ApproveCalldata({ spender, amountRaw = '0' }: { spender?: unknown; amountRaw?: EvmAmountInput } = {}): string {
  const rawSpender = String(spender === undefined || spender === null ? '' : spender).trim();
  if (!isValidEvmAddress(rawSpender)) {
    throw new EvmTransferError('EVM_SPENDER_INVALID', 'Invalid ERC-20 spender address');
  }
  let amount: bigint;
  try {
    amount = BigInt(amountRaw);
  } catch (_) {
    throw new EvmTransferError('EVM_APPROVAL_AMOUNT_INVALID', 'Invalid ERC-20 approve amount');
  }
  if (amount < 0n) throw new EvmTransferError('EVM_APPROVAL_AMOUNT_INVALID', 'ERC-20 approve amount cannot be negative');
  return `${ERC20_APPROVE_SELECTOR}${encodeAddressWord(rawSpender)}${encodeUint256Word(amount)}`;
}

/** 原生币判定：空值 / 原生哨兵 / Arc USDC 预编译地址都按原生处理（与旧层一致）。 */
export function isNativeEvmToken(tokenContract?: unknown): boolean {
  const raw = String(tokenContract === undefined || tokenContract === null ? '' : tokenContract).trim().toLowerCase();
  return !raw || raw === EVM_NATIVE_TOKEN_SENTINEL || raw === ARC_USDC_PRECOMPILE;
}

/** 兑换（聚合器）授权目标规划结果。 */
export interface EvmApprovalTargetPlan {
  approvalToken: string | null;
  spender: string | null;
  approvalAmount: string;
}

/**
 * 兑换（聚合器）授权目标规划：决定 approve 的 token / spender / 额度。
 * - 原生币兑换：非 Arc 链不需要授权（approvalToken=null）；Arc 主网原生 USDC 走预编译地址授权；
 * - ERC-20 兑换：authorize srcToken，spender 缺省用本次调用的 to。
 */
export function planEvmDexApproval({
  srcToken = '',
  isNative = false,
  isArcMainnet = false,
  spender = null,
  to = null,
  amountRaw = '0'
}: {
  srcToken?: string | null;
  isNative?: boolean;
  isArcMainnet?: boolean;
  spender?: string | null;
  to?: string | null;
  amountRaw?: EvmAmountInput | null;
} = {}): EvmApprovalTargetPlan {
  const target = spender || to || null;
  const token = String(srcToken === undefined || srcToken === null ? '' : srcToken).trim();
  const approvalToken = isNative ? (isArcMainnet ? ARC_USDC_PRECOMPILE : null) : token;
  return {
    approvalToken,
    spender: approvalToken ? target : null,
    approvalAmount: String(amountRaw === undefined || amountRaw === null ? '0' : amountRaw)
  };
}
