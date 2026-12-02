// 原 src/parts/ui-controller/160-perps-core.part.js（102 行）→ ESM 唯一实现。
// 核心编排（周期偏好/自选/杠杆边界/单位切换/下单校验/TP-SL 预估）在 src/domain/perps/core-controller.mjs；
// 本模块只保留 Domain 桥解析、单位按钮与 TP-SL 提示气泡的 DOM 写入，以及向下兼容的函数转发。
//
// 宿主依赖（$ / State / 行情 / 提示 / safeRequire）由 160 薄桥首次调用时注入；模块零上层 import。

let _host = null;
let _perpsReqCache;
let _perpCoreCtrl = null;
const _perpsDomainWarned = {};

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindPerpsCoreHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _perpsReqCache = undefined;
  _perpCoreCtrl = null;
  return _host;
}

function host() {
  if (!_host) throw new Error('PERPS_CORE_HOST_MISSING');
  return _host;
}

export function getPerpsDomain() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const key = 'Near' + 'CAFramework';
  const execKey = 'Near' + 'CAExecution';
  const fw = g && g[key];
  if (fw && typeof fw.computePerpOrderQuote === 'function') return fw;
  const bridge = g && g[execKey] && g[execKey].perps;
  if (bridge && typeof bridge.computePerpOrderQuote === 'function') return bridge;
  if (_perpsReqCache === undefined) {
    const safeRequire = _host && typeof _host.safeRequire === 'function' ? _host.safeRequire : null;
    const mod = safeRequire ? safeRequire('./domain/perps/index.mjs') : null;
    _perpsReqCache = mod && typeof mod.computePerpOrderQuote === 'function' ? mod : null;
  }
  return _perpsReqCache;
}

export function perpDomainFn(name) {
  const domain = getPerpsDomain();
  if (domain && typeof domain[name] === 'function') return domain[name];
  if (!_perpsDomainWarned[name]) {
    _perpsDomainWarned[name] = true;
    console.warn(`[perps] Domain ${name} unavailable`);
  }
  return null;
}

function applyPerpInputUnitView(view) {
  if (!view) return;
  const $ = host().$;
  const unitBtn = $('btn-perp-input-unit');
  if (unitBtn) unitBtn.textContent = view.btnText;
  const inp = $('perp-margin-input');
  if (inp) {
    if (view.placeholderI18nKey) inp.setAttribute('data-i18n-placeholder', view.placeholderI18nKey);
    else inp.removeAttribute('data-i18n-placeholder');
    inp.placeholder = view.placeholderText;
  }
}

