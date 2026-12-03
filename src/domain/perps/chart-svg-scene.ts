// Domain 层 · Perps K 线 SVG 场景（几何/配色/文案全在此计算，旧分片只做字符串序列化）
// 依赖规则：不依赖 UI / State / Chains / Infra；可视根数、周期与市场数据全部由调用方传入。
//
// 类型口径：场景对象就是序列化层逐个读取的形状；EMPTY_SCENE 用 `empty: true` 做判别标签，
// 调用方 `if (scene.empty)` 即可收窄到「无 K 线」分支。坐标/配色数值不做任何换算。
import {
  CANDLE_GEOMETRY,
  resolvePerpChartWindow,
  resolveCandleBuffer,
  createCandleScale,
  computePerpMaCached,
  shouldShowAxisYear,
  formatPerpCandleTime,
  formatPerpAxisTime
} from './chart.ts';
import type { CandleGeometry, PerpCandle } from './chart.ts';
import { formatPerpPx } from './format.mjs';

/** 市场切片（只读最新标记价）。 */
export interface PerpChartMarket {
  markPx?: number | string | null;
}

/** 渲染选项（平移交互 / 两侧缓冲根数）。 */
export interface PerpSvgRenderOpts {
  interactive?: boolean;
  overscan?: number | string | null;
}

/** 图例：均线值与固定横坐标。 */
export interface PerpSvgLegendItem {
  x: number;
  y: number;
  color: string;
  text: string;
}

/** 价格网格横线。 */
export interface PerpSvgGridLine {
  x1: number;
  x2: number;
  y: number;
}

/** 时间轴竖直网格 + 标签。 */
export interface PerpSvgAxisTick {
  x: number;
  align: 'start' | 'end' | 'middle';
  label: string;
}

/** 成交量柱（相对量区底部的高度）。 */
export interface PerpSvgVolume {
  y: number;
  height: number;
}

/** 单根 K 线（实体 + 影线 + 可选成交量）。 */
export interface PerpSvgBar {
  xCenter: number;
  xLeft: number;
  width: number;
  color: string;
  yHigh: number;
  yLow: number;
  bodyTop: number;
  bodyHeight: number;
  volume: PerpSvgVolume | null;
}

/** 均线折线。 */
export interface PerpSvgMaLine {
  color: string;
  points: Array<{ x: number; y: number }>;
}

/** 极值标注（区间高/低）。 */
export interface PerpSvgExtremePin {
  x: number;
  y: number;
  align: 'start' | 'end';
  text: string;
  anchorX: number;
  anchorY: number;
}

/** 横线（分区隔线 / 现价线）。 */
export interface PerpSvgHLine {
  x1: number;
  x2: number;
  y: number;
}

/** 十字线气泡。 */
export interface PerpSvgPill {
  x: number;
  y: number;
  width: number;
  height: number;
  textX: number;
  textY: number;
}

/** 十字线整组。 */
export interface PerpSvgCrosshair {
  visible: boolean;
  x: number;
  y: number;
  yTop: number;
  yBottom: number;
  xLeft: number;
  xRight: number;
  timeText: string;
  priceText: string;
  xPill: PerpSvgPill;
  yPill: PerpSvgPill;
}

/** 单根 K 线的透明命中区。 */
export interface PerpSvgHitTarget {
  x: number;
  width: number;
  height: number;
  idx: number;
}

/** 无 K 线场景（判别标签 empty=true）。 */
export interface PerpSvgEmptyScene {
  empty: true;
}

/** 完整 SVG 场景。 */
export interface PerpSvgScene {
  empty: false;
  width: number;
  height: number;
  viewBoxWidth: number;
  overscanStyle: { widthPct: number; marginLeftPct: number } | null;
  legend: PerpSvgLegendItem[];
  grid: PerpSvgGridLine[];
  axisTicks: PerpSvgAxisTick[];
  bars: PerpSvgBar[];
  maLines: PerpSvgMaLine[];
  highPin: PerpSvgExtremePin;
  lowPin: PerpSvgExtremePin;
  zoneSeparator: PerpSvgHLine;
  markLine: PerpSvgHLine | null;
  crosshair: PerpSvgCrosshair;
  hitTargets: PerpSvgHitTarget[];
  candleTop: number;
  candleBottom: number;
  volTop: number;
  volBottom: number;
  plotLeft: number;
  plotRight: number;
}

/** 场景联合（空 / 非空）。 */
export type PerpSvgSceneResult = PerpSvgScene | PerpSvgEmptyScene;

