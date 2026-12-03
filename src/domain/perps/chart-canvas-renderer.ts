// Domain 层 · Perps K 线 Canvas 2D 渲染编排（离屏底图缓存 / 十字线叠加 / 主机签名单次重绘）
// 依赖规则：不依赖 UI / State / Chains / Infra；宿主 DOM 与窗口对象由调用方注入。
//
// 类型口径：宿主一律按 HTMLElement（含 dataset / style）+ 两个私有缓存字段描述；
// 2D 上下文在创建时已校验 `getContext('2d')` 非空（空则整条链路返回 null/false），
// 因此状态对象里的 ctx 类型为非空，运行期判断保持原样不变。
import { CANDLE_GEOMETRY } from './chart.ts';
import type { CandleGeometry, PerpCandle } from './chart.ts';
import {
  buildPerpCanvasScene,
  computePerpCanvasBitmap,
  computePerpCanvasPillLayout,
  buildPerpChartSignature
} from './chart-canvas-scene.ts';
import type {
  PerpCanvasAxisTick,
  PerpCanvasBar,
  PerpCanvasCrosshair,
  PerpCanvasLegendItem,
  PerpCanvasMaLine,
  PerpCanvasScene
} from './chart-canvas-scene.ts';

/** 宿主上的 Perps 图表切片（交叉线渲染只读这几项）。 */
export interface PerpChartHostPerp {
  selectedCoin?: string | null;
  chartInterval?: string | null;
  chartOffsetFromEnd?: number | string | null;
  chartVisibleCount?: number | string | null;
}

/** 市场切片。 */
export interface PerpChartRendererMarket {
  markPx?: number | string | null;
}

/** Canvas 状态（显示画布 + 离屏底图 + 位图尺寸 + 底图签名）。 */
export interface PerpCanvasState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  baseCanvas: HTMLCanvasElement;
  baseCtx: CanvasRenderingContext2D;
  baseKey: string;
  bmpW: number;
  bmpH: number;
}

/** 图表宿主（含 Canvas 状态缓存字段）。 */
export interface PerpChartCanvasHost extends HTMLElement {
  _perpCanvasState?: PerpCanvasState;
}

/** 画布准备参数。 */
export interface PerpCanvasEnsureOpts {
  cachedRect?: { width?: number | null; height?: number | null; left?: number | null } | null;
  skipResize?: boolean;
  doc?: Document | null;
  win?: Window | null;
  hasPreactStage?: boolean;
}

/** 单次绘制的可选参数。 */
export interface PerpCanvasDrawOpts {
  cachedRect?: { width?: number | null; height?: number | null; left?: number | null } | null;
  skipResize?: boolean;
  doc?: Document | null;
  win?: Window | null;
  hasPreactStage?: boolean;
  perp?: PerpChartHostPerp | null;
  geometry?: CandleGeometry;
  floatVisibleCount?: number | string | null;
  floatOffset?: number | string | null;
  nowYear?: number;
}

/** 宿主渲染参数（Canvas 优先，不可用时回退 SVG）。 */
export interface PerpChartHostRenderOpts {
  perp?: PerpChartHostPerp | null;
  doc?: Document | null;
  win?: Window | null;
  hasPreactStage?: boolean;
  nowYear?: number;
  lang?: string | null;
  renderSvg?: ((candles: PerpCandle[], market: PerpChartRendererMarket | null, selectedIdx: number | null) => string) | null;
  visibleLength?: ((candles: PerpCandle[]) => number) | null;
}

let _canvasCheckDoc: Document | null = null;
let _canvasSupported = false;
const _perpCanvasStateMap: WeakMap<PerpChartCanvasHost, PerpCanvasState> | null = typeof WeakMap === 'function' ? new WeakMap() : null;

/** 检测当前文档是否支持 2D Canvas 绘图上下文（同一文档实例仅探测一次）。 */
export function canUsePerpChartCanvas(doc: Document | null = typeof document !== 'undefined' ? document : null): boolean {
  if (!doc || typeof doc.createElement !== 'function') return false;
  if (_canvasCheckDoc === doc) return _canvasSupported;
  _canvasCheckDoc = doc;
  try {
    const probe = doc.createElement('canvas');
    const ctx = probe && typeof probe.getContext === 'function' ? probe.getContext('2d') : null;
    _canvasSupported = Boolean(ctx && typeof ctx.fillRect === 'function' && typeof ctx.stroke === 'function');
  } catch (_) {
    _canvasSupported = false;
  }
  return _canvasSupported;
}

