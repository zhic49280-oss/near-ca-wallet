// Domain 层 · Limit 下单金额换算（纯 BigInt/十进制字符串，无浮点误差）
// 依赖规则：不得依赖 UI / Chains / Infra；失败返回 { ok:false }，文案由 UI 决定。

const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;
const SCIENTIFIC = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/;

/**
 * 任意数字/科学计数法字符串 → 纯十进制字符串；非法输入返回 null（绝不猜一个数出来）。
 */
export function toPlainDecimalString(value: unknown): string | null {
  const raw = String(value === null || value === undefined ? '' : value).trim();
  if (!raw) return null;
  if (PLAIN_DECIMAL.test(raw)) return raw;
  const match = raw.match(SCIENTIFIC);
  if (!match) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return null;
    return toPlainDecimalString(num.toString());
  }
  const intPart = match[1];
  const fracPart = match[2] || '';
  const exp = Number(match[3]);
  if (!Number.isFinite(exp)) return null;
  const digits = intPart + fracPart;
  const dotPos = intPart.length + exp;
  if (dotPos <= 0) return `0.${'0'.repeat(-dotPos)}${digits}`;
  if (dotPos >= digits.length) return `${digits}${'0'.repeat(dotPos - digits.length)}`;
  return `${digits.slice(0, dotPos)}.${digits.slice(dotPos)}`;
}

/** computeExactBuyRaw 的入参（金额/价格接受任意可转字符串的原始值）。 */
export interface ComputeExactBuyRawParams {
  amount?: unknown;
  rate?: unknown;
  outDecimals?: unknown;
}

/** computeExactBuyRaw 的结果：ok=false 时 raw 恒为 null（调用方据此拦截，不猜数）。 */
export interface ComputeExactBuyRawResult {
  ok: boolean;
  raw: string | null;
}

/**
 * 目标买入量（base units）= 卖出数量 × 目标价，按买币精度截断，全程 BigInt 精确相乘。
 * 例：3 × 4.5，8 位精度 → 1350000000（不做浮点 13.499999… 之类的漂移）。
 */
export function computeExactBuyRaw({ amount, rate, outDecimals }: ComputeExactBuyRawParams = {}): ComputeExactBuyRawResult {
  const plainA = toPlainDecimalString(amount);
  const plainR = toPlainDecimalString(rate);
  const outDec = Number(outDecimals);
  if (plainA === null || plainR === null || !Number.isInteger(outDec) || outDec < 0) return { ok: false, raw: null };
  const [aInt, aFrac = ''] = plainA.split('.');
  const [rInt, rFrac = ''] = plainR.split('.');
  const scale = BigInt(aFrac.length + rFrac.length);
  const prod = BigInt((aInt + aFrac).replace(/^0+/, '') || '0') * BigInt((rInt + rFrac).replace(/^0+/, '') || '0');
  const outDecBig = BigInt(outDec);
  const raw = outDecBig >= scale
    ? (prod * (10n ** (outDecBig - scale))).toString()
    : (prod / (10n ** (scale - outDecBig))).toString();
  return { ok: true, raw };
}

/** 价格展示串：去掉科学计数法、保留 6 位有效数字；非正/非有限返回 ''（UI 显示 `--`）。 */
export function formatPlainRate(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  const sig = Number(num.toPrecision(6));
  if (!Number.isFinite(sig) || sig <= 0) return '';
  const text = sig.toString();
  if (!/e/i.test(text)) return text;
  const absExp = Math.max(0, Math.min(18, Math.ceil(-Math.log10(sig)) + 5));
  return sig.toFixed(absExp).replace(/\.?0+$/, '');
}
