// Domain 层 · 十进制金额 ↔ 最小单位换算（纯函数，无链/无 RPC/无 i18n）。
// 原 src/parts/near-intents/000-core-utils.part.js 的唯一实现；旧分片只保留薄 delegate。
// 红线：非法/负数/零一律返回 '0'；不引入浮点误差，按十进制字符串拆分。

/** 把 JS 科学计数法字符串展开成普通十进制字符串（否则 toBaseUnits 会把 1e-7 当 1）。 */
export function normalizeDecimalInput(value) {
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
  if (pointPos <= 0) {
    return sign + '0.' + '0'.repeat(-pointPos) + digits;
  }
  if (pointPos >= digits.length) {
    return sign + digits + '0'.repeat(pointPos - digits.length);
  }
  return sign + digits.slice(0, pointPos) + '.' + digits.slice(pointPos);
}

/** 十进制金额 → 最小单位整数字符串。非法/负数/零返回 '0'（绝不返回 NaN/undefined）。 */
export function toBaseUnits(amountInput, decimals) {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : (Number(decimals) || 0);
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

/** 最小单位整数字符串 → 十进制金额（去掉末尾 0，不做四舍五入）。非法输入返回 '0'。 */
export function fromBaseUnits(baseStr, decimals) {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : (Number(decimals) || 0);
  const raw = String(baseStr === undefined || baseStr === null ? '0' : baseStr).trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const splitIdx = padded.length - dec;
  const whole = padded.slice(0, splitIdx).replace(/^0+/, '') || '0';
  const frac = padded.slice(splitIdx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}
