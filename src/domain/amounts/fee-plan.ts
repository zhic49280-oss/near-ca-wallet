// Domain 层 · 金额格式化与原生 Gas 抵扣计划（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；contracts 与余额查询由调用方注入。
//
// 类型口径：金额字符串/数字保持迁移前的传参形状不变（类型只做编译期收窄，不改数据形状）；
// 精确路径一律走注入的 contracts（toBaseUnits/fromBaseUnits）与 BigInt，绝不引入浮点近似。

/** 金额输入（数字或十进制字符串；null/undefined 按缺失处理）。 */
export type AmountLike = number | string | null | undefined;

/** 小数位输入（token 元数据可能给字符串）。 */
export type DecimalsInput = number | string | null | undefined;

/** 最小单位输入（整数字符串/数字/bigint；null/undefined 表示缺失）。 */
export type BaseUnitsInput = string | number | bigint | null | undefined;

/** 注入的金额合约端口（真实实现是 Chains shared contracts 的换算函数与 Gas 缓冲表）。 */
export interface AmountsContractsPort {
  fromBaseUnits?: (baseStr: string, decimals: number) => string;
  toBaseUnits?: (amountText: string, decimals: number) => string;
  DEFAULT_GAS_BUFFERS?: Record<string, number> | null;
}

/** 最大可花费量（精确路径与浮点回退共用同一返回形状）。 */
export interface MaxSpendableResult {
  maxAmountStr: string;
  maxAmountNum: number;
  gasReserve: number;
}

/** 原生 Gas 抵扣判定结果：extra=额外扣、insufficient_balance=余额不足、insufficient_gas=Gas 不足。 */
export type NativeFeeDeductMode = 'extra' | 'insufficient_balance' | 'insufficient_gas';

export interface NativeFeeDeductPlan {
  mode: NativeFeeDeductMode;
  effectiveAmount: number;
  totalInputAmount: number;
  gasReserve: number;
  maxSpendable: number;
  maxSpendableStr: string;
  avail: number;
}

export interface ComputeExactMaxSpendableParams {
  balance?: AmountLike;
  rawBaseUnits?: BaseUnitsInput;
  decimals?: DecimalsInput;
  isNative?: boolean;
  gasReserve?: number | string | null;
  exactFeeBaseUnits?: BaseUnitsInput;
  contracts?: AmountsContractsPort | null;
}

export interface NativeFeeDeductPlanParams {
  wallet?: unknown;
  chain?: string | null;
  amount?: AmountLike;
  avail?: number | string | null;
  isNative?: boolean;
  gasBuffer?: number | string | null;
  decimals?: DecimalsInput;
  rawBaseUnits?: BaseUnitsInput;
  exactFeeBaseUnits?: BaseUnitsInput;
  contracts?: AmountsContractsPort | null;
  getWalletChainNativeBalance?: ((wallet: unknown, chain: string) => number | string | null) | null;
}

export function floorToDecimals(value: AmountLike, decimals: DecimalsInput = 6): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const dp = Math.max(0, Math.min(12, Math.floor(Number(decimals) || 6)));
  const factor = Math.pow(10, dp);
  return Number((Math.floor(n * factor + 1e-9) / factor).toFixed(dp));
}

export function plainDecimalFromNumber(num: number | string): string {
  const s = String(num);
  if (!/[eE]/.test(s)) return s;
  const m = s.match(/^([+-]?)(\d+)(?:\.(\d*))?[eE]([+-]?\d+)$/);
  if (!m) return s;
  const sign = m[1] === '-' ? '-' : '';
  const intPart = m[2];
  const fracPart = m[3] || '';
  const exp = parseInt(m[4], 10);
  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;
  if (pointPos <= 0) return sign + '0.' + '0'.repeat(-pointPos) + digits;
  if (pointPos >= digits.length) return sign + digits + '0'.repeat(pointPos - digits.length);
  return sign + digits.slice(0, pointPos) + '.' + digits.slice(pointPos);
}

export function trimPlainDecimalZeros(str: AmountLike): string {
  const s = String(str || '').trim();
  if (!s) return '0';
  const out = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return out || '0';
}

