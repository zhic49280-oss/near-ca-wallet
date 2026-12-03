// Domain 层 · Perps 下单报价与前置校验（纯计算）
// 依赖规则：不依赖 UI / State / Chains / Infra；精度、费率、最小名义全部由调用方传入，
// 不读取任何全局配置。返回码而不是文案：中英文案由 UI（旧分片）负责。
import { estimatePerpLiqPrice } from './positions.ts';

export const PERP_FEE_DEFAULTS = Object.freeze({
  makerFeeRate: 0.00015,
  takerFeeRate: 0.00045,
  minNotionalUsd: 10
});

/** 费率来源（账户返回的费率，缺省回落默认值）。 */
export interface PerpFeeDefaults {
  makerFeeRate: number;
  takerFeeRate: number;
  minNotionalUsd: number;
}

/** 下单报价。 */
export interface PerpOrderQuoteView {
  isBuy: boolean;
  isLimitLike: boolean;
  inputUnit: 'coin' | 'margin';
  leverage: number;
  hasInput: boolean;
  execPx: number;
  notional: number | null;
  sizeNum: number | null;
  sizeStr: string;
  margin: number;
  marginNeeded: number | null;
  estFeeUsd: number | null;
  feeRate: number;
  estLiqPx: number | null;
}

/** 下单前置校验结果。 */
export interface PerpOrderValidation {
  disabled: boolean;
  code: string;
  params: {
    availableMargin?: number;
    minNotionalUsd?: number;
    flooredNotional?: number;
  };
}

/** 百分比按钮换算结果。 */
export interface PerpPercentMarginPlan {
  safeRatio: number;
  marginUsd: number;
  coinSize: number;
}

/** 限价类委托用 maker 费率，市价用 taker 费率；账户未返回时回落到默认费率。 */
export function resolvePerpFeeRate({ isLimitLike = false, makerFeeRate = null, takerFeeRate = null, defaults = PERP_FEE_DEFAULTS }: {
  isLimitLike?: boolean;
  makerFeeRate?: unknown;
  takerFeeRate?: unknown;
  defaults?: PerpFeeDefaults;
} = {}): number {
  const raw = isLimitLike ? makerFeeRate : takerFeeRate;
  const n = Number(raw);
  if (raw !== null && raw !== undefined && Number.isFinite(n) && n >= 0) return n;
  return isLimitLike ? defaults.makerFeeRate : defaults.takerFeeRate;
}

/**
 * 委托数量/名义/保证金/预估手续费/预估强平价。
 * formatSize / formatPrice 由调用方注入（交易所精度格式化器），缺省时使用本地四舍五入。
 * 返回 hasInput=false 表示输入数量为空或非正（其余数值字段为 null）。
 */
export function computePerpOrderQuote({
  side = 'long',
  orderType = 'market',
  leverage = 5,
  inputUnit = 'margin',
  amount = 0,
  limitPrice = null,
  markPx = null,
  szDecimals = 4,
  maxLeverage = 100,
  makerFeeRate = null,
  takerFeeRate = null,
  formatSize = null,
  formatPrice = null
}: {
  side?: unknown;
  orderType?: unknown;
  leverage?: unknown;
  inputUnit?: unknown;
  amount?: unknown;
  limitPrice?: unknown;
  markPx?: unknown;
  szDecimals?: unknown;
  maxLeverage?: unknown;
  makerFeeRate?: unknown;
  takerFeeRate?: unknown;
  formatSize?: ((value: number, decimals: number) => unknown) | null;
  formatPrice?: ((value: number, decimals: number) => unknown) | null;
} = {}): PerpOrderQuoteView {
  const isBuy = String(side) === 'long';
  const type = String(orderType).toLowerCase();
  const isLimitLike = type === 'limit' || type === 'post_only';
  const lev = Math.max(1, Number(leverage) || 5);
  const unit: 'coin' | 'margin' = inputUnit === 'coin' ? 'coin' : 'margin';
  const decRaw = Number(szDecimals);
  const dec = Number.isFinite(decRaw) ? Math.max(0, Math.min(8, Math.floor(decRaw))) : 0;
  const rawAmount = Number(amount);
  const rawLimitPx = Number(limitPrice);
  const rawExecPx = isLimitLike ? rawLimitPx : (markPx === null || markPx === undefined ? NaN : Number(markPx));
  const priceOk = Number.isFinite(rawExecPx) && rawExecPx > 0;
  const execPx = priceOk && typeof formatPrice === 'function' ? Number(formatPrice(rawExecPx, dec)) : rawExecPx;
  const feeRate = resolvePerpFeeRate({ isLimitLike, makerFeeRate, takerFeeRate });

  const fmtSize = (value: number): string => (typeof formatSize === 'function'
    ? String(formatSize(value, dec))
    : (Math.floor(value * Math.pow(10, dec) + 1e-12) / Math.pow(10, dec)).toFixed(dec));

  const hasInput = Number.isFinite(rawAmount) && rawAmount > 0;
  let margin = unit === 'margin' ? rawAmount : NaN;
  let notional: number | null = null;
  let sizeNum: number | null = null;
  let sizeStr = '--';
  let estFeeUsd: number | null = null;

  if (hasInput && Number.isFinite(execPx) && execPx > 0) {
    if (unit === 'coin') {
      sizeStr = fmtSize(rawAmount);
      sizeNum = Number(sizeStr);
      notional = (sizeNum > 0 ? sizeNum : rawAmount) * execPx;
      margin = lev > 0 ? notional / lev : notional;
      estFeeUsd = notional * feeRate;
    } else {
      notional = margin * lev;
      estFeeUsd = notional * feeRate;
      sizeStr = fmtSize(notional / execPx);
      sizeNum = Number(sizeStr);
    }
  }

  const estLiqPx = (Number.isFinite(execPx) && execPx > 0 && hasInput)
    ? estimatePerpLiqPrice({ markPx: execPx, leverage: lev, isLong: isBuy, maxLeverage })
    : null;
  const marginNeeded = Number.isFinite(margin) && margin > 0 ? margin : null;

  return {
    isBuy,
    isLimitLike,
    inputUnit: unit,
    leverage: lev,
    hasInput,
    execPx,
    notional,
    sizeNum,
    sizeStr,
    margin,
    marginNeeded,
    estFeeUsd,
    feeRate,
    estLiqPx
  };
}

