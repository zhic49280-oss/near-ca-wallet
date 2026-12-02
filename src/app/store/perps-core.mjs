// UI 层 · Perps 核心壳（原 src/app/legacy/modules/perps-core.mjs 的最终落点）。
//
// 分层归属：
// - 纯编排（周期偏好 / 自选 / 杠杆边界 / 单位切换 / 下单校验 / TP-SL 预估）在
//   ../domain/perps/core-controller.mjs；
// - 本模块只做「Domain 控制器 + 宿主端口 + 两处 DOM 写入（单位按钮、TP-SL 气泡）」的装配。
// 全部 Domain 能力走静态 import；迁移前的 safeRequire / 旧全局桥回退已删除。

import * as perpsDomain from '../../domain/perps/index.mjs';
import { createPerpCoreController } from '../../domain/perps/core-controller.mjs';
import {
  sanitizePinnedIntervals as domainSanitizePinnedIntervals,
  formatPerpPx as domainFormatPerpPx,
  computePerpTpSlSideEstimate as domainComputePerpTpSlSideEstimate,
  formatCompactUsd as domainFormatCompactUsd
} from '../../domain/perps/format.mjs';
import { perpFavoritesApi } from './usePerpFavorites.js';

const _domainWarned = {};

/** 同一份 Domain 命名空间（供旧表面转发；新代码直接 import 具体函数）。 */
export function getPerpsDomain() {
  return perpsDomain;
}

/** 按名字取 Domain 函数：缺失只告警一次并返回 null（fail-closed，不造兜底逻辑）。 */
export function perpDomainFn(name) {
  const fn = perpsDomain[name];
  if (typeof fn === 'function') return fn;
  if (!_domainWarned[name]) {
    _domainWarned[name] = true;
    console.warn(`[perps] Domain ${name} unavailable`);
  }
  return null;
}

function readLocalStorage(key) {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
      ? localStorage.getItem(key)
      : null;
  } catch (_) {
    return null;
  }
}

function writeLocalStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(key, value);
    }
  } catch (_) {}
}

