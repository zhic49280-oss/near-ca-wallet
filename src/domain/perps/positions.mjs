// Domain 层 · Perps 持仓指标（PnL / ROE / 预估强平价 / 保证金比率）
// 依赖规则：不依赖 UI / State / Chains / Infra；maxLeverage 与精度由调用方传入。
// 交易所已返回的字段（unrealizedPnl / liquidationPx 等）优先由 UI 使用，本模块只做纯计算与预估。

/** 维持保证金率近似：交易所按 1/(2*maxLeverage) 计算初档。 */
export function perpMaintenanceMarginRate(maxLeverage = 100) {
  const maxLev = Math.max(1, Number(maxLeverage) || 100);
  return 1 / (2 * maxLev);
}

/**
 * 预估强平价（逐仓近似，与旧 hyperliquid-perps.computeEstimatedLiqPrice 公式一致）。
 * 不是交易所真实强平价，UI 必须以“预计”口径展示。
 */
export function estimatePerpLiqPrice({ markPx, leverage, isLong, maxLeverage = 100 }) {
  const px = Number(markPx);
  const lev = Number(leverage);
  if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(lev) || lev <= 0) return null;
  const mmr = perpMaintenanceMarginRate(maxLeverage);
  const raw = isLong ? px * (1 - (1 / lev) + mmr) : px * (1 + (1 / lev) - mmr);
  return raw > 0 ? raw : null;
}

/**
 * 持仓盈亏与风险指标（纯计算版，用于预估/对账；交易所返回真实字段时以交易所为准）。
 * pnl = (mark - entry) * size * direction
 * roePct = pnl / marginUsed * 100
 * marginRatioPct = 维持保证金 / (保证金 + 未实现盈亏) * 100
 */
export function computePerpPositionMetrics({
  entryPx,
  markPx,
  size,
  isLong = true,
  leverage = null,
  marginUsed = null,
  maxLeverage = 100
} = {}) {
  const entry = Number(entryPx);
  const mark = Number(markPx);
  const absSize = Math.abs(Number(size));
  const margin = Number(marginUsed);
  const hasPrices = Number.isFinite(entry) && entry > 0 && Number.isFinite(mark) && mark > 0;
  const hasSize = Number.isFinite(absSize) && absSize > 0;
  const pnl = hasPrices && hasSize ? (isLong ? mark - entry : entry - mark) * absSize : null;
  const notional = Number.isFinite(mark) && mark > 0 && hasSize ? mark * absSize : null;
  const roePct = pnl !== null && Number.isFinite(margin) && margin > 0 ? (pnl / margin) * 100 : null;
  const maintenanceMargin = notional !== null ? notional * perpMaintenanceMarginRate(maxLeverage) : null;
  const equity = Number.isFinite(margin) && margin > 0 && pnl !== null ? margin + pnl : null;
  const marginRatioPct = maintenanceMargin !== null && equity !== null && equity > 0
    ? (maintenanceMargin / equity) * 100
    : null;
  const liqPx = hasPrices && Number.isFinite(Number(leverage)) && Number(leverage) > 0
    ? estimatePerpLiqPrice({ markPx: entry, leverage: Number(leverage), isLong, maxLeverage })
    : null;
  return { pnl, roePct, notional, maintenanceMargin, marginRatioPct, liqPx };
}

/** 账户未实现盈亏合计（交易所逐仓字段求和）。 */
export function sumPerpUnrealizedPnl(positions) {
  const list = Array.isArray(positions) ? positions : [];
  let total = 0;
  for (const p of list) total += Number(p && p.unrealizedPnl) || 0;
  return total;
}

/** 杠杆上下界：onlyIsolated 市场强制逐仓；leverage 随市场 maxLeverage 收敛。 */
export function resolvePerpLeverageBounds({ maxLeverage = null, onlyIsolated = false, fallbackMaxLeverage = 20 } = {}) {
  const raw = Number(maxLeverage);
  const maxLev = Number.isFinite(raw) && raw > 0 ? raw : fallbackMaxLeverage;
  return { maxLev, onlyIsolated: Boolean(onlyIsolated) };
}

/** 杠杆取值收敛到 [1, maxLev]（整数）。 */
export function clampPerpLeverage(value, maxLev) {
  const max = Number.isFinite(Number(maxLev)) && Number(maxLev) > 0 ? Number(maxLev) : 20;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return Math.min(max, 1);
  return Math.max(1, Math.min(max, n));
}
