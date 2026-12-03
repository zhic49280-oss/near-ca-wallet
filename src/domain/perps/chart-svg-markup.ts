// Domain 层 · Perps K 线 SVG 序列化（属性模板 / 坐标格式化 / 样式表 / 文案拼装）
// 依赖规则：不依赖 UI / State / Chains / Infra；只吃 buildPerpSvgScene 的纯数据，
// 输出可直接插入的字符串数组与属性对象，调用方只负责 join / setAttribute。
//
// 类型口径：样式表数值与坐标格式化（1 位小数）逐字保留旧实现，输出字符串逐字节一致。
import { CANDLE_GEOMETRY, computeCandleDetailMetrics, formatPerpCandleTime } from './chart.ts';
import type { CandleGeometry, PerpCandle } from './chart.ts';
import type {
  PerpCrosshairHiddenLayout,
  PerpCrosshairLayout,
  PerpSvgAxisTick,
  PerpSvgBar,
  PerpSvgExtremePin,
  PerpSvgGridLine,
  PerpSvgHitTarget,
  PerpSvgLegendItem,
  PerpSvgMaLine,
  PerpSvgScene
} from './chart-svg-scene.ts';

/** 十字线属性片段（data-ch 键 + 待写入属性 + 可选文本）。 */
export interface PerpCrosshairOverlayPart {
  key: string;
  attrs: Record<string, unknown>;
  text?: string;
}

/** 十字线增量更新属性对象。 */
export interface PerpCrosshairOverlayAttrs {
  visible: boolean;
  display?: string;
  parts: PerpCrosshairOverlayPart[];
}

/** SVG 根节点属性。 */
export interface PerpSvgRootAttrs {
  viewBox: string;
  preserveAspectRatio: string;
  className: string;
  style: string;
}

/** SVG 片段（openTag + parts + closeTag）。 */
export interface PerpSvgFragments {
  attrs: PerpSvgRootAttrs;
  openTag: string;
  closeTag: string;
  parts: string[];
}

/** 坐标统一保留 1 位小数（与旧版 SVG 字符串逐字节一致）。 */
export const PERP_SVG_COORD_DECIMALS = 1;

export function formatPerpSvgCoord(value: number | string): string {
  return Number(value).toFixed(PERP_SVG_COORD_DECIMALS);
}

