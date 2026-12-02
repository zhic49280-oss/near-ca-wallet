// UI 层 · Perps K 线 Canvas 宿主适配（原 src/app/legacy/modules/perps-chart-canvas.mjs 的最终落点）。
//
// Canvas 2D 绘制编排（场景构建 / DPR 双缓冲 / 十字线）在 ../domain/perps/chart-canvas-renderer.mjs；
// 本模块只做「宿主 DOM/State 端口 → Domain 调用」的适配，端口全部由调用方注入。

import {
  canUsePerpChartCanvas as domainCanUsePerpChartCanvas,
  ensurePerpChartCanvasState as domainEnsurePerpChartCanvasState,
  drawPerpCandleCanvas as domainDrawPerpCandleCanvas,
  renderPerpChartHost as domainRenderPerpChartHost
} from '../../domain/perps/chart-canvas-renderer.mjs';

const getDoc = () => (typeof document !== 'undefined' ? document : null);
const getWin = () => (typeof window !== 'undefined' ? window : null);

/**
 * 装配 Perps Canvas 宿主适配层。
 * @param {object} ports getState / peer(name)
 * @returns {object} 与迁移前 PERPS_CHART_CANVAS_API 同名同形的业务入口。
 */
export function createPerpsChartCanvasFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const getState = typeof p.getState === 'function' ? p.getState : () => ({});
  const peer = (name) => (typeof p.peer === 'function' ? p.peer(name) : null);

  function hasPreactStage() {
    const probe = peer('canUsePreactChartStage');
    return typeof probe === 'function' ? Boolean(probe()) : false;
  }

  function canUsePerpChartCanvas() {
    return domainCanUsePerpChartCanvas(getDoc());
  }

  function ensurePerpChartCanvasState(canvasHost, cachedRect = null, skipResize = false) {
    return domainEnsurePerpChartCanvasState(canvasHost, {
      cachedRect,
      skipResize,
      doc: getDoc(),
      win: getWin(),
      hasPreactStage: hasPreactStage()
    });
  }

  function drawPerpCandleCanvas(canvasHost, candles, market = null, selectedIdx = null, opts = null) {
    const st = getState();
    return domainDrawPerpCandleCanvas(canvasHost, candles, market, selectedIdx, Object.assign({}, opts || {}, {
      perp: (st && st.perp) || {},
      doc: getDoc(),
      win: getWin(),
      hasPreactStage: hasPreactStage()
    }));
  }

  function renderPerpChartHost(canvasHost, candles, market = null, selectedIdx = null, forceRedraw = false) {
    const st = getState();
    domainRenderPerpChartHost(canvasHost, candles, market, selectedIdx, forceRedraw, {
      perp: (st && st.perp) || {},
      lang: st && st.lang,
      doc: getDoc(),
      win: getWin(),
      hasPreactStage: hasPreactStage(),
      renderSvg: (...args) => peer('renderPerpCandleSvg')?.(...args),
      visibleLength: (list) => {
        const visible = peer('getVisiblePerpCandles');
        return visible ? visible(list).length : 0;
      }
    });
  }

  return {
    canUsePerpChartCanvas,
    ensurePerpChartCanvasState,
    drawPerpCandleCanvas,
    renderPerpChartHost
  };
}
