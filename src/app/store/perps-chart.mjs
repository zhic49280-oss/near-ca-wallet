// UI 层 · Perps K 线图表适配（原 src/app/legacy/modules/perps-chart.mjs 的最终落点）。
//
// 分层归属：
// - 几何 / 窗口 / 降采样 / 时间格式化在 ../domain/perps/chart.mjs；
// - SVG 场景与序列化在 ../domain/perps/chart-svg-scene.mjs + chart-svg-markup.mjs；
// - 触摸/十字线/长按交互在 ../domain/perps/chart-controller.mjs。
// 本模块只做「State → Domain → DOM / Preact 舞台」的适配，端口全部由调用方注入。

import * as perpsDomain from '../../domain/perps/index.mjs';
import {
  resolvePerpChartWindow,
  formatPerpCandleTime as domainFormatPerpCandleTime,
  formatPerpAxisTime as domainFormatPerpAxisTime
} from '../../domain/perps/chart.mjs';
import {
  PERP_CHART_EMPTY_HTML,
  buildPerpSvgScene
} from '../../domain/perps/chart-svg-scene.mjs';
import {
  buildPerpSvgFragments,
  buildPerpCandleHudFallbackHtml
} from '../../domain/perps/chart-svg-markup.mjs';
import { createPerpChartController } from '../../domain/perps/chart-controller.mjs';

/** 按名字取 Domain 常量（与迁移前 perpDomainConst 语义一致）。 */
export function perpDomainConst(name, fallback) {
  const value = perpsDomain[name];
  return value === undefined ? fallback : value;
}

/**
 * 装配 Perps 图表适配层。
 * @param {object} ports $ / getState / getSelectedPerpMarket / t / formatPerpPx / formatBal /
 *   formatCompactUsd / peer(name) / getChartHudMounter()（返回 Preact 挂载函数或 null）
 * @returns {object} 与迁移前 PERPS_CHART_API 同名同形的业务入口。
 */
