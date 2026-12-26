import { h, createPortal } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

/**
 * 合约 K 线「画布容器」由 Preact 独家渲染，旧分片（161/161b）只做命令式落笔。
 *
 * 为什么容器归 Preact：
 * - 旧实现由分片自己 `document.createElement('canvas')` + `host.innerHTML = ''` 塞进
 *   `#perp-chart-svg`，Preact 与旧 DOM 两边都可能插入画布，天然存在「第二份图表容器」风险；
 * - 现在 `<canvas class="perp-chart-canvas">` 只在 Preact 里出现一次（宽度/高度/display 与旧内联样式逐字一致），
 *   旧分片通过 `host.querySelector('canvas.perp-chart-canvas')` 复用同一节点绘制，绝不新建。
 * - 画布像素（K 线/成交量/均线/十字线）仍留在 `161b-perps-chart-canvas.part.js` 命令式绘制：
 *   每帧都要在 2D 上下文里按浮点偏移落笔，改写成 Preact 反而会引入重排/丢失缓存底图的回归。
 */

/** 与 161b `canUsePerpChartCanvas()` 同一判定：2D 上下文可用才启用画布容器。 */
export function canUseChartCanvas() {
  if (typeof document === 'undefined' || !document || typeof document.createElement !== 'function') return false;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    return Boolean(ctx && typeof ctx.fillRect === 'function' && typeof ctx.stroke === 'function');
  } catch (_) {
    return false;
  }
}

import { PERP_DATE_ONLY_INTERVALS } from '../../domain/perps/chart.ts';
export { PERP_DATE_ONLY_INTERVALS };
/** 十字线信息栏的兜底格式化：旧分片未注入格式化函数时按同一口径显示（与 Domain format 同源）。 */

export function defaultFormatPerpPx(px) {
  const n = Number(px);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4);
  return n.toFixed(6);
}

export function defaultFormatCompactUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '--';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

export function defaultFormatCandleTime(ts, interval = null) {
  if (!Number.isFinite(ts) || ts <= 1e9) return '';
  const d = new Date(ts);
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  if (interval && PERP_DATE_ONLY_INTERVALS.includes(String(interval))) {
    return `${yyyy}/${mm}/${dd}`;
  }
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${mi}`;
}

/**
 * 绘图画布本体：class / 内联样式与旧分片创建时完全一致（width:100%;height:100%;display:block），
 * 保证 `.perp-chart-canvas` 的盒模型、DPR 采样与旧版本零差异。
 */
export function PerpChartCanvas({ onReady }) {
  const canvasRef = useRef(null);
  const notifiedRef = useRef(false);

  useEffect(() => {
    if (notifiedRef.current || !canvasRef.current) return;
    notifiedRef.current = true;
    // 首帧绘制早于 Preact 首次渲染，挂载完成后再让旧分片补一次真实重绘（画布像素只由它写）。
    if (typeof onReady === 'function') onReady(canvasRef.current);
  }, [onReady]);

  return (
    <canvas
      ref={canvasRef}
      class="perp-chart-canvas"
      style={{ width: '100%', height: '100%', display: 'block' }}
    />
  );
}

/**
 * 把画布容器挂到 `#perp-chart-svg`（PerpsView 里的静态空壳 div，尺寸/定位由 style.css 决定）。
 * 容器内始终只有这一个 canvas，元素的顺序与旧实现一致（canvas 是唯一子节点）。
 */
export function PerpChartStage({ onReady = null }) {
  if (!canUseChartCanvas()) return null;
  const host = typeof document !== 'undefined' && document ? document.getElementById('perp-chart-svg') : null;
  if (!host) return null;
  return createPortal(<PerpChartCanvas onReady={onReady} />, host);
}

export default PerpChartStage;
