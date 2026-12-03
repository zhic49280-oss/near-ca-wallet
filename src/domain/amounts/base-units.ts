// Domain 层 · 金额换算（十进制字符串 ↔ 最小单位）。
// 仅做纯计算，不依赖 UI / 链 / 全局。
// 这里是「十进制字符串 ↔ 最小单位」的唯一实现：手续费/兑换/转账都走它，旧分片
// 020-utils-crypto 的 toBaseUnits / fromBaseUnits / normalizeDecimalInput 已删除，改成薄 delegate。
//
// 类型口径（运行期行为与迁移前逐字一致，类型只在编译期收窄）：
// - 金额一律是字符串（十进制或最小单位整数字符串），绝不把 number 当签名口径；
//   入参仍允许 number/bigint，因为既有调用方会直接传数字，内部先 String() 归一。
// - decimals 允许字符串：token 元数据可能来自 JSON。

/** 金额输入：可被 String() 归一的值；null/undefined 按空串处理。 */
export type AmountInput = string | number | bigint | null | undefined;

/** 小数位输入：正常是 number，token 元数据偶尔给字符串。 */
export type DecimalsInput = number | string | null | undefined;

/**
 * 展开科学计数法（1e-7 → 0.0000001），其余输入原样返回（去首尾空白）。
 * 只做字符串搬运，不做浮点运算。
 */
export function normalizeDecimalInput(value: AmountInput): string {
  const str = String(value === undefined || value === null ? '' : value).trim();
  if (!str) return '';
  if (!/[eE]/.test(str)) return str;
  const match = str.match(/^([+-]?)(\d+)(?:\.(\d*))?[eE]([+-]?\d+)$/);
  if (!match) return str;
  const sign = match[1] === '-' ? '-' : '';
  const intPart = match[2];
  const fracPart = match[3] || '';
  const exp = parseInt(match[4], 10);
  const digits = intPart + fracPart;
  const pointPos = intPart.length + exp;
  if (pointPos <= 0) return sign + '0.' + '0'.repeat(-pointPos) + digits;
  if (pointPos >= digits.length) return sign + digits + '0'.repeat(pointPos - digits.length);
  return sign + digits.slice(0, pointPos) + '.' + digits.slice(pointPos);
}

/**
 * 十进制金额 → 最小单位整数字符串（按 decimals 直接截断，不四舍五入）。
 * 非法/负数/零返回 '0'（调用方必须自己判断「金额过小」，不能把 '0' 当成有效金额）。
 */
export function toBaseUnits(amountInput: AmountInput, decimals: DecimalsInput): string {
  const dec = typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0
    ? decimals
    : (Number(decimals) || 0);
  const normalized = normalizeDecimalInput(amountInput);
  if (!normalized || normalized.startsWith('-')) return '0';
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const parts = normalized.replace(/^\+/, '').split('.');
  const whole = (parts[0] || '0').replace(/\D/g, '') || '0';
  const fracRaw = (parts[1] || '').replace(/\D/g, '');
  const frac = fracRaw.slice(0, dec).padEnd(dec, '0');
  const combined = (whole + frac).replace(/^0+/, '');
  return combined || '0';
}

/** 最小单位整数字符串 → 十进制字符串（去掉尾随 0）；非法输入返回 '0'。 */
export function fromBaseUnits(baseStr: AmountInput, decimals: DecimalsInput): string {
  const dec = typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0
    ? decimals
    : (Number(decimals) || 0);
  const raw = String(baseStr === undefined || baseStr === null ? '0' : baseStr).trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const splitIdx = padded.length - dec;
  const whole = padded.slice(0, splitIdx).replace(/^0+/, '') || '0';
  const frac = padded.slice(splitIdx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * 旧接口（Perl/BTC 路径沿用）：十进制金额 → 最小单位整数字符串，非法/零返回 null。
 * 与 toBaseUnits 共用同一套换算，输入里的千分位逗号先被去掉（旧行为）。
 */
export function decimalToBaseUnits(amount: AmountInput, decimals: DecimalsInput = 8): string | null {
  const text = String(amount === undefined || amount === null ? '' : amount).replace(/,/g, '');
  const raw = toBaseUnits(text, decimals);
  return raw === '0' ? null : raw;
}

/** 最小单位整数字符串 -> JS Number（仅用于展示/返回值，不参与签名计算）。 */
export function baseUnitsToNumber(raw: AmountInput, decimals: DecimalsInput = 8): number {
  const dec = typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  try {
    return Number(BigInt(String(raw === undefined || raw === null ? '0' : raw))) / 10 ** dec;
  } catch (_) {
    return 0;
  }
}