export function createPerpsChartFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const $ = typeof p.$ === 'function' ? p.$ : () => null;
  const getState = typeof p.getState === 'function' ? p.getState : () => ({});
  const peer = (name) => (typeof p.peer === 'function' ? p.peer(name) : null);
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  let _perpChartController = null;

  function getPerpChartWindow(candles) {
    const st = getState();
    return resolvePerpChartWindow({
      candles,
      visibleCount: st.perp && st.perp.chartVisibleCount,
      offsetFromEnd: st.perp && st.perp.chartOffsetFromEnd
    });
  }

  function getVisiblePerpCandles(candles) {
    return getPerpChartWindow(candles).list;
  }

  function formatPerpCandleTime(ts, interval = null) {
    return domainFormatPerpCandleTime(ts, interval);
  }

  function formatPerpAxisTime(ts, interval = null, showYear = false) {
    return domainFormatPerpAxisTime(ts, interval, showYear);
  }

  function getChartHudMounter() {
    const mounter = typeof p.getChartHudMounter === 'function' ? p.getChartHudMounter() : null;
    return typeof mounter === 'function' ? mounter : null;
  }

  function canUsePreactChartStage() {
    return Boolean(getChartHudMounter());
  }

  function onPerpChartStageReady() {
    const chartHost = $('perp-chart-svg');
    const st = getState();
    if (!chartHost || !st || !st.perp) return;
    const selIdx = Number.isInteger(st.perp.inspectedCandleIdx) ? st.perp.inspectedCandleIdx : null;
    peer('renderPerpChartHost')?.(chartHost, st.perp.candles, p.getSelectedPerpMarket?.(), selIdx, true);
    peer('bindPerpChartGestures')?.();
  }

  function renderPerpCandleDetailBar(candles, selectedIdx = null) {
    const el = $('perp-candle-detail');
    if (!el) return;
    const st = getState();
    const curIv = (st && st.perp && st.perp.chartInterval) || '15m';
    const list = getVisiblePerpCandles(candles);
    const isInspecting = Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < list.length;
    const dockSide = isInspecting && selectedIdx < list.length / 2 ? 'right' : 'left';
    el.classList.toggle('hidden', !isInspecting);
    el.classList.toggle('is-inspecting', isInspecting);
    const mounter = getChartHudMounter();
    if (mounter && mounter(el, {
      candles: list,
      selectedIdx: isInspecting ? selectedIdx : null,
      dockSide,
      isEn: st.lang === 'en',
      interval: curIv,
      formatPerpPx: p.formatPerpPx,
      formatBal: p.formatBal,
      formatCompactUsd: p.formatCompactUsd,
      formatPerpCandleTime,
      onStageReady: onPerpChartStageReady
    })) {
      return;
    }
    if (!isInspecting) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = buildPerpCandleHudFallbackHtml({
      candle: list[selectedIdx],
      selectedIdx,
      dockSide,
      interval: curIv,
      t,
      formatPerpPx: p.formatPerpPx,
      formatBal: p.formatBal,
      formatCompactUsd: p.formatCompactUsd
    });
  }

  function serializePerpCandleSvg(scene) {
    const { openTag, parts, closeTag } = buildPerpSvgFragments(scene);
    return openTag + parts.join('') + closeTag;
  }

  function renderPerpCandleSvg(candles, market = null, selectedIdx = null, renderOpts = null) {
    const st = getState();
    const scene = buildPerpSvgScene({
      candles,
      market,
      selectedIdx,
      renderOpts,
      visibleCount: st && st.perp && st.perp.chartVisibleCount,
      offsetFromEnd: st && st.perp && st.perp.chartOffsetFromEnd,
      interval: (st && st.perp && st.perp.chartInterval) || '15m',
      nowYear: new Date().getFullYear()
    });
    if (!scene || scene.empty) return PERP_CHART_EMPTY_HTML;
    return serializePerpCandleSvg(scene);
  }

  function getPerpChartController() {
    if (_perpChartController) return _perpChartController;
    _perpChartController = createPerpChartController({
      getState,
      getMarket: p.getSelectedPerpMarket,
      getHost: () => $('perp-chart-svg'),
      renderDetailBar: renderPerpCandleDetailBar,
      canUseCanvas: () => {
        const can = peer('canUsePerpChartCanvas');
        return typeof can === 'function' && can();
      },
      drawCanvas: (...args) => {
        const draw = peer('drawPerpCandleCanvas');
        return draw ? draw(...args) : false;
      },
      renderSvg: renderPerpCandleSvg,
      backfillOlderCandles: () => {
        const backfill = peer('loadOlderPerpCandlesAsync');
        return backfill ? backfill() : Promise.resolve();
      }
    });
    return _perpChartController;
  }

  function updatePerpCrosshairOverlay(chartHost, candles, selectedIdx) {
    return getPerpChartController().updateCrosshairOverlay(chartHost, candles, selectedIdx);
  }

  function inspectPerpCandle(idx, fromTouch = false) {
    getPerpChartController().inspectCandle(idx, fromTouch);
  }

  function clearPerpCandleInspection() {
    return getPerpChartController().clearInspection();
  }

  function bindPerpChartOutsideDismiss() {
    getPerpChartController().bindOutsideDismiss();
  }

  function stopPerpChartMotion() {
    getPerpChartController().stopMotion();
  }

  function bindPerpChartGestures() {
    getPerpChartController().bindGestures();
  }

  return {
    getPerpChartWindow,
    getVisiblePerpCandles,
    formatPerpCandleTime,
    formatPerpAxisTime,
    perpDomainConst,
    canUsePreactChartStage,
    onPerpChartStageReady,
    renderPerpCandleDetailBar,
    serializePerpCandleSvg,
    renderPerpCandleSvg,
    getPerpChartController,
    updatePerpCrosshairOverlay,
    inspectPerpCandle,
    clearPerpCandleInspection,
    bindPerpChartOutsideDismiss,
    stopPerpChartMotion,
    bindPerpChartGestures
  };
}
