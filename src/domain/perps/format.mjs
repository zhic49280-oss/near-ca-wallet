// Domain 层 · Perps 纯格式化/估算
// 依赖规则：不得依赖 UI / Chains / Infra。

export const HL_VALID_INTERVALS = Object.freeze(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M']);
export const DEFAULT_PINNED_INTERVALS = Object.freeze(['5m', '15m', '1h', '4h', '1d']);

/** 过滤非法/重复周期，最多 5 个；空列表回落到默认集合。 */
export function sanitizePinnedIntervals(list) {
  const clean = [];
  const seen = new Set();
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const interval = String(list[i] || '');
      if (HL_VALID_INTERVALS.includes(interval) && !seen.has(interval)) {
        seen.add(interval);
        clean.push(interval);
        if (clean.length >= 5) break;
      }
    }
  }
  return clean.length > 0 ? clean : [...DEFAULT_PINNED_INTERVALS];
}

export function formatPerpPx(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 10000) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(4);
  return n.toPrecision(4);
}

export function formatCompactUsd(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

/**
 * TP/SL 触发价相对入场价的盈亏估算。
 * 返回 null 表示输入不完整；valid=false 表示方向不合法。
 */
export function computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin) {
  if (!(triggerPx > 0) || !Number.isFinite(entryPx) || entryPx <= 0 || !Number.isFinite(size) || size <= 0) {
    return null;
  }
  const isLong = side === 'long';
  const isTp = kind === 'tp';
  const valid = isTp
    ? (isLong ? triggerPx > entryPx : triggerPx < entryPx)
    : (isLong ? triggerPx < entryPx : triggerPx > entryPx);
  if (!valid) return { valid: false, pnl: null, roe: null };
  const pnl = isLong ? (triggerPx - entryPx) * size : (entryPx - triggerPx) * size;
  const roe = (Number.isFinite(margin) && margin > 0) ? (pnl / margin) * 100 : null;
  return { valid: true, pnl, roe };
}
