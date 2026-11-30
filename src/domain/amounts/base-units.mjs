// Domain 层 · 金额换算（十进制字符串 ↔ 最小单位）。
// 仅做纯计算，不依赖 UI / 链 / 全局。

/**
 * 把用户输入的十进制金额换算成最小单位整数字符串。
 * 优先按字符串解析（避免浮点误差），指数形式（1e-7）退回 toFixed。
 * 无效/非正数返回 null。
 */
export function decimalToBaseUnits(amount, decimals = 8) {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  const text = String(amount === undefined || amount === null ? '' : amount)
    .trim()
    .replace(/,/g, '');
  if (!text) return null;
  let whole = '0';
  let frac = '';
  const match = /^\+?(\d*)(?:\.(\d*))?$/.exec(text);
  if (match) {
    whole = match[1] || '0';
    frac = match[2] || '';
  } else {
    const num = Number(text);
    if (!Number.isFinite(num) || num <= 0) return null;
    const fixed = num.toFixed(dec);
    whole = fixed.split('.')[0] || '0';
    frac = fixed.split('.')[1] || '';
  }
  const fracPadded = frac.padEnd(dec, '0').slice(0, dec);
  const combined = `${whole}${fracPadded}`.replace(/^0+/, '');
  if (!combined) return null;
  return combined;
}

/** 最小单位整数字符串 -> JS Number（仅用于展示/返回值，不参与签名计算）。 */
export function baseUnitsToNumber(raw, decimals = 8) {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : 0;
  try {
    return Number(BigInt(String(raw === undefined || raw === null ? '0' : raw))) / 10 ** dec;
  } catch (_) {
    return 0;
  }
}