/**
 * 装配 Perps 核心壳。
 * @param {object} ports $ / getState / getHyperliquid / t / showToast / openIntervalModal / resolveDomainFn /
 *   closeSheets / setChartInterval / renderPerpView / renderMarketsIfOpen /
 *   readStorage / writeStorage / clearPerpPctDots / evaluatePerpOrderUi
 * @returns {object} 与迁移前 PERPS_CORE_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createPerpsCoreFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const $ = typeof p.$ === 'function' ? p.$ : () => null;
  const getState = typeof p.getState === 'function' ? p.getState : () => ({ perp: {} });
  let ctrl = null;

  /** 单位按钮 / 保证金输入框的唯一 DOM 写入口（视图模型来自 Domain）。 */
  function applyPerpInputUnitView(view) {
    if (!view) return;
    const unitBtn = $('btn-perp-input-unit');
    if (unitBtn) unitBtn.textContent = view.btnText;
    const inp = $('perp-margin-input');
    if (inp) {
      if (view.placeholderI18nKey) inp.setAttribute('data-i18n-placeholder', view.placeholderI18nKey);
      else inp.removeAttribute('data-i18n-placeholder');
      inp.placeholder = view.placeholderText;
    }
  }

  function getPerpCoreCtrl() {
    if (ctrl) return ctrl;
    ctrl = createPerpCoreController({
      getState,
      getHyperliquid: p.getHyperliquid,
      getFavoritesApi: () => perpFavoritesApi,
      resolveDomainFn: typeof p.resolveDomainFn === 'function' ? p.resolveDomainFn : perpDomainFn,
      t: p.t,
      readStorage: typeof p.readStorage === 'function' ? p.readStorage : readLocalStorage,
      writeStorage: typeof p.writeStorage === 'function' ? p.writeStorage : writeLocalStorage,
      openIntervalModal: p.openIntervalModal,
      closeSheets: p.closeSheets,
      setChartInterval: p.setChartInterval,
      renderPerpView: p.renderPerpView,
      renderMarketsIfOpen: p.renderMarketsIfOpen,
      syncInputUnitUi: applyPerpInputUnitView,
      clearMarginInputUi: () => {
        const inp = $('perp-margin-input');
        if (inp) inp.value = '';
      },
      clearPctDotsUi: p.clearPerpPctDots,
      evaluateOrderUi: p.evaluatePerpOrderUi,
      readTpSlInputUi: (kind) => $(kind === 'tp' ? 'perp-tp-input' : 'perp-sl-input')?.value ?? '',
      showToast: p.showToast
    });
    return ctrl;
  }

  function updatePerpTpSlEstimateTooltip(kind, visible) {
    const tipEl = $('perp-tpsl-est-tooltip');
    const view = getPerpCoreCtrl().buildTpSlTooltipView(kind, visible);
    if (!tipEl || !view.visible) {
      if (tipEl) tipEl.classList.add('hidden');
      return;
    }
    const escapeHtml = typeof p.escapeHtml === 'function' ? p.escapeHtml : (s) => String(s ?? '');
    tipEl.innerHTML = view.rows.map((r) =>
      `<div class="perp-tpsl-est-row"><span>${escapeHtml(r.sideLabel)} ${escapeHtml(r.pnlLabel)}</span><span class="mono ${r.cls}">${escapeHtml(r.valueText)}</span></div>`
    ).join('');
    tipEl.classList.remove('hidden');
  }

  return {
    getPerpsDomain,
    perpDomainFn,
    getPerpCoreCtrl,
    sanitizePinnedIntervals: (list) => domainSanitizePinnedIntervals(list) ?? ['5m', '15m', '1h', '4h', '1d'],
    loadPerpIntervalPrefs: () => getPerpCoreCtrl().loadIntervalPrefs(),
    savePerpIntervalPrefs: () => getPerpCoreCtrl().saveIntervalPrefs(),
    getPerpIntervalLabel: (iv) => getPerpCoreCtrl().getIntervalLabel(iv),
    openPerpIntervalSheet: () => getPerpCoreCtrl().openIntervalSheet(),
    togglePerpIntervalEditMode: () => getPerpCoreCtrl().toggleIntervalEditMode(),
    handlePerpIntervalPick: (interval) => getPerpCoreCtrl().handleIntervalPick(interval),
    getPerpFavoriteCoins: () => getPerpCoreCtrl().getFavoriteCoins(),
    savePerpFavoriteCoins: (list) => getPerpCoreCtrl().saveFavoriteCoins(list),
    togglePerpFavorite: (coin) => getPerpCoreCtrl().toggleFavorite(coin),
    toggleCurrentPerpFavorite: () => getPerpCoreCtrl().toggleCurrentFavorite(),
    formatPerpDisplayPair: (coin) => getPerpCoreCtrl().formatDisplayPair(coin),
    extractPerpDexBadge: (coin) => getPerpCoreCtrl().extractDexBadge(coin),
    getSelectedPerpMarket: () => getPerpCoreCtrl().getSelectedMarket(),
    resolvePerpMarginBounds: (market) => getPerpCoreCtrl().resolveMarginBounds(market),
    formatPerpPx: (val) => domainFormatPerpPx(val) ?? '--',
    getPerpBaseCoinSymbol: (coin) => getPerpCoreCtrl().getBaseCoinSymbol(coin),
    syncPerpInputUnitUI: () => applyPerpInputUnitView(getPerpCoreCtrl().getInputUnitView()),
    togglePerpInputUnit: () => getPerpCoreCtrl().toggleInputUnit(),
    evaluatePerpOrderState: (override = {}) => getPerpCoreCtrl().evaluateOrderState(override),
    computePerpTpSlSideEstimate: (kind, side, triggerPx, entryPx, size, margin) =>
      domainComputePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin) ?? null,
    formatCompactUsd: (val) => domainFormatCompactUsd(val) ?? '--',
    updatePerpTpSlEstimateTooltip
  };
}