/** SVG 文本节点转义（与旧层 escapeHtml 同序同规则，保证输出逐字节一致）。 */
export function escapePerpSvgText(str: unknown): string {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 均线 / 极值 / 十字线 / 网格 / 命中区的固定样式表（模板与样式分离，不再写字面量）。 */
export const PERP_SVG_STYLES = Object.freeze({
  legend: Object.freeze({ fontSize: '8.2', fontWeight: '600', fontFamily: 'ui-monospace, monospace' }),
  grid: Object.freeze({ stroke: 'rgba(255,255,255,0.06)', dasharray: '2 3', strokeWidth: '0.7' }),
  axisGrid: Object.freeze({ stroke: 'rgba(255,255,255,0.05)', dasharray: '2 3', strokeWidth: '0.7' }),
  axisLabel: Object.freeze({ y: '209', fill: 'rgba(148,163,184,0.75)', fontSize: '8.0', fontFamily: 'ui-monospace, monospace' }),
  candleWick: Object.freeze({ strokeWidth: '1' }),
  candleBody: Object.freeze({ rx: '0.8' }),
  volume: Object.freeze({ opacity: '0.45', rx: '0.6' }),
  maLine: Object.freeze({ strokeWidth: '1.15', linejoin: 'round', linecap: 'round' }),
  extremePin: Object.freeze({ fill: '#e2e8f0', fontSize: '8.5', fontWeight: '600', fontFamily: 'ui-monospace, monospace' }),
  zoneSeparator: Object.freeze({ stroke: 'rgba(255,255,255,0.06)', strokeWidth: '0.8', gap: 4 }),
  markLine: Object.freeze({ stroke: '#00ec97', dasharray: '3 2', strokeWidth: '0.95', opacity: '0.85' }),
  crosshair: Object.freeze({
    stroke: '#38bdf8',
    vDasharray: '2.5 2.5',
    vStrokeWidth: '1',
    vOpacity: '0.9',
    hStrokeWidth: '0.85',
    hOpacity: '0.75',
    dotR: '3',
    dotStroke: '#06080f',
    dotStrokeWidth: '1',
    pillFill: '#0f172a',
    pillStrokeWidth: '0.75',
    pillRx: '3',
    xTextFill: '#f8fafc',
    xTextFontSize: '7.8',
    xTextFontWeight: '600',
    yTextFontSize: '8.0',
    yTextFontWeight: '700',
    fontFamily: 'ui-monospace, monospace'
  }),
  hitTarget: Object.freeze({
    fill: 'transparent',
    pointerEvents: 'all',
    className: 'perp-candle-hit',
    action: 'inspect-perp-candle'
  })
});

const S = PERP_SVG_STYLES;
const c = formatPerpSvgCoord;
const esc = escapePerpSvgText;

/** 图例：MA5/10/20 值标签。 */
export function buildPerpSvgLegendParts(legend: PerpSvgLegendItem[] = []): string[] {
  return legend.map((item) =>
    `<text x="${item.x}" y="${item.y}" fill="${item.color}" font-size="${S.legend.fontSize}" font-weight="${S.legend.fontWeight}" font-family="${S.legend.fontFamily}">${esc(item.text)}</text>`
  );
}

/** 价格网格横线。 */
export function buildPerpSvgGridParts(grid: PerpSvgGridLine[] = []): string[] {
  return grid.map((g) =>
    `<line x1="${g.x1}" y1="${c(g.y)}" x2="${c(g.x2)}" y2="${c(g.y)}" stroke="${S.grid.stroke}" stroke-dasharray="${S.grid.dasharray}" stroke-width="${S.grid.strokeWidth}" />`
  );
}

/** 时间轴竖网格 + 轴标签。 */
export function buildPerpSvgAxisParts(axisTicks: PerpSvgAxisTick[] = [], geometry: CandleGeometry = CANDLE_GEOMETRY): string[] {
  return axisTicks.map((tick) => {
    const line = `<line x1="${c(tick.x)}" y1="${geometry.candleTop}" x2="${c(tick.x)}" y2="${geometry.volBottom}" stroke="${S.axisGrid.stroke}" stroke-dasharray="${S.axisGrid.dasharray}" stroke-width="${S.axisGrid.strokeWidth}" />`;
    const label = tick.label
      ? `<text x="${c(tick.x)}" y="${S.axisLabel.y}" text-anchor="${tick.align}" fill="${S.axisLabel.fill}" font-size="${S.axisLabel.fontSize}" font-family="${S.axisLabel.fontFamily}">${esc(tick.label)}</text>`
      : '';
    return line + label;
  });
}

/** K 线实体 + 上下影线 + 成交量柱。 */
export function buildPerpSvgBarParts(bars: PerpSvgBar[] = []): string[] {
  return bars.map((bar) => {
    const volRect = bar.volume
      ? `<rect x="${c(bar.xLeft)}" y="${c(bar.volume.y)}" width="${c(bar.width)}" height="${c(bar.volume.height)}" fill="${bar.color}" fill-opacity="${S.volume.opacity}" rx="${S.volume.rx}" />`
      : '';
    return `<line x1="${c(bar.xCenter)}" y1="${c(bar.yHigh)}" x2="${c(bar.xCenter)}" y2="${c(bar.yLow)}" stroke="${bar.color}" stroke-width="${S.candleWick.strokeWidth}" />` +
      `<rect x="${c(bar.xLeft)}" y="${c(bar.bodyTop)}" width="${c(bar.width)}" height="${c(bar.bodyHeight)}" fill="${bar.color}" rx="${S.candleBody.rx}" />` +
      volRect;
  });
}

/** 均线折线（样式表统一取 PERP_SVG_STYLES.maLine）。 */
export function buildPerpSvgMaParts(maLines: PerpSvgMaLine[] = []): string[] {
  return maLines.map((line) =>
    `<polyline fill="none" stroke="${line.color}" stroke-width="${S.maLine.strokeWidth}" stroke-linejoin="${S.maLine.linejoin}" stroke-linecap="${S.maLine.linecap}" points="${line.points.map((p) => `${c(p.x)},${c(p.y)}`).join(' ')}" />`
  );
}

/** 极值标注文案（scene 已给出文字与锚点对齐方式）。 */
export function buildPerpSvgExtremePinPart(pin: PerpSvgExtremePin | null): string {
  if (!pin) return '';
  return `<text x="${c(pin.x)}" y="${c(pin.y)}" text-anchor="${pin.align}" fill="${S.extremePin.fill}" font-size="${S.extremePin.fontSize}" font-weight="${S.extremePin.fontWeight}" font-family="${S.extremePin.fontFamily}">${esc(pin.text)}</text>`;
}

/** 量价分区隔线 + 实时标记价虚线。 */
export function buildPerpSvgMarkParts(scene: PerpSvgScene, geometry: CandleGeometry = CANDLE_GEOMETRY): string[] {
  const { plotLeft, volTop } = geometry;
  const parts = [`<line x1="${plotLeft}" y1="${volTop - S.zoneSeparator.gap}" x2="${c(scene.zoneSeparator.x2)}" y2="${volTop - S.zoneSeparator.gap}" stroke="${S.zoneSeparator.stroke}" stroke-width="${S.zoneSeparator.strokeWidth}" />`];
  if (scene.markLine) {
    parts.push(`<line x1="${plotLeft}" y1="${c(scene.markLine.y)}" x2="${c(scene.markLine.x2)}" y2="${c(scene.markLine.y)}" stroke="${S.markLine.stroke}" stroke-dasharray="${S.markLine.dasharray}" stroke-width="${S.markLine.strokeWidth}" stroke-opacity="${S.markLine.opacity}" />`);
  }
  return parts;
}

/** 十字线整组（含时间/价格气泡文案），overscan 平移期间不输出。 */
export function buildPerpSvgCrosshairPart(scene: PerpSvgScene, geometry: CandleGeometry = CANDLE_GEOMETRY): string {
  if (scene.overscanStyle) return '';
  const ch = scene.crosshair;
  const chDisplay = ch.visible ? 'inline' : 'none';
  const { plotLeft, plotRight } = geometry;
  return `<g id="perp-chart-crosshair" class="perp-chart-crosshair" display="${chDisplay}" style="display:${chDisplay};">` +
    `<line data-ch="v" x1="${c(ch.x)}" y1="${ch.yTop}" x2="${c(ch.x)}" y2="${ch.yBottom}" stroke="${S.crosshair.stroke}" stroke-dasharray="${S.crosshair.vDasharray}" stroke-width="${S.crosshair.vStrokeWidth}" stroke-opacity="${S.crosshair.vOpacity}" />` +
    `<line data-ch="h" x1="${plotLeft}" y1="${c(ch.y)}" x2="${plotRight}" y2="${c(ch.y)}" stroke="${S.crosshair.stroke}" stroke-dasharray="${S.crosshair.vDasharray}" stroke-width="${S.crosshair.hStrokeWidth}" stroke-opacity="${S.crosshair.hOpacity}" />` +
    `<circle data-ch="dot" cx="${c(ch.x)}" cy="${c(ch.y)}" r="${S.crosshair.dotR}" fill="${S.crosshair.stroke}" stroke="${S.crosshair.dotStroke}" stroke-width="${S.crosshair.dotStrokeWidth}" />` +
    `<rect data-ch="xpill-bg" x="${c(ch.xPill.x)}" y="${ch.xPill.y}" width="${ch.xPill.width}" height="${ch.xPill.height}" rx="${S.crosshair.pillRx}" fill="${S.crosshair.pillFill}" stroke="${S.crosshair.stroke}" stroke-width="${S.crosshair.pillStrokeWidth}" />` +
    `<text data-ch="xpill-txt" x="${c(ch.xPill.textX)}" y="${ch.xPill.textY}" text-anchor="middle" fill="${S.crosshair.xTextFill}" font-size="${S.crosshair.xTextFontSize}" font-weight="${S.crosshair.xTextFontWeight}" font-family="${S.crosshair.fontFamily}">${esc(ch.timeText)}</text>` +
    `<rect data-ch="ypill-bg" x="${ch.yPill.x}" y="${c(ch.yPill.y)}" width="${ch.yPill.width}" height="${ch.yPill.height}" rx="${S.crosshair.pillRx}" fill="${S.crosshair.pillFill}" stroke="${S.crosshair.stroke}" stroke-width="${S.crosshair.pillStrokeWidth}" />` +
    `<text data-ch="ypill-txt" x="${ch.yPill.textX}" y="${c(ch.yPill.textY)}" text-anchor="middle" fill="${S.crosshair.xTextFill}" font-size="${S.crosshair.yTextFontSize}" font-weight="${S.crosshair.yTextFontWeight}" font-family="${S.crosshair.fontFamily}">${esc(ch.priceText)}</text>` +
    `</g>`;
}

/** 每根 K 线的透明命中区（平移/惯性与 overscan 期间省略）。 */
export function buildPerpSvgHitParts(hitTargets: PerpSvgHitTarget[] = []): string[] {
  return hitTargets.map((hit) =>
    `<rect x="${c(hit.x)}" y="0" width="${c(hit.width)}" height="${hit.height}" fill="${S.hitTarget.fill}" pointer-events="${S.hitTarget.pointerEvents}" class="${S.hitTarget.className}" data-action="${S.hitTarget.action}" data-candle-idx="${hit.idx}" />`
  );
}

/** 根节点属性对象（调用方可直接 setAttribute 或按模板拼装）。 */
export function buildPerpSvgRootAttrs(scene: PerpSvgScene): PerpSvgRootAttrs {
  const viewBoxWidth = scene.overscanStyle ? c(scene.viewBoxWidth) : scene.width;
  return {
    viewBox: `0 0 ${viewBoxWidth} ${scene.height}`,
    preserveAspectRatio: 'xMidYMin meet',
    className: 'perp-chart-svg',
    style: scene.overscanStyle
      ? `width:${scene.overscanStyle.widthPct.toFixed(4)}%;max-width:none;height:100%;margin-left:-${scene.overscanStyle.marginLeftPct.toFixed(4)}%;`
      : ''
  };
}

/**
 * SVG 片段：openTag + 按图层次序排列的 parts + closeTag。
 * 调用方只做 `openTag + parts.join('') + closeTag`，不再自带任何属性/坐标模板。
 */
export function buildPerpSvgFragments(scene: PerpSvgScene, geometry: CandleGeometry = CANDLE_GEOMETRY): PerpSvgFragments {
  const attrs = buildPerpSvgRootAttrs(scene);
  const styleAttr = attrs.style ? ` style="${attrs.style}"` : '';
  return {
    attrs,
    openTag: `<svg viewBox="${attrs.viewBox}" preserveAspectRatio="${attrs.preserveAspectRatio}" class="${attrs.className}"${styleAttr}>`,
    closeTag: '</svg>',
    parts: [
      ...buildPerpSvgLegendParts(scene.legend),
      ...buildPerpSvgGridParts(scene.grid),
      ...buildPerpSvgAxisParts(scene.axisTicks, geometry),
      ...buildPerpSvgBarParts(scene.bars),
      ...buildPerpSvgMaParts(scene.maLines),
      buildPerpSvgExtremePinPart(scene.highPin),
      buildPerpSvgExtremePinPart(scene.lowPin),
      ...buildPerpSvgMarkParts(scene, geometry),
      buildPerpSvgCrosshairPart(scene, geometry),
      ...buildPerpSvgHitParts(scene.hitTargets)
    ].filter((part) => part !== '')
  };
}

/** 完整 SVG 字符串（探针/单测用的权威实现，旧层与之逐字节一致）。 */
export function serializePerpSvgMarkup(scene: PerpSvgScene, geometry: CandleGeometry = CANDLE_GEOMETRY): string {
  const f = buildPerpSvgFragments(scene, geometry);
  return f.openTag + f.parts.join('') + f.closeTag;
}

/**
 * 十字线增量更新的属性对象：直接喂给 setAttribute，格式化规则与整组序列化完全一致。
 * parts 顺序与 DOM 节点 data-ch 一一对应。
 */
export function buildPerpCrosshairOverlayAttrs(layout: PerpCrosshairLayout | PerpCrosshairHiddenLayout | null | undefined): PerpCrosshairOverlayAttrs {
  if (!layout || !layout.visible) return { visible: false, parts: [] };
  return {
    visible: true,
    display: 'inline',
    parts: [
      { key: 'v', attrs: { x1: c(layout.vLine.x1), x2: c(layout.vLine.x2), y1: layout.vLine.y1, y2: layout.vLine.y2 } },
      { key: 'h', attrs: { x1: layout.hLine.x1, x2: layout.hLine.x2, y1: c(layout.hLine.y1), y2: c(layout.hLine.y2) } },
      { key: 'dot', attrs: { cx: c(layout.dot.cx), cy: c(layout.dot.cy) } },
      { key: 'xpill-bg', attrs: { x: c(layout.xPillBg.x), y: layout.xPillBg.y, width: layout.xPillBg.width } },
      { key: 'xpill-txt', attrs: { x: c(layout.xPillText.x), y: layout.xPillText.y }, text: layout.timeText },
      { key: 'ypill-bg', attrs: { y: c(layout.yPillBg.y) } },
      { key: 'ypill-txt', attrs: { y: c(layout.yPillText.y) }, text: layout.priceText }
    ]
  };
}

/** HUD 行（label / value / 色调类）。 */
export type PerpHudRow = [label: string, value: string, rowClass: string];

/** 十字线浮层兜底 HTML（无 Preact 调试/单测环境下使用）。 */
export function buildPerpCandleHudFallbackHtml({
  candle,
  selectedIdx,
  dockSide = 'left',
  interval = '15m',
  t = (zh) => zh,
  formatPerpPx = (v) => String(v),
  formatBal = (v) => String(v),
  formatCompactUsd = (v) => String(v)
}: {
  candle?: PerpCandle | null;
  selectedIdx?: number | null;
  dockSide?: string;
  interval?: string | null;
  t?: (zh: string, en: string) => string;
  formatPerpPx?: (v: number | string) => string;
  formatBal?: (v: number | string, digits?: number) => string;
  formatCompactUsd?: (v: number | string) => string;
} = {}): string {
  if (!candle) return '';
  const m = computeCandleDetailMetrics(candle);
  const diff = m.diff;
  const cls = diff !== null ? (diff >= 0 ? 'text-emerald' : 'text-rose') : '';
  const diffStr = diff === null ? '--' : (diff === 0 ? '0.00' : `${diff > 0 ? '+' : '-'}${formatPerpPx(Math.abs(diff))}`);
  const pctStr = m.pctChange === null ? '--' : `${m.pctChange >= 0 ? '+' : ''}${m.pctChange.toFixed(2)}%`;
  const ampStr = m.amplitudePct === null ? '--' : `${m.amplitudePct.toFixed(2)}%`;
  const volQty = m.volume ? formatBal(m.volume, 2) : '--';
  const turnover = m.turnover ? formatCompactUsd(m.turnover) : '--';
  const rows: PerpHudRow[] = [
    [t('时间', 'Time'), formatPerpCandleTime(candle.t, interval) || `#${(selectedIdx as number) + 1}`, ''],
    [t('开盘', 'Open'), formatPerpPx(candle.o), ''],
    [t('最高', 'High'), formatPerpPx(candle.h), ''],
    [t('最低', 'Low'), formatPerpPx(candle.l), ''],
    [t('收盘', 'Close'), formatPerpPx(candle.c), ''],
    [t('涨跌额', 'Change'), diffStr, cls],
    [t('涨跌幅', 'Change %'), pctStr, cls],
    [t('振幅', 'Amplitude'), ampStr, ''],
    [t('成交量', 'Volume'), volQty, ''],
    [t('成交额', 'Turnover'), turnover, '']
  ];
  return `<div class="perp-okx-hud-float is-dock-${dockSide}">` +
    rows.map(([lbl, val, rCls]) =>
      `<div class="perp-okx-hud-row" style="display:flex;justify-content:space-between;align-items:center;gap:8px;"><span class="perp-okx-hud-lbl">${esc(lbl)}</span><span class="perp-okx-hud-val tabular-nums ${rCls}" style="font-variant-numeric:tabular-nums;text-align:right;">${esc(val)}</span></div>`
    ).join('') + `</div>`;
}
