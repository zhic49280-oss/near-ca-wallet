// Domain 层 · Perps 资金划转（一键跨链充值 / Arbitrum 直充 / 提现）状态判定
// 依赖规则：不依赖 UI / State / Chains / Infra；金额、最低额与手续费由调用方传入。
// 只返回错误码与数值参数，中英文案由旧分片用 t() 组装。

/** 一键充值资产条目（只消费 balance/symbol）。 */
export interface PerpDepositEntry {
  symbol?: string;
  balance?: number | string | null;
  [field: string]: unknown;
}

/** 1Click 报价（只消费 ok / amountOutFormatted / USD 口径）。 */
export interface PerpDepositQuote {
  ok?: boolean;
  amountOutFormatted?: string;
  amountInUsd?: number | string | null;
  amountOutUsd?: number | string | null;
  [field: string]: unknown;
}

/** 资金判定参数。 */
export interface PerpTransferGateParams {
  symbol?: string;
  available?: number;
  minUsdc?: number;
  minWithdraw?: number;
  minEth?: number;
  fee?: number;
  amountOutFormatted?: string;
  quoteError?: string;
}

/** 资金判定结果。 */
export interface PerpTransferGate {
  disabled: boolean;
  code: string;
  params: PerpTransferGateParams;
  netReceive?: number | null;
}

/** 小额充值手续费告警。 */
export interface PerpTransferFeeWarning {
  warn: boolean;
  lossPct: number | null;
  outNum?: number | null;
}

const num = (v: unknown): number => Number(v) || 0;

/** 跨链一键充值按钮状态。quote 需形如 { ok, amountOutFormatted }。 */
export function evaluatePerpOneClickDeposit({ entry = null, amount = 0, quote = null, quoteError = '', quoting = false }: {
  entry?: PerpDepositEntry | null;
  amount?: unknown;
  quote?: PerpDepositQuote | null;
  quoteError?: string;
  quoting?: boolean;
} = {}): PerpTransferGate {
  if (!entry) return { disabled: true, code: 'no_asset', params: {} };
  const amt = Number(amount);
  const available = num(entry.balance);
  if (!Number.isFinite(amt) || amt <= 0) return { disabled: true, code: 'amount_required', params: { symbol: entry.symbol } };
  if (amt > available + 1e-12) {
    return { disabled: true, code: 'balance_insufficient', params: { symbol: entry.symbol, available } };
  }
  if (quoting) return { disabled: true, code: 'quoting', params: {} };
  if (quoteError) return { disabled: true, code: 'quote_error', params: { quoteError } };
  if (!quote || !quote.ok || !quote.amountOutFormatted) return { disabled: true, code: 'quote_pending', params: {} };
  return { disabled: false, code: 'ready', params: { amountOutFormatted: quote.amountOutFormatted } };
}

/** Arbitrum 直接充值状态（先判 USDC 余额，再判数量与 ETH Gas）。 */
export function evaluatePerpArbDeposit({ amount = 0, arbUsdc = 0, arbEth = 0, minUsdc = 5, minEth = 0.0002 }: {
  amount?: unknown;
  arbUsdc?: unknown;
  arbEth?: unknown;
  minUsdc?: unknown;
  minEth?: unknown;
} = {}): PerpTransferGate {
  const amt = Number(amount);
  const usdc = num(arbUsdc);
  const eth = num(arbEth);
  const minU = Number(minUsdc);
  const minE = Number(minEth);
  if (usdc < minU) return { disabled: true, code: 'usdc_insufficient', params: { available: usdc, minUsdc: minU } };
  if (!Number.isFinite(amt) || amt <= 0) return { disabled: true, code: 'amount_required', params: { minUsdc: minU } };
  if (amt < minU) return { disabled: true, code: 'below_min', params: { minUsdc: minU } };
  if (amt > usdc + 1e-9) return { disabled: true, code: 'amount_exceeds', params: { available: usdc } };
  if (eth < minE) return { disabled: true, code: 'eth_insufficient', params: { minEth: minE, available: eth } };
  return { disabled: false, code: 'ready', params: {} };
}

/** 提现状态与净到账金额（netReceive 仅在数量合法时返回）。 */
export function evaluatePerpWithdraw({ amount = 0, withdrawable = null, minWithdraw = 2, fee = 1 }: {
  amount?: unknown;
  withdrawable?: unknown;
  minWithdraw?: unknown;
  fee?: unknown;
} = {}): PerpTransferGate {
  const amt = Number(amount);
  const avail = withdrawable === null || withdrawable === undefined ? 0 : Number(withdrawable);
  const minW = Number(minWithdraw);
  const feeUsdc = Number(fee);
  const netReceive = Number.isFinite(amt) && amt >= minW ? Math.max(0, amt - feeUsdc) : null;
  if (avail < minW) {
    return { disabled: true, code: 'available_below_min', netReceive: null, params: { available: avail, minWithdraw: minW } };
  }
  if (!Number.isFinite(amt) || amt <= 0) return { disabled: true, code: 'amount_required', netReceive: null, params: { minWithdraw: minW } };
  if (amt < minW) {
    return { disabled: true, code: 'below_min', netReceive: null, params: { minWithdraw: minW, fee: feeUsdc } };
  }
  if (amt > avail + 1e-9) {
    return { disabled: true, code: 'amount_exceeds', netReceive: null, params: { available: avail } };
  }
  return { disabled: false, code: 'ready', netReceive, params: { fee: feeUsdc } };
}

/**
 * 跨链小额充值费用占比提示：优先用报价 USD 口径，稳定币再回落数量口径。
 * 费用占比 > 3% 或到账 < 5 USDC 时告警。
 */
export function computePerpDepositFeeWarning({ quote = null, amount = 0, entrySymbol = '' }: {
  quote?: PerpDepositQuote | null;
  amount?: unknown;
  entrySymbol?: unknown;
} = {}): PerpTransferFeeWarning {
  if (!quote || !quote.ok) return { warn: false, lossPct: null };
  const inUsd = Number(quote.amountInUsd);
  const outUsd = Number(quote.amountOutUsd);
  const outNum = Number(quote.amountOutFormatted);
  const amt = Number(amount);
  let lossPct = NaN;
  if (Number.isFinite(inUsd) && inUsd > 0 && Number.isFinite(outUsd) && outUsd >= 0) {
    lossPct = ((inUsd - outUsd) / inUsd) * 100;
  } else if (/^(USDC|USDT|USD)/i.test(String(entrySymbol || '')) && Number.isFinite(amt) && amt > 0 && Number.isFinite(outNum) && outNum >= 0) {
    lossPct = ((amt - outNum) / amt) * 100;
  }
  const warn = (Number.isFinite(lossPct) && lossPct > 3) || (Number.isFinite(outNum) && outNum > 0 && outNum < 5);
  return { warn, lossPct: Number.isFinite(lossPct) ? lossPct : null, outNum: Number.isFinite(outNum) ? outNum : null };
}
