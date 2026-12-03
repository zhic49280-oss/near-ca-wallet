// Domain 层 · Perps K 线 Canvas 场景（坐标/配色/文案在此计算；调用方只调用 2D 上下文落笔）
// 依赖规则：不依赖 UI / State / Chains / Infra；位图尺寸与可视根数由调用方传入。
//
// 类型口径：场景是渲染器逐字段读取的形状（bars/maLines/legend/pins 与 SVG 场景结构不同），
// baseKey 是重绘签名原料，位图尺寸与 DPR 均按旧实现取整，不做任何额外换算。
import {
  CANDLE_GEOMETRY,
  createCandleScale,
  computePerpMaCached,
  shouldShowAxisYear,
  formatPerpCandleTime,
  formatPerpAxisTime,
  clampPerpVisibleCount
} from './chart.ts';
import type { CandleGeometry, PerpCandle } from './chart.ts';
import { formatPerpPx } from './format.mjs';

/** 市场切片（只读最新标记价）。 */
export interface PerpCanvasMarket {
  markPx?: number | string | null;
}

/** 位图尺寸与 DPR。 */
export interface PerpCanvasBitmap {
  width: number;
  height: number;
  dpr: number;
}

/** 十字线时间气泡布局。 */
export interface PerpCanvasPillLayout {
  width: number;
  x: number;
  textX: number;
}

/** 成交量柱。 */
export interface PerpCanvasVolume {
  y: number;
  height: number;
}

/** 单根 K 线（实体 + 影线 + 可选成交量）。 */
export interface PerpCanvasBar {
  xCenter: number;
  xLeft: number;
  width: number;
  color: string;
  yHigh: number;
  yLow: number;
  bodyTop: number;
  bodyHeight: number;
  volume: PerpCanvasVolume | null;
}

/** 均线折线。 */
export interface PerpCanvasMaLine {
  color: string;
  points: Array<{ x: number; y: number }>;
}

/** 图例条目。 */
export interface PerpCanvasLegendItem {
  x: number;
  y: number;
  color: string;
  text: string;
}

/** 网格横线。 */
export interface PerpCanvasGridLine {
  x1: number;
  x2: number;
  y: number;
}

/** 时间轴刻度。 */
export interface PerpCanvasAxisTick {
  x: number;
  align: 'left' | 'right' | 'center';
  label: string;
}

/** 极值标注。 */
export interface PerpCanvasExtremePin {
  x: number;
  y: number;
  align: 'left' | 'right';
  text: string;
}

/** 横线（分区隔线 / 现价线）。 */
export interface PerpCanvasHLine {
  x1: number;
  x2: number;
  y: number;
}

/** 十字线气泡。 */
export interface PerpCanvasYPill {
  x: number;
  y: number;
  width: number;
  height: number;
  textY: number;
  textX: number;
}

/** 十字线。 */
export interface PerpCanvasCrosshair {
  x: number;
  y: number;
  yTop: number;
  yBottom: number;
  xLeft: number;
  xRight: number;
  timeText: string;
  priceText: string;
  yPill: PerpCanvasYPill;
}

/** 无 K 线的空场景（判别标签 empty=true）。 */
export interface PerpCanvasEmptyScene {
  empty: true;
}

/** 完整 Canvas 场景。 */
export interface PerpCanvasScene {
  empty: false;
  width: number;
  height: number;
  sx: number;
  sy: number;
  plotLeft: number;
  plotRight: number;
  candleTop: number;
  candleBottom: number;
  volTop: number;
  volBottom: number;
  baseKey: string;
  gridLines: PerpCanvasGridLine[];
  axisTicks: PerpCanvasAxisTick[];
  bars: PerpCanvasBar[];
  maLines: PerpCanvasMaLine[];
  legend: PerpCanvasLegendItem[];
  highPin: PerpCanvasExtremePin;
  lowPin: PerpCanvasExtremePin;
  zoneSeparator: PerpCanvasHLine;
  markLine: PerpCanvasHLine | null;
  crosshair: PerpCanvasCrosshair | null;
  visibleCount: number;
  selectedIndex: number | null;
}

/** 场景联合（空 / 非空）。 */
export type PerpCanvasSceneResult = PerpCanvasScene | PerpCanvasEmptyScene;

