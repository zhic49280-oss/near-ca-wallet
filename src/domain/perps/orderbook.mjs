// Domain 层 · Perps 盘口聚合（深度分组 / 累计量 / 中间价 / 买卖占比）
// 依赖规则：不依赖 UI / State / Chains / Infra；价格精度（tickSize）与数量精度（szDecimals）由调用方传入。

function decimalsOf(step) {
  const text = String(step);
  if (text.includes('e-')) return Math.min(12, Number(text.split('e-')[1]) || 0);
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : Math.min(12, text.length - dot - 1);
}

function roundTo(value, decimals) {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/** 把交易所原始档位归一为 { px, sz } 数字数组（非法档位丢弃）。 */
export function normalizeOrderbookLevels(levels) {
  const list = Array.isArray(levels) ? levels : [];
  const out = [];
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
export function groupOrderbookLevels({ levels = [], tickSize = 0, side = 'bid' } = {}) {
  const tick = Number(tickSize);
  const useTick = Number.isFinite(tick) && tick > 0;
  const decimals = useTick ? decimalsOf(tick) : 0;
  const buckets = new Map();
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
      buckets.set(px, { px, sz: level.sz, count: 1 });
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
export function computeOrderbookBidRatio({ bidTotalSz = 0, askTotalSz = 0, fallback = 50 } = {}) {
  const bid = Number(bidTotalSz) || 0;
  const ask = Number(askTotalSz) || 0;
  const total = bid + ask;
  if (!(total > 0)) return fallback;
  return (bid / total) * 100;
}

/** 中间价：最优买/卖价均值；单边缺失时回落 markPx；都没有则 null（UI 显示 --）。 */
export function computeOrderbookMidPrice({ bids = [], asks = [], markPx = null } = {}) {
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

/**
 * 盘口视图：分组 → 取前 rows 档 → 最大档量 / 买卖占比 / 深度条比例。
 * askRows 按“最差价在上、最优价在下”的展示顺序返回（与旧 DOM 一致）。
 */
export function buildOrderbookView({ bids = [], asks = [], rows = 8, tickSize = 0, bidRatioPct = null, markPx = null } = {}) {
  const bidLevels = groupOrderbookLevels({ levels: bids, tickSize, side: 'bid' });
  const askLevels = groupOrderbookLevels({ levels: asks, tickSize, side: 'ask' });
  const bidRows = bidLevels.slice(0, rows);
  const askRows = askLevels.slice(0, rows).reverse();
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
export function orderbookDepthPercent(size, maxSize) {
  const sz = Number(size) || 0;
  const max = Number(maxSize) || 0;
  return max > 0 ? Math.max(6, (sz / max) * 100) : 0;
}

/** 数量展示精度：szDecimals（0~5）为大数保留 2 位，小数为原精度。 */
export function formatOrderbookSize(value, szDecimals = null) {
  const hasPrecision = szDecimals !== null && szDecimals !== undefined && Number.isFinite(Number(szDecimals));
  const dec = hasPrecision ? clamp(Math.floor(Number(szDecimals)), 0, 5) : 3;
  const v = Number(value || 0);
  return v.toFixed(v >= 1000 ? Math.min(2, dec) : dec);
}