/**
 * 下单前置校验（顺序与旧实现一致）：提交流程中 → 行情未就绪 → 限价缺失 → 输入为空 →
 * 可用保证金不足 → 数量取整后名义低于最小额 → 数量低于最小精度。
 */
export function validatePerpOrder({
  quote = null,
  submitting = false,
  marketReady = false,
  limitPriceReady = true,
  reduceOnly = false,
  availableMargin = null,
  minNotionalUsd = PERP_FEE_DEFAULTS.minNotionalUsd
}: {
  quote?: Partial<PerpOrderQuoteView> | null;
  submitting?: boolean;
  marketReady?: boolean;
  limitPriceReady?: boolean;
  reduceOnly?: boolean;
  availableMargin?: unknown;
  minNotionalUsd?: number;
} = {}): PerpOrderValidation {
  const q: Partial<PerpOrderQuoteView> = quote || {};
  if (submitting) return { disabled: true, code: 'submitting', params: {} };
  if (!marketReady) return { disabled: true, code: 'loading_market', params: {} };
  if (!limitPriceReady) return { disabled: true, code: 'limit_price_required', params: {} };
  if (!q.hasInput) return { disabled: true, code: 'empty_input', params: {} };
  const margin = Number(q.margin);
  if (!reduceOnly && availableMargin !== null && availableMargin !== undefined && margin > Number(availableMargin) + 1e-6) {
    return { disabled: true, code: 'margin_insufficient', params: { availableMargin: Number(availableMargin) } };
  }
  const sizeNum = Number(q.sizeNum) || 0;
  const execPx = Number(q.execPx) || 0;
  const flooredNotional = sizeNum > 0 && execPx > 0 ? sizeNum * execPx : 0;
  if (!reduceOnly && (!flooredNotional || flooredNotional < minNotionalUsd)) {
    return { disabled: true, code: 'notional_below_min', params: { minNotionalUsd, flooredNotional } };
  }
  if (!sizeNum || sizeNum <= 0) return { disabled: true, code: 'size_below_step', params: {} };
  return { disabled: false, code: 'ready', params: { flooredNotional } };
}

/** 百分比按钮（25/50/75/100%）换算保证金额度；100% 时预留 taker 手续费与缓冲。 */
export function computePerpPercentMargin({ percent, availableMargin, leverage = 5, takerFeeRate = PERP_FEE_DEFAULTS.takerFeeRate }: {
  percent?: unknown;
  availableMargin?: unknown;
  leverage?: unknown;
  takerFeeRate?: unknown;
} = {}): PerpPercentMarginPlan | null {
  const pct = Number(percent);
  const avail = Number(availableMargin || 0);
  if (!Number.isFinite(pct) || pct <= 0 || !(avail > 0)) return null;
  const lev = Math.max(1, Number(leverage) || 5);
  const rate = Number.isFinite(Number(takerFeeRate)) ? Number(takerFeeRate) : PERP_FEE_DEFAULTS.takerFeeRate;
  const safeRatio = pct >= 0.99 ? Math.max(0.5, 1 / (1 + lev * rate) - 0.005) : pct;
  const marginUsd = Math.max(0, avail * safeRatio);
  return { safeRatio, marginUsd, coinSize: marginUsd * lev };
}

/**
 * 百分比按钮在「币本位输入」下的数量换算：plan.coinSize 是名义 USD，除以参考价得到币数，
 * 再按交易所 szDecimals 向下取整。formatSize 由调用方注入（如 hl.formatHlSize）。
 * 取整后 <=0 返回 null（调用方清空输入，不写 0）。
 */
export function computePerpPercentCoinSize({ coinSize = null, refPx = null, szDecimals = 4, formatSize = null }: {
  coinSize?: unknown;
  refPx?: unknown;
  szDecimals?: unknown;
  formatSize?: ((value: number, decimals: number) => unknown) | null;
} = {}): { raw: number; amount: number; text: string } | null {
  const notional = Number(coinSize);
  const px = Number(refPx);
  if (!(notional > 0) || !(px > 0)) return null;
  const decRaw = Number(szDecimals);
  const dec = Number.isFinite(decRaw) ? Math.max(0, Math.min(8, Math.floor(decRaw))) : 4;
  const raw = notional / px;
  const text = typeof formatSize === 'function'
    ? String(formatSize(raw, dec))
    : (Math.floor(raw * Math.pow(10, dec) + 1e-12) / Math.pow(10, dec)).toFixed(dec);
  const amount = Number(text);
  return amount > 0 ? { raw, amount, text } : null;
}
