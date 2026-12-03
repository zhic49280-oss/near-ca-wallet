// UI 层 · 导航表面宿主装配（原 src/app/legacy/surface/navigation.mjs 的最终落点）。
// 唯一实现：src/app/store/navigation.mjs（Domain 规则在 domain/wallet/navigation-flow.mjs 与
// domain/ui/navigation.mjs）。本模块只做「宿主端口注入 + 同名转发」；跨 surface 能力由组合根
// （src/app/composition/nearca-ui.mjs）通过 installNavigationHostPorts 注入，避免 store ↔ surface 成环。
// shared.contactsPickerTarget / _sheetScrollPositions 留在本模块作用域，供其它 surface 直接读写。

import {
  ensureFeatureLoaded,
  ensureSheetFeatureLoaded,
  ensureTabFeatureLoaded,
  FEATURE_BY_SHEET,
  FEATURE_BY_TAB,
  isFeatureDomCommitted,
  isFeatureLoaded,
  whenFeatureDomCommitted
} from './feature-loader.mjs';
import { mountPanel } from './mount-panel.mjs';
import { clearPanelProps } from './useWalletStore.js';
import { SendFeeSummaryPanel } from '../components/SendReceivePanels.jsx';
import { shared } from './legacy-shared-state.mjs';
import { $, dismissConfirmDialog, getState, resetFormFields, showToast, unmountPreactContainer } from './legacy-core.mjs';
import * as navigationModule from './navigation.mjs';

const root = globalThis;

let _ports = Object.create(null);
export function installNavigationHostPorts(next) {
  _ports = next && typeof next === 'object' ? next : Object.create(null);
  return _ports;
}
export function patchNavigationHostPorts(next) {
  if (next && typeof next === 'object') Object.assign(_ports, next);
  return _ports;
}
const portFn = (name) => {
  const fn = _ports[name];
  return typeof fn === 'function' ? fn : null;
};
const port = (name) => function navigationPortCall(...args) {
  const fn = portFn(name);
  return fn ? fn(...args) : undefined;
};
const portValue = (name, fallback = null) => {
  const fn = portFn(name);
  return fn ? fn() : fallback;
};

const renderAll = port('renderAll');
const renderSwapView = port('renderSwapView');
const renderLimitOrderView = port('renderLimitOrderView');
const rejectDAppApproval = port('rejectDAppApproval');
const stopQrScannerStream = port('stopQrScannerStream');
const clearBackupAutoHideTimer = port('clearBackupAutoHideTimer');
const renderOnboardingVisibility = port('renderOnboardingVisibility');
const stopPerpChartMotion = port('stopPerpChartMotion');
const stopPerpLiveFeed = port('stopPerpLiveFeed');
const setSwapPanelMode = port('setSwapPanelMode');
const scheduleSwapQuote = port('scheduleSwapQuote');
const renderPerpView = port('renderPerpView');
const refreshPerpDataAsync = port('refreshPerpDataAsync');
const renderEarnView = port('renderEarnView');
const ensureStakingMetricsFresh = port('ensureStakingMetricsFresh');
const renderHubView = port('renderHubView');
const renderWalletView = port('renderWalletView');
const closeTxFlowModal = port('closeTxFlowModal');
const isTxFlowBusy = port('isTxFlowBusy');

let _sheetScrollPositions = null;

const __navFramework = {
  clearPanelProps,
  mountSendFeeSummaryPanel: (containerEl, props = {}) => mountPanel(containerEl, SendFeeSummaryPanel, props)
};