/** 复用 Preact 挂载的唯一画布或（缺桥时）在宿主内自建，并按 DPR 同步显示/离屏双缓冲尺寸。 */
export function ensurePerpChartCanvasState(host: PerpChartCanvasHost | null, opts: PerpCanvasEnsureOpts = {}): PerpCanvasState | null {
  const {
    cachedRect = null,
    skipResize = false,
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    hasPreactStage = false
  } = opts || {};
  if (!host || !canUsePerpChartCanvas(doc)) return null;
  let cState = _perpCanvasStateMap ? _perpCanvasStateMap.get(host) : host._perpCanvasState;
  let canvas = cState && cState.canvas && cState.canvas.parentNode === host ? cState.canvas : null;
  if (!canvas) {
    canvas = (typeof host.querySelector === 'function' && host.querySelector('canvas.perp-chart-canvas') as HTMLCanvasElement | null) || null;
    if (!canvas && hasPreactStage) return null;
    if (!canvas) {
      host.innerHTML = '';
      canvas = (doc as Document).createElement('canvas');
      canvas.className = 'perp-chart-canvas';
      if (canvas.style) canvas.style.cssText = 'width:100%;height:100%;display:block';
      host.appendChild(canvas);
    }
    const baseCanvas = (doc as Document).createElement('canvas');
    cState = {
      canvas,
      // 已由 createElement('canvas').getContext('2d') 的可用性保证；取不到时下面的 !ctx 检查返回 null。
      ctx: canvas.getContext('2d') as CanvasRenderingContext2D,
      baseCanvas,
      baseCtx: baseCanvas.getContext('2d') as CanvasRenderingContext2D,
      baseKey: '',
      bmpW: 0,
      bmpH: 0
    };
    if (_perpCanvasStateMap) _perpCanvasStateMap.set(host, cState);
    else host._perpCanvasState = cState;
  }
  if (!cState || !cState.ctx || !cState.baseCtx) return null;

  if (!skipResize || !cState.bmpW || !cState.bmpH) {
    let cssW = cachedRect && Number(cachedRect.width) > 0 ? Number(cachedRect.width) : 0;
    let cssH = cachedRect && Number(cachedRect.height) > 0 ? Number(cachedRect.height) : 0;
    if ((!cssW || !cssH) && typeof host.getBoundingClientRect === 'function') {
      const r = host.getBoundingClientRect();
      if (r && r.width > 0) cssW = r.width;
      if (r && r.height > 0) cssH = r.height;
    }
    const dpr = (win && Number(win.devicePixelRatio)) || 1;
    const bitmap = computePerpCanvasBitmap({ cssWidth: cssW, cssHeight: cssH, devicePixelRatio: dpr });
    if (cState.bmpW !== bitmap.width || cState.bmpH !== bitmap.height) {
      cState.bmpW = bitmap.width;
      cState.bmpH = bitmap.height;
      cState.canvas.width = bitmap.width;
      cState.canvas.height = bitmap.height;
      cState.baseCanvas.width = bitmap.width;
      cState.baseCanvas.height = bitmap.height;
      cState.baseKey = '';
    }
  }
  return cState;
}

function drawCanvasRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawCanvasBaseLayer(baseCtx: CanvasRenderingContext2D, scene: PerpCanvasScene, sx: number, sy: number, geometry: CandleGeometry): void {
  const { width: W, height: H, plotLeft, plotRight, candleTop, volBottom } = geometry;
  const plotW = plotRight - plotLeft;
  baseCtx.setTransform(sx, 0, 0, sy, 0, 0);
  baseCtx.clearRect(0, 0, W, H);

  baseCtx.save();
  baseCtx.strokeStyle = 'rgba(255,255,255,0.06)';
  baseCtx.lineWidth = 0.7;
  baseCtx.setLineDash([2, 3]);
  for (const line of scene.gridLines) {
    baseCtx.beginPath();
    baseCtx.moveTo(line.x1, line.y);
    baseCtx.lineTo(line.x2, line.y);
    baseCtx.stroke();
  }

  baseCtx.font = '500 8px ui-monospace, monospace';
  baseCtx.textBaseline = 'alphabetic';
  for (const tick of scene.axisTicks) {
    baseCtx.strokeStyle = 'rgba(255,255,255,0.05)';
    baseCtx.beginPath();
    baseCtx.moveTo(tick.x, candleTop);
    baseCtx.lineTo(tick.x, volBottom);
    baseCtx.stroke();
    if (tick.label) {
      baseCtx.fillStyle = 'rgba(148,163,184,0.75)';
      baseCtx.textAlign = tick.align;
      baseCtx.fillText(tick.label, tick.x, 209);
    }
  }
  baseCtx.restore();

  baseCtx.save();
  baseCtx.beginPath();
  baseCtx.rect(plotLeft, candleTop - 2, plotW, volBottom - candleTop + 4);
  baseCtx.clip();

  for (const bar of scene.bars) {
    baseCtx.strokeStyle = bar.color;
    baseCtx.lineWidth = 1;
    baseCtx.beginPath();
    baseCtx.moveTo(bar.xCenter, bar.yHigh);
    baseCtx.lineTo(bar.xCenter, bar.yLow);
    baseCtx.stroke();

    baseCtx.fillStyle = bar.color;
    baseCtx.fillRect(bar.xLeft, bar.bodyTop, bar.width, bar.bodyHeight);

    if (bar.volume) {
      baseCtx.save();
      baseCtx.globalAlpha = 0.45;
      baseCtx.fillRect(bar.xLeft, bar.volume.y, bar.width, bar.volume.height);
      baseCtx.restore();
    }
  }

  for (const line of scene.maLines) {
    if (line.points.length < 2) continue;
    baseCtx.strokeStyle = line.color;
    baseCtx.lineWidth = 1.15;
    baseCtx.lineJoin = 'round';
    baseCtx.lineCap = 'round';
    baseCtx.beginPath();
    line.points.forEach((point, idx) => {
      if (idx === 0) baseCtx.moveTo(point.x, point.y);
      else baseCtx.lineTo(point.x, point.y);
    });
    baseCtx.stroke();
  }
  baseCtx.restore();

  baseCtx.font = '600 8.2px ui-monospace, monospace';
  baseCtx.textAlign = 'left';
  baseCtx.textBaseline = 'alphabetic';
  for (const item of scene.legend) {
    baseCtx.fillStyle = item.color;
    baseCtx.fillText(item.text, item.x, item.y);
  }

  baseCtx.font = '600 8.5px ui-monospace, monospace';
  baseCtx.fillStyle = '#e2e8f0';
  baseCtx.textAlign = scene.highPin.align;
  baseCtx.fillText(scene.highPin.text, scene.highPin.x, scene.highPin.y);
  baseCtx.textAlign = scene.lowPin.align;
  baseCtx.fillText(scene.lowPin.text, scene.lowPin.x, scene.lowPin.y);

  baseCtx.strokeStyle = 'rgba(255,255,255,0.06)';
  baseCtx.lineWidth = 0.8;
  baseCtx.beginPath();
  baseCtx.moveTo(scene.zoneSeparator.x1, scene.zoneSeparator.y);
  baseCtx.lineTo(scene.zoneSeparator.x2, scene.zoneSeparator.y);
  baseCtx.stroke();

  if (scene.markLine) {
    baseCtx.save();
    baseCtx.strokeStyle = 'rgba(0,236,151,0.85)';
    baseCtx.lineWidth = 0.95;
    baseCtx.setLineDash([3, 2]);
    baseCtx.beginPath();
    baseCtx.moveTo(scene.markLine.x1, scene.markLine.y);
    baseCtx.lineTo(scene.markLine.x2, scene.markLine.y);
    baseCtx.stroke();
    baseCtx.restore();
  }
}