export const PERP_CANVAS_UP_COLOR = '#00ec97';
export const PERP_CANVAS_DOWN_COLOR = '#fb7185';
export const PERP_CANVAS_MA_COLORS: readonly string[] = Object.freeze(['#f59e0b', '#38bdf8', '#c084fc']);
/** 时间轴刻度位置（视窗内的比例）与对齐方式。 */
export const PERP_CANVAS_TICK_FRACS: readonly number[] = Object.freeze([0.16, 0.5, 0.96]);

const EMPTY_SCENE: PerpCanvasEmptyScene = Object.freeze({ empty: true });
const LEGEND_X: readonly number[] = Object.freeze([6, 118, 232]);

/**
 * 位图尺寸与 DPR 适配：CSS 尺寸缺失时按 360x216 兜底，DPR 上限 2，位图下限 240x120。
 */
export function computePerpCanvasBitmap({
  cssWidth = 0,
  cssHeight = 0,
  devicePixelRatio = 1,
  geometry = CANDLE_GEOMETRY
}: {
  cssWidth?: number | string | null;
  cssHeight?: number | string | null;
  devicePixelRatio?: number | string | null;
  geometry?: CandleGeometry;
} = {}): PerpCanvasBitmap {
  let w = Number(cssWidth) > 0 ? Number(cssWidth) : 0;
  let h = Number(cssHeight) > 0 ? Number(cssHeight) : 0;
  if (!w) w = geometry.width;
  if (!h) h = Math.round(w * (geometry.height / geometry.width));
  const dpr = Math.min(Number(devicePixelRatio) || 1, 2);
  return {
    width: Math.max(240, Math.round(w * dpr)),
    height: Math.max(120, Math.round(h * dpr)),
    dpr
  };
}

/** 十字线时间气泡：宽度 = max(58, 实测文本宽 + 10)，X 夹在绘图区内。 */
export function computePerpCanvasPillLayout({
  cx = 0,
  measuredWidth = 0,
  geometry = CANDLE_GEOMETRY
}: {
  cx?: number | string | null;
  measuredWidth?: number | string | null;
  geometry?: CandleGeometry;
} = {}): PerpCanvasPillLayout {
  const { plotLeft, plotRight } = geometry;
  const width = Math.max(58, Number(measuredWidth) + 10);
  const x = Math.max(plotLeft, Math.min(plotRight - width, Number(cx) - width / 2));
  return { width, x, textX: x + width / 2 };
}

/**
 * Canvas 场景：一次性算出「视窗切片 / 网格 / 轴标签 / K 线 / 均线 / 图例 / 极值标注 /
 * 分隔线 / 现价线 / 十字线」的全部坐标与颜色，调用方只负责 ctx 调用顺序。
 */
