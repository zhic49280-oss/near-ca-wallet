// Domain 层 · Perps K 线（可视窗口 / 缩放几何 / 均线 / 单根指标 / 时间轴）
// 依赖规则：不依赖 UI / State / Chains / Infra；可视根数、偏移与几何尺寸全部由调用方传入。
//
// 类型口径：K 线字段沿用 Hyperliquid 原始命名（t/o/h/l/c/v），可视根数与偏移一律 number；
// 精度与取整规则与旧实现逐字一致（clamp / round 只在原位置出现，不新增任何换算）。

/** 单根 K 线（Hyperliquid candle 原始字段）。 */
export interface PerpCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** 绘图区几何（viewBox 360x216，价格区 18~152，量区 160~196）。 */
export interface CandleGeometry {
  width: number;
  height: number;
  plotLeft: number;
  plotRight: number;
  candleTop: number;
  candleBottom: number;
  volTop: number;
  volBottom: number;
}

/** 可视根数上下界。 */
export interface CandleWindowLimits {
  minVisible: number;
  maxVisible: number;
  defaultVisible: number;
}

/** 可视窗口切片（时间升序）。 */
export interface PerpChartWindow {
  fullList: PerpCandle[];
  start: number;
  end: number;
  maxVisible: number;
  offsetFromEnd: number;
  list: PerpCandle[];
}

/** 平移缓冲切片（两侧各多取 overscan 根）。 */
export interface PerpCandleBuffer {
  overscan: number;
  bufStart: number;
  bufEnd: number;
  leftPad: number;
  bufList: PerpCandle[];
}

/** 价格 / 成交量标尺。 */
export interface PerpCandleScale {
  minLow: number;
  maxHigh: number;
  minLowIdx: number;
  maxHighIdx: number;
  maxVol: number;
  span: number;
  step: number;
  bw: number;
  yOf: (price: number | string) => number;
}

/** 单根 K 线展示指标（不可得一律 null，绝不写 0 冒充真实值）。 */
export interface PerpCandleDetailMetrics {
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  diff: number | null;
  pctChange: number | null;
  amplitudePct: number | null;
  turnover: number | null;
  isUp: boolean | null;
}

/** 均线缓存（同一数组且键不变时复用上次结果）。 */
export interface PerpMaCache {
  ref: PerpCandle[] | null;
  key: string;
  ma5: number[];
  ma10: number[];
  ma20: number[];
}

/** 偏移收敛结果。 */
export interface PerpOffsetClamped {
  offset: number;
  maxOff: number;
  visibleCount: number;
  hitBound: boolean;
}

export const PERP_DATE_ONLY_INTERVALS: readonly string[] = Object.freeze(['1d', '3d', '1w', '1M']);

/** SVG / Canvas 共用的绘图区几何（viewBox 360x216，价格区 18~152，量区 160~196）。 */
export const CANDLE_GEOMETRY: Readonly<CandleGeometry> = Object.freeze({
  width: 360,
  height: 216,
  plotLeft: 6,
  plotRight: 354,
  candleTop: 18,
  candleBottom: 152,
  volTop: 160,
  volBottom: 196
});

export const CANDLE_WINDOW_LIMITS: Readonly<CandleWindowLimits> = Object.freeze({ minVisible: 20, maxVisible: 140, defaultVisible: 48 });

/**
 * 可视窗口：可见根数收敛到 [20,140]（缺省 48），偏移量收敛到 [0, 总根数-可见根数]。
 * 返回的 list 为当前应绘制的切片（时间升序）。
 */
export function resolvePerpChartWindow({
  candles = [],
  visibleCount = NaN,
  offsetFromEnd = 0,
  limits = CANDLE_WINDOW_LIMITS
}: {
  candles?: PerpCandle[] | null;
  visibleCount?: number | string | null;
  offsetFromEnd?: number | string | null;
  limits?: CandleWindowLimits;
} = {}): PerpChartWindow {
  const fullList = Array.isArray(candles) ? candles : [];
  const rawCount = Number(visibleCount);
  const maxVisible = Number.isFinite(rawCount)
    ? Math.max(limits.minVisible, Math.min(limits.maxVisible, Math.round(rawCount)))
    : limits.defaultVisible;
  const rawOffset = Number(offsetFromEnd);
  const maxOffset = Math.max(0, fullList.length - Math.min(fullList.length, maxVisible));
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.min(maxOffset, Math.round(rawOffset))) : 0;
  const end = Math.max(0, fullList.length - offset);
  const start = Math.max(0, end - maxVisible);
  return { fullList, start, end, maxVisible, offsetFromEnd: offset, list: fullList.slice(start, end) };
}

