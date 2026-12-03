// Domain 层 · Perps 盘口聚合（深度分组 / 累计量 / 中间价 / 买卖占比）
// 依赖规则：不依赖 UI / State / Chains / Infra；价格精度（tickSize）与数量精度（szDecimals）由调用方传入。

/** 归一后的单档：价格与数量。 */
export interface OrderbookLevel {
  px: number;
  sz: number;
}

/** 分组后的盘口行（同价位合并 + 累计量）。 */
export interface OrderbookRow extends OrderbookLevel {
  count: number;
  cumSz: number;
}

/** 中间价视图。 */
export interface OrderbookMidPrice {
  midPx: number | null;
  spreadPx: number | null;
  bestBid: number | null;
  bestAsk: number | null;
}

/** 盘口视图。 */
export interface OrderbookView {
  bidRows: OrderbookRow[];
  askRows: OrderbookRow[];
  maxBidSz: number;
  maxAskSz: number;
  bidPct: number;
  askPct: number;
  bidFrac: number;
  askFrac: number;
  bidRatioPct: number;
  bidTotalSz: number;
  askTotalSz: number;
  midPx: number | null;
  spreadPx: number | null;
  bestBid: number | null;
  bestAsk: number | null;
}

/** 单侧盘口展示行。 */
export interface OrderbookSideRow {
  px: number;
  sz: number;
  cumSz: number;
  count: number;
  szText: string;
  depthPct: number;
}

/** 单侧盘口视图。 */
export interface OrderbookSideView {
  hasLevels: boolean;
  maxSz: number;
  rows: OrderbookSideRow[];
}

/** 待归一档位（交易所原始 [px, sz] 或 { px, sz }）。 */
export interface RawOrderbookLevel {
  px?: unknown;
  sz?: unknown;
  [field: string]: unknown;
}

function decimalsOf(step: unknown): number {
  const text = String(step);
  if (text.includes('e-')) return Math.min(12, Number(text.split('e-')[1]) || 0);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : Math.min(12, text.length - dot - 1);
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

/** 把交易所原始档位归一为 { px, sz } 数字数组（非法档位丢弃）。 */
export function normalizeOrderbookLevels(levels: unknown): OrderbookLevel[] {
  const list: RawOrderbookLevel[] = Array.isArray(levels) ? levels : [];
  const out: OrderbookLevel[] = [];
  for (const level of list) {
    const px = Number(level && level.px);
    const sz = Number(level && level.sz);
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(sz) || sz <= 0) continue;
    out.push({ px, sz });
  }
  return out;
}

/**
 * 按价格档位分组并累计数量。
 * tickSize > 0 时：买盘向低价取整、卖盘向高价取整（深度图标准口径），同价位数量合并。
 * 返回按“最优价优先”排序（买盘价降序、卖盘价升序），cumSz 从最优价向外累计。
 */
export function groupOrderbookLevels({ levels = [], tickSize = 0, side = 'bid' }: {
  levels?: unknown;
  tickSize?: unknown;
  side?: string;
} = {}): OrderbookRow[] {
  const tick = Number(tickSize);
  const useTick = Number.isFinite(tick) && tick > 0;
  const decimals = useTick ? decimalsOf(tick) : 0;
  const buckets = new Map<number, OrderbookRow>();
  for (const level of normalizeOrderbookLevels(levels)) {
    let px = level.px;
    if (useTick) {
      const raw = side === 'ask' ? Math.ceil(level.px / tick) * tick : Math.floor(level.px / tick) * tick;
      px = roundTo(raw, decimals);
      if (!(px > 0)) px = roundTo(tick, decimals);
    }
    const prev = buckets.get(px);
    if (prev) {
      prev.sz += level.sz;
      prev.count += 1;
    } else {
      buckets.set(px, { px, sz: level.sz, count: 1, cumSz: 0 });
    }
  }
  const rows = Array.from(buckets.values()).sort((a, b) => (side === 'ask' ? a.px - b.px : b.px - a.px));
  let cumSz = 0;
  for (const row of rows) {
    cumSz += row.sz;
    row.cumSz = cumSz;
  }
  return rows;
}

/** 买/卖占比（默认按全部档位数量合计），返回 0~100 的百分比。 */
export function computeOrderbookBidRatio({ bidTotalSz = 0, askTotalSz = 0, fallback = 50 }: {
  bidTotalSz?: unknown;
  askTotalSz?: unknown;
  fallback?: number;
} = {}): number {
  const bid = Number(bidTotalSz) || 0;
  const ask = Number(askTotalSz) || 0;
  const total = bid + ask;
  if (!(total > 0)) return fallback;
  return (bid / total) * 100;
}