export function buildPerpCanvasScene({
  candles = [],
  market = null,
  selectedIdx = null,
  visibleCount = NaN,
  offsetFromEnd = 0,
  interval = '15m',
  nowYear = new Date().getFullYear(),
  bitmapWidth = 0,
  bitmapHeight = 0,
  geometry = CANDLE_GEOMETRY
}: {
  candles?: PerpCandle[] | null;
  market?: PerpCanvasMarket | null;
  selectedIdx?: number | null;
  visibleCount?: number | string | null;
  offsetFromEnd?: number | string | null;
  interval?: string | null;
  nowYear?: number;
  bitmapWidth?: number;
  bitmapHeight?: number;
  geometry?: CandleGeometry;
} = {}): PerpCanvasSceneResult {
  const fullList = Array.isArray(candles) ? candles : [];
  const visCount = clampPerpVisibleCount(visibleCount);
  const maxOff = Math.max(0, fullList.length - Math.min(fullList.length, visCount));
  const floatOffset = Math.max(0, Math.min(maxOff, Number(offsetFromEnd) || 0));
  if (fullList.length < 2) return EMPTY_SCENE;

  const { width: W, height: H, plotLeft, plotRight, candleTop, candleBottom, volTop, volBottom } = geometry;
  const plotW = plotRight - plotLeft;
  const sx = bitmapWidth / W;
  const sy = bitmapHeight / H;

  const isShort = fullList.length <= visCount;
  const endFloat = isShort ? fullList.length : (fullList.length - floatOffset);
  const startFloat = isShort ? 0 : (endFloat - visCount);
  const step = isShort ? (plotW / fullList.length) : (plotW / visCount);
  const bw = Math.max(2.2, step * 0.62);

  const visStart = Math.max(0, Math.floor(startFloat));
  const visEnd = Math.min(fullList.length, Math.ceil(endFloat));
  const drawStart = Math.max(0, visStart - 1);
  const drawEnd = Math.min(fullList.length, visEnd + 1);

  const intVisCount = Math.round(visCount);
  const intEnd = Math.max(0, fullList.length - Math.round(floatOffset));
  const intStart = Math.max(0, intEnd - intVisCount);
  const intList = fullList.slice(intStart, intEnd);

  const scale = createCandleScale({ candles: fullList.slice(visStart, visEnd), step, indexOffset: visStart });
  const { minLow, maxHigh, minLowIdx, maxHighIdx, maxVol, yOf } = scale;
  const xOf = (idx: number): number => plotLeft + (idx - startFloat) * step + step / 2;

  const lastC = fullList[fullList.length - 1];
  const livePx = (market && Number(market.markPx)) || (lastC ? lastC.c : 0);
  const visFirst = fullList[visStart];
  const visLast = fullList[Math.max(visStart, visEnd - 1)];
  const showAxisYear = shouldShowAxisYear({
    firstT: visFirst && visFirst.t,
    lastT: visLast && visLast.t,
    nowYear,
    interval
  });

  const baseKey = [
    fullList.length,
    fullList[0] && fullList[0].t,
    lastC && lastC.t,
    lastC && lastC.o,
    lastC && lastC.h,
    lastC && lastC.l,
    lastC && lastC.c,
    lastC && lastC.v,
    startFloat.toFixed(3),
    visCount.toFixed(3),
    interval,
    showAxisYear ? 1 : 0,
    Number.isFinite(livePx) ? livePx : '',
    bitmapWidth,
    bitmapHeight
  ].join('|');

  const gridLines: PerpCanvasGridLine[] = [0, 1 / 3, 2 / 3, 1].map((frac) => ({
    x1: plotLeft,
    x2: plotRight,
    y: candleTop + frac * (candleBottom - candleTop)
  }));

  const axisTicks: PerpCanvasAxisTick[] = [];
  const seenIdx = new Set<number>();
  for (let k = 0; k < PERP_CANVAS_TICK_FRACS.length; k++) {
    const idx = Math.max(visStart, Math.min(visEnd - 1, Math.floor(visStart + (visEnd - visStart) * PERP_CANVAS_TICK_FRACS[k])));
    if (seenIdx.has(idx) || !fullList[idx]) continue;
    seenIdx.add(idx);
    axisTicks.push({
      x: Math.max(plotLeft + 4, Math.min(plotRight - 4, xOf(idx))),
      align: k === 0 ? 'left' : (k === 2 ? 'right' : 'center'),
      label: formatPerpAxisTime(fullList[idx].t, interval, showAxisYear)
    });
  }

  const bars: PerpCanvasBar[] = [];
  for (let i = drawStart; i < drawEnd; i++) {
    const c = fullList[i];
    if (!c) continue;
    const yH = yOf(c.h);
    const yL = yOf(c.l);
    const yO = yOf(c.o);
    const yC = yOf(c.c);
    const xCenter = xOf(i);
    let volume: PerpCanvasVolume | null = null;
    if (maxVol > 0 && Number.isFinite(c.v) && c.v > 0) {
      const vh = Math.max(1.5, (c.v / maxVol) * (volBottom - volTop));
      volume = { y: volBottom - vh, height: vh };
    }
    bars.push({
      xCenter,
      xLeft: xCenter - bw / 2,
      width: bw,
      color: c.c >= c.o ? PERP_CANVAS_UP_COLOR : PERP_CANVAS_DOWN_COLOR,
      yHigh: yH,
      yLow: yL,
      bodyTop: Math.min(yO, yC),
      bodyHeight: Math.max(1.5, Math.abs(yO - yC)),
      volume
    });
  }

  const ma = computePerpMaCached(fullList);
  const maSeries = [ma.ma5, ma.ma10, ma.ma20];
  const maLines: PerpCanvasMaLine[] = PERP_CANVAS_MA_COLORS.map((color, k) => {
    const vals = maSeries[k];
    const points: Array<{ x: number; y: number }> = [];
    if (drawEnd - drawStart >= 2) {
      for (let i = drawStart; i < drawEnd; i++) points.push({ x: xOf(i), y: yOf(vals[i]) });
    }
    return { color, points };
  });

  const refIdx = Math.max(0, Math.min(fullList.length - 1, visEnd - 1));
  const legend: PerpCanvasLegendItem[] = [
    { x: LEGEND_X[0], y: 11, color: PERP_CANVAS_MA_COLORS[0], text: `MA5:${formatPerpPx(ma.ma5[refIdx])}` },
    { x: LEGEND_X[1], y: 11, color: PERP_CANVAS_MA_COLORS[1], text: `MA10:${formatPerpPx(ma.ma10[refIdx])}` },
    { x: LEGEND_X[2], y: 11, color: PERP_CANVAS_MA_COLORS[2], text: `MA20:${formatPerpPx(ma.ma20[refIdx])}` }
  ];

  const hiX = Math.max(plotLeft + 4, Math.min(plotRight - 4, xOf(maxHighIdx)));
  const hiY = Math.max(candleTop + 8, yOf(maxHigh) + 2);
  const hiRight = (hiX - plotLeft) > plotW * 0.55;
  const highPin: PerpCanvasExtremePin = {
    x: hiRight ? hiX - 4 : hiX + 4,
    y: hiY,
    align: hiRight ? 'right' : 'left',
    text: hiRight ? `${formatPerpPx(maxHigh)} →` : `← ${formatPerpPx(maxHigh)}`
  };

  const loX = Math.max(plotLeft + 4, Math.min(plotRight - 4, xOf(minLowIdx)));
  const loY = Math.min(candleBottom - 2, yOf(minLow) + 3);
  const loRight = (loX - plotLeft) > plotW * 0.55;
  const lowPin: PerpCanvasExtremePin = {
    x: loRight ? loX - 4 : loX + 4,
    y: loY,
    align: loRight ? 'right' : 'left',
    text: loRight ? `${formatPerpPx(minLow)} →` : `← ${formatPerpPx(minLow)}`
  };

  const zoneSeparator: PerpCanvasHLine = { x1: plotLeft, x2: plotRight, y: volTop - 4 };
  const markLine: PerpCanvasHLine | null = Number.isFinite(livePx) && livePx > 0 ? { x1: plotLeft, x2: plotRight, y: yOf(livePx) } : null;

  const hasSelection = typeof selectedIdx === 'number' && Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < intList.length;
  let crosshair: PerpCanvasCrosshair | null = null;
  if (hasSelection) {
    const selIdx = selectedIdx as number;
    const selCandle = intList[selIdx];
    const slot = plotW / intList.length;
    const x = plotLeft + selIdx * slot + slot / 2;
    const y = yOf(selCandle.c);
    const timeText = formatPerpCandleTime(selCandle.t, interval) || `#${selIdx + 1}`;
    const yPillY = Math.max(candleTop, Math.min(candleBottom - 14, y - 7));
    crosshair = {
      x,
      y,
      yTop: candleTop,
      yBottom: volBottom,
      xLeft: plotLeft,
      xRight: plotRight,
      timeText,
      priceText: formatPerpPx(selCandle.c),
      yPill: { x: 292, y: yPillY, width: 62, height: 14, textY: yPillY + 10, textX: 323 }
    };
  }

  return {
    empty: false,
    width: W,
    height: H,
    sx,
    sy,
    plotLeft,
    plotRight,
    candleTop,
    candleBottom,
    volTop,
    volBottom,
    baseKey,
    gridLines,
    axisTicks,
    bars,
    maLines,
    legend,
    highPin,
    lowPin,
    zoneSeparator,
    markLine,
    crosshair,
    visibleCount: intList.length,
    selectedIndex: hasSelection ? selectedIdx as number : null
  };
}

/** 重绘签名：任一影响像素的输入变化都会换签名（调用方只在签名变化时重绘）。 */
export function buildPerpChartSignature({
  candles = [],
  market = null,
  selectedIdx = null,
  selectedCoin = '',
  interval = '15m',
  offsetFromEnd = 0,
  visibleCount = 48,
  lang = 'zh',
  mode = 'svg'
}: {
  candles?: PerpCandle[] | null;
  market?: PerpCanvasMarket | null;
  selectedIdx?: number | null;
  selectedCoin?: string | null;
  interval?: string | null;
  offsetFromEnd?: number | string | null;
  visibleCount?: number | string | null;
  lang?: string | null;
  mode?: string;
} = {}): string {
  const list = Array.isArray(candles) ? candles : [];
  const lastC = list.length ? list[list.length - 1] : null;
  return [
    selectedCoin || '', interval || '15m', list.length,
    lastC ? lastC.t : 0, lastC ? lastC.o : 0, lastC ? lastC.h : 0, lastC ? lastC.l : 0, lastC ? lastC.c : 0, lastC ? lastC.v : 0,
    (market && market.markPx) || '', offsetFromEnd || 0, visibleCount || 48,
    selectedIdx ?? '', lang || 'zh', mode
  ].join('|');
}