function drawCanvasCrosshairOverlay(ctx: CanvasRenderingContext2D, ch: PerpCanvasCrosshair, sx: number, sy: number, geometry: CandleGeometry): void {
  const { volBottom } = geometry;
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  ctx.save();
  ctx.strokeStyle = 'rgba(56,189,248,0.88)';
  ctx.lineWidth = 1;
  ctx.setLineDash([2.5, 2.5]);
  ctx.beginPath();
  ctx.moveTo(ch.x, ch.yTop);
  ctx.lineTo(ch.x, ch.yBottom);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(56,189,248,0.75)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(ch.xLeft, ch.y);
  ctx.lineTo(ch.xRight, ch.y);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#38bdf8';
  ctx.strokeStyle = '#06080f';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(ch.x, ch.y, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.font = '600 7.8px ui-monospace, monospace';
  const measuredTimeW = typeof ctx.measureText === 'function'
    ? Math.ceil(ctx.measureText(ch.timeText).width)
    : ch.timeText.length * 4.9;
  const pill = computePerpCanvasPillLayout({ cx: ch.x, measuredWidth: measuredTimeW, geometry });
  drawCanvasRoundedRect(ctx, pill.x, volBottom + 2, pill.width, 14, 3);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(ch.timeText, pill.x + pill.width / 2, volBottom + 12);

  drawCanvasRoundedRect(ctx, ch.yPill.x, ch.yPill.y, ch.yPill.width, ch.yPill.height, 3);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 8px ui-monospace, monospace';
  ctx.fillText(ch.priceText, ch.yPill.textX, ch.yPill.textY);
  ctx.restore();
}

/** 按 Domain 场景把 K 线底图缓存与十字线前景画进 Canvas 2D 上下文。 */
export function drawPerpCandleCanvas(
  host: PerpChartCanvasHost | null,
  candles: PerpCandle[] | null | undefined,
  market: PerpChartRendererMarket | null = null,
  selectedIdx: number | null = null,
  opts: PerpCanvasDrawOpts | null = null
): boolean {
  const o = opts || {};
  const cState = ensurePerpChartCanvasState(host, {
    cachedRect: o.cachedRect,
    skipResize: Boolean(o.skipResize),
    doc: o.doc,
    win: o.win,
    hasPreactStage: Boolean(o.hasPreactStage)
  });
  if (!cState) return false;

  const { ctx, baseCtx, baseCanvas, bmpW, bmpH } = cState;
  const perp = o.perp || {};
  const geometry = o.geometry || CANDLE_GEOMETRY;
  const { width: W, height: H } = geometry;
  const sx = bmpW / W;
  const sy = bmpH / H;

  const scene = buildPerpCanvasScene({
    candles,
    market,
    selectedIdx,
    visibleCount: Number.isFinite(Number(o.floatVisibleCount))
      ? Number(o.floatVisibleCount)
      : Number(perp.chartVisibleCount || 48),
    offsetFromEnd: Number.isFinite(Number(o.floatOffset))
      ? Number(o.floatOffset)
      : Number(perp.chartOffsetFromEnd || 0),
    interval: perp.chartInterval || '15m',
    nowYear: Number.isFinite(o.nowYear) ? Number(o.nowYear) : new Date().getFullYear(),
    bitmapWidth: bmpW,
    bitmapHeight: bmpH,
    geometry
  });

  if (scene.empty) {
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(148,163,184,0.8)';
    ctx.font = '600 11.5px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('--', W / 2, H / 2);
    cState.baseKey = '';
    if (host && host.dataset) {
      host.dataset.candleCount = '0';
      host.dataset.selectedIdx = '';
    }
    return true;
  }

  if (cState.baseKey !== scene.baseKey) {
    cState.baseKey = scene.baseKey;
    drawCanvasBaseLayer(baseCtx, scene, sx, sy, geometry);
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, bmpW, bmpH);
  ctx.drawImage(baseCanvas, 0, 0);

  if (scene.crosshair) {
    drawCanvasCrosshairOverlay(ctx, scene.crosshair, sx, sy, geometry);
  }

  if (host && host.dataset) {
    host.dataset.candleCount = String(scene.visibleCount);
    host.dataset.selectedIdx = scene.selectedIndex === null ? '' : String(scene.selectedIndex);
  }
  return true;
}

/** 统一图表宿主渲染：签名命中跳过重绘，Canvas 优先，不可用时回退 SVG 渲染。 */
export function renderPerpChartHost(
  host: PerpChartCanvasHost | null,
  candles: PerpCandle[] | null | undefined,
  market: PerpChartRendererMarket | null = null,
  selectedIdx: number | null = null,
  forceRedraw = false,
  opts: PerpChartHostRenderOpts = {}
): void {
  if (!host) return;
  const o = opts || {};
  const perp = o.perp || {};
  const list = Array.isArray(candles) ? candles : [];
  const doc = o.doc !== undefined ? o.doc : (typeof document !== 'undefined' ? document : null);
  const useCanvas = canUsePerpChartCanvas(doc);
  const sig = buildPerpChartSignature({
    candles: list,
    market,
    selectedIdx,
    selectedCoin: perp.selectedCoin,
    interval: perp.chartInterval,
    offsetFromEnd: perp.chartOffsetFromEnd,
    visibleCount: perp.chartVisibleCount,
    lang: o.lang,
    mode: useCanvas ? 'c' : 's'
  });

  if (useCanvas) {
    const hasCanvas = typeof host.querySelector === 'function' && Boolean(host.querySelector('canvas.perp-chart-canvas'));
    if (sig && !forceRedraw && hasCanvas && host.dataset && host.dataset.chartSig === sig) return;
    const drawn = drawPerpCandleCanvas(host, list, market, selectedIdx, {
      perp,
      doc,
      win: o.win,
      hasPreactStage: Boolean(o.hasPreactStage),
      nowYear: o.nowYear
    });
    if (drawn && host.dataset && sig) host.dataset.chartSig = sig;
    return;
  }

  if (sig && !forceRedraw && host.innerHTML && host.dataset && host.dataset.chartSig === sig) return;
  host.innerHTML = typeof o.renderSvg === 'function' ? o.renderSvg(list, market, selectedIdx) : '';
  if (host.dataset) {
    if (sig) host.dataset.chartSig = sig;
    if (typeof o.visibleLength === 'function') {
      host.dataset.candleCount = String(o.visibleLength(list));
    }
    host.dataset.selectedIdx = typeof selectedIdx === 'number' && Number.isInteger(selectedIdx) ? String(selectedIdx) : '';
  }
}