/** 中间价：最优买/卖价均值；单边缺失时回落 markPx；都没有则 null（UI 显示 --）。 */
export function computeOrderbookMidPrice({ bids = [], asks = [], markPx = null }: {
  bids?: unknown;
  asks?: unknown;
  markPx?: unknown;
} = {}): OrderbookMidPrice {
  const bidRows = normalizeOrderbookLevels(bids);
  const askRows = normalizeOrderbookLevels(asks);
  if (bidRows.length > 0 && askRows.length > 0) {
    const bestBid = Math.max(...bidRows.map((r) => r.px));
    const bestAsk = Math.min(...askRows.map((r) => r.px));
    return { midPx: (bestBid + bestAsk) / 2, spreadPx: bestAsk - bestBid, bestBid, bestAsk };
  }
  const mark = Number(markPx);
  if (Number.isFinite(mark) && mark > 0) return { midPx: mark, spreadPx: null, bestBid: null, bestAsk: null };
  return { midPx: null, spreadPx: null, bestBid: null, bestAsk: null };
}

/** 单侧展示档位：买盘最优价在上；卖盘最差价在上、最优价在下（与旧 DOM 一致）。 */
function takeDisplayRows(grouped: OrderbookRow[], side: string, rows: number): OrderbookRow[] {
  const limited = grouped.slice(0, rows);
  return side === 'ask' ? limited.reverse() : limited;
}

function buildDisplayRows(levels: unknown, { side = 'bid', rows = 8, tickSize = 0 }: {
  side?: string;
  rows?: number;
  tickSize?: unknown;
} = {}): OrderbookRow[] {
  return takeDisplayRows(groupOrderbookLevels({ levels, tickSize, side }), side, rows);
}

/**
 * 盘口视图：分组 → 取前 rows 档 → 最大档量 / 买卖占比 / 深度条比例。
 * askRows 按“最差价在上、最优价在下”的展示顺序返回（与旧 DOM 一致）。
 */
export function buildOrderbookView({ bids = [], asks = [], rows = 8, tickSize = 0, bidRatioPct = null, markPx = null }: {
  bids?: unknown;
  asks?: unknown;
  rows?: number;
  tickSize?: unknown;
  bidRatioPct?: unknown;
  markPx?: unknown;
} = {}): OrderbookView {
  const bidLevels = groupOrderbookLevels({ levels: bids, tickSize, side: 'bid' });
  const askLevels = groupOrderbookLevels({ levels: asks, tickSize, side: 'ask' });
  const bidRows = takeDisplayRows(bidLevels, 'bid', rows);
  const askRows = takeDisplayRows(askLevels, 'ask', rows);
  let maxBidSz = 0;
  let maxAskSz = 0;
  for (const r of bidRows) if (r.sz > maxBidSz) maxBidSz = r.sz;
  for (const r of askRows) if (r.sz > maxAskSz) maxAskSz = r.sz;

  const ratio = bidRatioPct === null || bidRatioPct === undefined ? NaN : Number(bidRatioPct);
  const ratioValue = Number.isFinite(ratio)
    ? ratio
    : computeOrderbookBidRatio({
        bidTotalSz: bidLevels.length ? bidLevels[bidLevels.length - 1].cumSz : 0,
        askTotalSz: askLevels.length ? askLevels[askLevels.length - 1].cumSz : 0
      });
  const bidPct = clamp(Math.round(ratioValue), 0, 100);
  const askPct = 100 - bidPct;
  const bidFrac = clamp(ratioValue / 100, 0.05, 0.95);
  const askFrac = clamp(1 - bidFrac, 0.05, 0.95);
  const mid = computeOrderbookMidPrice({ bids, asks, markPx });

  return {
    bidRows,
    askRows,
    maxBidSz,
    maxAskSz,
    bidPct,
    askPct,
    bidFrac,
    askFrac,
    bidRatioPct: ratioValue,
    bidTotalSz: bidLevels.length ? bidLevels[bidLevels.length - 1].cumSz : 0,
    askTotalSz: askLevels.length ? askLevels[askLevels.length - 1].cumSz : 0,
    midPx: mid.midPx,
    spreadPx: mid.spreadPx,
    bestBid: mid.bestBid,
    bestAsk: mid.bestAsk
  };
}

/** 深度条百分比（最小 6%，避免空条）。 */
export function orderbookDepthPercent(size: unknown, maxSize: unknown): number {
  const sz = Number(size) || 0;
  const max = Number(maxSize) || 0;
  return max > 0 ? Math.max(6, (sz / max) * 100) : 0;
}