/** 平移/缩放用的缓冲切片：在可视窗口两侧各多取 overscan 根（0~32）。 */
export function resolveCandleBuffer({
  fullList = [],
  start = 0,
  end = 0,
  overscan = 0
}: {
  fullList?: PerpCandle[];
  start?: number;
  end?: number;
  overscan?: number | string | null;
} = {}): PerpCandleBuffer {
  const extra = Number(overscan) > 0 ? Math.min(32, Math.round(Number(overscan))) : 0;
  const bufStart = extra > 0 ? Math.max(0, start - extra) : start;
  const bufEnd = extra > 0 ? Math.min(fullList.length, end + extra) : end;
  return {
    overscan: extra,
    bufStart,
    bufEnd,
    leftPad: start - bufStart,
    bufList: bufStart === start && bufEnd === end ? fullList.slice(start, end) : fullList.slice(bufStart, bufEnd)
  };
}

/**
 * 价格/成交量标尺：区间高低、极值位置、最大成交量、K 线宽度与价格→Y 映射。
 * step 缺省按 plotWidth / candles.length 计算；canvas 传自己的步长以复用同一映射。
 */
export function createCandleScale({
  candles = [],
  step = null,
  indexOffset = 0,
  geometry = CANDLE_GEOMETRY
}: {
  candles?: PerpCandle[] | null;
  step?: number | string | null;
  indexOffset?: number;
  geometry?: CandleGeometry;
} = {}): PerpCandleScale {
  const list = Array.isArray(candles) ? candles : [];
  let minLow = Infinity;
  let maxHigh = -Infinity;
  let minLowIdx = indexOffset;
  let maxHighIdx = indexOffset;
  let maxVol = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c) continue;
    const low = Number(c.l);
    const high = Number(c.h);
    const vol = Number(c.v);
    if (Number.isFinite(low) && low < minLow) { minLow = low; minLowIdx = indexOffset + i; }
    if (Number.isFinite(high) && high > maxHigh) { maxHigh = high; maxHighIdx = indexOffset + i; }
    if (Number.isFinite(vol) && vol > maxVol) maxVol = vol;
  }
  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh)) {
    minLow = 0;
    maxHigh = 1;
  }
  const span = maxHigh - minLow || 1;
  const plotWidth = geometry.plotRight - geometry.plotLeft;
  const parsedStep = Number(step);
  const stepPx = Number.isFinite(parsedStep) && parsedStep > 0 ? parsedStep : plotWidth / Math.max(1, list.length);
  const bw = Math.max(2.2, stepPx * 0.62);
  const yOf = (price: number | string): number => {
    const p = Number(price);
    const raw = geometry.candleBottom - ((p - minLow) / span) * (geometry.candleBottom - geometry.candleTop);
    return Math.max(geometry.candleTop, Math.min(geometry.candleBottom, raw));
  };
  return { minLow, maxHigh, minLowIdx, maxHighIdx, maxVol, span, step: stepPx, bw, yOf };
}

/** 简单移动平均（不足周期时用已有样本平均，与旧实现一致）。 */
export function computeMaSeries(list: readonly PerpCandle[] | null | undefined, period: number | string): number[] {
  const rows = Array.isArray(list) ? list : [];
  const len = Math.max(1, Math.floor(Number(period) || 1));
  const out: number[] = new Array(rows.length);
  let sum = 0;
  for (let i = 0; i < rows.length; i++) {
    sum += Number(rows[i] && rows[i].c) || 0;
    if (i >= len) sum -= Number(rows[i - len] && rows[i - len].c) || 0;
    const count = i < len ? i + 1 : len;
    out[i] = sum / count;
  }
  return out;
}

export function computeMaSeriesSet(list: readonly PerpCandle[] | null | undefined, periods: readonly number[] = [5, 10, 20]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const period of periods) out[`ma${period}`] = computeMaSeries(list, period);
  return out;
}

/** 单根 K 线的展示指标：涨跌额/涨跌幅/振幅/成交额。 */
export function computeCandleDetailMetrics(candle: PerpCandle | null | undefined): PerpCandleDetailMetrics {
  const c = candle || ({} as Partial<PerpCandle>);
  const open = Number(c.o);
  const high = Number(c.h);
  const low = Number(c.l);
  const close = Number(c.c);
  const volume = Number(c.v);
  const hasOC = Number.isFinite(open) && Number.isFinite(close);
  const diff = hasOC ? close - open : null;
  const pctChange = diff !== null && open > 0 ? (diff / open) * 100 : null;
  const amplitudePct = Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(open) && open > 0
    ? ((high - low) / open) * 100
    : null;
  const hasVolume = Number.isFinite(volume) && volume > 0;
  const turnover = hasVolume && Number.isFinite(close) && close > 0 ? volume * close : null;
  return {
    open: Number.isFinite(open) ? open : null,
    high: Number.isFinite(high) ? high : null,
    low: Number.isFinite(low) ? low : null,
    close: Number.isFinite(close) ? close : null,
    volume: hasVolume ? volume : null,
    diff,
    pctChange,
    amplitudePct,
    turnover,
    isUp: diff !== null ? diff >= 0 : null
  };
}