export function formatMaxDecimalString(
  amountNum: AmountLike,
  decimals: DecimalsInput = 6,
  rawBaseUnits: BaseUnitsInput = null,
  contracts: AmountsContractsPort | null = null
): string {
  const rawDec = (decimals === 0 || decimals === '0') ? 0 : (Number.isFinite(Number(decimals)) ? Number(decimals) : 6);
  const dec = Math.max(0, Math.min(24, Math.floor(rawDec)));
  if (
    rawBaseUnits !== null &&
    rawBaseUnits !== undefined &&
    /^\d+$/.test(String(rawBaseUnits).trim()) &&
    contracts &&
    typeof contracts.fromBaseUnits === 'function'
  ) {
    const exactStr = trimPlainDecimalZeros(contracts.fromBaseUnits(String(rawBaseUnits).trim(), dec));
    if (Number(exactStr) > 0) return exactStr;
    return '0';
  }
  const n = Number(amountNum);
  if (!Number.isFinite(n) || n <= 0) return '0';
  let dp = Math.min(dec, 12);
  if (n >= 1) {
    const intDigits = Math.floor(Math.log10(n)) + 1;
    dp = Math.min(dp, Math.max(0, 14 - intDigits));
  }
  const plain = plainDecimalFromNumber(n);
  const parts = plain.split('.');
  const intStr = parts[0] || '0';
  const fracStr = parts[1] || '';
  const truncFrac = dp > 0 ? fracStr.slice(0, dp).replace(/0+$/, '') : '';
  const out = truncFrac ? `${intStr}.${truncFrac}` : intStr;
  return out || '0';
}

export function computeExactMaxSpendable({
  balance,
  rawBaseUnits = null,
  decimals = 6,
  isNative = false,
  gasReserve = 0,
  exactFeeBaseUnits = null,
  contracts = null
}: ComputeExactMaxSpendableParams = {}): MaxSpendableResult {
  const dec = Math.max(0, Math.min(24, Math.floor(Number(decimals) || 6)));
  const balNum = Number(balance);
  if (!isNative) {
    const maxAmountStr = formatMaxDecimalString(balNum, dec, rawBaseUnits, contracts);
    return { maxAmountStr, maxAmountNum: Number(maxAmountStr) || 0, gasReserve: 0 };
  }
  const reserve = Math.max(0, Number(gasReserve) || 0);
  const hasExactRaw = Boolean(rawBaseUnits !== null && rawBaseUnits !== undefined && /^\d+$/.test(String(rawBaseUnits).trim()));
  const hasExactFee = Boolean(exactFeeBaseUnits !== null && exactFeeBaseUnits !== undefined && /^\d+$/.test(String(exactFeeBaseUnits).trim()));

  if (contracts && typeof contracts.toBaseUnits === 'function' && typeof contracts.fromBaseUnits === 'function') {
    try {
      const balStr = hasExactRaw
        ? contracts.fromBaseUnits(String(rawBaseUnits).trim(), dec)
        : formatMaxDecimalString(balNum, dec, null, contracts);
      const balBase = hasExactRaw
        ? BigInt(String(rawBaseUnits).trim())
        : BigInt(contracts.toBaseUnits(balStr, dec));
      const feeBase = hasExactFee
        ? BigInt(String(exactFeeBaseUnits).trim())
        : BigInt(contracts.toBaseUnits(plainDecimalFromNumber(reserve), dec));
      if (balBase <= feeBase) {
        return { maxAmountStr: '0', maxAmountNum: 0, gasReserve: reserve };
      }
      const netBase = balBase - feeBase;
      let maxAmountStr = trimPlainDecimalZeros(contracts.fromBaseUnits(netBase.toString(), dec));
      if (!hasExactRaw) {
        maxAmountStr = formatMaxDecimalString(Number(maxAmountStr), dec, null, contracts);
      }
      let maxAmountNum = Number(maxAmountStr) || 0;
      if (Number.isFinite(balNum) && balNum > 0 && maxAmountNum + reserve > balNum + 1e-12) {
        const safeFloat = Math.max(0, balNum - reserve);
        maxAmountStr = formatMaxDecimalString(safeFloat, dec, null, contracts);
        maxAmountNum = Number(maxAmountStr) || 0;
      }
      return { maxAmountStr, maxAmountNum, gasReserve: reserve };
    } catch (_) {
      // fall through to float math
    }
  }

  const diff = Number.isFinite(balNum) ? balNum - reserve : 0;
  if (!(diff > 0)) return { maxAmountStr: '0', maxAmountNum: 0, gasReserve: reserve };
  const maxAmountStr = formatMaxDecimalString(diff, dec, null, contracts);
  return { maxAmountStr, maxAmountNum: Number(maxAmountStr) || 0, gasReserve: reserve };
}

