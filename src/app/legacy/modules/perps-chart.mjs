// 原 src/parts/ui-controller/161-perps-chart.part.js（181 行）→ ESM 唯一实现。
// 几何/场景/SVG 属性模板都在 Domain（chart-*.mjs）；本模块只保留「状态 → Domain → DOM/Preact 舞台」的适配。
// 宿主依赖（$ / getState / getPerpsDomain / perpDomainFn / 格式化 / peer）由旧分片薄桥注入。

let _host = null;
let _perpChartController = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindPerpsChartHost(host) {
  _host = host && typeof host === 'object' ? host : null;
  _perpChartController = null;
}

function host() {
  if (!_host) throw new Error('PERPS_CHART_HOST_MISSING');
  return _host;
}

function framework() {
  const scope = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
  const key = 'Near' + 'CAFramework';
  return (scope && scope[key]) || null;
}

export function getPerpChartWindow(candles) {
  const h = host();
  const st = h.getState();
  const resolveWindow = h.perpDomainFn('resolvePerpChartWindow');
  if (resolveWindow) {
    return resolveWindow({
      candles,
      visibleCount: st.perp && st.perp.chartVisibleCount,
      offsetFromEnd: st.perp && st.perp.chartOffsetFromEnd
    });
  }
  const fullList = Array.isArray(candles) ? candles : [];
  const maxVisible = 48;
  const rawOffset = Math.max(0, Math.min(Number(st.perp && st.perp.chartOffsetFromEnd) || 0, Math.max(0, fullList.length - maxVisible)));
  const end = Math.max(0, fullList.length - rawOffset);
  const start = Math.max(0, end - maxVisible);
  return { fullList, start, end, maxVisible, offsetFromEnd: rawOffset, list: fullList.slice(start, end) };
}

export function getVisiblePerpCandles(candles) {
  return getPerpChartWindow(candles).list;
}

export function formatPerpCandleTime(ts, interval = null) {
  const fn = host().perpDomainFn('formatPerpCandleTime');
  if (fn) return fn(ts, interval);
  return Number.isFinite(ts) && ts > 1e9 ? new Date(ts).toLocaleString() : '';
}

export function formatPerpAxisTime(ts, interval = null, showYear = false) {
  const fn = host().perpDomainFn('formatPerpAxisTime');
  if (fn) return fn(ts, interval, showYear);
  return Number.isFinite(ts) && ts > 1e9 ? new Date(ts).toLocaleString() : '';
}

export function perpDomainConst(name, fallback) {
  const domain = typeof host().getPerpsDomain === 'function' ? host().getPerpsDomain() : null;
  const value = domain ? domain[name] : undefined;
  return value === undefined ? fallback : value;
}

export function canUsePreactChartStage() {
  const fw = framework();
  return Boolean(fw && typeof fw.mountPerpChartHudPanel === 'function');
}

export function onPerpChartStageReady() {
  const h = host();
  const chartHost = h.$('perp-chart-svg');
  const st = h.getState();
  if (!chartHost || !st || !st.perp) return;
  const selIdx = Number.isInteger(st.perp.inspectedCandleIdx) ? st.perp.inspectedCandleIdx : null;
  host().peer('renderPerpChartHost')?.(chartHost, st.perp.candles, h.getSelectedPerpMarket(), selIdx, true);
  host().peer('bindPerpChartGestures')?.();
}

