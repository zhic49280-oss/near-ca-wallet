// Domain 层 · Send 余额与 Gas 预留前置判定（纯函数，严格本地先校验、零网络）。
// 依赖规则：不 import UI / Chains / Infra；链默认 Gas 预留与主链余额由调用方注入。
// 判定结果只给稳定 code + 参数，文案在 UI 用 t(zh, en) 生成。
//
// 类型口径：金额沿用迁移前的传参形状（number / 十进制字符串；最小单位为整数字符串），
// 只做编译期收窄，不改数据形状与任何判定顺序。

import { resolveNativeFeeDeductPlan } from '../amounts/fee-plan.ts';
import type { AmountLike, BaseUnitsInput, DecimalsInput, NativeFeeDeductPlan } from '../amounts/fee-plan.ts';

/** 发送资产的最小形状（资产注册表条目与 sheet 来源条目都满足）。 */
export interface SendAssetLike {
  blockchain?: string | null;
  symbol?: string | null;
  assetId?: string | null;
  contractAddress?: string | null;
  decimals?: DecimalsInput;
  key?: string | null;
  kind?: string | null;
  isNative?: boolean | null;
}

/** 最小单位换算端口（Chains shared contracts 的纯数学能力，按需注入）。 */
export interface SendAmountsContractsPort {
  fromBaseUnits?: (raw: string, decimals: number) => string;
  toBaseUnits?: (amountText: string, decimals: number) => string;
  DEFAULT_GAS_BUFFERS?: Record<string, number> | null;
}

/** 前置校验失败：稳定 code + 参数（文案由 UI 生成）。 */
export interface SendPreflightFailure {
  ok: false;
  code: string;
  params: Record<string, unknown>;
}

/** 前置校验通过：附可用余额 / 需求额 / Gas 预留，供 UI 直接展示。 */
export interface SendPreflightOk {
  ok: true;
  code: string;
  params: Record<string, unknown>;
  available: number;
  required: number;
  gasReserve: number;
}

export type SendPreflightResult = SendPreflightOk | SendPreflightFailure;

/** evaluateSendPreflight 入参（全部可选，缺省值与原实现一致）。 */
export interface SendPreflightParams {
  asset?: SendAssetLike | null;
  amount?: AmountLike;
  balance?: AmountLike;
  isNative?: boolean;
  gasBuffer?: AmountLike;
  nativeGasReserve?: AmountLike;
  nativeBalance?: AmountLike;
  chain?: string | null;
  deferStaleGasCheck?: boolean;
  solRentExemptMin?: number;
}

/** Solana 免租复核入参。 */
export interface SendRentCheckParams {
  chain?: string | null;
  isNative?: boolean;
  available?: AmountLike;
  amount?: AmountLike;
  gasBuffer?: AmountLike;
  solRentExemptMin?: number | string;
}

/** 免租复核结果（ok=false 时带稳定 code 与 remaining/min 参数）。 */
export interface SendRentCheckResult {
  ok: boolean;
  code: string;
  params: Record<string, unknown>;
}

/** Gas 不足时的「设为最大可用」提示条数据。 */
export interface SendGasFixHint {
  showFix: boolean;
  gasSymbol: string;
  gasReserve: number;
  maxSpendableStr: string;
}

/** 金额输入 → Gas 抵扣计划的入参。 */
export interface SendAmountHintParams {
  asset?: SendAssetLike | null;
  amount?: AmountLike;
  balance?: AmountLike;
  gasBuffer?: AmountLike;
  decimals?: DecimalsInput;
  rawBaseUnits?: BaseUnitsInput;
  exactFeeBaseUnits?: BaseUnitsInput;
  contracts?: SendAmountsContractsPort | null;
}

/** 金额提示条统一结果（feePlan 供调用方继续做精确最大可花）。 */
export interface SendAmountHint extends SendGasFixHint {
  feePlan: NativeFeeDeductPlan;
}