/**
 * 原生币转账/兑换的 Gas 抵扣计划。
 * 传入 amount/avail 后不修改状态；wallet 仅用于旧调用方未传 avail 时的余额回落。
 */
export function resolveNativeFeeDeductPlan({
  wallet,
  chain,
  amount,
  avail = null,
  isNative = false,
  gasBuffer = null,
  decimals = 6,
  rawBaseUnits = null,
  exactFeeBaseUnits = null,
  contracts = null,
  getWalletChainNativeBalance = null
}: NativeFeeDeductPlanParams = {}): NativeFeeDeductPlan {
  const amt = Number(amount);
  const bal = avail !== null && avail !== undefined
    ? Number(avail)
    : (wallet && chain && typeof getWalletChainNativeBalance === 'function'
      ? Number(getWalletChainNativeBalance(wallet, chain) || 0)
      : 0);
  const buffers: Record<string, number> = (contracts && contracts.DEFAULT_GAS_BUFFERS) || {};
  const chainLower = String(chain || '').toLowerCase();
  const buf = (gasBuffer !== null && gasBuffer !== undefined && Number.isFinite(Number(gasBuffer)) && Number(gasBuffer) >= 0)
    ? Number(gasBuffer)
    : Number(buffers[chainLower] || 0);
  const maxInfo = computeExactMaxSpendable({
    balance: bal,
    rawBaseUnits,
    decimals,
    isNative,
    gasReserve: buf,
    exactFeeBaseUnits,
    contracts
  });

  if (!Number.isFinite(amt) || amt <= 0) {
    return {
      mode: 'extra',
      effectiveAmount: 0,
      totalInputAmount: 0,
      gasReserve: isNative ? buf : 0,
      maxSpendable: maxInfo.maxAmountNum,
      maxSpendableStr: maxInfo.maxAmountStr,
      avail: bal
    };
  }
  if (!isNative) {
    if (amt > bal + 1e-12) {
      return {
        mode: 'insufficient_balance',
        effectiveAmount: 0,
        totalInputAmount: amt,
        gasReserve: 0,
        maxSpendable: maxInfo.maxAmountNum,
        maxSpendableStr: maxInfo.maxAmountStr,
        avail: bal
      };
    }
    return {
      mode: 'extra',
      effectiveAmount: amt > bal ? bal : amt,
      totalInputAmount: amt,
      gasReserve: 0,
      maxSpendable: maxInfo.maxAmountNum,
      maxSpendableStr: maxInfo.maxAmountStr,
      avail: bal
    };
  }

  if (amt > bal + 1e-12) {
    return {
      mode: 'insufficient_balance',
      effectiveAmount: 0,
      totalInputAmount: amt,
      gasReserve: buf,
      maxSpendable: maxInfo.maxAmountNum,
      maxSpendableStr: maxInfo.maxAmountStr,
      avail: bal
    };
  }

  if (amt + buf > bal + 1e-12) {
    return {
      mode: 'insufficient_gas',
      effectiveAmount: amt,
      totalInputAmount: amt,
      gasReserve: buf,
      maxSpendable: maxInfo.maxAmountNum,
      maxSpendableStr: maxInfo.maxAmountStr,
      avail: bal
    };
  }

  return {
    mode: 'extra',
    effectiveAmount: amt,
    totalInputAmount: amt,
    gasReserve: buf,
    maxSpendable: maxInfo.maxAmountNum,
    maxSpendableStr: maxInfo.maxAmountStr,
    avail: bal
  };
}