/** 时间轴是否带年份：日线以上周期、跨年或历史窗口。 */
export function shouldShowAxisYear({
  firstT = null,
  lastT = null,
  nowYear = new Date().getFullYear(),
  interval = '15m'
}: {
  firstT?: number | null;
  lastT?: number | null;
  nowYear?: number;
  interval?: string | null;
} = {}): boolean {
  const dateOnly = PERP_DATE_ONLY_INTERVALS.includes(String(interval));
  const yearOf = (ts: number | null): number => (Number.isFinite(Number(ts)) ? new Date(Number(ts)).getFullYear() : nowYear);
  const firstYr = yearOf(firstT);
  const lastYr = yearOf(lastT);
  return dateOnly || firstYr !== lastYr || firstYr !== nowYear || lastYr !== nowYear;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatPerpCandleTime(ts: number | string | null | undefined, interval: string | null = null): string {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 1e9) return '';
  const d = new Date(t);
  const datePart = `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  if (interval && PERP_DATE_ONLY_INTERVALS.includes(String(interval))) return datePart;
  return `${datePart} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatPerpAxisTime(ts: number | string | null | undefined, interval: string | null = null, showYear = false): string {
  const t = Number(ts);
  if (!Number.isFinite(t) || t <= 1e9) return '';
  const d = new Date(t);
  const ymd = `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  if (interval && PERP_DATE_ONLY_INTERVALS.includes(String(interval))) return ymd;
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return showYear ? `${ymd} ${hm}` : `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${hm}`;
}

/** 可见根数收敛到 [20,140]，不做取整（Canvas 需要小数做双指缩放过渡）。 */
export function clampPerpVisibleCount(value: number | string | null = NaN, limits: CandleWindowLimits = CANDLE_WINDOW_LIMITS): number {
  return Math.max(limits.minVisible, Math.min(limits.maxVisible, Number(value)));
}

/** 可见根数四舍五入后再收敛（手势落定 / 滚轮 / 状态写回）。 */
export function clampPerpVisibleCountRounded(value: number | string | null = NaN, limits: CandleWindowLimits = CANDLE_WINDOW_LIMITS): number {
  return Math.max(limits.minVisible, Math.min(limits.maxVisible, Math.round(Number(value))));
}

/** 偏移收敛：offset 落在 [0, 总根数-可见根数]；round=true 用于手势落定，false 用于拖拽中的小数偏移。 */
export function clampPerpOffset({
  total = 0,
  visibleCount = 48,
  offset = 0,
  round = false,
  limits = CANDLE_WINDOW_LIMITS
}: {
  total?: number | string | null;
  visibleCount?: number | string | null;
  offset?: number | string | null;
  round?: boolean;
  limits?: CandleWindowLimits;
} = {}): PerpOffsetClamped {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  const vis = clampPerpVisibleCountRounded(Number(visibleCount) || limits.defaultVisible, limits);
  const maxOff = Math.max(0, count - Math.min(count, vis));
  const raw = Number(offset);
  const bounded = Math.max(0, Math.min(maxOff, Number.isFinite(raw) ? raw : 0));
  const value = round ? Math.max(0, Math.min(maxOff, Math.round(bounded))) : bounded;
  return { offset: value, maxOff, visibleCount: vis, hitBound: !Number.isFinite(raw) || raw !== value };
}

/**
 * 均线缓存：仅在「总根数 / 首尾时间 / 末收」变化时重算三条 MA，避免每帧重复计算。
 * 传入同一数组且键不变时返回上一次的对象（调用方可直接读 ma5/ma10/ma20）。
 */
let _perpMaCache: PerpMaCache = { ref: null, key: '', ma5: [], ma10: [], ma20: [] };

export function computePerpMaCached(fullList: PerpCandle[] | null | undefined): PerpMaCache {
  const list = Array.isArray(fullList) ? fullList : [];
  const len = list.length;
  const last = len > 0 ? list[len - 1] : null;
  const key = `${len}|${len > 0 ? Number(list[0].t || 0) : 0}|${last ? Number(last.t || 0) : 0}|${last ? Number(last.c || 0) : 0}`;
  if (_perpMaCache.ref === list && _perpMaCache.key === key) return _perpMaCache;
  _perpMaCache = {
    ref: list,
    key,
    ma5: computeMaSeries(list, 5),
    ma10: computeMaSeries(list, 10),
    ma20: computeMaSeries(list, 20)
  };
  return _perpMaCache;
}