export const SEND_PREFLIGHT_ERRORS = Object.freeze({
  AMOUNT_INVALID: 'SEND_AMOUNT_INVALID',
  BALANCE_INSUFFICIENT: 'SEND_BALANCE_INSUFFICIENT',
  GAS_INSUFFICIENT: 'SEND_GAS_INSUFFICIENT',
  NATIVE_GAS_INSUFFICIENT: 'SEND_NATIVE_GAS_INSUFFICIENT',
  SOL_RENT_EXEMPT: 'SEND_SOL_RENT_EXEMPT'
});

/** Solana 账户免租下限（lamports 折算 SOL）；剩余余额落在 (epsilon, min) 之间会被链拒绝。 */
export const SOL_RENT_EXEMPT_MIN = 0.00089088;
export const SOL_BALANCE_EPSILON = 1e-9;
const BALANCE_EPSILON = 1e-12;

const GAS_SYMBOL_BY_CHAIN: Record<string, string> = {
  sol: 'SOL',
  near: 'NEAR',
  prl: 'PRL',
  btc: 'BTC',
  bsc: 'BNB',
  pol: 'POL',
  avax: 'AVAX',
  hype: 'HYPE',
  arc: 'USDC'
};

export function resolveSendGasSymbol(chain?: string | null): string {
  const key = String(chain || '').toLowerCase();
  return GAS_SYMBOL_BY_CHAIN[key] || 'ETH';
}

function toFinite(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 发送前置校验（不发起任何 RPC / 聚合器请求）。
 *
 * 规则顺序与旧实现一致：
 * 1) 金额必须是正数；
 * 2) 原生币：金额 > 余额 → 余额不足；金额 + Gas 预留 > 余额 → 手续费不足；
 * 3) 代币：金额 > 代币余额 → 余额不足；主链原生币低于链默认 Gas 预留 → 手续费余额不足；
 * 4) Solana 原生：转出后剩余 SOL 落在免租阈值下方 → 拒绝（会丢租金豁免）。
 *
 * deferStaleGasCheck：Max 扫单 / 缓存实时 Gas 命中时，签名前会重新校准 Gas，
 * 这里只校验“金额不超过余额”，避免用过期预留误拒。
 */
export function evaluateSendPreflight({
  asset = null,
  amount = 0,
  balance = null,
  isNative = false,
  gasBuffer = null,
  nativeGasReserve = 0,
  nativeBalance = null,
  chain = null,
  deferStaleGasCheck = false,
  solRentExemptMin = SOL_RENT_EXEMPT_MIN
}: SendPreflightParams = {}): SendPreflightResult {
  const amt = Number(amount);
  const chainKey = String(chain || (asset && asset.blockchain) || '').toLowerCase();
  const symbol = String((asset && asset.symbol) || chainKey.toUpperCase() || 'TOKEN');
  const gasSymbol = resolveSendGasSymbol(chainKey);
  const avail = balance === null || balance === undefined ? 0 : toFinite(balance, 0);
  const buffer = isNative ? Math.max(0, toFinite(gasBuffer, 0)) : 0;

  if (!Number.isFinite(amt) || amt <= 0) {
    return { ok: false, code: SEND_PREFLIGHT_ERRORS.AMOUNT_INVALID, params: { symbol } };
  }

  const insufficientBalance = (): SendPreflightFailure => ({
    ok: false,
    code: SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT,
    params: { symbol, available: avail, required: amt }
  });

  if (deferStaleGasCheck) {
    if (amt > avail + BALANCE_EPSILON) return insufficientBalance();
    return { ok: true, code: '', params: {}, available: avail, required: amt, gasReserve: buffer };
  }

  const gasInsufficient = (): SendPreflightFailure => ({
    ok: false,
    code: SEND_PREFLIGHT_ERRORS.GAS_INSUFFICIENT,
    params: { symbol, gasSymbol, available: avail, amount: amt, gasReserve: buffer, required: amt + buffer }
  });

  if (isNative) {
    if (amt > avail + BALANCE_EPSILON) return insufficientBalance();
    if (amt + buffer > avail + BALANCE_EPSILON) return gasInsufficient();
  } else {
    if (amt > avail + BALANCE_EPSILON) return insufficientBalance();
    const reserve = Math.max(0, toFinite(nativeGasReserve, 0));
    if (reserve > 0) {
      const nativeBal = nativeBalance === null || nativeBalance === undefined ? 0 : toFinite(nativeBalance, 0);
      if (nativeBal + BALANCE_EPSILON < reserve) {
        return {
          ok: false,
          code: SEND_PREFLIGHT_ERRORS.NATIVE_GAS_INSUFFICIENT,
          params: { symbol, gasSymbol, nativeBalance: nativeBal, required: reserve }
        };
      }
    }
  }

  if (chainKey === 'sol' && isNative) {
    const feeSol = buffer > 0 ? buffer : 0.00001;
    const remaining = avail - amt - feeSol;
    if (remaining > SOL_BALANCE_EPSILON && remaining < solRentExemptMin) {
      return {
        ok: false,
        code: SEND_PREFLIGHT_ERRORS.SOL_RENT_EXEMPT,
        params: { symbol, remaining, min: solRentExemptMin }
      };
    }
  }

  return {
    ok: true,
    code: '',
    params: {},
    available: avail,
    required: amt + buffer,
    gasReserve: buffer
  };
}

