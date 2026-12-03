// Domain 层 · Perps 图表手势数学（平移/惯性/双指缩放/滚轮/触摸落点 → 下标）
// 依赖规则：不依赖 UI / State / Chains / Infra；宿主像素尺寸与当前状态全部由调用方传入。
//
// 类型口径：全部入参都是像素 / 根数 / 毫秒的 number（允许调用方传字符串化的状态值），
// 阈值常量的数值与旧实现逐字一致。
import { CANDLE_GEOMETRY, clampPerpVisibleCount, clampPerpVisibleCountRounded, clampPerpOffset } from './chart.ts';
import type { CandleGeometry, CandleWindowLimits, PerpOffsetClamped } from './chart.ts';

/** 惯性滑动参数（px/ms）。 */
export interface PerpInertiaParams {
  minStartV: number;
  stopV: number;
  maxV: number;
  friction: number;
  frameMs: number;
}

/** 触摸手势死区/阈值（px、ms）。 */
export interface PerpGestureParams {
  deadzonePx: number;
  mouseDragPx: number;
  tapMaxMovePx: number;
  tapMaxMs: number;
  longPressMs: number;
  releaseVelocityMaxAgeMs: number;
  pinchMinDistancePx: number;
  pinchCanvasStep: number;
}

/** 绘图区像素度量。 */
export interface PerpPlotMetrics {
  plotWidthPx: number;
  visibleCount: number;
  pxPerCandle: number;
}

/** 滚轮缩放结果（changed 为 false 时调用方不重绘）。 */
export interface PerpWheelVisible {
  current: number;
  next: number;
  changed: boolean;
}

/** 平移时的左右缓冲根数、SVG 重绘节流。 */
export const PERP_PAN_OVERSCAN_CANDLES = 24;
export const PERP_PAN_REDRAW_THROTTLE_MS = 90;

/** 惯性滑动参数（px/ms）。 */
export const PERP_INERTIA: Readonly<PerpInertiaParams> = Object.freeze({
  minStartV: 0.12,
  stopV: 0.02,
  maxV: 3.2,
  friction: 0.935,
  frameMs: 16.67
});

/** 触摸手势死区/阈值（px、ms）。 */
export const PERP_GESTURE: Readonly<PerpGestureParams> = Object.freeze({
  deadzonePx: 6,
  mouseDragPx: 5,
  tapMaxMovePx: 8,
  tapMaxMs: 260,
  longPressMs: 260,
  releaseVelocityMaxAgeMs: 90,
  pinchMinDistancePx: 10,
  pinchCanvasStep: 0.08
});

/** 绘图区像素宽度与「单根 K 线像素」；宿主宽度未知时按 320 兜底。 */
export function computePerpPlotMetrics({
  hostWidth = 0,
  visibleCount = 48,
  geometry = CANDLE_GEOMETRY
}: {
  hostWidth?: number | string | null;
  visibleCount?: number | string | null;
  geometry?: CandleGeometry;
} = {}): PerpPlotMetrics {
  const width = Number(hostWidth) > 0 ? Number(hostWidth) : 320;
  const plotWidthPx = Math.max(60, width * ((geometry.plotRight - geometry.plotLeft) / geometry.width));
  const visCount = clampPerpVisibleCountRounded(Number(visibleCount) || 48);
  return { plotWidthPx, visibleCount: visCount, pxPerCandle: plotWidthPx / visCount };
}

/** 连续平移：像素位移 → 偏移增量（正 px 向右拖动 = 更早的历史）。 */
export function computePerpPanOffset({
  total = 0,
  visibleCount = 48,
  baseOffset = 0,
  deltaPx = 0,
  pxPerCandle = 1
}: {
  total?: number | string | null;
  visibleCount?: number | string | null;
  baseOffset?: number | string | null;
  deltaPx?: number | string | null;
  pxPerCandle?: number | string | null;
} = {}): PerpOffsetClamped {
  const px = Number(pxPerCandle) > 0 ? Number(pxPerCandle) : 1;
  const next = Number(baseOffset) + Number(deltaPx) / px;
  return clampPerpOffset({ total, visibleCount, offset: next, round: false });
}

/** 双指缩放：起始可根数 × (起始间距 / 当前间距)，SVG 取整、Canvas 保留小数。 */
export function computePerpPinchVisible({
  startVisibleCount = 48,
  startDistance = 0,
  distance = 0,
  fractional = false,
  geometry = CANDLE_GEOMETRY
}: {
  startVisibleCount?: number | string | null;
  startDistance?: number | string | null;
  distance?: number | string | null;
  fractional?: boolean;
  geometry?: CandleGeometry;
} = {}): number {
  const minDist = PERP_GESTURE.pinchMinDistancePx;
  const scale = Number(startDistance) / Math.max(minDist, Number(distance) || 0);
  const raw = Number(startVisibleCount) * scale;
  return fractional ? clampPerpVisibleCount(raw) : clampPerpVisibleCountRounded(raw);
}