/** 十字线增量更新布局。 */
export interface PerpCrosshairLayout {
  visible: true;
  x: number;
  y: number;
  vLine: { x1: number; x2: number; y1: number; y2: number };
  hLine: { x1: number; x2: number; y1: number; y2: number };
  dot: { cx: number; cy: number };
  timeText: string;
  xPillBg: { x: number; y: number; width: number };
  xPillText: { x: number; y: number };
  yPillBg: { y: number };
  yPillText: { y: number };
  priceText: string;
}

/** 十字线隐藏布局（越界/命中失败时整组隐藏）。 */
export interface PerpCrosshairHiddenLayout {
  visible: false;
}

export const PERP_UP_COLOR = '#00ec97';
export const PERP_DOWN_COLOR = '#fb7185';
export const PERP_MA_COLORS: Readonly<{ ma5: string; ma10: string; ma20: string }> = Object.freeze({ ma5: '#f59e0b', ma10: '#38bdf8', ma20: '#c084fc' });
export const PERP_CHART_EMPTY_HTML = '<div style="text-align:center; padding: 64px 0; font-size: 11.5px; color: var(--text-muted);">--</div>';

const EMPTY_SCENE: PerpSvgEmptyScene = Object.freeze({ empty: true });

/** 图例三段固定横坐标（viewBox 360 宽度下的排版位置）。 */
const LEGEND_X = [6, 118, 232];

/** 十字线 X 轴时间气泡宽度：短文案 58，含年份的长文案 86。 */
export function resolvePerpTimePillWidth(text: unknown): number {
  return String(text || '').length > 11 ? 86 : 58;
}

/**
 * SVG 场景：把所有「画在哪、画多长、什么颜色、写什么字」算成数据，
 * 由序列化层按固定模板拼成字符串，保证像素与旧实现逐字节一致。
 */
