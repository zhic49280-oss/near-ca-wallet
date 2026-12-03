// Domain 层 · Perps 持仓指标（PnL / ROE / 预估强平价 / 保证金比率）
// 依赖规则：不依赖 UI / State / Chains / Infra；maxLeverage 与精度由调用方传入。
// 交易所已返回的字段（unrealizedPnl / liquidationPx 等）优先由 UI 使用，本模块只做纯计算与预估。

/** 交易所原始持仓（字段原样保留，只声明本模块读取的键）。 */
export interface PerpRawPosition {
  coin?: unknown;
  szi?: unknown;
  size?: unknown;
  absSize?: unknown;
  isLong?: unknown;
  unrealizedPnl?: unknown;
  positionValue?: unknown;
  liquidationPx?: unknown;
  returnOnEquity?: unknown;
  entryPx?: unknown;
  markPx?: unknown;
  marginUsed?: unknown;
  leverageValue?: unknown;
  leverage?: { value?: unknown } | null;
  leverageType?: unknown;
  [field: string]: unknown;
}

/** 合约引用（只读行情字段）。 */
export interface PerpMarketRef {
  name?: unknown;
  markPx?: unknown;
  maxLeverage?: unknown;
  [field: string]: unknown;
}

/** 持仓风险等级。 */
export type PerpRiskLevel = 'high' | 'medium' | 'low' | 'unknown';

/** 持仓风险档位。 */
export interface PerpPositionRisk {
  liqDistancePct: number | null;
  riskLevel: PerpRiskLevel;
}

/** 纯计算持仓指标。 */
export interface PerpPositionMetrics {
  pnl: number | null;
  roePct: number | null;
  notional: number | null;
  maintenanceMargin: number | null;
  marginRatioPct: number | null;
  liqPx: number | null;
}

/** 归一后的持仓（UI 直接消费）。 */
export interface PerpNormalizedPosition {
  coin: string;
  isLong: boolean;
  absSize: number;
  entryPx: number | null;
  markPx: number | null;
  leverage: number | null;
  marginUsed: number | null;
  pnl: number | null;
  notional: number | null;
  liqPx: number | null;
  roePct: number | null;
  marginRatioPct: number | null;
  liqDistancePct: number | null;
  riskLevel: PerpRiskLevel;
}

/** 平仓 / 反手计划。 */
export interface PerpPositionExitPlan {
  coin: string;
  size: number | null;
  isLong: boolean;
  nextIsLong: boolean;
  direction: 'long_to_short' | 'short_to_long' | 'close_long' | 'close_short';
  pnl: number | null;
}

/** 维持保证金率近似：交易所按 1/(2*maxLeverage) 计算初档。 */
export function perpMaintenanceMarginRate(maxLeverage: unknown = 100): number {
  const maxLev = Math.max(1, Number(maxLeverage) || 100);
  return 1 / (2 * maxLev);
}

/**
 * 预估强平价（逐仓近似，与旧 hyperliquid-perps.computeEstimatedLiqPrice 公式一致）。
 * 不是交易所真实强平价，UI 必须以“预计”口径展示。
 */