/**
 * 签名前实时 Gas 校准后的 Solana 免租复核（Max 自动微调可能改变剩余 SOL）。
 * 返回稳定 code + 参数；非 Solana 原生转账一律放行。
 */
export function checkSolRentExemption({
  chain = '',
  isNative = false,
  available = 0,
  amount = 0,
  gasBuffer = null,
  solRentExemptMin = SOL_RENT_EXEMPT_MIN
}: SendRentCheckParams = {}): SendRentCheckResult {
  const chainKey = String(chain || '').toLowerCase();
  if (chainKey !== 'sol' || !isNative) return { ok: true, code: '', params: {} };
  const avail = toFinite(available, 0);
  const amt = toFinite(amount, 0);
  const feeSol = toFinite(gasBuffer, 0) > 0 ? toFinite(gasBuffer, 0) : 0.00001;
  const remaining = avail - amt - feeSol;
  if (remaining > SOL_BALANCE_EPSILON && remaining < Number(solRentExemptMin)) {
    return {
      ok: false,
      code: SEND_PREFLIGHT_ERRORS.SOL_RENT_EXEMPT,
      params: { remaining, min: Number(solRentExemptMin) }
    };
  }
  return { ok: true, code: '', params: { remaining } };
}

/**
 * Gas 不足时“设为最大可用”提示条的数据（旧层只负责渲染）。
 * feePlan 由调用方用 Domain 的 resolveNativeFeeDeductPlan 计算后传入。
 */
export function buildSendGasFixHint({
  feePlan = null,
  chain = ''
}: { feePlan?: NativeFeeDeductPlan | null; chain?: string | null } = {}): SendGasFixHint {
  if (!feePlan) return { showFix: false, gasSymbol: resolveSendGasSymbol(chain), gasReserve: 0, maxSpendableStr: '0' };
  const maxSpendableStr = String(feePlan.maxSpendableStr || '0');
  const show = feePlan.mode === 'insufficient_gas' &&
    Number(feePlan.maxSpendable || 0) > 0 &&
    maxSpendableStr !== '0';
  return {
    showFix: show,
    gasSymbol: resolveSendGasSymbol(chain),
    gasReserve: Number(feePlan.gasReserve || 0),
    maxSpendableStr
  };
}

/**
 * 金额输入 → Gas 抵扣计划 + “设为最大可用”提示数据的统一入口。
 * contracts 只用于整数精度换算（toBaseUnits / fromBaseUnits 是纯数学能力）。
 */
export function evaluateSendAmountHint({
  asset = null,
  amount = 0,
  balance = null,
  gasBuffer = null,
  decimals = 6,
  rawBaseUnits = null,
  exactFeeBaseUnits = null,
  contracts = null
}: SendAmountHintParams = {}): SendAmountHint {
  const feePlan = resolveNativeFeeDeductPlan({
    chain: asset && asset.blockchain,
    amount,
    avail: balance,
    isNative: true,
    gasBuffer,
    decimals,
    rawBaseUnits,
    exactFeeBaseUnits,
    contracts
  });
  const hint = buildSendGasFixHint({ feePlan, chain: asset && asset.blockchain });
  return { feePlan, ...hint };
}
