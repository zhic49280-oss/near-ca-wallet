// Domain 层 · Perps K 线 SVG 场景（几何/配色/文案全在此计算，旧分片只做字符串序列化）
// 依赖规则：不依赖 UI / State / Chains / Infra；可视根数、周期与市场数据全部由调用方传入。
import {
  CANDLE_GEOMETRY,
  resolvePerpChartWindow,
  resolveCandleBuffer,
  createCandleScale,
  computePerpMaCached,
  shouldShowAxisYear,
  formatPerpCandleTime,
  formatPerpAxisTime
} from './chart.mjs';
import { formatPerpPx } from './format.mjs';

export const PERP_UP_COLOR = '#00ec97';
export const PERP_DOWN_COLOR = '#fb7185';
export const PERP_MA_COLORS = Object.freeze({ ma5: '#f59e0b', ma10: '#38bdf8', ma20: '#c084fc' });
export const PERP_CHART_EMPTY_HTML = '<div style="text-align:center; padding: 64px 0; font-size: 11.5px; color: var(--text-muted);">--</div>';

const EMPTY_SCENE = Object.freeze({ empty: true });

/** 图例三段固定横坐标（viewBox 360 宽度下的排版位置）。 */
const LEGEND_X = [6, 118, 232];

/** 十字线 X 轴时间气泡宽度：短文案 58，含年份的长文案 86。 */
export function resolvePerpTimePillWidth(text) {
  return String(text || '').length > 11 ? 86 : 58;
}

/**
 * SVG 场景：把所有「画在哪、画多长、什么颜色、写什么字」算成数据，
 * 由旧分片按固定模板序列化成字符串，保证像素与旧实现逐字节一致。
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
} = {}) {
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
  const xOf = (idx) => plotLeft + idx * step + step / 2;

  const bufW = overscan > 0 ? W + (bufList.length - list.length) * step : W;
  const bufPlotRight = plotLeft + bufList.length * step;

  const ma = computePerpMaCached(fullList);
  const ma5Vis = ma.ma5.slice(bufStart, bufEnd);
  const ma10Vis = ma.ma10.slice(bufStart, bufEnd);
  const ma20Vis = ma.ma20.slice(bufStart, bufEnd);

  const legend = overscan > 0 ? [] : [
    { x: LEGEND_X[0], y: 11, color: PERP_MA_COLORS.ma5, text: `MA5:${formatPerpPx(ma5Vis[ma5Vis.length - 1])}` },
    { x: LEGEND_X[1], y: 11, color: PERP_MA_COLORS.ma10, text: `MA10:${formatPerpPx(ma10Vis[ma10Vis.length - 1])}` },
    { x: LEGEND_X[2], y: 11, color: PERP_MA_COLORS.ma20, text: `MA20:${formatPerpPx(ma20Vis[ma20Vis.length - 1])}` }
  ];

  const grid = [0, 1 / 3, 2 / 3, 1].map((frac) => ({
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

  const axisTicks = [];
  if (overscan > 0) {
    const tickStep = Math.max(8, Math.round(list.length / 3));
    for (let idx = tickStep; idx < bufList.length; idx += tickStep) {
      axisTicks.push({ x: xOf(idx), align: 'middle', label: formatPerpAxisTime(bufList[idx].t, interval, showAxisYear) });
    }
  } else {
    const indices = [Math.floor(list.length * 0.16), Math.floor(list.length * 0.5), Math.max(0, list.length - 1)];
    const seen = new Set();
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

  const bars = bufList.map((c, idx) => {
    const xCenter = xOf(idx);
    const isUp = c.c >= c.o;
    const yH = yOf(c.h);
    const yL = yOf(c.l);
    const yO = yOf(c.o);
    const yC = yOf(c.c);
    const color = isUp ? PERP_UP_COLOR : PERP_DOWN_COLOR;
    let volume = null;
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

  const maLines = [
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
  const zoneSeparator = { x1: plotLeft, x2: bufPlotRight, y: volTop - 4 };
  const markLine = Number.isFinite(livePx) && livePx > 0
    ? { x1: plotLeft, x2: bufPlotRight, y: yOf(livePx) }
    : null;

  const hasSelection = overscan === 0 && Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < list.length;
  const chIdx = hasSelection ? selectedIdx : 0;
  const selCandle = list[chIdx];
  const chX = xOf(chIdx);
  const chY = yOf(selCandle.c);
  const chTimeText = formatPerpCandleTime(selCandle.t, interval) || `#${chIdx + 1}`;
  const xPillW = resolvePerpTimePillWidth(chTimeText);
  const xPillX = Math.max(plotLeft, Math.min(plotRight - xPillW, chX - xPillW / 2));
  const yPillY = Math.max(candleTop, Math.min(candleBottom - 14, chY - 7));
  const crosshair = {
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

  const hitTargets = (interactivePan || overscan > 0)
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

function buildExtremePin({ x, y, price, rightOfCenter, yLimit }) {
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
} = {}) {
  const { fullList, list } = resolvePerpChartWindow({ candles, visibleCount, offsetFromEnd });
  const valid = Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < list.length;
  if (fullList.length < 2 || list.length < 2 || !valid) return { visible: false };

  const { plotLeft, plotRight, candleTop, candleBottom, volBottom } = geometry;
  const step = (plotRight - plotLeft) / list.length;
  const scale = createCandleScale({ candles: list, step });
  const selCandle = list[selectedIdx];
  const x = plotLeft + selectedIdx * step + step / 2;
  const y = scale.yOf(selCandle.c);
  const timeText = formatPerpCandleTime(selCandle.t, interval) || `#${selectedIdx + 1}`;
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