/** 缩放是否值得重绘：Canvas 用 0.08 根的死区，SVG 用整数根数比较。 */
export function shouldApplyPerpPinchStep({
  previous = 0,
  next = 0,
  fractional = false
}: {
  previous?: number | string | null;
  next?: number | string | null;
  fractional?: boolean;
} = {}): boolean {
  if (!Number.isFinite(Number(next))) return false;
  return fractional
    ? Math.abs(Number(next) - Number(previous)) >= PERP_GESTURE.pinchCanvasStep
    : Math.round(Number(next)) !== Number(previous);
}

/** 滚轮缩放：每次 6 根，收敛在 [20,140]。 */
export function computePerpWheelVisibleCount({
  current = 48,
  deltaY = 0,
  stepSize = 6
}: {
  current?: number | string | null;
  deltaY?: number | string | null;
  stepSize?: number;
} = {}): PerpWheelVisible {
  const cur = clampPerpVisibleCountRounded(Number(current) || 48);
  const dir = Number(deltaY) > 0 ? 1 : -1;
  const next = clampPerpVisibleCountRounded(cur + dir * stepSize);
  return { current: cur, next, changed: next !== cur };
}

/** 触摸/点击横坐标 → 可见 K 线下标（绘图区左内边距按几何比例换算）。 */
export function resolvePerpCandleIndexAtClientX({
  clientX = 0,
  rect = null,
  listLength = 0,
  geometry = CANDLE_GEOMETRY
}: {
  clientX?: number | string | null;
  rect?: { width?: number | string | null; left?: number | string | null } | null;
  listLength?: number | string | null;
  geometry?: CandleGeometry;
} = {}): number | null {
  const len = Number(listLength) || 0;
  const width = rect ? Number(rect.width) || 0 : 0;
  if (!width || len <= 0) return null;
  const left = Number(rect && rect.left) || 0;
  const plotLeftPx = left + width * (geometry.plotLeft / geometry.width);
  const plotWidthPx = Math.max(1, width * ((geometry.plotRight - geometry.plotLeft) / geometry.width));
  const rel = Math.max(0, Math.min(0.9999, (Number(clientX) - plotLeftPx) / plotWidthPx));
  return Math.max(0, Math.min(len - 1, Math.floor(rel * len)));
}

/** 惯性速度收敛到 ±maxV。 */
export function clampPerpInertiaVelocity(velocity: number | string | null, maxV: number = PERP_INERTIA.maxV): number {
  return Math.max(-maxV, Math.min(maxV, Number(velocity) || 0));
}

/** 惯性每帧位移（根）：v(px/ms) × dt(ms) / 单根像素。 */
export function computePerpInertiaDelta({
  velocity = 0,
  dtMs = 16.67,
  pxPerCandle = 1
}: {
  velocity?: number | string | null;
  dtMs?: number | string | null;
  pxPerCandle?: number | string | null;
} = {}): number {
  const px = Number(pxPerCandle) > 0 ? Number(pxPerCandle) : 1;
  return (clampPerpInertiaVelocity(velocity) * Number(dtMs)) / px;
}

/** 惯性衰减：每 16.67ms 乘 friction。 */
export function decayPerpInertiaVelocity(velocity: number | string | null, dtMs: number | string = 16.67, friction: number = PERP_INERTIA.friction): number {
  return Number(velocity) * Math.pow(friction, Number(dtMs) / PERP_INERTIA.frameMs);
}

/** 事件帧间隔收敛到 [4,34]ms（掉帧保护）。 */
export function clampPerpFrameDelta(dtMs: number | string | null): number {
  return Math.min(34, Math.max(4, Number(dtMs) || 0));
}

/** 抬手速度：距离最后一帧超过 90ms 视为已停住。 */
export function resolvePerpReleaseVelocity({
  idleMs = Infinity,
  velocity = 0,
  maxAgeMs = PERP_GESTURE.releaseVelocityMaxAgeMs
}: {
  idleMs?: number | string | null;
  velocity?: number | string | null;
  maxAgeMs?: number;
} = {}): number {
  return Number(idleMs) <= maxAgeMs ? Number(velocity) || 0 : 0;
}

/** 是否进入惯性滑动。 */
export function shouldStartPerpInertia(velocity: number | string | null, minStartV: number = PERP_INERTIA.minStartV): boolean {
  return Math.abs(Number(velocity) || 0) >= minStartV;
}

/** 惯性是否该停：撞到边界或低于停止阈值。 */
export function shouldStopPerpInertia({
  velocity = 0,
  hitBound = false,
  stopV = PERP_INERTIA.stopV
}: {
  velocity?: number | string | null;
  hitBound?: boolean;
  stopV?: number;
} = {}): boolean {
  return Boolean(hitBound) || Math.abs(Number(velocity) || 0) < stopV;
}

/** 左侧是否需要回补更早历史（可视窗口左边缘进入前 12 根内）。 */
export function shouldBackfillPerpOlderCandles({
  total = 0,
  visibleCount = 48,
  offset = 0
}: {
  total?: number | string | null;
  visibleCount?: number | string | null;
  offset?: number | string | null;
} = {}): boolean {
  const visCount = clampPerpVisibleCountRounded(Number(visibleCount) || 48);
  const winEnd = Number(total) - Math.round(Number(offset) || 0);
  const winStart = winEnd - Math.round(visCount);
  return Number(total) >= visCount && winStart <= 12;
}