/** 数量展示精度：szDecimals（0~5）为大数保留 2 位，小数为原精度。 */
export function formatOrderbookSize(value: unknown, szDecimals: unknown = null): string {
  const hasPrecision = szDecimals !== null && szDecimals !== undefined && Number.isFinite(Number(szDecimals));
  const dec = hasPrecision ? clamp(Math.floor(Number(szDecimals)), 0, 5) : 3;
  const v = Number(value || 0);
  return v.toFixed(v >= 1000 ? Math.min(2, dec) : dec);
}

/**
 * 单侧盘口视图（旧 162 的 innerHTML 兜底渲染与 Preact 槽位共用同一口径）：
 * 档位合并 / 累计量 / 最大档量 / 深度条百分比 / 数量文案全部在这里算完，调用方只拼模板。
 * 空盘口返回 rows=[]（UI 显示 --），绝不补 0 档。
 */
export function buildOrderbookSideView({
  orderbook = null,
  side = 'bid',
  rows = 8,
  tickSize = 0,
  szDecimals = null
}: {
  orderbook?: { bids?: unknown; asks?: unknown } | null;
  side?: string;
  rows?: number;
  tickSize?: unknown;
  szDecimals?: unknown;
} = {}): OrderbookSideView {
  const ob = orderbook && typeof orderbook === 'object' ? orderbook : null;
  const isAsk = side === 'ask';
  const levels = ob ? (isAsk ? ob.asks : ob.bids) : [];
  const display = Array.isArray(levels) && levels.length > 0
    ? buildDisplayRows(levels, { side: isAsk ? 'ask' : 'bid', rows, tickSize })
    : [];
  let maxSz = 0;
  for (const r of display) if (r.sz > maxSz) maxSz = r.sz;
  return {
    hasLevels: display.length > 0,
    maxSz,
    rows: display.map((r) => ({
      px: r.px,
      sz: r.sz,
      cumSz: r.cumSz,
      count: r.count,
      szText: formatOrderbookSize(r.sz, szDecimals),
      depthPct: orderbookDepthPercent(r.sz, maxSz)
    }))
  };
}

/**
 * 单侧盘口行标记（Node / 无 Preact 宿主的兜底渲染，与 `PerpOrderbookPanels` 同一口径）：
 * 档位、深度条、价格与数量文案全部来自 `buildOrderbookSideView`，这里只拼模板。
 * 空盘口返回单行 `--`（不补 0 档）；`escapeText` / `formatPx` 由调用方注入。
 */
export function buildOrderbookSideMarkup({
  orderbook = null,
  side = 'bid',
  rows = 8,
  tickSize = 0,
  szDecimals = null,
  formatPx = (value: unknown): string => String(value),
  escapeText = (value: unknown): string => String(value)
}: {
  orderbook?: { bids?: unknown; asks?: unknown } | null;
  side?: string;
  rows?: number;
  tickSize?: unknown;
  szDecimals?: unknown;
  formatPx?: ((value: unknown) => string) | null;
  escapeText?: ((value: unknown) => string) | null;
} = {}): string {
  const view = buildOrderbookSideView({ orderbook, side, rows, tickSize, szDecimals });
  if (!view.rows.length) return '<div class="perp-ob-row"><span>--</span><span>--</span></div>';
  const esc = typeof escapeText === 'function' ? escapeText : (value: unknown): string => String(value);
  const fmt = typeof formatPx === 'function' ? formatPx : (value: unknown): string => String(value);
  return view.rows.map((r) => `<button type="button" class="perp-ob-row ${side}" data-action="fill-perp-ob-px" data-px="${esc(String(r.px))}"><div class="perp-ob-row-depth" style="transform:scaleX(${(r.depthPct / 100).toFixed(3)})"></div><span class="perp-ob-px">${esc(String(fmt(r.px)))}</span><span>${esc(r.szText)}</span></button>`).join('');
}

/** 最优可成交价（BBO）：多头取买一、空头取卖一；该侧无档回落 markPx；都没有返回 null。 */
export function selectPerpBboPrice({ orderbook = null, side = 'long', markPx = null }: {
  orderbook?: { bids?: unknown; asks?: unknown } | null;
  side?: string;
  markPx?: unknown;
} = {}): number | null {
  const ob = orderbook && typeof orderbook === 'object' ? orderbook : null;
  const isLong = side !== 'short';
  const levels = normalizeOrderbookLevels(ob ? (isLong ? ob.bids : ob.asks) : []);
  if (levels.length > 0) return levels[0].px;
  const mark = Number(markPx);
  return Number.isFinite(mark) && mark > 0 ? mark : null;
}