let __navBound = false;
function __navApi() {
  return navigationModule.NAVIGATION_API || navigationModule;
}
function __nav() {
  const api = __navApi();
  if (!api) throw new Error('[nav] navigation module unavailable (src/app/store/navigation.mjs)');
  if (!__navBound) {
    __navBound = true;
    const fn = (n) => (typeof n === 'function' ? n : null);
    api.bindNavigationHost({
      $, getState, showToast, renderAll,
      getFramework: () => __navFramework,
      dismissConfirmDialog: fn(typeof dismissConfirmDialog === 'function' ? dismissConfirmDialog : null),
      closeTxFlowModal: fn(typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
      isTxFlowBusy: fn(typeof isTxFlowBusy === 'function' ? isTxFlowBusy : null),
      stopQrScannerStream: fn(typeof stopQrScannerStream === 'function' ? stopQrScannerStream : null),
      rejectDAppApproval: fn(typeof rejectDAppApproval === 'function' ? rejectDAppApproval : null),
      clearBackupAutoHideTimer: fn(typeof clearBackupAutoHideTimer === 'function' ? clearBackupAutoHideTimer : null),
      unmountPreactContainer: fn(typeof unmountPreactContainer === 'function' ? unmountPreactContainer : null),
      resetFormFields: fn(typeof resetFormFields === 'function' ? resetFormFields : null),
      renderOnboardingVisibility: fn(typeof renderOnboardingVisibility === 'function' ? renderOnboardingVisibility : null),
      stopPerpChartMotion: fn(typeof stopPerpChartMotion === 'function' ? stopPerpChartMotion : null),
      stopPerpLiveFeed: fn(typeof stopPerpLiveFeed === 'function' ? stopPerpLiveFeed : null),
      setSwapPanelMode: fn(typeof setSwapPanelMode === 'function' ? setSwapPanelMode : null),
      scheduleSwapQuote: fn(typeof scheduleSwapQuote === 'function' ? scheduleSwapQuote : null),
      renderPerpView: fn(typeof renderPerpView === 'function' ? renderPerpView : null),
      refreshPerpDataAsync: fn(typeof refreshPerpDataAsync === 'function' ? refreshPerpDataAsync : null),
      renderEarnView: fn(typeof renderEarnView === 'function' ? renderEarnView : null),
      ensureStakingMetricsFresh: fn(typeof ensureStakingMetricsFresh === 'function' ? ensureStakingMetricsFresh : null),
      renderHubView: fn(typeof renderHubView === 'function' ? renderHubView : null),
      renderWalletView: fn(typeof renderWalletView === 'function' ? renderWalletView : null),
      dapp: () => portValue('getDappSession'),
      clearContactsPickerTarget: () => { shared.contactsPickerTarget = null; },
      resetBackupState: () => { if (typeof shared.backupRevealActive !== 'undefined') shared.backupRevealActive = false; if (typeof shared.lastBackupRows !== 'undefined') shared.lastBackupRows = null; },
      clearCrossQuoteTimer: () => { if (typeof shared.sendCrossQuoteTimer !== 'undefined' && shared.sendCrossQuoteTimer) { clearTimeout(shared.sendCrossQuoteTimer); shared.sendCrossQuoteTimer = null; } },
      isLangRenderBound: () => Boolean(portValue('isLangRenderBound', false)),
      setSheetScrollPositions: (v) => { _sheetScrollPositions = v; }
    });
  }
  return api;
}

function bindAllBottomSheetHandleGestures() { return __nav().bindAllBottomSheetHandleGestures(); }
function updateVisualViewportVars() { return __nav().updateVisualViewportVars(); }
function syncSheetScrollLock() { return __nav().syncSheetScrollLock(); }
// core（000）不静态 import 本模块（避免 ESM 环在 core 求值前跑到别的模块）；这里注册回去。
if (root) root.__NEARCA_SYNC_SHEET_SCROLL__ = syncSheetScrollLock;
function saveSheetScrollPosition(sheetId) { return __nav().saveSheetScrollPosition(sheetId); }
function applySheetScrollPosition(sheetId, top = 0) { return __nav().applySheetScrollPosition(sheetId, top); }
function ensureSheetInteractionGuards() { return __nav().ensureSheetInteractionGuards(); }
const SHEET_GROUP_FEATURES = new Set(['perps', 'earn', 'hub-tools']);

function openSheet(sheetId, opts = {}) {
  const feature = FEATURE_BY_SHEET[sheetId];
  const sheetDomReady = !SHEET_GROUP_FEATURES.has(feature)
    || isFeatureDomCommitted(`sheet:${feature}`)
    || Boolean(typeof $ === 'function' && $(sheetId));
  if (feature && (!isFeatureLoaded(feature) || !sheetDomReady)) {
    return ensureSheetFeatureLoaded(sheetId)
      .then(() => (SHEET_GROUP_FEATURES.has(feature) ? whenFeatureDomCommitted(`sheet:${feature}`) : Promise.resolve()))
      .then(() => __nav().openSheet(sheetId, opts));
  }
  return __nav().openSheet(sheetId, opts);
}
function closeAllSheets() { return __nav().closeAllSheets(); }
function switchTab(tab) {
  const res = __nav().switchTab(tab);
  const st = typeof getState === 'function' ? getState() : null;
  const swapMode = st && st.swap ? String(st.swap.panelMode || 'market') : 'market';
  const tabFeature = FEATURE_BY_TAB[tab];
  const needSwap = tab === 'swap' && (!isFeatureLoaded('swap') || !isFeatureDomCommitted('tab:swap') || (swapMode === 'limit' && (!isFeatureLoaded('limit') || !isFeatureDomCommitted('tab:limit'))));
  const needPerp = tab === 'perp' && (!isFeatureLoaded('perps') || !isFeatureDomCommitted('tab:perps'));
  const needEarn = tab === 'earn' && (!isFeatureLoaded('earn') || !isFeatureDomCommitted('tab:earn'));
  const needHub = tab === 'hub' && (!isFeatureLoaded('hub-tools') || !isFeatureDomCommitted('tab:hub-tools'));
  // 渲染动作必须与「是否刚加载」解耦：功能页可能在其它入口（预热 / 面板跳转 / 恢复）已加载并提交过，
  // 此时切到该 tab 仍要跑一次渲染编排，否则页面停在只有外壳、没有数据的空壳。
  const renderActiveTab = () => {
    const cur = typeof getState === 'function' ? getState() : null;
    if (!cur || cur.activeTab !== tab) return;
    const viewEl = typeof $ === 'function' ? $(`view-${tab}`) : null;
    if (viewEl && viewEl.classList) viewEl.classList.remove('hidden');
    if (tab === 'swap') {
      if (cur.swap && cur.swap.panelMode === 'limit') {
        setSwapPanelMode('limit');
        renderLimitOrderView();
      } else {
        renderSwapView();
        scheduleSwapQuote();
      }
    } else if (tab === 'perp') {
      renderPerpView();
      refreshPerpDataAsync(false);
    } else if (tab === 'earn') {
      renderEarnView();
      ensureStakingMetricsFresh(false);
    } else if (tab === 'hub') {
      renderHubView();
    }
  };
  if (needSwap || needPerp || needEarn || needHub) {
    ensureTabFeatureLoaded(tab, { swapPanelMode: swapMode })
      .then(() => whenFeatureDomCommitted(`tab:${tabFeature}`))
      .then(() => (tab === 'swap' && swapMode === 'limit' ? whenFeatureDomCommitted('tab:limit') : Promise.resolve()))
      .then(renderActiveTab)
      .catch(() => {});
  } else if (tabFeature) {
    try { renderActiveTab(); } catch (_) { /* 渲染异常不得阻断 tab 切换 */ }
  }
  return res;
}
function goBackTab() { return __nav().goBackTab(); }
if (typeof window !== 'undefined') window.goBackTab = goBackTab;
function toggleLanguage() { return __nav().toggleLanguage(); }

export { _sheetScrollPositions, __navBound, __navApi, __nav, bindAllBottomSheetHandleGestures, updateVisualViewportVars, syncSheetScrollLock, saveSheetScrollPosition, applySheetScrollPosition, ensureSheetInteractionGuards, openSheet, closeAllSheets, switchTab, goBackTab, toggleLanguage };
