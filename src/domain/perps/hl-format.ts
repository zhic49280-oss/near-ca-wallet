// Domain 层 · Hyperliquid 价格/数量/金额格式化（纯函数，交易所精度规则）。
// 依赖规则：不依赖 UI / State / Chains / Infra。

export function trimDecimalTrailingZeros(str: unknown): string {
  const s = String(str || '');
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

export function formatHlPrice(px: unknown, szDecimals: unknown = 0, isSpot = false): string {
  const n = Number(px);
  if (!Number.isFinite(n) || n <= 0) return '0';
  const maxDec = Math.max(0, (isSpot ? 8 : 6) - (Math.max(0, Math.floor(Number(szDecimals) || 0))));
  if (n >= 100_000) {
    return String(Math.round(n));
  }
  const sig = Number(n.toPrecision(5));
  const fixed = trimDecimalTrailingZeros(sig.toFixed(maxDec));
  if (fixed === '0' && n > 0) {
    return maxDec > 0 ? (Math.pow(10, -maxDec)).toFixed(maxDec) : '1';
  }
  return fixed;
}

export function formatHlSize(sz: unknown, szDecimals: unknown = 0): string {
  const n = Number(sz);
  if (!Number.isFinite(n) || n <= 0) return '0';
  const dec = Math.max(0, Math.min(8, Math.floor(Number(szDecimals) || 0)));
  const factor = Math.pow(10, dec);
  const floored = Math.floor(n * factor + 1e-12) / factor;
  if (!Number.isFinite(floored) || floored <= 0) return '0';
  return trimDecimalTrailingZeros(floored.toFixed(dec));
}

export function formatHlUsdcAmount(amount: unknown): string {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (typeof amount === 'string') {
    const s = amount.trim().replace(/^0+(?=\d)/, '');
    if (/^\d+(\.\d+)?$/.test(s)) {
      const dot = s.indexOf('.');
      const truncated = dot === -1 ? s : s.slice(0, dot + 7);
      const trimmed = trimDecimalTrailingZeros(truncated);
      return trimmed && Number(trimmed) > 0 ? trimmed : '0';
    }
  }
  const floored = Math.floor(n * 1e6 + 1e-9) / 1e6;
  if (!Number.isFinite(floored) || floored <= 0) return '0';
  return trimDecimalTrailingZeros(floored.toFixed(6));
}