export function renderPerpCandleDetailBar(candles, selectedIdx = null) {
  const h = host();
  const el = h.$('perp-candle-detail');
  if (!el) return;
  const st = h.getState();
  const curIv = (st && st.perp && st.perp.chartInterval) || '15m';
  const list = getVisiblePerpCandles(candles);
  const isInspecting = Number.isInteger(selectedIdx) && selectedIdx >= 0 && selectedIdx < list.length;
  const dockSide = isInspecting && selectedIdx < list.length / 2 ? 'right' : 'left';
  el.classList.toggle('hidden', !isInspecting);
  el.classList.toggle('is-inspecting', isInspecting);
  const fw = framework();
  if (fw && typeof fw.mountPerpChartHudPanel === 'function') {
    fw.mountPerpChartHudPanel(el, {
      candles: list,
      selectedIdx: isInspecting ? selectedIdx : null,
      dockSide,
      isEn: st.lang === 'en',
      interval: curIv,
      formatPerpPx: h.formatPerpPx,
      formatBal: h.formatBal,
      formatCompactUsd: h.formatCompactUsd,
      formatPerpCandleTime,
      onStageReady: onPerpChartStageReady
    });
    return;
  }
  if (!isInspecting) {
    el.innerHTML = '';
    return;
  }
  const buildHud = h.perpDomainFn('buildPerpCandleHudFallbackHtml');
  el.innerHTML = buildHud
    ? buildHud({
      candle: list[selectedIdx],
      selectedIdx,
      dockSide,
      interval: curIv,
      t: h.t,
      formatPerpPx: h.formatPerpPx,
      formatBal: h.formatBal,
      formatCompactUsd: h.formatCompactUsd
    })
    : '';
}

export function serializePerpCandleSvg(scene) {
  const build = host().perpDomainFn('buildPerpSvgFragments');
  if (!build) return '';
  const { openTag, parts, closeTag } = build(scene);
  return openTag + parts.join('') + closeTag;
}

export function renderPerpCandleSvg(candles, market = null, selectedIdx = null, renderOpts = null) {
  const h = host();
  const st = h.getState();
  const buildScene = h.perpDomainFn('buildPerpSvgScene');
  const scene = buildScene
    ? buildScene({
      candles,
      market,
      selectedIdx,
      renderOpts,
      visibleCount: st && st.perp && st.perp.chartVisibleCount,
      offsetFromEnd: st && st.perp && st.perp.chartOffsetFromEnd,
      interval: (st && st.perp && st.perp.chartInterval) || '15m',
      nowYear: new Date().getFullYear()
    })
    : null;
  if (!scene || scene.empty) {
    return perpDomainConst('PERP_CHART_EMPTY_HTML', '<div style="text-align:center; padding: 64px 0; font-size: 11.5px; color: var(--text-muted);">--</div>');
  }
  return serializePerpCandleSvg(scene);
}

export function getPerpChartController() {
  if (_perpChartController) return _perpChartController;
  const h = host();
  const createCtrl = h.perpDomainFn('createPerpChartController');
  if (!createCtrl) return null;
  _perpChartController = createCtrl({
    getState: h.getState,
    getMarket: h.getSelectedPerpMarket,
    getHost: () => h.$('perp-chart-svg'),
    renderDetailBar: renderPerpCandleDetailBar,
    canUseCanvas: () => {
      const can = h.peer('canUsePerpChartCanvas');
      return typeof can === 'function' && can();
    },
    drawCanvas: (...args) => {
      const draw = h.peer('drawPerpCandleCanvas');
      return draw ? draw(...args) : false;
    },
    renderSvg: renderPerpCandleSvg,
    backfillOlderCandles: () => {
      const backfill = h.peer('loadOlderPerpCandlesAsync');
      return backfill ? backfill() : Promise.resolve();
    }
  });
  return _perpChartController;
}

export function updatePerpCrosshairOverlay(chartHost, candles, selectedIdx) {
  const ctrl = getPerpChartController();
  return ctrl ? ctrl.updateCrosshairOverlay(chartHost, candles, selectedIdx) : false;
}

export function inspectPerpCandle(idx, fromTouch = false) {
  const ctrl = getPerpChartController();
  if (ctrl) ctrl.inspectCandle(idx, fromTouch);
}

export function clearPerpCandleInspection() {
  const ctrl = getPerpChartController();
  return ctrl ? ctrl.clearInspection() : false;
}

export function bindPerpChartOutsideDismiss() {
  const ctrl = getPerpChartController();
  if (ctrl) ctrl.bindOutsideDismiss();
}

export function stopPerpChartMotion() {
  const ctrl = getPerpChartController();
  if (ctrl) ctrl.stopMotion();
}

export function bindPerpChartGestures() {
  const ctrl = getPerpChartController();
  if (ctrl) ctrl.bindGestures();
}

export const PERPS_CHART_API = {
  bindPerpsChartHost,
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

const BRIDGE_KEY = 'Near' + 'CAPerps' + 'Chart';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = PERPS_CHART_API;
}
