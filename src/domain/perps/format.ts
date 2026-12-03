// Domain 层 · Perps 纯格式化/估算
// 依赖规则：不得依赖 UI / Chains / Infra。

export const HL_VALID_INTERVALS: readonly string[] = Object.freeze(['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M']);
export const DEFAULT_PINNED_INTERVALS: readonly string[] = Object.freeze(['5m', '15m', '1h', '4h', '1d']);
export const PERP_MAX_PINNED_INTERVALS = 5;

/** 周期置顶编辑结果（ok=false 时 code 为 invalid / min / max）。 */
export interface PerpPinnedToggleResult {
  ok: boolean;
  code: string;
  pinned: string[];
}

/** 自选收藏切换结果。 */
export interface PerpFavoriteToggleResult {
  list: string[];
  added: boolean;
}

/** 涨跌幅展示（tone 由调用方映射主题色）。 */
export interface PerpChangePctView {
  text: string;
  tone: 'up' | 'down' | 'muted';
}

/** TP/SL 触发价盈亏估算。 */
export interface PerpTpSlSideEstimate {
  valid: boolean;
  pnl: number | null;
  roe: number | null;
}

/** 过滤非法/重复周期，最多 5 个；空列表回落到默认集合。 */
export function sanitizePinnedIntervals(list: unknown): string[] {
  const clean: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(list)) {
    const items: unknown[] = list;
    for (let i = 0; i < items.length; i++) {
      const interval = String(items[i] || '');
      if (HL_VALID_INTERVALS.includes(interval) && !seen.has(interval)) {
        seen.add(interval);
        clean.push(interval);
        if (clean.length >= PERP_MAX_PINNED_INTERVALS) break;
      }
    }
  }
  return clean.length > 0 ? clean : [...DEFAULT_PINNED_INTERVALS];
}

/**
 * 常用周期编辑：已选中则移除（至少保留 1 个），未选中则追加（最多 5 个）。
 * 返回 ok=false + code（invalid / min / max）表示本次操作被拒绝，pinned 为当前有效列表。
 */
export function togglePinnedPerpInterval({ pinned = [], interval = '', max = PERP_MAX_PINNED_INTERVALS }: {
  pinned?: unknown;
  interval?: unknown;
  max?: number;
} = {}): PerpPinnedToggleResult {
  const iv = String(interval || '');
  const list = [...sanitizePinnedIntervals(pinned)];
  if (!HL_VALID_INTERVALS.includes(iv)) return { ok: false, code: 'invalid', pinned: list };
  const idx = list.indexOf(iv);
  if (idx >= 0) {
    if (list.length <= 1) return { ok: false, code: 'min', pinned: list };
    list.splice(idx, 1);
    return { ok: true, code: 'removed', pinned: list };
  }
  if (list.length >= max) return { ok: false, code: 'max', pinned: list };
  list.push(iv);
  return { ok: true, code: 'added', pinned: list };
}

/** 自选合约去重（保留输入顺序）。 */
export function normalizePerpFavorites(list: unknown): string[] {
  const items: unknown[] = Array.isArray(list) ? list : [];
  return Array.from(new Set(items.map((x) => String(x)).filter(Boolean)));
}

/** 收藏/取消收藏：已存在则移除，不存在则置顶。 */
export function togglePerpFavoriteCoin({ favorites = [], coin = '' }: {
  favorites?: unknown;
  coin?: unknown;
} = {}): PerpFavoriteToggleResult {
  const c = String(coin || '').trim();
  const list = normalizePerpFavorites(favorites);
  if (!c) return { list, added: false };
  const idx = list.indexOf(c);
  if (idx >= 0) {
    list.splice(idx, 1);
    return { list, added: false };
  }
  list.unshift(c);
  return { list, added: true };
}

export function formatPerpPx(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 10000) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(4);
  return n.toPrecision(4);
}

/**
 * 24h 涨跌幅展示（盘口头部与交易页共用）：返回文案 + 色调，未知一律 '--'/muted，不写 0。
 * tone: up / down / muted（调用方决定具体色值，Domain 不持有主题变量）。
 */
export function formatPerpChangePct(value: unknown): PerpChangePctView {
  if (value === null || value === undefined || value === '') return { text: '--', tone: 'muted' };
  const n = Number(value);
  if (!Number.isFinite(n)) return { text: '--', tone: 'muted' };
  return { text: `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`, tone: n >= 0 ? 'up' : 'down' };
}

export function formatCompactUsd(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

/** 24h 成交量展示：0 显示 $0（与 formatCompactUsd 的 '--' 口径区分，合约列表沿用旧文案）。 */
export function formatPerpVolumeUsd(value: unknown): string {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

/**
 * TP/SL 触发价相对入场价的盈亏估算。
 * 返回 null 表示输入不完整；valid=false 表示方向不合法。
 */
export function computePerpTpSlSideEstimate(
  kind: string,
  side: string,
  triggerPx: number,
  entryPx: number,
  size: number,
  margin: number
): PerpTpSlSideEstimate | null {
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