export function estimatePerpLiqPrice({ markPx, leverage, isLong, maxLeverage = 100 }: {
  markPx?: unknown;
  leverage?: unknown;
  isLong?: unknown;
  maxLeverage?: unknown;
} = {}): number | null {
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
}: {
  entryPx?: unknown;
  markPx?: unknown;
  size?: unknown;
  isLong?: boolean;
  leverage?: unknown;
  marginUsed?: unknown;
  maxLeverage?: unknown;
} = {}): PerpPositionMetrics {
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

/** 按币种取唯一持仓；找不到返回 null（不构造空持仓冒充有仓）。 */
export function findPerpPosition(positions: unknown, coin: unknown): PerpRawPosition | null {
  const list: PerpRawPosition[] = Array.isArray(positions) ? positions : [];
  const target = String(coin === null || coin === undefined ? '' : coin);
  if (!target) return null;
  for (const p of list) {
    if (p && String(p.coin === null || p.coin === undefined ? '' : p.coin) === target) return p;
  }
  return null;
}

/**
 * 平仓 / 反手计划：交易所 szi 空头为负，这里统一取绝对值交给 UI 展示；
 * szi 非数值时 size 为 null（UI 显示 --），绝不回落成 0 伪造成交量。
 */
export function planPerpPositionExit({ position = null, reverse = false }: {
  position?: PerpRawPosition | null;
  reverse?: boolean;
} = {}): PerpPositionExitPlan | null {
  if (!position) return null;
  const szi = Number(position.szi);
  const isLong = Boolean(position.isLong);
  const pnl = Number(position.unrealizedPnl);
  const doReverse = Boolean(reverse);
  return {
    coin: String(position.coin === null || position.coin === undefined ? '' : position.coin),
    size: Number.isFinite(szi) ? Math.abs(szi) : null,
    isLong,
    nextIsLong: doReverse ? !isLong : isLong,
    direction: doReverse
      ? (isLong ? 'long_to_short' : 'short_to_long')
      : (isLong ? 'close_long' : 'close_short'),
    pnl: Number.isFinite(pnl) ? pnl : null
  };
}

/** 一键批量操作摘要：tab=orders 为撤单、否则全平；count 是目标数量。 */
export function summarizePerpBatchAction({ tab = 'positions', positions = [], openOrders = [] }: {
  tab?: unknown;
  positions?: unknown;
  openOrders?: unknown;
} = {}): { kind: 'orders' | 'positions'; count: number; empty: boolean } {
  const kind: 'orders' | 'positions' = tab === 'orders' ? 'orders' : 'positions';
  const list = kind === 'orders' ? openOrders : positions;
  const count = Array.isArray(list) ? list.length : 0;
  return { kind, count, empty: count === 0 };
}

/** 下单杠杆口径：与当前持仓一致时不下发杠杆更新（leverage=null 表示无需改）。 */
export function resolvePerpLeverageUpdate({ positions = [], coin = '', leverage = null, marginMode = 'cross' }: {
  positions?: unknown;
  coin?: unknown;
  leverage?: unknown;
  marginMode?: unknown;
} = {}): {
  openPosition: PerpRawPosition | null;
  currentLeverage: number | null;
  leverage: number | null;
  isCross: boolean;
} {
  const pos = findPerpPosition(positions, coin);
  const lev = Number(leverage);
  const unchanged = pos !== null && Number(pos.leverageValue) === lev && pos.leverageType === marginMode;
  return {
    openPosition: pos,
    currentLeverage: pos ? (Number(pos.leverageValue) || null) : null,
    leverage: unchanged ? null : (Number.isFinite(lev) && lev > 0 ? lev : null),
    isCross: marginMode === 'cross'
  };
}

/** 切换币种时沿用已有仓位的保证金模式与杠杆；缺失字段为 null（调用方保留原值）。 */
export function resolvePerpPositionLeveragePrefs(position: PerpRawPosition | null = null): {
  marginMode: 'cross' | 'isolated' | null;
  leverage: number | null;
} | null {
  if (!position) return null;
  const type = position.leverageType;
  const levRaw = Number(position.leverageValue);
  return {
    marginMode: type === 'cross' || type === 'isolated' ? type : null,
    leverage: Number.isFinite(levRaw) && levRaw >= 1 ? Math.round(levRaw) : null
  };
}

/** 账户未实现盈亏合计（交易所逐仓字段求和）。 */
export function sumPerpUnrealizedPnl(positions: unknown): number {
  const list: PerpRawPosition[] = Array.isArray(positions) ? positions : [];
  let total = 0;
  for (const p of list) total += Number(p && p.unrealizedPnl) || 0;
  return total;
}

/** 杠杆上下界：onlyIsolated 市场强制逐仓；leverage 随市场 maxLeverage 收敛。 */
export function resolvePerpLeverageBounds({ maxLeverage = null, onlyIsolated = false, fallbackMaxLeverage = 20 }: {
  maxLeverage?: unknown;
  onlyIsolated?: unknown;
  fallbackMaxLeverage?: number;
} = {}): { maxLev: number; onlyIsolated: boolean } {
  const raw = Number(maxLeverage);
  const maxLev = Number.isFinite(raw) && raw > 0 ? raw : fallbackMaxLeverage;
  return { maxLev, onlyIsolated: Boolean(onlyIsolated) };
}

/** 杠杆取值收敛到 [1, maxLev]（整数）。 */
export function clampPerpLeverage(value: unknown, maxLev: unknown): number {
  const max = Number.isFinite(Number(maxLev)) && Number(maxLev) > 0 ? Number(maxLev) : 20;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return Math.min(max, 1);
  return Math.max(1, Math.min(max, n));
}

/** 强平价距离 / 风险档：距离 <5% 高、<15% 中、其余低；缺价格返回 unknown。 */
export function resolvePerpPositionRisk({ markPx = null, liqPx = null }: {
  markPx?: unknown;
  liqPx?: unknown;
} = {}): PerpPositionRisk {
  const mark = Number(markPx);
  const liq = Number(liqPx);
  if (!(mark > 0) || !(liq > 0)) return { liqDistancePct: null, riskLevel: 'unknown' };
  const distance = (Math.abs(mark - liq) / mark) * 100;
  return {
    liqDistancePct: distance,
    riskLevel: distance < 5 ? 'high' : (distance < 15 ? 'medium' : 'low')
  };
}

/**
 * 单条持仓归一（交易所原始字段 → UI 可用数字）：
 * szi 带符号决定方向；交易所已返回的 unrealizedPnl / positionValue / liquidationPx 优先，
 * 缺失时才用 entryPx/markPx/size 计算（null 表示不可得，绝不写 0）。
 */
export function normalizePerpPosition(position: unknown = null, market: PerpMarketRef | null = null): PerpNormalizedPosition | null {
  const p = position && typeof position === 'object' ? (position as PerpRawPosition) : null;
  if (!p) return null;
  const rawSize = p.szi !== undefined && p.szi !== null
    ? p.szi
    : (p.size !== undefined ? p.size : p.absSize);
  const signedSize = Number(rawSize);
  if (!Number.isFinite(signedSize) || signedSize === 0) return null;
  const isLong = p.isLong !== undefined ? Boolean(p.isLong) : signedSize > 0;
  const absSize = Math.abs(signedSize);
  const entryRaw = Number(p.entryPx);
  const entryPx = Number.isFinite(entryRaw) && entryRaw > 0 ? entryRaw : null;
  const mktMark = Number(market && market.markPx);
  const rawMark = Number.isFinite(mktMark) && mktMark > 0 ? mktMark : Number(p.markPx);
  const markPx = Number.isFinite(rawMark) && rawMark > 0 ? rawMark : null;
  const levRaw = p.leverageValue !== undefined && p.leverageValue !== null
    ? p.leverageValue
    : (p.leverage && p.leverage.value);
  const levNum = Number(levRaw);
  const leverage = Number.isFinite(levNum) && levNum >= 1 ? levNum : null;
  const mktMaxLev = Number(market && market.maxLeverage);
  const maxLeverage = Number.isFinite(mktMaxLev) && mktMaxLev > 0 ? mktMaxLev : 100;
  const marginRaw = Number(p.marginUsed);
  const marginUsed = Number.isFinite(marginRaw) && marginRaw > 0 ? marginRaw : null;

  const metrics = computePerpPositionMetrics({
    entryPx,
    markPx,
    size: absSize,
    isLong,
    leverage,
    marginUsed,
    maxLeverage
  });
  const exchangePnl = Number(p.unrealizedPnl);
  const pnl = Number.isFinite(exchangePnl) ? exchangePnl : metrics.pnl;
  const exchangeNotional = Math.abs(Number(p.positionValue));
  const notional = Number.isFinite(exchangeNotional) && exchangeNotional > 0 ? exchangeNotional : metrics.notional;
  const exchangeLiq = Number(p.liquidationPx);
  const liqPx = Number.isFinite(exchangeLiq) && exchangeLiq > 0 ? exchangeLiq : metrics.liqPx;
  const risk = resolvePerpPositionRisk({ markPx, liqPx });
  const exchangeRoe = Number(p.returnOnEquity);
  const roePct = Number.isFinite(exchangeRoe) ? exchangeRoe * 100 : metrics.roePct;

  return {
    coin: String(p.coin || ''),
    isLong,
    absSize,
    entryPx,
    markPx,
    leverage,
    marginUsed,
    pnl,
    notional,
    liqPx,
    roePct,
    marginRatioPct: metrics.marginRatioPct,
    liqDistancePct: risk.liqDistancePct,
    riskLevel: risk.riskLevel
  };
}

/**
 * 概览页「持仓」面板的显隐：无持仓（含账户未加载）时整块隐藏，不渲染空行冒充有仓。
 * @returns {{ hidden:boolean, count:number, empty:boolean }}
 */
export function resolvePerpPositionsPanelVisibility(positions: unknown = []): { hidden: boolean; count: number; empty: boolean } {
  const list: unknown[] = Array.isArray(positions) ? positions.filter(Boolean) : [];
  const count = list.length;
  return { hidden: count === 0, count, empty: count === 0 };
}

/**
 * 持仓列表现状：归一 + 按名义降序（同名义按币名）排序 + 按币种分组 + 组合计。
 * 合计只在所有条目都有该字段时才求和，任一条缺失即返回 null（避免把未知当 0）。
 */
export function summarizePerpPositions({ positions = [], markets = null }: {
  positions?: unknown;
  markets?: unknown;
} = {}): {
  positions: PerpNormalizedPosition[];
  groups: Array<{
    coin: string;
    count: number;
    positions: PerpNormalizedPosition[];
    totalNotional: number | null;
    totalPnl: number | null;
  }>;
  totals: {
    count: number;
    longCount: number;
    shortCount: number;
    totalNotional: number | null;
    totalPnl: number | null;
    worstRisk: PerpRiskLevel;
  };
} {
  const marketByCoin = new Map<string, PerpMarketRef>(
    (Array.isArray(markets) ? (markets as PerpMarketRef[]) : []).filter(Boolean).map((m) => [m.name as string, m])
  );
  const list: PerpNormalizedPosition[] = (Array.isArray(positions) ? (positions as PerpRawPosition[]) : [])
    .map((p) => normalizePerpPosition(p, marketByCoin.get((p && p.coin) as string) || null))
    .filter((p): p is PerpNormalizedPosition => Boolean(p));
  list.sort((a, b) => ((b.notional || 0) - (a.notional || 0)) || a.coin.localeCompare(b.coin));

  const sumField = (items: PerpNormalizedPosition[], key: 'notional' | 'pnl'): number | null => (
    items.length === 0
      ? 0
      : (items.every((x) => x[key] !== null && x[key] !== undefined)
        ? items.reduce((sum, x) => sum + (x[key] as number), 0)
        : null)
  );
  const groupsByCoin = new Map<string, { coin: string; positions: PerpNormalizedPosition[] }>();
  for (const item of list) {
    const group = groupsByCoin.get(item.coin) || { coin: item.coin, positions: [] };
    group.positions.push(item);
    groupsByCoin.set(item.coin, group);
  }
  const groups = Array.from(groupsByCoin.values()).map((group) => ({
    coin: group.coin,
    count: group.positions.length,
    positions: group.positions,
    totalNotional: sumField(group.positions, 'notional'),
    totalPnl: sumField(group.positions, 'pnl')
  }));
  const RISK_ORDER: Record<PerpRiskLevel, number> = { high: 3, medium: 2, low: 1, unknown: 0 };
  const worstRisk = list.reduce((worst, item) => (
    RISK_ORDER[item.riskLevel] > RISK_ORDER[worst] ? item.riskLevel : worst
  ), 'unknown' as PerpRiskLevel);

  return {
    positions: list,
    groups,
    totals: {
      count: list.length,
      longCount: list.filter((p) => p.isLong).length,
      shortCount: list.filter((p) => !p.isLong).length,
      totalNotional: sumField(list, 'notional'),
      totalPnl: sumField(list, 'pnl'),
      worstRisk
    }
  };
}