export function buildPerpSvgScene({
  candles = [],
  market = null,
  selectedIdx = null,
  renderOpts = null,
  visibleCount = NaN,
  offsetFromEnd = 0,
  interval = '15m',
  nowYear = new Date().getFullYear(),
  geometry = CANDLE_GEOMETRY
}: {
  candles?: PerpCandle[] | null;
  market?: PerpChartMarket | null;
  selectedIdx?: number | null;
  renderOpts?: PerpSvgRenderOpts | null;
  visibleCount?: number | string | null;
  offsetFromEnd?: number | string | null;
  interval?: string | null;
  nowYear?: number;
  geometry?: CandleGeometry;
} = {}): PerpSvgSceneResult {
  const win = resolvePerpChartWindow({ candles, visibleCount, offsetFromEnd });
  const { fullList, start, end, list } = win;
  if (fullList.length < 2 || list.length < 2) return EMPTY_SCENE;

  const interactivePan = Boolean(renderOpts && renderOpts.interactive);
  const reqOverscan = (renderOpts && Number(renderOpts.overscan) > 0)
    ? Math.min(32, Math.round(Number(renderOpts.overscan)))
    : 0;
  const buffer = resolveCandleBuffer({ fullList, start, end, overscan: reqOverscan });
  const { bufList, leftPad, bufStart, bufEnd, overscan } = buffer;

  const { width: W, height: H, plotLeft, plotRight, candleTop, candleBottom, volTop, volBottom } = geometry;
  const plotW = plotRight - plotLeft;

  const scale = createCandleScale({ candles: bufList, step: plotW / list.length });
  const { minLow, maxHigh, minLowIdx, maxHighIdx, maxVol, step, bw, yOf } = scale;
  const xOf = (idx: number): number => plotLeft + idx * step + step / 2;

  const bufW = overscan > 0 ? W + (bufList.length - list.length) * step : W;
  const bufPlotRight = plotLeft + bufList.length * step;

  const ma = computePerpMaCached(fullList);
  const ma5Vis = ma.ma5.slice(bufStart, bufEnd);
  const ma10Vis = ma.ma10.slice(bufStart, bufEnd);
  const ma20Vis = ma.ma20.slice(bufStart, bufEnd);

  const legend: PerpSvgLegendItem[] = overscan > 0 ? [] : [
    { x: LEGEND_X[0], y: 11, color: PERP_MA_COLORS.ma5, text: `MA5:${formatPerpPx(ma5Vis[ma5Vis.length - 1])}` },
    { x: LEGEND_X[1], y: 11, color: PERP_MA_COLORS.ma10, text: `MA10:${formatPerpPx(ma10Vis[ma10Vis.length - 1])}` },
    { x: LEGEND_X[2], y: 11, color: PERP_MA_COLORS.ma20, text: `MA20:${formatPerpPx(ma20Vis[ma20Vis.length - 1])}` }
  ];

  const grid: PerpSvgGridLine[] = [0, 1 / 3, 2 / 3, 1].map((frac) => ({
    x1: plotLeft,
    x2: bufPlotRight,
    y: candleTop + frac * (candleBottom - candleTop)
  }));

  const visFirst = bufList[0];
  const visLast = bufList[bufList.length - 1];
  const showAxisYear = shouldShowAxisYear({
    firstT: visFirst && visFirst.t,
    lastT: visLast && visLast.t,
    nowYear,
    interval
  });

  const axisTicks: PerpSvgAxisTick[] = [];
  if (overscan > 0) {
    const tickStep = Math.max(8, Math.round(list.length / 3));
    for (let idx = tickStep; idx < bufList.length; idx += tickStep) {
      axisTicks.push({ x: xOf(idx), align: 'middle', label: formatPerpAxisTime(bufList[idx].t, interval, showAxisYear) });
    }
  } else {
    const indices = [Math.floor(list.length * 0.16), Math.floor(list.length * 0.5), Math.max(0, list.length - 1)];
    const seen = new Set<number>();
    for (const idx of indices) {
      if (seen.has(idx) || !list[idx]) continue;
      seen.add(idx);
      axisTicks.push({
        x: xOf(idx),
        align: idx >= list.length - 2 ? 'end' : (idx <= 2 ? 'start' : 'middle'),
        label: formatPerpAxisTime(list[idx].t, interval, showAxisYear)
      });
    }
  }

  const bars: PerpSvgBar[] = bufList.map((c, idx) => {
    const xCenter = xOf(idx);
    const isUp = c.c >= c.o;
    const yH = yOf(c.h);
    const yL = yOf(c.l);
    const yO = yOf(c.o);
    const yC = yOf(c.c);
    const color = isUp ? PERP_UP_COLOR : PERP_DOWN_COLOR;
    let volume: PerpSvgVolume | null = null;
    if (maxVol > 0 && Number.isFinite(c.v) && c.v > 0) {
      const vh = Math.max(1.5, (c.v / maxVol) * (volBottom - volTop));
      volume = { y: volBottom - vh, height: vh };
    }
    return {
      xCenter,
      xLeft: xCenter - bw / 2,
      width: bw,
      color,
      yHigh: yH,
      yLow: yL,
      bodyTop: Math.min(yO, yC),
      bodyHeight: Math.max(1.5, Math.abs(yO - yC)),
      volume
    };
  });

  const maLines: PerpSvgMaLine[] = [
    { color: PERP_MA_COLORS.ma5, points: ma5Vis.map((v, idx) => ({ x: xOf(idx), y: yOf(v) })) },
    { color: PERP_MA_COLORS.ma10, points: ma10Vis.map((v, idx) => ({ x: xOf(idx), y: yOf(v) })) },
    { color: PERP_MA_COLORS.ma20, points: ma20Vis.map((v, idx) => ({ x: xOf(idx), y: yOf(v) })) }
  ];

  const highPin = buildExtremePin({
    x: xOf(maxHighIdx),
    y: yOf(maxHigh),
    price: maxHigh,
    rightOfCenter: maxHighIdx > bufList.length * 0.55,
    yLimit: Math.max(candleTop + 8, yOf(maxHigh) + 2)
  });
  const lowPin = buildExtremePin({
    x: xOf(minLowIdx),
    y: yOf(minLow),
    price: minLow,
    rightOfCenter: minLowIdx > bufList.length * 0.55,
    yLimit: Math.min(candleBottom - 2, yOf(minLow) + 3)
  });

  const lastBar = bufList[bufList.length - 1];
  const livePx = (market && Number(market.markPx)) || lastBar.c;
  const zoneSeparator: PerpSvgHLine = { x1: plotLeft, x2: bufPlotRight, y: volTop - 4 };
  const markLine: PerpSvgHLine | null = Number.isFinite(livePx) && livePx > 0
    ? { x1: plotLeft, x2: bufPlotRight, y: yOf(livePx) }
    : null;

  const hasSelection = overscan === 0
    && typeof selectedIdx === 'number'
    && Number.isInteger(selectedIdx)
    && selectedIdx >= 0
    && selectedIdx < list.length;
  const chIdx = hasSelection ? selectedIdx as number : 0;
  const selCandle = list[chIdx];
  const chX = xOf(chIdx);
  const chY = yOf(selCandle.c);
  const chTimeText = formatPerpCandleTime(selCandle.t, interval) || `#${chIdx + 1}`;
  const xPillW = resolvePerpTimePillWidth(chTimeText);
  const xPillX = Math.max(plotLeft, Math.min(plotRight - xPillW, chX - xPillW / 2));
  const yPillY = Math.max(candleTop, Math.min(candleBottom - 14, chY - 7));
  const crosshair: PerpSvgCrosshair = {
    visible: hasSelection,
    x: chX,
    y: chY,
    yTop: candleTop,
    yBottom: volBottom,
    xLeft: plotLeft,
    xRight: plotRight,
    timeText: chTimeText,
    priceText: formatPerpPx(selCandle.c),
    xPill: { x: xPillX, y: volBottom + 2, width: xPillW, height: 14, textX: xPillX + xPillW / 2, textY: volBottom + 12 },
    yPill: { x: 292, y: yPillY, width: 62, height: 14, textX: 323, textY: yPillY + 10 }
  };

  const hitTargets: PerpSvgHitTarget[] = (interactivePan || overscan > 0)
    ? []
    : list.map((_, idx) => ({ x: plotLeft + idx * step, width: step, height: H, idx }));

  return {
    empty: false,
    width: W,
    height: H,
    viewBoxWidth: overscan > 0 ? bufW : W,
    overscanStyle: overscan > 0
      ? { widthPct: (bufW / W) * 100, marginLeftPct: ((leftPad * step / W) * 100) }
      : null,
    legend,
    grid,
    axisTicks,
    bars,
    maLines,
    highPin,
    lowPin,
    zoneSeparator,
    markLine,
    crosshair,
    hitTargets,
    candleTop,
    candleBottom,
    volTop,
    volBottom,
    plotLeft,
    plotRight
  };
}