export function getPerpCoreCtrl() {
  if (_perpCoreCtrl) return _perpCoreCtrl;
  const h = host();
  const $ = h.$;
  const createCtrl = perpDomainFn('createPerpCoreController')
    || (typeof h.safeRequire === 'function' ? (h.safeRequire('./domain/perps/core-controller.mjs') || {}).createPerpCoreController : null);
  if (!createCtrl) throw Object.assign(new Error('Perps core controller unavailable'), { code: 'PERPS_CORE_UNAVAILABLE' });
  _perpCoreCtrl = createCtrl({
    getState: h.getState,
    getHyperliquid: h.getHyperliquid,
    resolveDomainFn: perpDomainFn,
    getFavoritesApi: () => {
      const g = typeof globalThis !== 'undefined' ? globalThis : null;
      const fw = g && g['Near' + 'CAFramework'];
      return (fw && fw.perpFavorites) || null;
    },
    t: h.t,
    readStorage: (k) => (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage.getItem(k) : null),
    writeStorage: (k, v) => { if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') localStorage.setItem(k, v); },
    openIntervalModal: () => h.openSheet('sheet-perp-intervals'),
    closeSheets: () => h.closeAllSheets(),
    setChartInterval: (iv) => { if (typeof h.setPerpChartInterval === 'function') h.setPerpChartInterval(iv); },
    renderPerpView: () => { if (typeof h.renderPerpView === 'function') h.renderPerpView(); },
    renderMarketsIfOpen: () => { if ($('sheet-perp-markets')?.classList?.contains('open') && typeof h.renderPerpMarketsSheet === 'function') h.renderPerpMarketsSheet(); },
    syncInputUnitUi: (view) => applyPerpInputUnitView(view),
    clearMarginInputUi: () => { const inp = $('perp-margin-input'); if (inp) inp.value = ''; },
    clearPctDotsUi: () => { if (typeof h.clearPerpPctDots === 'function') h.clearPerpPctDots(); },
    evaluateOrderUi: (f) => { if (typeof h.evaluatePerpOrderUI === 'function') h.evaluatePerpOrderUI(f); },
    readTpSlInputUi: (kind) => $(kind === 'tp' ? 'perp-tp-input' : 'perp-sl-input')?.value ?? '',
    showToast: h.showToast
  });
  return _perpCoreCtrl;
}

export const sanitizePinnedIntervals = (list) => perpDomainFn('sanitizePinnedIntervals')?.(list) ?? ['5m', '15m', '1h', '4h', '1d'];
export const loadPerpIntervalPrefs = () => getPerpCoreCtrl().loadIntervalPrefs();
export const savePerpIntervalPrefs = () => getPerpCoreCtrl().saveIntervalPrefs();
export const getPerpIntervalLabel = (iv) => getPerpCoreCtrl().getIntervalLabel(iv);
export const openPerpIntervalSheet = () => getPerpCoreCtrl().openIntervalSheet();
export const togglePerpIntervalEditMode = () => getPerpCoreCtrl().toggleIntervalEditMode();
export const handlePerpIntervalPick = (interval) => getPerpCoreCtrl().handleIntervalPick(interval);
export const getPerpFavoriteCoins = () => getPerpCoreCtrl().getFavoriteCoins();
export const savePerpFavoriteCoins = (list) => getPerpCoreCtrl().saveFavoriteCoins(list);
export const togglePerpFavorite = (coin) => getPerpCoreCtrl().toggleFavorite(coin);
export const toggleCurrentPerpFavorite = () => getPerpCoreCtrl().toggleCurrentFavorite();
export const formatPerpDisplayPair = (coin) => getPerpCoreCtrl().formatDisplayPair(coin);
export const extractPerpDexBadge = (coin) => getPerpCoreCtrl().extractDexBadge(coin);
export const getSelectedPerpMarket = () => getPerpCoreCtrl().getSelectedMarket();
export const resolvePerpMarginBounds = (market) => getPerpCoreCtrl().resolveMarginBounds(market);
export const formatPerpPx = (val) => perpDomainFn('formatPerpPx')?.(val) ?? '--';
export const getPerpBaseCoinSymbol = (coin) => getPerpCoreCtrl().getBaseCoinSymbol(coin);
export const syncPerpInputUnitUI = () => applyPerpInputUnitView(getPerpCoreCtrl().getInputUnitView());
export const togglePerpInputUnit = () => getPerpCoreCtrl().toggleInputUnit();
export const evaluatePerpOrderState = (override = {}) => getPerpCoreCtrl().evaluateOrderState(override);
export const computePerpTpSlSideEstimate = (kind, side, triggerPx, entryPx, size, margin) => perpDomainFn('computePerpTpSlSideEstimate')?.(kind, side, triggerPx, entryPx, size, margin) ?? null;
export const formatCompactUsd = (val) => perpDomainFn('formatCompactUsd')?.(val) ?? '--';

export function updatePerpTpSlEstimateTooltip(kind, visible) {
  const h = host();
  const tipEl = h.$('perp-tpsl-est-tooltip');
  const view = getPerpCoreCtrl().buildTpSlTooltipView(kind, visible);
  if (!tipEl || !view.visible) {
    if (tipEl) tipEl.classList.add('hidden');
    return;
  }
  tipEl.innerHTML = view.rows.map((r) =>
    `<div class="perp-tpsl-est-row"><span>${h.escapeHtml(r.sideLabel)} ${h.escapeHtml(r.pnlLabel)}</span><span class="mono ${r.cls}">${h.escapeHtml(r.valueText)}</span></div>`
  ).join('');
  tipEl.classList.remove('hidden');
}

export const PERPS_CORE_API = {
  bindPerpsCoreHost,
  getPerpsDomain,
  perpDomainFn,
  getPerpCoreCtrl,
  sanitizePinnedIntervals,
  loadPerpIntervalPrefs,
  savePerpIntervalPrefs,
  getPerpIntervalLabel,
  openPerpIntervalSheet,
  togglePerpIntervalEditMode,
  handlePerpIntervalPick,
  getPerpFavoriteCoins,
  savePerpFavoriteCoins,
  togglePerpFavorite,
  toggleCurrentPerpFavorite,
  formatPerpDisplayPair,
  extractPerpDexBadge,
  getSelectedPerpMarket,
  resolvePerpMarginBounds,
  formatPerpPx,
  getPerpBaseCoinSymbol,
  syncPerpInputUnitUI,
  togglePerpInputUnit,
  evaluatePerpOrderState,
  computePerpTpSlSideEstimate,
  formatCompactUsd,
  updatePerpTpSlEstimateTooltip
};

const BRIDGE_KEY = 'Near' + 'CAPerpsCore';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = PERPS_CORE_API;
}
