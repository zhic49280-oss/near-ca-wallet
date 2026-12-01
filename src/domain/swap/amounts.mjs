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

export const ARC_NATIVE_GAS_CONTRACT = '0x3600000000000000000000000000000000000000';
const ARC_GAS_UNIT_SCALE = 1000000000000n;

/**
 * 实时 Gas 的最小单位修正：Arc 原生 USDC 报 18 位 Gas 单位但代币只有 6 位，
 * 余额向下取整、手续费向上取整，避免把 1e12 倍的费率当成真实值。
 * 非 Arc 代币原样透传；非法字符串不伪造数值（保持原值，交由调用方判定）。
 */
export function scaleLiveGasUnits(token, liveBalanceRaw, feeRaw) {
  const isArc6Dec = Boolean(
    token &&
    String(token.blockchain || '').toLowerCase() === 'arc' &&
    String(token.contractAddress || '').toLowerCase() === ARC_NATIVE_GAS_CONTRACT &&
    Number(token.decimals) === 6
  );
  let balanceUnits = liveBalanceRaw ? String(liveBalanceRaw) : null;
  let feeUnits = feeRaw;
  if (isArc6Dec) {
    if (balanceUnits && /^\d+$/.test(balanceUnits)) {
      balanceUnits = (BigInt(balanceUnits) / ARC_GAS_UNIT_SCALE).toString();
    }
    if (feeUnits && /^\d+$/.test(String(feeUnits))) {
      feeUnits = ((BigInt(String(feeUnits)) + ARC_GAS_UNIT_SCALE - 1n) / ARC_GAS_UNIT_SCALE).toString();
    }
  }
  return { balanceUnits, feeUnits };
}

/**
 * 实时余额与钱包缓存余额取小：实时值只在「可信且在缓存范围内」时采用，
 * 否则丢弃原始单位（rawBaseUnits=null），保证后续校验退回缓存余额而不是凭空放大。
 * deps 的 fromBaseUnits 由调用方注入（与金额换算同一实现）。
 */
export function resolveEffectiveAvailableBalance({
  available = 0,
  rawBaseUnits = null,
  decimals = 6,
  fromBaseUnits: fromBase = null
} = {}) {
  const availNum = Number(available);
  const avail = Number.isFinite(availNum) ? availNum : 0;
  if (!rawBaseUnits || typeof fromBase !== 'function') {
    return { available: avail, rawBaseUnits: null };
  }
  const liveNum = Number(fromBase(String(rawBaseUnits), decimals));
  if (Number.isFinite(liveNum) && liveNum > 0 && liveNum <= avail + 1e-12) {
    return { available: liveNum, rawBaseUnits: String(rawBaseUnits) };
  }
  return { available: avail, rawBaseUnits: null };
}