function buildExtremePin({ x, y, price, rightOfCenter, yLimit }: {
  x: number;
  y: number;
  price: number;
  rightOfCenter: boolean;
  yLimit: number;
}): PerpSvgExtremePin {
  return {
    x: rightOfCenter ? x - 4 : x + 4,
    y: yLimit,
    align: rightOfCenter ? 'end' : 'start',
    text: rightOfCenter ? `${formatPerpPx(price)} →` : `← ${formatPerpPx(price)}`,
    anchorX: x,
    anchorY: y
  };
}

/**
 * SVG 十字线增量更新布局：命中/越界时返回 visible=false（旧分片隐藏整组，不重绘画布）。
 */
export function buildPerpCrosshairLayout({
  candles = [],
  visibleCount = NaN,
  offsetFromEnd = 0,
  selectedIdx = null,
  interval = '15m',
  geometry = CANDLE_GEOMETRY
}: {
  candles?: PerpCandle[] | null;
  visibleCount?: number | string | null;
  offsetFromEnd?: number | string | null;
  selectedIdx?: number | null;
  interval?: string | null;
  geometry?: CandleGeometry;
} = {}): PerpCrosshairLayout | PerpCrosshairHiddenLayout {
  const { fullList, list } = resolvePerpChartWindow({ candles, visibleCount, offsetFromEnd });
  const valid = typeof selectedIdx === 'number' && Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < list.length;
  if (fullList.length < 2 || list.length < 2 || !valid) return { visible: false };

  const selIdx = selectedIdx as number;
  const { plotLeft, plotRight, candleTop, candleBottom, volBottom } = geometry;
  const step = (plotRight - plotLeft) / list.length;
  const scale = createCandleScale({ candles: list, step });
  const selCandle = list[selIdx];
  const x = plotLeft + selIdx * step + step / 2;
  const y = scale.yOf(selCandle.c);
  const timeText = formatPerpCandleTime(selCandle.t, interval) || `#${selIdx + 1}`;
  const xPillW = resolvePerpTimePillWidth(timeText);
  const xPillX = Math.max(plotLeft, Math.min(plotRight - xPillW, x - xPillW / 2));
  const yPillY = Math.max(candleTop, Math.min(candleBottom - 14, y - 7));
  return {
    visible: true,
    x,
    y,
    vLine: { x1: x, x2: x, y1: candleTop, y2: volBottom },
    hLine: { x1: plotLeft, x2: plotRight, y1: y, y2: y },
    dot: { cx: x, cy: y },
    timeText,
    xPillBg: { x: xPillX, y: volBottom + 2, width: xPillW },
    xPillText: { x: xPillX + xPillW / 2, y: volBottom + 12 },
    yPillBg: { y: yPillY },
    yPillText: { y: yPillY + 10 },
    priceText: formatPerpPx(selCandle.c)
  };
}
