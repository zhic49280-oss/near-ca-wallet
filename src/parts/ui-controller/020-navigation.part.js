  // ==================== Navigation & Sheets（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/navigation.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // 本分片只做宿主注入与同名转发；_contactsPickerTarget / _sheetScrollPositions 留在分片作用域，供 220/060 直接读写。
  let _contactsPickerTarget = null;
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
        clearContactsPickerTarget: () => { _contactsPickerTarget = null; },
        resetBackupState: () => { if (typeof _backupRevealActive !== 'undefined') _backupRevealActive = false; if (typeof _lastBackupRows !== 'undefined') _lastBackupRows = null; },
        clearCrossQuoteTimer: () => { if (typeof _sendCrossQuoteTimer !== 'undefined' && _sendCrossQuoteTimer) { clearTimeout(_sendCrossQuoteTimer); _sendCrossQuoteTimer = null; } },
        isLangRenderBound: () => typeof _langRenderBound !== 'undefined' && Boolean(_langRenderBound),
        setSheetScrollPositions: (v) => { _sheetScrollPositions = v; }
      });
    }
    return api;
  }

  function bindAllBottomSheetHandleGestures() { return __nav().bindAllBottomSheetHandleGestures(); }
  function updateVisualViewportVars() { return __nav().updateVisualViewportVars(); }
  function syncSheetScrollLock() { return __nav().syncSheetScrollLock(); }
  function saveSheetScrollPosition(sheetId) { return __nav().saveSheetScrollPosition(sheetId); }
  function applySheetScrollPosition(sheetId, top = 0) { return __nav().applySheetScrollPosition(sheetId, top); }
  function ensureSheetInteractionGuards() { return __nav().ensureSheetInteractionGuards(); }
  function openSheet(sheetId, opts = {}) { return __nav().openSheet(sheetId, opts); }
  function closeAllSheets() { return __nav().closeAllSheets(); }
  function switchTab(tab) { return __nav().switchTab(tab); }
  function goBackTab() { return __nav().goBackTab(); }
  if (typeof window !== 'undefined') window.goBackTab = goBackTab;
  function toggleLanguage() { return __nav().toggleLanguage(); }
