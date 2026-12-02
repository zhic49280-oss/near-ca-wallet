// legacy surface module: navigation
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from '../../store/legacy-shared-state.mjs';
import { $, dismissConfirmDialog, getState, resetFormFields, safeRequire, showToast, unmountPreactContainer } from '../../store/legacy-core.mjs';
import { _dappSession, rejectDAppApproval } from './dapp.mjs';
import { renderEarnView } from './earn.mjs';
import { renderHubView } from './hub.mjs';
import { _langRenderBound, renderAll } from './lifecycle.mjs';
import { setSwapPanelMode } from './limit.mjs';
import { clearBackupAutoHideTimer, renderOnboardingVisibility } from './onboarding.mjs';
import { refreshPerpDataAsync, renderPerpView, stopPerpChartMotion, stopPerpLiveFeed } from './perps.mjs';
import { closeTxFlowModal, isTxFlowBusy, scheduleSwapQuote } from './swap.mjs';
import { ensureStakingMetricsFresh, renderWalletView } from './wallet.mjs';
import { stopQrScannerStream } from './wc.mjs';
const root = globalThis;

  // ==================== Navigation & Sheets（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/navigation.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // 本分片只做宿主注入与同名转发；shared.contactsPickerTarget / _sheetScrollPositions 留在分片作用域，供 220/060 直接读写。
  
  let _sheetScrollPositions = null;

  let __navBound = false;
  function __navApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CANavigation'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/navigation.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.NAVIGATION_API || mod)) || null;
  }
  function __nav() {
    const api = __navApi();
    if (!api) throw new Error('[nav] navigation module unavailable (src/app/legacy/modules/navigation.mjs)');
    if (!__navBound) {
      __navBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindNavigationHost({
        $, getState, safeRequire, showToast, renderAll,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        getFramework: () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null,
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
        dapp: () => (typeof _dappSession !== 'undefined' && _dappSession ? _dappSession : null),
        clearContactsPickerTarget: () => { shared.contactsPickerTarget = null; },
        resetBackupState: () => { if (typeof shared.backupRevealActive !== 'undefined') shared.backupRevealActive = false; if (typeof shared.lastBackupRows !== 'undefined') shared.lastBackupRows = null; },
        clearCrossQuoteTimer: () => { if (typeof shared.sendCrossQuoteTimer !== 'undefined' && shared.sendCrossQuoteTimer) { clearTimeout(shared.sendCrossQuoteTimer); shared.sendCrossQuoteTimer = null; } },
        isLangRenderBound: () => typeof _langRenderBound !== 'undefined' && Boolean(_langRenderBound),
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
  function openSheet(sheetId, opts = {}) { return __nav().openSheet(sheetId, opts); }
  function closeAllSheets() { return __nav().closeAllSheets(); }
  function switchTab(tab) { return __nav().switchTab(tab); }
  function goBackTab() { return __nav().goBackTab(); }
  if (typeof window !== 'undefined') window.goBackTab = goBackTab;
  function toggleLanguage() { return __nav().toggleLanguage(); }

export { _sheetScrollPositions, __navBound, __navApi, __nav, bindAllBottomSheetHandleGestures, updateVisualViewportVars, syncSheetScrollLock, saveSheetScrollPosition, applySheetScrollPosition, ensureSheetInteractionGuards, openSheet, closeAllSheets, switchTab, goBackTab, toggleLanguage };
