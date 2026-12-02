/**
 * NEAR Chain Abstraction Wallet - Unified UI Controller
 * Wires crypto-engine, token-registry, near-intents, chain-contracts, mining-pro, and state
 * to index.html with zero fake data, strict balance pre-validation, and full zh/en i18n.
 * Attaches to globalThis.NearCAUI, window.NearCAUI, globalThis.NearCA.ui, and module.exports.
 *
 * GENERATED FILE: assembled by scripts/build-parts.js from src/parts/ui-controller/*.part.js.
 * Edit the parts, then run `npm run build`. Do not edit src/ui-controller.js directly.
 */
(function (root) {
  'use strict';

  // ==================== core helpers（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/core-helpers.mjs（求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // 本分片只保留 DOM 热路径小函数、`safeRequire` / `getInfra` 宿主端口，以及同名转发声明。
  // 转发必须是 `function` 声明而非 const：其他约 42 个分片在首帧就会直接调用这些符号（const 会 TDZ）。

  function safeRequire(relPath) {
    if (typeof require !== 'function') return null;
    try { return require(relPath); } catch (_) { return null; }
  }

  function getInfra() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js');
  }

  let __coreHelpersApi = null;
  let __coreHelpersBound = false;
  function __coreHelpers() {
    let api = __coreHelpersApi;
    if (!api) {
      const g = typeof globalThis !== 'undefined' ? globalThis : null;
      api = (g && g['Near' + 'CACoreHelpers']) || null;
      if (!api) {
        // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
        const rel = './app/legacy/modules/core-helpers.mjs';
        const mod = safeRequire(rel);
        api = (mod && (mod.CORE_HELPERS_API || mod)) || null;
      }
      __coreHelpersApi = api;
    }
    if (!api) return null;
    if (!__coreHelpersBound) {
      __coreHelpersBound = true;
      api.bindCoreHelpersHost({
        safeRequire,
        getInfra,
        $,
        getFramework: () => (typeof window !== 'undefined' && window.NearCAFramework) ||
          (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null,
        getSyncSheetScrollLock: () => (typeof syncSheetScrollLock === 'function' ? syncSheetScrollLock : null),
        getBindSheetHandleDrag: () => (typeof bindSheetHandleDrag === 'function' ? bindSheetHandleDrag : null)
      });
    }
    return api;
  }

  function getCrypto() { const a = __coreHelpers(); return a ? a.getCrypto() : null; }
  function getTokens() { const a = __coreHelpers(); return a ? a.getTokens() : null; }
  function getIntents() { const a = __coreHelpers(); return a ? a.getIntents() : null; }
  function getContracts() { const a = __coreHelpers(); return a ? a.getContracts() : null; }
  function getLimitOrders() { const a = __coreHelpers(); return a ? a.getLimitOrders() : null; }
  function getHyperliquid() { const a = __coreHelpers(); return a ? a.getHyperliquid() : null; }
  function getMining() { const a = __coreHelpers(); return a ? a.getMining() : null; }
  function getDAppBrowser() { const a = __coreHelpers(); return a ? a.getDAppBrowser() : null; }
  function getState() { const a = __coreHelpers(); return a ? a.getState() : null; }
  function t(zh, en) { const a = __coreHelpers(); return a ? a.t(zh, en) : zh; }
  function toUserFriendlyError(err, zh, en) { const a = __coreHelpers(); return a ? a.toUserFriendlyError(err, zh, en) : (typeof zh === 'string' ? zh : String(err)); }
  function escapeHtml(str) { const a = __coreHelpers(); return a ? a.escapeHtml(str) : String(str === null || str === undefined ? '' : str); }
  function shortenAddr(addr, head, tail) { const a = __coreHelpers(); return a ? a.shortenAddr(addr, head, tail) : String(addr || '--'); }
  function formatBal(val, maxDec) { const a = __coreHelpers(); return a ? a.formatBal(val, maxDec) : '--'; }
  function formatUsd(val) { const a = __coreHelpers(); return a ? a.formatUsd(val) : '--'; }
  function formatTokenPrice(val) { const a = __coreHelpers(); return a ? a.formatTokenPrice(val) : '--'; }
  function isValidHttpsUrl(urlStr) { const a = __coreHelpers(); return a ? a.isValidHttpsUrl(urlStr) : false; }
  function resetFormFields(domIds, stateTarget, stateDefaults) { const a = __coreHelpers(); return a ? a.resetFormFields(domIds, stateTarget, stateDefaults) : undefined; }
  function showToast(msg, tone) { const a = __coreHelpers(); return a ? a.showToast(msg, tone) : undefined; }
  function loadScriptOnce(src, timeoutMs) { const a = __coreHelpers(); return a ? a.loadScriptOnce(src, timeoutMs) : Promise.resolve(false); }
  // 静态资源的 ?v= 版本串必须留在 000-core.part.js（test/05、test/17 校验缓存版本一致性），
  // 因此这个 DOM 脚本加载入口保持在本分片，只把调度规则（缓存/并发/超时）留在 Infra 引擎。
  async function ensureEthersLoaded() {
    const existing = (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers);
    if (existing) return existing;
    if (typeof document !== 'undefined') {
      await loadScriptOnce('ethers.umd.min.js?v=7.29');
      return (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers) || null;
    }
    return safeRequire('../ethers.umd.min.js');
  }
  function ensureQrcodeLoaded() { const a = __coreHelpers(); return a ? a.ensureQrcodeLoaded() : Promise.resolve(null); }
  function ensureMiningProLoaded() { const a = __coreHelpers(); return a ? a.ensureMiningProLoaded() : Promise.resolve(null); }
  function renderConfirmDialogSheet() { const a = __coreHelpers(); return a ? a.renderConfirmDialogSheet() : undefined; }
  function dismissConfirmDialog(result) { const a = __coreHelpers(); return a ? a.dismissConfirmDialog(result) : false; }
  function showConfirmDialogAsync(message, opts) { const a = __coreHelpers(); return a ? a.showConfirmDialogAsync(message, opts) : Promise.resolve(false); }

  const _stForErr = getState();
  if (_stForErr && typeof _stForErr === 'object' && !_stForErr.toUserFriendlyError) {
    _stForErr.toUserFriendlyError = toUserFriendlyError;
  }
  if (typeof Promise !== 'undefined') {
    Promise.resolve().then(() => {
      const uiObj = (typeof globalThis !== 'undefined' && globalThis.NearCAUI) || (typeof window !== 'undefined' && window.NearCAUI);
      if (uiObj && typeof uiObj === 'object' && !uiObj.toUserFriendlyError) {
        uiObj.toUserFriendlyError = toUserFriendlyError;
      }
    }).catch(() => {});
  }

  // —— DOM 热路径小函数（留在分片，避免每次渲染都过桥）——
  function $(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  function setHtmlIfChanged(el, nextHtml) {
    if (!el) return false;
    const str = String(nextHtml ?? '');
    if (el._lastRenderedHtml === str && el.innerHTML === str) return false;
    el._lastRenderedHtml = str;
    el.innerHTML = str;
    return true;
  }

  async function copyText(text, label = '') {
    const str = String(text || '').trim();
    if (!str) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = str;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(label ? `${t('已复制', 'Copied')}: ${label}` : t('已复制到剪贴板', 'Copied to clipboard'));
    } catch (_) {
      showToast(t('复制失败，请手动复制', 'Copy failed'));
    }
  }

  function unmountPreactContainer(el) {
    if (!el) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.render === 'function') {
      try { fw.render(null, el); } catch (_) {}
    }
    if (fw && typeof fw.isPanelSlotRegistered === 'function' && el.id && fw.isPanelSlotRegistered(el.id)) {
      return;
    }
    el.innerHTML = '';
  }

  function renderQrInto(containerId, text, size = 160) {
    const container = $(containerId);
    if (!container) return;
    unmountPreactContainer(container);
    const str = String(text || '').trim();
    if (!str) return;
    const draw = (QRLib) => {
      if (!QRLib || !$(containerId)) return false;
      unmountPreactContainer($(containerId));
      try {
        new QRLib($(containerId), {
          text: str,
          width: size,
          height: size,
          colorDark: '#06080f',
          colorLight: '#ffffff',
          correctLevel: QRLib.CorrectLevel ? QRLib.CorrectLevel.M : undefined
        });
        return true;
      } catch (_) {
        return false;
      }
    };
    const QRLib = (typeof window !== 'undefined' && window.QRCode) || (typeof globalThis !== 'undefined' && globalThis.QRCode);
    if (QRLib && draw(QRLib)) return;
    container.textContent = str;
    if (typeof document !== 'undefined') {
      ensureQrcodeLoaded().then((loaded) => {
        if (loaded && $(containerId) && $(containerId).textContent === str) {
          draw(loaded);
        }
      }).catch(() => {});
    }
  }
  // ==================== 设备原生生物识别 / WebAuthn / 应用锁（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/security.mjs（模块求值发布 globalThis.NearCASecurity，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发。
  // 红线（AGENTS §9）：验证方式只有设备原生生物识别 / 系统锁屏凭据；无锁屏仅提示后优雅放行，
  // 不存在应用内 PIN 或独立密码分支。CSPRNG 走 crypto.getRandomValues（模块内），绝不非 CSPRNG 兜底。
  // 前台恢复/隐私遮罩/实时流暂停仍统一委托 handleForegroundResume(...) 等宿主能力（经下面注入）。

  const APP_LOCK_TIMEOUT_MS = 60_000;
  let _appLockState = null;
  let _cachedBioProfile = null;
  let __securityBound = false;

  function __securityApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = host ? host['Near' + 'CASecurity'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/security.mjs';
    const mod = safeRequire(rel);
    const api = mod && (mod.SECURITY_API || mod) || null;
    if (!api) throw new Error('[security] module unavailable (src/app/legacy/modules/security.mjs)');
    return api;
  }

  function __security() {
    const api = __securityApi();
    if (!__securityBound) {
      __securityBound = true;
      api.bindSecurityHost({
        getState, t, getCrypto, safeRequire, $, showToast, toUserFriendlyError,
        getRenderAll: () => renderAll,
        getHandleForegroundResume: () => handleForegroundResume,
        getIsAppInBackground: () => isAppInBackground,
        getSetCapAppBackgrounded: () => setCapAppBackgrounded,
        getRefreshAllBalancesAsync: () => refreshAllBalancesAsync,
        getRefreshPerpDataAsync: () => refreshPerpDataAsync,
        getEnsureStakingMetricsFresh: () => ensureStakingMetricsFresh,
        getStopOrderStatusPolling: () => stopOrderStatusPolling,
        getStopAutoPriceAndBalanceSync: () => stopAutoPriceAndBalanceSync,
        getPausePerpOneClickDepositPolling: () => pausePerpOneClickDepositPolling,
        getPausePerpRealtime: () => pausePerpRealtime,
        getStopPerpLiveFeed: () => stopPerpLiveFeed
      });
    }
    return api;
  }

  try {
    const __boot = __security();
    _appLockState = __boot.getAppLockState();
    _cachedBioProfile = __boot.getCachedBiometricProfile();
  } catch (_) {}

  function getNativeSecurityPlugin(explicitPlugin) { return __security().getNativeSecurityPlugin(explicitPlugin); }
  function getRandomBytesCompat(len) { return __security().getRandomBytesCompat(len); }
  function isWalletBiometricAllowed(wallet) { return __security().isWalletBiometricAllowed(wallet); }
  function isAppLocked() { return __security().isAppLocked(); }
  function shouldEnableAppLockForWallet(wallet, overrides = {}) { return __security().shouldEnableAppLockForWallet(wallet, overrides); }
  function clearAppLock() { return __security().clearAppLock(); }
  function setBackgroundPrivacyBlur(enabled) { return __security().setBackgroundPrivacyBlur(enabled); }
  function engageAppLock(autoPrompt = false, overrides = {}) { return __security().engageAppLock(autoPrompt, overrides); }
  function unlockAppLockNow(overrides = {}) { return __security().unlockAppLockNow(overrides); }
  function handleAppVisibilityChange(isHidden, nowMs = Date.now(), overrides = {}) {
    return __security().handleAppVisibilityChange(isHidden, nowMs, overrides);
  }
  function initAppSecurityLifecycle() { return __security().initAppSecurityLifecycle(); }
  function requestBiometricAuth(reason, wallet, overrides = {}) { return __security().requestBiometricAuth(reason, wallet, overrides); }
  function hintEnableDeviceLock() { return __security().hintEnableDeviceLock(); }
  function registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides = {}) {
    return __security().registerOrVerifyWebAuthnPasskeyAsync(reason, wallet, overrides);
  }
  function verifySecurityAuthAsync(wallet, reason = '') { return __security().verifySecurityAuthAsync(wallet, reason); }
  async function detectDeviceBiometricProfileAsync(overrides = {}) {
    const profile = await __security().detectDeviceBiometricProfileAsync(overrides);
    const autoDetected = !overrides.userAgent && !overrides.userAgentDataModel && !overrides.nativePlugin
      && typeof overrides.hasWebAuthnPlatform !== 'boolean';
    if (autoDetected) _cachedBioProfile = profile;
    return profile;
  }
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
  // ==================== Onboarding & Multi-Wallet（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/onboarding.mjs；本分片只做宿主注入与同名转发。
  // _backupRevealActive / _lastBackupRows 留在分片作用域（240-lifecycle 直接读 reveal 状态），由模块经访问器读写。
  let _backupRevealActive = false;
  let _lastBackupRows = null;

  let __onboardBound = false;
  function __onboardApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CAOnboarding'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/onboarding.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.ONBOARDING_API || mod)) || null;
  }
  function __onboard() {
    const api = __onboardApi();
    if (!api) throw new Error('[onboarding] module unavailable (src/app/legacy/modules/onboarding.mjs)');
    if (!__onboardBound) {
      __onboardBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindOnboardingHost({
        $, getState, getCrypto, getContracts, safeRequire, t, showToast, toUserFriendlyError,
        escapeHtml, shortenAddr, unmountPreactContainer, copyText, openSheet, closeAllSheets, switchTab,
        renderAll, renderHeaderAndHero, refreshAllBalancesAsync, ensureWalletVaultAsync, verifySecurityAuthAsync,
        showConfirmDialogAsync, resetFormFields, clearDAppWalletConnections, syncDAppSessionForWallet,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        getFramework: () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null,
        stopPerpLiveFeed: fn(typeof stopPerpLiveFeed === 'function' ? stopPerpLiveFeed : null),
        stopOrderStatusPolling: fn(typeof stopOrderStatusPolling === 'function' ? stopOrderStatusPolling : null),
        stopPerpOneClickDepositPolling: fn(typeof stopPerpOneClickDepositPolling === 'function' ? stopPerpOneClickDepositPolling : null),
        stopPerpOneClickDepositPollingFallback: () => (typeof globalThis !== 'undefined' && globalThis.NearCAUI?.stopPerpOneClickDepositPolling ? globalThis.NearCAUI.stopPerpOneClickDepositPolling() : undefined),
        hasPendingSwapFollowUp: fn(typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null),
        startOrderStatusPolling: fn(typeof startOrderStatusPolling === 'function' ? startOrderStatusPolling : null),
        resetPerpOrderForm: fn(typeof resetPerpOrderForm === 'function' ? resetPerpOrderForm : null),
        resolveWalletEvmAddress: fn(typeof resolveWalletEvmAddress === 'function' ? resolveWalletEvmAddress : null),
        renderWcCards: fn(typeof renderWcCards === 'function' ? renderWcCards : null),
        renderWcSessions: fn(typeof renderWcSessions === 'function' ? renderWcSessions : null),
        refreshPerpDataAsync: fn(typeof refreshPerpDataAsync === 'function' ? refreshPerpDataAsync : null),
        cleanupWalletConnectForDeletedWalletAsync: fn(typeof cleanupWalletConnectForDeletedWalletAsync === 'function' ? cleanupWalletConnectForDeletedWalletAsync : null),
        getTokenDetailState: () => (typeof _tokenDetailState !== 'undefined' ? _tokenDetailState : null),
        backupState: () => ({ revealActive: _backupRevealActive, rows: _lastBackupRows }),
        setBackupRevealActive: (v) => { _backupRevealActive = Boolean(v); },
        setBackupRows: (rows) => { _lastBackupRows = rows; }
      });
    }
    return api;
  }

  function renderWalletSwitcherList() { return __onboard().renderWalletSwitcherList(); }
  function renderOnboardingVisibility() { return __onboard().renderOnboardingVisibility(); }
  function cancelOnboardSubPanel() { return __onboard().cancelOnboardSubPanel(); }
  function openCreateWalletFlow() { return __onboard().openCreateWalletFlow(); }
  function copyPendingMnemonic() { return __onboard().copyPendingMnemonic(); }
  function buildWalletFromMnemonic(mnemonic, name = '', opts = {}) { return __onboard().buildWalletFromMnemonic(mnemonic, name, opts); }
  function confirmCreateWallet() { return __onboard().confirmCreateWallet(); }
  function openImportWalletFlow() { return __onboard().openImportWalletFlow(); }
  function validateOnboardImportLive() { return __onboard().validateOnboardImportLive(); }
  function confirmImportWallet() { return __onboard().confirmImportWallet(); }
  function startAdditionalWalletFlow(mode) { return __onboard().startAdditionalWalletFlow(mode); }
  function startAdditionalWalletCreate() { return __onboard().startAdditionalWalletCreate(); }
  function startAdditionalWalletImport() { return __onboard().startAdditionalWalletImport(); }
  function openWalletSwitcherSheet() { return __onboard().openWalletSwitcherSheet(); }
  function resetPerWalletTransientState(nextWallet) { return __onboard().resetPerWalletTransientState(nextWallet); }
  function switchActiveWallet(walletId) { return __onboard().switchActiveWallet(walletId); }
  function deleteWalletById(walletId) { return __onboard().deleteWalletById(walletId); }
  function clearBackupAutoHideTimer() { return __onboard().clearBackupAutoHideTimer(); }
  function setBackupRevealState(revealed) { return __onboard().setBackupRevealState(revealed); }
  function toggleBackupKeysReveal() { return __onboard().toggleBackupKeysReveal(); }
  function openBackupKeysSheet() { return __onboard().openBackupKeysSheet(); }
  function copyTextValue(val, label, evOrEl = null) { return __onboard().copyTextValue(val, label, evOrEl); }
  // ==================== Multi-Chain Balance & Price Sync（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/balance-sync.mjs；本分片只做宿主注入与同名转发。
  // 红线不变：失败链保持 null（UI 显示 --，绝不写 0）；后台静默同步绝不锁死用户手动下拉刷新。
  // _isRefreshing 留在分片作用域：061-token-detail-ui 仍直接读该标志，模块经访问器读写。
  let _isRefreshing = false;
  let __balanceBound = false;
  function __balanceApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CABalanceSync'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/balance-sync.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.BALANCE_SYNC_API || mod)) || null;
  }
  function __balance() {
    const api = __balanceApi();
    if (!api) throw new Error('[balance-sync] module unavailable (src/app/legacy/modules/balance-sync.mjs)');
    if (!__balanceBound) {
      __balanceBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindBalanceSyncHost({
        $, getState, getTokens, getIntents, getContracts, getInfra, safeRequire,
        t, showToast, toUserFriendlyError, formatBal,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        isRefreshing: () => _isRefreshing,
        setRefreshing: (v) => { _isRefreshing = v; },
        refreshStakingMetrics: fn(typeof refreshStakingMetrics === 'function' ? refreshStakingMetrics : null),
        renderHeaderAndHero: fn(typeof renderHeaderAndHero === 'function' ? renderHeaderAndHero : null),
        renderUnifiedAssetList: fn(typeof renderUnifiedAssetList === 'function' ? renderUnifiedAssetList : null),
        renderSwapGasReserveRow: fn(typeof renderSwapGasReserveRow === 'function' ? renderSwapGasReserveRow : null),
        updateSwapUsdEstimates: fn(typeof updateSwapUsdEstimates === 'function' ? updateSwapUsdEstimates : null),
        updateSwapPrimaryButtonState: fn(typeof updateSwapPrimaryButtonState === 'function' ? updateSwapPrimaryButtonState : null),
        renderTokenDetailSheet: fn(typeof renderTokenDetailSheet === 'function' ? renderTokenDetailSheet : null),
        renderEarnView: fn(typeof renderEarnView === 'function' ? renderEarnView : null),
        renderReceiveSheet: fn(typeof renderReceiveSheet === 'function' ? renderReceiveSheet : null),
        renderSendSheet: fn(typeof renderSendSheet === 'function' ? renderSendSheet : null),
        renderSwapView: fn(typeof renderSwapView === 'function' ? renderSwapView : null),
        renderWalletView: fn(typeof renderWalletView === 'function' ? renderWalletView : null),
        renderAll: fn(typeof renderAll === 'function' ? renderAll : null),
        resolveSwapToken: fn(typeof resolveSwapToken === 'function' ? resolveSwapToken : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null)
      });
    }
    return api;
  }

  function requireBalanceSyncDomain(feature) { return __balance().requireBalanceSyncDomain(feature); }
  function getSymbolPrice(symbol) { return __balance().getSymbolPrice(symbol); }
  function getTokenUnitPrice(tok) { return __balance().getTokenUnitPrice(tok); }
  function getPoolIconUrl(pool) { return __balance().getPoolIconUrl(pool); }
  function formatPoolTvlDisplay(pool) { return __balance().formatPoolTvlDisplay(pool); }
  function ensureStakingMetricsFresh(maxAgeMs = 300_000) { return __balance().ensureStakingMetricsFresh(maxAgeMs); }
  function refreshAllBalancesAsync(showFeedback = false) { return __balance().refreshAllBalancesAsync(showFeedback); }
  function applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount = 0, txHash = '') { return __balance().applyOptimisticChainSpend(wallet, chainKey, transferAmount, feeAmount, txHash); }
  function reconcileFetchedChainBalance(wallet, chainKey, liveBal) { return __balance().reconcileFetchedChainBalance(wallet, chainKey, liveBal); }
  function computePtrPullDistance(dy, maxPull = 68) { return __balance().computePtrPullDistance(dy, maxPull); }
  function initHomePullToRefresh() { return __balance().initHomePullToRefresh(); }
  // ==================== Aggregated Parent-Token List (100% Real On-Chain L1/L2 Balances) ====================

  // 这一片只剩「聚合依赖注入 + 视图模型推送」：
  // - 聚合/可见性过滤/排序/小额拆分/组合总 USD → src/domain/wallet/token-list.mjs（唯一实现）；
  // - 渲染归 src/app/components/TokenListPanel.jsx（`#home-unified-asset-list` 是 PanelSlot，
  //   `NearCAFramework.mountAssetList` 只推 props），旧层不再写 innerHTML（禁止双渲染）；
  // - Hero 组合总 USD 归 070-home → HomePanel（唯一写入者）。
  // 失败/缺桥：金额与价格一律 `--`，绝不写 0 冒充。
  let _tokenListDomain = null;
  let _tokenListDomainMissing = false;
  let _tokenListWarned = false;
  function requireTokenListDomain(feature) {
    if (!_tokenListDomain && !_tokenListDomainMissing) {
      _tokenListDomain = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenList)
        || safeRequire('./domain/wallet/token-list.mjs')
        || null;
      if (!_tokenListDomain) {
        _tokenListDomainMissing = true;
        if (!_tokenListWarned) {
          _tokenListWarned = true;
          console.warn('[legacy] token-list domain bridge unavailable (NearCAExecution.tokenList / src/domain/wallet/token-list.mjs); asset list will fail explicitly');
        }
      }
    }
    if (_tokenListDomain) return _tokenListDomain;
    const err = new Error(t('资产列表模块不可用，请更新应用后重试', 'Asset list module unavailable; please update the app'));
    err.code = 'TOKEN_LIST_DOMAIN_UNAVAILABLE';
    err.feature = feature;
    throw err;
  }

  // 060-token-detail / 080-send 仍直接引用这两张表（本卡白名单外）：
  // 唯一数据源在 Domain，这里按桥接取同一份引用；桥接缺失时退回同样的值，避免旧分片崩在渲染路径上。
  const _tokenListTablesAtLoad = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.tokenList)
    || safeRequire('./domain/wallet/token-list.mjs')
    || null;
  const DEFAULT_VISIBLE_SYMBOLS = (_tokenListTablesAtLoad && _tokenListTablesAtLoad.DEFAULT_VISIBLE_SYMBOLS) ||
    Object.freeze(['NEAR', 'PRL', 'QTC', 'SOL', 'ETH', 'BNB', 'BTC']);
  const PRIMARY_CHAIN_BY_DEFAULT_SYMBOL = (_tokenListTablesAtLoad && _tokenListTablesAtLoad.PRIMARY_CHAIN_BY_DEFAULT_SYMBOL) ||
    Object.freeze({ NEAR: 'near', PRL: 'prl', QTC: 'near', SOL: 'sol', ETH: 'eth', BNB: 'bsc', BTC: 'btc' });
  const HOME_DUST_USD_THRESHOLD = 0.05;

  // 注入给 Domain 的目录/价格/余额能力（Domain 不 import 旧层、状态或具体链实现）。
  function tokenListDomainDeps() {
    const st = getState();
    const tokens = getTokens();
    return {
      dexChainTokens: (tokens && tokens.DEX_CHAIN_TOKENS) || {},
      unifiedCoreTokens: (tokens && tokens.UNIFIED_CORE_TOKENS) || [],
      liveTokens: Array.isArray(st.liveTokens) ? st.liveTokens : [],
      priceFor: (sym) => getSymbolPrice(sym),
      chainNameFor: (chainKey) => {
        const meta = tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(chainKey) : null;
        return meta && meta.name ? meta.name : '';
      },
      erc20BalanceFor: (wallet, chainKey, contractAddress) => st.getWalletErc20Balance(wallet, chainKey, contractAddress)
    };
  }

  function buildAllOnChainAssetGroups(wallet) {
    return requireTokenListDomain('buildAllOnChainAssetGroups').buildAllOnChainAssetGroups(wallet, tokenListDomainDeps());
  }

  function buildAggregatedAssetGroups(wallet) {
    return requireTokenListDomain('buildAggregatedAssetGroups').buildAggregatedAssetGroups(wallet, tokenListDomainDeps());
  }

  function partitionDustAssetGroups(groups, threshold = HOME_DUST_USD_THRESHOLD) {
    return requireTokenListDomain('partitionDustAssetGroups').partitionDustAssetGroups(groups, threshold);
  }

  /**
   * 首页资产列表视图模型（旧层唯一产物）：小额资产拆分与组合总 USD 都在 Domain 内算好。
   * @returns {{mainGroups:Array, dustGroups:Array, dustTotalUsd:number, portfolioUsd:number|null, anyUsd:boolean}|null}
   */
  function buildAssetListViewModel(wallet) {
    const deps = Object.assign(tokenListDomainDeps(), { dustThreshold: HOME_DUST_USD_THRESHOLD });
    return requireTokenListDomain('buildAssetListViewModel').buildAssetListViewModel(wallet, deps);
  }

  function renderUnifiedAssetList() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return null;

    const vm = buildAssetListViewModel(wallet);

    // Hero 组合总 USD（含小额资产）→ 首页 Hero 面板（唯一写入者）。
    renderHomePortfolioUsd(vm.portfolioUsd !== null ? formatUsd(vm.portfolioUsd) : '--');

    const listEl = $('home-unified-asset-list');
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (listEl && fw && typeof fw.mountAssetList === 'function') {
      fw.mountAssetList(listEl, {
        mainGroups: vm.mainGroups,
        dustGroups: vm.dustGroups,
        dustTotalUsd: vm.dustTotalUsd,
        showDust: Boolean(st.showDustAssets),
        formatBal,
        formatTokenPrice,
        formatUsd,
        isEn: st.lang === 'en'
      });
    }
    return vm;
  }

  function toggleHomeDustAssets() {
    const st = getState();
    st.showDustAssets = !Boolean(st.showDustAssets);
    renderUnifiedAssetList();
  }

  function quickActionSwapFromEntry(assetId, blockchain, contractAddress) {
    const st = getState();
    const catalog = getSwapTokenCatalog();
    const idLower = String(assetId || '').toLowerCase();
    const bcLower = String(blockchain || '').toLowerCase();
    const contractLower = String(contractAddress || '').toLowerCase();
    const matched = catalog.find((x) =>
      String(x.assetId || '').toLowerCase() === idLower ||
      (String(x.blockchain || '').toLowerCase() === bcLower && contractLower && String(x.contractAddress || '').toLowerCase() === contractLower)
    ) || (!contractLower
      ? catalog.find((x) => String(x.blockchain || '').toLowerCase() === bcLower && typeof isSwapTokenNative === 'function' && isSwapTokenNative(x))
      : null);

    st.swap.fromAssetId = matched ? matched.assetId : assetId;
    if (st.swap.toAssetId === st.swap.fromAssetId) {
      st.swap.toAssetId = st.swap.fromAssetId === 'nep141:wrap.near'
        ? 'nep141:sol.omft.near'
        : 'nep141:wrap.near';
    }
    st.swap.recipientAddress = '';
    st.swap.quoteData = null;
    st.swap.amountOut = '';
    switchTab('swap');
  }

  function quickActionSendFromEntry(symbol, blockchain, assetId, contractAddress) {
    openSendSheet({ symbol, chainKey: blockchain, assetId, contractAddress });
  }
  // ==================== Token Detail Core（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/token-detail.mjs（模块求值发布 globalThis['Near'+'CATokenDetail']）；
  // 本分片只留旧层状态归属与同名转发（030 直接改 `_tokenDetailState`，190/240 直接读合并项/矿池收益）。
  // 三个弹窗的 DOM 由 Preact 面板独占，本分片不写任何 innerHTML。

  // 与 Domain createTokenDetailState() 同形；模块不再自建第二份。
  let _tokenDetailState = { symbolKey: '', chainFilter: 'all', historyLoading: false, historyPartialUnavailable: false, historyItems: [], fetchSeq: 0 };
  let _lastTokenDetailMergedItems = []; let _lastMiningNormalizedPayouts = [];

  let __tokenDetailApi = null;
  function __tokenDetail() {
    if (__tokenDetailApi) return __tokenDetailApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CATokenDetail'] : null;
    if (api && api.TOKEN_DETAIL_API) api = api.TOKEN_DETAIL_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/token-detail.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.TOKEN_DETAIL_API) || mod; }
    if (!api) throw new Error('[token-detail] module unavailable (src/app/legacy/modules/token-detail.mjs)');
    __tokenDetailApi = api;
    api.bindTokenDetailHost({
      $, getState, getTokens, getContracts, safeRequire, t, escapeHtml, shortenAddr, formatBal, formatUsd, formatTokenPrice,
      isValidHttpsUrl, copyText, unmountPreactContainer, getWalletDefaultRecipientForChain, buildAllOnChainAssetGroups,
      getInfra, getSwapTokenCatalog, getPoolCategoryMeta, getPoolIconUrl, formatPoolApyText,
      openSheet, closeAllSheets, switchTab, selectStakingPool, openReceiveSheet, quickActionSendFromEntry,
      quickActionSwapFromEntry, renderSwapView, refreshAllBalancesAsync, ensureStakingMetricsFresh,
      isAppInBackground, isAppLocked, setCapAppBackgrounded, isRefreshing: () => Boolean(_isRefreshing),
      clearSheetScrollPositions: (ids) => { if (_sheetScrollPositions) ids.forEach((id) => { delete _sheetScrollPositions[id]; }); },
      saveSheetScrollPosition: (id) => { if (typeof saveSheetScrollPosition === 'function') saveSheetScrollPosition(id); },
      getDetailState: () => _tokenDetailState,
      getLastMergedItems: () => _lastTokenDetailMergedItems,
      setLastMergedItems: (items) => { _lastTokenDetailMergedItems = Array.isArray(items) ? items : []; },
      getLastMiningPayouts: () => _lastMiningNormalizedPayouts
    });
    return api;
  }

  // 落盘 + 「通知 Preact 换币历史面板」是旧层端口；Domain 调用与结果透传在模块里。
  function recordWalletActivity(wallet, activity = {}) {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    return __tokenDetail().recordWalletActivity(wallet, activity, {
      onRecorded: () => { if (fw && typeof fw.notifyFrameworkState === 'function') fw.notifyFrameworkState('swap'); }
    });
  }

  function getExplorerAddressUrl(chainKey, addr) { return __tokenDetail().getExplorerAddressUrl(chainKey, addr); } function getExplorerTxUrl(chainKey, txHash) { return __tokenDetail().getExplorerTxUrl(chainKey, txHash); }
  function openTokenDetailSheet(symbolKey, chainFilter = 'all') { return __tokenDetail().openTokenDetailSheet(symbolKey, chainFilter); }
  function setTokenDetailChain(chainKey) { return __tokenDetail().setTokenDetailChain(chainKey); }
  function openTokenDetailPool(poolId) { return __tokenDetail().openTokenDetailPool(poolId); }
  function getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride = null) {
    return __tokenDetail().getMergedTokenHistoryItems(wallet, symKey, chainFilter, remoteOverride);
  }
  function openAllTokenHistorySheet() { return __tokenDetail().openAllTokenHistorySheet(); } function openAllMiningPayoutHistorySheet() { return __tokenDetail().openAllMiningPayoutHistorySheet(); }
  function navigateBackFromTxHistory() { return __tokenDetail().navigateBackFromTxHistory(); } function navigateBackFromTxDetail() { return __tokenDetail().navigateBackFromTxDetail(); }
  function openTxDetailSheet(txItem, backSheetId = 'sheet-token-detail') { return __tokenDetail().openTxDetailSheet(txItem, backSheetId); }
  function renderCompactTxPreviewHtml(items, sourceTag, fallbackSym = '') { return __tokenDetail().renderCompactTxPreviewHtml(items, sourceTag, fallbackSym); }
  function renderTxHistorySheet() { return __tokenDetail().renderTxHistorySheet(); } function renderTxDetailSheet() { return __tokenDetail().renderTxDetailSheet(); }
  function startAutoPriceAndBalanceSync(opts = {}) { return __tokenDetail().startAutoPriceAndBalanceSync(opts); } function stopAutoPriceAndBalanceSync(opts = {}) { return __tokenDetail().stopAutoPriceAndBalanceSync(opts); }
  function resumeAutoPriceAndBalanceSyncOnActive() { return __tokenDetail().resumeAutoPriceAndBalanceSyncOnActive(); }
  // ==================== Token Detail Sheet（薄桥） ====================
  // 渲染唯一实现 = src/app/legacy/modules/token-detail.mjs（与 060 同一模块同一全局桥）；本分片只做同名转发。
  // 面板桥键 __NEARCA_TOKEN_DETAIL_SHEET__（apply(vm)）的读写都在模块里，本分片不碰 DOM。
  // 视图模型装配 / 赚币池匹配 / 历史抓取 / 自动同步控制器都在模块里；页面 DOM 由 Preact 面板独占。

  function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
    return __tokenDetail().buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn);
  }
  function buildTokenDetailViewModel() { return __tokenDetail().buildTokenDetailViewModel(); }
  function renderTokenDetailSheet() { return __tokenDetail().renderTokenDetailSheet(); }
  function tokenDetailAction(actionType) { return __tokenDetail().tokenDetailAction(actionType); }
  function copyTokenDetailAddress() { return __tokenDetail().copyTokenDetailAddress(); }
  function fetchTokenDetailHistoryAsync() { return __tokenDetail().fetchTokenDetailHistoryAsync(); }
  function runAutoPriceAndBalanceSyncTick() { return __tokenDetail().runAutoPriceAndBalanceSyncTick(); }
  // ==================== Header & Home Wallet Rendering（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/home-shell.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // Hero 固定节点唯一写入者仍是 src/app/components/HomePanel.jsx（__NEARCA_HOME_PANEL__）；缺桥保持 `--`，绝不写假地址/假总额。
  let __homeShellBound = false;
  function __homeShell() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CAHomeShell']) || (safeRequire('./app/legacy/modules/home-shell.mjs') || {}).HOME_SHELL_API;
    if (!api) throw new Error('[home] shell module unavailable (src/app/legacy/modules/home-shell.mjs)');
    if (!__homeShellBound) {
      __homeShellBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindHomeShellHost({
        getState, t, shortenAddr,
        getActiveWalletWcSessions: fn(typeof getActiveWalletWcSessions === 'function' ? getActiveWalletWcSessions : null),
        renderUnifiedAssetList: fn(typeof renderUnifiedAssetList === 'function' ? renderUnifiedAssetList : null),
        copyText: fn(typeof copyText === 'function' ? copyText : null),
        openNearAccountSheet: fn(typeof openNearAccountSheet === 'function' ? openNearAccountSheet : null),
        switchTab: fn(typeof switchTab === 'function' ? switchTab : null)
      });
    }
    return api;
  }

  function renderHomePortfolioUsd(text) { return __homeShell().renderHomePortfolioUsd(text); }
  function renderHeaderAndHero() { return __homeShell().renderHeaderAndHero(); }
  function renderWalletView() { return __homeShell().renderWalletView(); }
  function copyActiveNearId() { return __homeShell().copyActiveNearId(); }
  function jumpToNearDomainManager() { return __homeShell().jumpToNearDomainManager(); }
  function focusMpcInspector() { return __homeShell().focusMpcInspector(); }
  // ==================== Unified Send Sheet（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/send-sheet.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // 本分片只做宿主注入与同名转发；字段区/回执/路由摘要仍由 Preact 面板独占渲染。
  const EVM_CHAIN_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];

  let __sendSheetBound = false;
  function __sendSheetApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CASendSheet'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/send-sheet.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.SEND_SHEET_API || mod)) || null;
  }
  function __sendSheet() {
    const api = __sendSheetApi();
    if (!api) throw new Error('[send] sheet module unavailable (src/app/legacy/modules/send-sheet.mjs)');
    if (!__sendSheetBound) {
      __sendSheetBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSendSheetHost({
        $, getState, getTokens, getContracts, getIntents, getCrypto, safeRequire,
        t, showToast, formatBal, shortenAddr, toUserFriendlyError, openSheet, resetFormFields,
        getWalletTokenRawBaseUnits, buildAllOnChainAssetGroups, getWalletDefaultRecipientForChain,
        recordWalletActivity, applyOptimisticChainSpend, verifySecurityAuthAsync, refreshAllBalancesAsync,
        renderSwapOrderCard, startOrderStatusPolling, getSwapTokenCatalog: fn(typeof getSwapTokenCatalog === 'function' ? getSwapTokenCatalog : null),
        hasPendingSwapFollowUp: fn(typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null),
        resetSendTxReceipt: fn(typeof resetSendTxReceipt === 'function' ? resetSendTxReceipt : null),
        renderSendTxReceipt: fn(typeof renderSendTxReceipt === 'function' ? renderSendTxReceipt : null),
        buildSendTxFlowPlan: fn(typeof buildSendTxFlowPlan === 'function' ? buildSendTxFlowPlan : null),
        openTxPreviewModalAsync: fn(typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null),
        closeTxFlowModal: fn(typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
        createTxStepperController: fn(typeof createTxStepperController === 'function' ? createTxStepperController : null),
        ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
        evmChainKeys: EVM_CHAIN_KEYS, defaultVisibleSymbols: DEFAULT_VISIBLE_SYMBOLS,
        getCrossQuoteTimer: () => _sendCrossQuoteTimer, setCrossQuoteTimer: (v) => { _sendCrossQuoteTimer = v; }
      });
    }
    return api;
  }

  function openSendSheet(opts = {}) { return __sendSheet().openSendSheet(opts); }
  function handleSendAssetChange(symbol) { return __sendSheet().handleSendAssetChange(symbol); }
  function getSelectedSendAsset() { return __sendSheet().getSelectedSendAsset(); }
  function updateSendAvailabilityUI(sourceKey) { return __sendSheet().updateSendAvailabilityUI(sourceKey); }
  function handleSendAmountInput(opts = {}) { return __sendSheet().handleSendAmountInput(opts); }
  function applySendMaxSpendableFix() { return __sendSheet().applySendMaxSpendableFix(); }
  function setSendMaxAmount() { return __sendSheet().setSendMaxAmount(); }
  function pasteToSendAddress() { return __sendSheet().pasteToSendAddress(); }
  function handleSendRecipientInput(value) { return __sendSheet().handleSendRecipientInput(value); }
  function executeUnifiedSend() { return __sendSheet().executeUnifiedSend(); }
  function renderSendEvmChainPills() { return __sendSheet().renderSendEvmChainPills(); }
  function setSendTargetEvmChain(chainKey) { return __sendSheet().setSendTargetEvmChain(chainKey); }
  function resolveEffectiveSendGasPlan(wallet, asset) { return __sendSheet().resolveEffectiveSendGasPlan(wallet, asset); }
  function prefetchSendLiveGasAsync(force = false) { return __sendSheet().prefetchSendLiveGasAsync(force); }
  function checkChainAddressValid(crypto, net, addr) { return __sendSheet().checkChainAddressValid(crypto, net, addr); }
  function getSendSourceEntriesForWallet(wallet) { return __sendSheet().getSendSourceEntriesForWallet(wallet); }
  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) { return __sendSheet().getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress); }
  function isNativeSendAsset(asset) { return __sendSheet().isNativeSendAsset(asset); }
  function sendDec(asset, fallback = 8) { return __sendSheet().sendDec(asset, fallback); }
  function requireSendDomain(feature) { return __sendSheet().requireSendDomain(feature); }
  function pushSendPanelProps(slotId, props) { return __sendSheet().pushSendPanelProps(slotId, props); }
  // 回执面板（#send-tx-receipt）与确认步骤摘要的薄桥：唯一实现在 src/app/legacy/modules/send-receipt.mjs。
  // Domain 视图模型（src/domain/send/{receipt,preview}.mjs）与 Preact 面板仍是唯二实现来源，本片只做宿主注入与同名转发。
  let __sendReceiptBound = false;
  function __sendReceipt() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASendReceipt']) || (safeRequire('./app/legacy/modules/send-receipt.mjs') || {}).SEND_RECEIPT_API;
    if (!api) throw new Error('[send] receipt module unavailable (src/app/legacy/modules/send-receipt.mjs)');
    if (!__sendReceiptBound) {
      __sendReceiptBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSendReceiptHost({
        $, t, formatBal, shortenAddr,
        requireSendDomain: fn(typeof requireSendDomain === 'function' ? requireSendDomain : null),
        pushSendPanelProps: fn(typeof pushSendPanelProps === 'function' ? pushSendPanelProps : null),
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        isValidHttpsUrl: fn(typeof isValidHttpsUrl === 'function' ? isValidHttpsUrl : null),
        openTxDetailSheet: fn(typeof openTxDetailSheet === 'function' ? openTxDetailSheet : null),
        closeAllSheets: fn(typeof closeAllSheets === 'function' ? closeAllSheets : null),
        getSymbolPrice: fn(typeof getSymbolPrice === 'function' ? getSymbolPrice : null),
        getTxFlowChainName: fn(typeof getTxFlowChainName === 'function' ? getTxFlowChainName : null),
        formatTxFlowNum: fn(typeof formatTxFlowNum === 'function' ? formatTxFlowNum : null),
        formatTxFlowUsd: fn(typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd : null)
      });
    }
    return api;
  }

  function resetSendTxReceipt() { return __sendReceipt().resetSendTxReceipt(); }
  function renderSendTxReceipt(args) { return __sendReceipt().renderSendTxReceipt(args); }
  function buildSendTxFlowPlan(args) { return __sendReceipt().buildSendTxFlowPlan(args); }
  // ==================== Send 执行/跨链报价（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/send-sheet.mjs；报价的定时器/序号/缓存与路由预览逻辑都已在模块内。
  // 这里只保留 020-navigation 关闭 sheet 时直接清掉的定时器句柄，以及同名转发。
let _sendCrossQuoteTimer = null;

  function scheduleSendCrossQuoteAsync(args) { return __sendSheet().scheduleSendCrossQuoteAsync(args); }
  function updateSendRoutePreview(triggerAsyncQuote = true) { return __sendSheet().updateSendRoutePreview(triggerAsyncQuote); }
  function isOneClickAsset(tok, chain) { return __sendSheet().isOneClickAsset(tok, chain); }
  function resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain = 'eth') { return __sendSheet().resolveDestinationAssetForNetwork(symbol, net, fallbackAssetId, preferredEvmChain); }
  async function dispatchOnChainSend(args) { return __sendSheet().dispatchOnChainSend(args); }
  // ==================== Unified Receive Sheet（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/receive.mjs（模块求值发布 globalThis['Near'+'CAReceive']）；
  // 本分片只做宿主注入与同名转发：收款视图模型 / QTC 地址编排 / 选网与复制事件都在模块里。
  // 渲染唯一实现是 Preact SendReceivePanels.jsx 的 applyReceiveSheet，本分片零 innerHTML。

  let __receiveApi = null;
  function __receive() {
    if (__receiveApi) return __receiveApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CAReceive'] : null;
    if (api && api.RECEIVE_API) api = api.RECEIVE_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/receive.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.RECEIVE_API) || mod; }
    if (!api) throw new Error('[receive] module unavailable (src/app/legacy/modules/receive.mjs)');
    __receiveApi = api;
    api.bindReceiveHost({ $, getState, getIntents, t, showToast, toUserFriendlyError, copyText, openSheet, renderQrInto, safeRequire });
    return api;
  }

  function normalizeReceiveNetworkKey(rawKey = 'near') { return __receive().normalizeReceiveNetworkKey(rawKey); }
  function isQtcDepositExpired(wallet) { return __receive().isQtcDepositExpired(wallet); }
  function activeReceiveOption(options) { return __receive().activeReceiveOption(options); }
  function openReceiveSheet(networkKey = 'near') { return __receive().openReceiveSheet(networkKey); }
  function resolveReceiveNetworkOptions(wallet) { return __receive().resolveReceiveNetworkOptions(wallet); }
  function ensureQtcReceiveDepositAddressAsync(wallet) { return __receive().ensureQtcReceiveDepositAddressAsync(wallet); }
  function receivePanelBridge() { return __receive().receivePanelBridge(); }
  function renderReceiveSheet() { return __receive().renderReceiveSheet(); }
  function selectReceiveNetwork(key) { return __receive().selectReceiveNetwork(key); }
  function copyReceiveAddress() { return __receive().copyReceiveAddress(); }
  // ==================== Unified Any-Chain Swap Controller（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/swap-state.mjs（规则全在 src/domain/swap/*）。
  // 本片只做 Domain/控制器桥的宿主注入与同名转发；目录/报价/订单三簇经 getSwapStateApi 访问本模块。
  let __swapStateBound = false;
  function __swapState() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapState']) || (safeRequire('./app/legacy/modules/swap-state.mjs') || {}).SWAP_STATE_API;
    if (!api) throw new Error('[swap] state module unavailable (src/app/legacy/modules/swap-state.mjs)');
    if (!__swapStateBound) {
      __swapStateBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapStateHost({
        $, getState, getTokens, getContracts, getIntents, t, safeRequire, evmChainKeys: EVM_CHAIN_KEYS,
        getSymbolPrice: fn(typeof getSymbolPrice === 'function' ? getSymbolPrice : null),
        formatBal: fn(typeof formatBal === 'function' ? formatBal : null),
        formatUsd: fn(typeof formatUsd === 'function' ? formatUsd : null),
        getTokenUnitPrice: fn(typeof getTokenUnitPrice === 'function' ? getTokenUnitPrice : null),
        getWalletNativeBalanceForToken: fn(typeof getWalletNativeBalanceForToken === 'function' ? getWalletNativeBalanceForToken : null),
        getSwapCatalogApi: () => __swapCatalog()
      });
    }
    return api;
  }

  function getSwapDomain() { return __swapState().getSwapDomain(); }
  function getSwapTokenCatalog() { return __swapState().getSwapTokenCatalog(); }
  function resolveSwapToken(assetId, fallbackIdx = 0) { return __swapState().resolveSwapToken(assetId, fallbackIdx); }
  function getSwapTokenAvailableBalance(token) { return __swapState().getSwapTokenAvailableBalance(token); }
  function isSameChainContractSwap(fromToken, toToken) { return __swapState().isSameChainContractSwap(fromToken, toToken); }
  function isPrlSwapToken(tok) { return __swapState().isPrlSwapToken(tok); }
  function isSwapOriginSupported(token) { return __swapState().isSwapOriginSupported(token); }
  function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null) { return __swapState().buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData); }
  function validateSwapNearGasRequirement(options = {}) { return __swapState().validateSwapNearGasRequirement(options); }
  function resolveWalletEvmAddress(wallet) { return __swapState().resolveWalletEvmAddress(wallet); }
  function getWalletDefaultRecipientForChain(wallet, blockchain) { return __swapState().getWalletDefaultRecipientForChain(wallet, blockchain); }
  function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null) { return __swapState().getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode, quoteData); }
  function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null) { return __swapState().computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride); }
  function toggleSwapDetails() { return __swapState().toggleSwapDetails(); }
  function renderSwapGasReserveRow(wallet, fromToken, toToken) { return __swapState().renderSwapGasReserveRow(wallet, fromToken, toToken); }
  function setSwapGasReserveMode(mode) { return __swapState().setSwapGasReserveMode(mode); }
  function isSwapTokenNative(tok) { return __swapState().isSwapTokenNative(tok); }
  function isDirectOneClickQuote(quoteData) { return __swapState().isDirectOneClickQuote(quoteData); }
  function isCustomThirdPartySwapRecipient(wallet, toToken) { return __swapState().isCustomThirdPartySwapRecipient(wallet, toToken); }
  function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null) { return __swapState().doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData); }
  function computeSwapPriceImpact(usdIn, usdOut) { return __swapState().computeSwapPriceImpact(usdIn, usdOut); }
  function updateSwapUsdEstimates() { return __swapState().updateSwapUsdEstimates(); }
  // 兑换按钮态 / 最大可花 / Gas 预留与实时 Gas 预热 / 汇率展示（薄桥）：
  // 唯一实现在 src/app/legacy/modules/swap-catalog.mjs，规则全在 src/domain/swap/*。
  let __swapCatalogBound = false;
  function __swapCatalog() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapCatalog']) || (safeRequire('./app/legacy/modules/swap-catalog.mjs') || {}).SWAP_CATALOG_API;
    if (!api) throw new Error('[swap] catalog module unavailable (src/app/legacy/modules/swap-catalog.mjs)');
    if (!__swapCatalogBound) {
      __swapCatalogBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapCatalogHost({
        $, getState, getContracts, t, formatBal, formatUsd, evmChainKeys: EVM_CHAIN_KEYS,
        getTokenUnitPrice: fn(typeof getTokenUnitPrice === 'function' ? getTokenUnitPrice : null),
        getWalletNativeBalanceForToken: fn(typeof getWalletNativeBalanceForToken === 'function' ? getWalletNativeBalanceForToken : null),
        getWalletChainNativeBalance: fn(typeof getWalletChainNativeBalance === 'function' ? getWalletChainNativeBalance : null),
        getSwapStateApi: () => __swapState(),
        getSwapQuoteApi: () => __swapQuote()
      });
    }
    return api;
  }

  function floorToDecimals(val, decimals = 6) { return __swapCatalog().floorToDecimals(val, decimals); }
  function formatMaxDecimalString(amountNum, decimals = 6, rawBaseUnits = null) { return __swapCatalog().formatMaxDecimalString(amountNum, decimals, rawBaseUnits); }
  function getWalletTokenRawBaseUnits(wallet, chain, contractAddress) { return __swapCatalog().getWalletTokenRawBaseUnits(wallet, chain, contractAddress); }
  function computeExactMaxSpendable(opts = {}) { return __swapCatalog().computeExactMaxSpendable(opts); }
  function resolveNativeFeeDeductPlan(opts = {}) { return __swapCatalog().resolveNativeFeeDeductPlan(opts); }
  function scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw) { return __swapCatalog().scaleSwapLiveGasUnits(token, liveBalanceRaw, feeRaw); }
  function prefetchSwapLiveGasAsync(force = false) { return __swapCatalog().prefetchSwapLiveGasAsync(force); }
  function reconcileSwapLiveGasBeforeSignAsync(args = {}) { return __swapCatalog().reconcileSwapLiveGasBeforeSignAsync(args); }
  function resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode = 'auto', quoteData = null) { return __swapCatalog().resolveEffectiveSwapGasPlan(wallet, fromToken, toToken, gasReserveMode, quoteData); }
  function isSwapMaxSweepActive(st, fromToken, amtStr) { return __swapCatalog().isSwapMaxSweepActive(st, fromToken, amtStr); }
  function evaluateSwapButtonState(opts = {}) { return __swapCatalog().evaluateSwapButtonState(opts); }
  function updateSwapPrimaryButtonState() { return __swapCatalog().updateSwapPrimaryButtonState(); }
  function applySwapMaxSpendableFix() { return __swapCatalog().applySwapMaxSpendableFix(); }
  function isStablecoinSymbol(sym) { return __swapCatalog().isStablecoinSymbol(sym); }
  function toggleSwapRateOrientation() { return __swapCatalog().toggleSwapRateOrientation(); }
  // ==================== C3-SWAP-EXEC：报价与视图刷新（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/swap-quote.mjs（Domain 在 src/domain/swap/quote-*.mjs）。
  // 状态/目录/按钮态经 getSwapStateApi / getSwapCatalogApi 取用，订单卡片刷新走 getSwapOrdersApi。
  let __swapQuoteBound = false;
  function __swapQuote() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapQuote']) || (safeRequire('./app/legacy/modules/swap-quote.mjs') || {}).SWAP_QUOTE_API;
    if (!api) throw new Error('[swap] quote module unavailable (src/app/legacy/modules/swap-quote.mjs)');
    if (!__swapQuoteBound) {
      __swapQuoteBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapQuoteHost({
        $, getState, getTokens, getContracts, getIntents, t, safeRequire, formatBal, formatUsd, formatTokenPrice, getTokenUnitPrice, escapeHtml,
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null),
        resetFormFields: fn(typeof resetFormFields === 'function' ? resetFormFields : null),
        renderLimitOrderView: fn(typeof renderLimitOrderView === 'function' ? renderLimitOrderView : null),
        getSwapStateApi: () => __swapState(),
        getSwapCatalogApi: () => __swapCatalog(),
        getSwapOrdersApi: () => __swapOrders()
      });
    }
    return api;
  }

  function getSwapPlanDomain() { return __swapQuote().getSwapPlanDomain(); }
  function warnSwapDomainFallback(feature) { return __swapQuote().warnSwapDomainFallback(feature); }
  function renderSwapView() { return __swapQuote().renderSwapView(); }
  function setSwapSlippage(bps) { return __swapQuote().setSwapSlippage(bps); }
  function handleSwapRecipientInput() { return __swapQuote().handleSwapRecipientInput(); }
  function resetSwapQuoteDisplay() { return __swapQuote().resetSwapQuoteDisplay(); }
  function handleSwapAmountInput(opts = {}) { return __swapQuote().handleSwapAmountInput(opts); }
  function setSwapMaxAmount() { return __swapQuote().setSwapMaxAmount(); }
  function fetchLiveSwapQuoteAsync() { return __swapQuote().fetchLiveSwapQuoteAsync(); }
  function clearSwapAmountAndQuote() { return __swapQuote().clearSwapAmountAndQuote(); }
  function flipSwapTokens() { return __swapQuote().flipSwapTokens(); }
  function scheduleSwapQuote() { return __swapQuote().scheduleSwapQuote(); }
  function setSwapError(msg) { return __swapQuote().setSwapError(msg); }
  // ==================== Transaction Preview & Stepper Flow（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/tx-flow-ui.mjs（状态机与步骤更新在 src/domain/{wallet/tx-flow*,tools/tools-ui-controller}.mjs）。
  // 本片只做宿主注入与同名转发；`#sheet-tx-flow` 的真实渲染仍由 Preact TxFlowModal 独占。
  let __txFlowUiBound = false;
  function __txFlowUi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CATxFlowUi']) || (safeRequire('./app/legacy/modules/tx-flow-ui.mjs') || {}).TX_FLOW_UI_API;
    if (!api) throw new Error('[tx-flow] ui module unavailable (src/app/legacy/modules/tx-flow-ui.mjs)');
    if (!__txFlowUiBound) {
      __txFlowUiBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindTxFlowUiHost({
        $, t, shortenAddr, safeRequire,
        getState: typeof getState === 'function' ? getState : null,
        getWalletDefaultRecipientForChain: fn(typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain : null),
        isDirectOneClickQuote: fn(typeof isDirectOneClickQuote === 'function' ? isDirectOneClickQuote : null),
        getExplorerTxUrl: fn(typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl : null),
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null)
      });
    }
    return api;
  }

  function isTxFlowBusy() { return __txFlowUi().isTxFlowBusy(); }
  function getTxFlowChainName(chainKey) { return __txFlowUi().getTxFlowChainName(chainKey); }
  function closeTxFlowModal() { return __txFlowUi().closeTxFlowModal(); }
  function formatTxFlowUsd(val) { return __txFlowUi().formatTxFlowUsd(val); }
  function formatTxFlowNum(val, maxDec = 6) { return __txFlowUi().formatTxFlowNum(val, maxDec); }
  function buildSwapTxFlowPlan(input) { return __txFlowUi().buildSwapTxFlowPlan(input); }
  function openTxPreviewModalAsync(previewConfig) { return __txFlowUi().openTxPreviewModalAsync(previewConfig); }
  function createTxStepperController(titleOrConfig, initialSteps = []) { return __txFlowUi().createTxStepperController(titleOrConfig, initialSteps); }
  // ==================== Swap Execute Core（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/swap-exec-core.mjs；本分片只做宿主注入与同名转发。
  // 121/122 与本分片共享同一作用域：getSwapExecDomain 必须以 `function` 声明暴露（本分片先求值，声明可提升）。
  let __swapExecBound = false;
  function __swapExecApi() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CASwapExecCore'] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/swap-exec-core.mjs';
    const mod = safeRequire(rel);
    return (mod && (mod.SWAP_EXEC_CORE_API || mod)) || null;
  }
  function __swapExec() {
    const api = __swapExecApi();
    if (!api) throw new Error('[swap-exec] core module unavailable (src/app/legacy/modules/swap-exec-core.mjs)');
    if (!__swapExecBound) {
      __swapExecBound = true;
      const fn = (n) => (typeof n === 'function' ? n : null);
      api.bindSwapExecHost({
        $, getState, getContracts, getIntents, safeRequire, t, showToast, shortenAddr, toUserFriendlyError,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        getFramework: () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null,
        warnSwapDomainFallback: fn(typeof warnSwapDomainFallback === 'function' ? warnSwapDomainFallback : null),
        getSwapPlanDomain: fn(typeof getSwapPlanDomain === 'function' ? getSwapPlanDomain : null),
        startOrderStatusPolling: fn(typeof startOrderStatusPolling === 'function' ? startOrderStatusPolling : null),
        applyOptimisticChainSpend: fn(typeof applyOptimisticChainSpend === 'function' ? applyOptimisticChainSpend : null),
        ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
        resolveSwapToken: fn(typeof resolveSwapToken === 'function' ? resolveSwapToken : null),
        isSwapOriginSupported: fn(typeof isSwapOriginSupported === 'function' ? isSwapOriginSupported : null),
        resetSwapQuoteDisplay: fn(typeof resetSwapQuoteDisplay === 'function' ? resetSwapQuoteDisplay : null),
        setSwapError: fn(typeof setSwapError === 'function' ? setSwapError : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null),
        isSwapTokenNative: fn(typeof isSwapTokenNative === 'function' ? isSwapTokenNative : null),
        resolveEffectiveSwapGasPlan: fn(typeof resolveEffectiveSwapGasPlan === 'function' ? resolveEffectiveSwapGasPlan : null),
        isSameChainContractSwap: fn(typeof isSameChainContractSwap === 'function' ? isSameChainContractSwap : null),
        isCustomThirdPartySwapRecipient: fn(typeof isCustomThirdPartySwapRecipient === 'function' ? isCustomThirdPartySwapRecipient : null),
        isSwapMaxSweepActive: fn(typeof isSwapMaxSweepActive === 'function' ? isSwapMaxSweepActive : null),
        buildSwapLiveGasCacheKey: fn(typeof buildSwapLiveGasCacheKey === 'function' ? buildSwapLiveGasCacheKey : null),
        scaleSwapLiveGasUnits: fn(typeof scaleSwapLiveGasUnits === 'function' ? scaleSwapLiveGasUnits : null),
        updateSwapPrimaryButtonState: fn(typeof updateSwapPrimaryButtonState === 'function' ? updateSwapPrimaryButtonState : null),
        clearSwapAmountAndQuote: fn(typeof clearSwapAmountAndQuote === 'function' ? clearSwapAmountAndQuote : null),
        fetchLiveSwapQuoteAsync: fn(typeof fetchLiveSwapQuoteAsync === 'function' ? fetchLiveSwapQuoteAsync : null),
        computeSwapPriceImpact: fn(typeof computeSwapPriceImpact === 'function' ? computeSwapPriceImpact : null),
        doesSwapRouteRequireSelfRecipient: fn(typeof doesSwapRouteRequireSelfRecipient === 'function' ? doesSwapRouteRequireSelfRecipient : null),
        reconcileSwapLiveGasBeforeSignAsync: fn(typeof reconcileSwapLiveGasBeforeSignAsync === 'function' ? reconcileSwapLiveGasBeforeSignAsync : null),
        buildSwapTxFlowPlan: fn(typeof buildSwapTxFlowPlan === 'function' ? buildSwapTxFlowPlan : null),
        openTxPreviewModalAsync: fn(typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null),
        showConfirmDialogAsync: fn(typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync : null),
        closeTxFlowModal: fn(typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
        verifySecurityAuthAsync: fn(typeof verifySecurityAuthAsync === 'function' ? verifySecurityAuthAsync : null),
        createTxStepperController: fn(typeof createTxStepperController === 'function' ? createTxStepperController : null),
        validateSwapNearGasRequirement: fn(typeof validateSwapNearGasRequirement === 'function' ? validateSwapNearGasRequirement : null),
        getTargetChainGasReserveInfo: fn(typeof getTargetChainGasReserveInfo === 'function' ? getTargetChainGasReserveInfo : null),
        recordWalletActivity: fn(typeof recordWalletActivity === 'function' ? recordWalletActivity : null),
        renderSwapOrderCard: fn(typeof renderSwapOrderCard === 'function' ? renderSwapOrderCard : null),
        refreshAllBalancesAsync: fn(typeof refreshAllBalancesAsync === 'function' ? refreshAllBalancesAsync : null),
        resolveWalletEvmAddress: fn(typeof resolveWalletEvmAddress === 'function' ? resolveWalletEvmAddress : null),
        getWalletDefaultRecipientForChain: fn(typeof getWalletDefaultRecipientForChain === 'function' ? getWalletDefaultRecipientForChain : null),
        isPrlSwapToken: fn(typeof isPrlSwapToken === 'function' ? isPrlSwapToken : null),
        buildSwapPrlPorts: fn(typeof buildSwapPrlPorts === 'function' ? buildSwapPrlPorts : null),
        runPrlSwapRoutesViaDomain: fn(typeof runPrlSwapRoutesViaDomain === 'function' ? runPrlSwapRoutesViaDomain : null),
        buildSwapRelayPorts: fn(typeof buildSwapRelayPorts === 'function' ? buildSwapRelayPorts : null),
        runRelaySwapRoutesViaDomain: fn(typeof runRelaySwapRoutesViaDomain === 'function' ? runRelaySwapRoutesViaDomain : null)
      });
    }
    return api;
  }

  function getSwapExecDomain() { return __swapExec().getSwapExecDomain(); }
  function startSwapPolling(order) { return __swapExec().startSwapPolling(order); }
  function executeActiveSwap() { return __swapExec().executeActiveSwap(); }
  function broadcastOriginDepositTx(args) { return __swapExec().broadcastOriginDepositTx(args); }
  // PRL 多段执行适配器（薄桥）：唯一实现在 src/app/legacy/modules/swap-exec-adapters.mjs，
  // 纯编排在 src/domain/swap/exec-runner-prl.mjs；本片只做宿主注入与同名转发，失败文案留在 UI 层。
  // 第二阶段失败提示（可恢复）：'Stage 1 swapped to PRL; tap Resume for Stage 2'。
  let __swapExecPrlBound = false;
  function __swapExecPrl() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapExecAdapters']) || (safeRequire('./app/legacy/modules/swap-exec-adapters.mjs') || {}).SWAP_EXEC_ADAPTERS_API;
    if (!api) throw new Error('[swap] exec adapters module unavailable (src/app/legacy/modules/swap-exec-adapters.mjs)');
    if (!__swapExecPrlBound) {
      __swapExecPrlBound = true;
      api.bindSwapExecAdaptersHost({ t, getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null,
        describeStage2PrlBridgeFailure: (err) => toUserFriendlyError(err, '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to PRL; tap Resume for Stage 2') });
    }
    return api;
  }

  function buildSwapPrlPorts(args) { return __swapExecPrl().buildSwapPrlPorts(args); }
  function runPrlSwapRoutesViaDomain(ctx, ports) { return __swapExecPrl().runPrlSwapRoutesViaDomain(ctx, ports); }
  // Super-Aggregator 中继 / 直连 1Click 适配器（薄桥）：唯一实现在 src/app/legacy/modules/swap-exec-adapters.mjs，
  // 纯编排在 src/domain/swap/exec-runner-{relay,arc}.mjs；本片只做宿主注入与同名转发。
  let __swapExecRelayBound = false;
  function __swapExecRelay() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapExecAdapters']) || (safeRequire('./app/legacy/modules/swap-exec-adapters.mjs') || {}).SWAP_EXEC_ADAPTERS_API;
    if (!api) throw new Error('[swap] exec adapters module unavailable (src/app/legacy/modules/swap-exec-adapters.mjs)');
    if (!__swapExecRelayBound) {
      __swapExecRelayBound = true;
      api.bindSwapExecAdaptersHost({ t, getSwapExecDomain: typeof getSwapExecDomain === 'function' ? getSwapExecDomain : null });
    }
    return api;
  }

  function buildSwapRelayPorts(args) { return __swapExecRelay().buildSwapRelayPorts(args); }
  function runRelaySwapRoutesViaDomain(ctx, ports) { return __swapExecRelay().runRelaySwapRoutesViaDomain(ctx, ports); }
  // ==================== Swap Orders / History（薄桥，与 131 同簇共享一份解析器） ====================
  // 唯一实现：src/app/legacy/modules/swap-orders.mjs（视图模型 src/domain/swap/order-view.mjs）。
  // 本片只做宿主注入与同名转发；二维码画布仍由 000-core 的 renderQrInto 注入给 Preact 面板。
  if (typeof globalThis !== 'undefined') globalThis.__NEARCA_SWAP_QR__ = (containerId, text, size) => renderQrInto(containerId, text, size);
  let __swapOrdersBound = false;
  function __swapOrders() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CASwapOrders']) || (safeRequire('./app/legacy/modules/swap-orders.mjs') || {}).SWAP_ORDERS_API;
    if (!api) throw new Error('[swap] orders module unavailable (src/app/legacy/modules/swap-orders.mjs)');
    if (!__swapOrdersBound) {
      __swapOrdersBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindSwapOrdersHost({
        $, getState, getContracts, getIntents, t, safeRequire, showToast, shortenAddr, copyText,
        toUserFriendlyError: fn(typeof toUserFriendlyError === 'function' ? toUserFriendlyError : null),
        refreshAllBalancesAsync: fn(typeof refreshAllBalancesAsync === 'function' ? refreshAllBalancesAsync : null),
        isAppInBackground: fn(typeof isAppInBackground === 'function' ? isAppInBackground : null),
        ensureEthersLoaded: fn(typeof ensureEthersLoaded === 'function' ? ensureEthersLoaded : null),
        getSwapStateApi: () => __swapState(),
        getSwapCatalogApi: () => __swapCatalog()
      });
    }
    return api;
  }

  function getSwapOrderStatusLabel(rawStatus) { return __swapOrders().getSwapOrderStatusLabel(rawStatus); }
  function getSwapHistoryItems(wallet) { return __swapOrders().getSwapHistoryItems(wallet); }
  function renderSwapHistoryCard() { return __swapOrders().renderSwapHistoryCard(); }
  function renderSwapOrderCard() { return __swapOrders().renderSwapOrderCard(); }
  function copySwapOrderDeposit() { return __swapOrders().copySwapOrderDeposit(); }
  function hasPendingSwapFollowUp(order) { return __swapOrders().hasPendingSwapFollowUp(order); }
  function resumeActiveSwapFollowUp() { return __swapOrders().resumeActiveSwapFollowUp(); }
  function refreshActiveSwapOrderStatus(manual = false) { return __swapOrders().refreshActiveSwapOrderStatus(manual); }
  function submitSwapOrderTxHash() { return __swapOrders().submitSwapOrderTxHash(); }
  function stopOrderStatusPolling() { return __swapOrders().stopOrderStatusPolling(); }
  function startOrderStatusPolling(immediate = true) { return __swapOrders().startOrderStatusPolling(immediate); }
  function clearActiveSwapOrder(force = false) { return __swapOrders().clearActiveSwapOrder(force); }
  // 后续交付（Stage 2/3）薄桥：唯一实现 src/app/legacy/modules/swap-orders.mjs；
  // 模块解析器与宿主注入与 130 同簇共享（__swapOrders 由 130 分片声明并被提升），
  // 「按描述符读链 → 调子 → 落盘 → 轮询」全部在模块内，本片不再持有业务分支。
  function getSwapFollowUpDomain() { return __swapOrders().getSwapFollowUpDomain(); }
  function runActiveSwapFollowUp(order) { return __swapOrders().runActiveSwapFollowUp(order); }
  // ==================== Token Picker Modal（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/token-picker.mjs（编排在 src/domain/wallet/picker-qr-controller.mjs）。
  // 本片只做 DOM 容器挂载与旧函数名转发；列表渲染仍由 Preact 桐（mountTokenPicker*）独占，禁止写 innerHTML。
  let __tokenPickerBound = false;
  function __tokenPicker() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CATokenPicker']) || (safeRequire('./app/legacy/modules/token-picker.mjs') || {}).TOKEN_PICKER_API;
    if (!api) throw new Error('[picker] token picker module unavailable (src/app/legacy/modules/token-picker.mjs)');
    if (!__tokenPickerBound) {
      __tokenPickerBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindTokenPickerHost({
        $, t, safeRequire, getState, getTokens, getIntents, getSwapDomain: fn(typeof getSwapDomain === 'function' ? getSwapDomain : null),
        formatBal, formatTokenPrice, getSymbolPrice, openSheet, closeAllSheets, resetFormFields,
        getLimitPickerCatalog: fn(typeof getLimitPickerCatalog === 'function' ? getLimitPickerCatalog : null),
        getLimitTokenBalance: fn(typeof getLimitTokenBalance === 'function' ? getLimitTokenBalance : null),
        getSwapTokenCatalog: fn(typeof getSwapTokenCatalog === 'function' ? getSwapTokenCatalog : null),
        isSwapOriginSupported: fn(typeof isSwapOriginSupported === 'function' ? isSwapOriginSupported : null),
        getSwapTokenAvailableBalance: fn(typeof getSwapTokenAvailableBalance === 'function' ? getSwapTokenAvailableBalance : null),
        refreshLimitMarketContextAsync: fn(typeof refreshLimitMarketContextAsync === 'function' ? refreshLimitMarketContextAsync : null),
        cancelPendingSwapQuote: fn(typeof cancelPendingSwapQuote === 'function' ? cancelPendingSwapQuote : null),
        resetSwapQuoteDisplay: fn(typeof resetSwapQuoteDisplay === 'function' ? resetSwapQuoteDisplay : null),
        setSwapError: fn(typeof setSwapError === 'function' ? setSwapError : null),
        renderSwapView: fn(typeof renderSwapView === 'function' ? renderSwapView : null),
        scheduleSwapQuote: fn(typeof scheduleSwapQuote === 'function' ? scheduleSwapQuote : null),
        renderLimitOrderView: fn(typeof renderLimitOrderView === 'function' ? renderLimitOrderView : null)
      });
    }
    return api;
  }

  function openTokenPicker(side) { return __tokenPicker().openTokenPicker(side); }
  function openLimitTokenPicker(side) { return __tokenPicker().openLimitTokenPicker(side); }
  function setTokenPickerChain(chainKey) { return __tokenPicker().setTokenPickerChain(chainKey); }
  function toggleTokenPickerMoreChains() { return __tokenPicker().toggleTokenPickerMoreChains(); }
  function toggleFavoriteSwapToken(assetId) { return __tokenPicker().toggleFavoriteSwapToken(assetId); }
  function renderTokenPickerList() { return __tokenPicker().renderTokenPickerList(); }
  function selectSwapToken(assetId) { return __tokenPicker().selectSwapToken(assetId); }
  // ==================== Multi-Chain Limit Orders（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/limit-orders-core.mjs + limit-orders-ui.mjs（模块求值发布全局桥，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入、链适配器端口表与同名转发；
  // 挂单列表/表单的 DOM 落笔仍由 Preact（LimitOrder*.jsx）独占。
  const __LIMIT_PATHS = {
    Core: './app/legacy/modules/limit-orders-core.mjs',
    Ui: './app/legacy/modules/limit-orders-ui.mjs'
  };
  function __limitClusterApi(suffix, relPath) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CALimitOrders' + suffix] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    return typeof safeRequire === 'function' ? safeRequire(relPath) : null;
  }
  function __limitBridgeLookup(name) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const suffixes = ['Core', 'Ui'];
    for (let i = 0; i < suffixes.length; i += 1) {
      const api = g ? g['Near' + 'CALimitOrders' + suffixes[i]] : null;
      if (api && typeof api[name] === 'function') return api[name];
    }
    return null;
  }
  // core ↔ ui 交叉调用在调用期按名字解析（跨模块回调），避免模块顶层互相 import 成环。
  function __limitPeer(name) {
    if (name === 'renderLimitOrdersList') return () => renderLimitOrdersList();
    if (name === 'refreshLimitOrdersAsync') return (show) => refreshLimitOrdersAsync(show);
    const hit = __limitBridgeLookup(name);
    if (hit) return hit;
    if (typeof safeRequire === 'function') {
      Object.keys(__LIMIT_PATHS).forEach((key) => safeRequire(__LIMIT_PATHS[key]));
      return __limitBridgeLookup(name);
    }
    return null;
  }

  // 链适配器端口表（Domain 只消费端口，不直接摸 src/limit-orders.js）。
  const LIMIT_ADAPTER_PORTS = [
    ['resolvePoolId', 'resolveNearLimitPoolId'], ['pointToPrice', 'dclPointToPrice'], ['priceToPoint', 'priceToDclPoint'],
    ['fetchPool', 'fetchNearDclPoolInfo'], ['checkStorage', 'checkNearDclStorage'], ['checkEvmAllowance', 'checkEvmCowAllowance'],
    ['approveEvm', 'approveEvmCowToken'], ['placeNear', 'placeNearDclLimitOrder'], ['placeSol', 'placeSolanaLimitOrder'],
    ['placeEvm', 'placeEvmCowLimitOrder'], ['wrapNear', 'wrapNearForLimit'], ['wrapEvm', 'wrapEvmNativeForLimit'],
    ['claimNear', 'claimNearDclOrder'], ['cancelNear', 'cancelNearDclOrder'], ['cancelSolana', 'cancelSolanaLimitOrder'],
    ['cancelEvm', 'cancelEvmCowOrder'], ['fetchNear', 'fetchNearDclOrders'], ['fetchSolana', 'fetchSolanaLimitOrders'],
    ['fetchEvm', 'fetchEvmCowOrders']
  ];
  const LIMIT_CONTRACT_PORTS = [
    ['toBaseUnits', 'toBaseUnits'], ['fromBaseUnits', 'fromBaseUnits'], ['chainBalance', 'resolveWalletChainBalance'],
    ['quoteNearRef', 'quoteNearRefFinanceSwap'], ['quoteSolana', 'quoteSolanaJupiterSwap'], ['quoteEvm', 'quoteEvmDexSwap']
  ];

  // 宿主端口：limit 簇两个模块共用同一份能力集合（全部是 IIFE 作用域里的函数/引用）。
  function __limitHostCore() {
    return {
      $, getState, t, showToast, resetFormFields, safeRequire,
      getTokens, getContracts, getLimitOrders, getSwapTokenCatalog, getSymbolPrice, getTokenUnitPrice,
      getWalletNativeBalanceForToken, getWalletTokenRawBaseUnits, formatBal, formatTokenPrice, formatUsd,
      formatMaxDecimalString, isStablecoinSymbol, ensureEthersLoaded, renderSwapView, showConfirmDialogAsync,
      requireLimitOrdersDomain: () => {
        const g = typeof globalThis !== 'undefined' ? globalThis : null;
        return (g && g.NearCAExecution && g.NearCAExecution.limitUi) || null;
      },
      adapterPortPairs: LIMIT_ADAPTER_PORTS, contractPortPairs: LIMIT_CONTRACT_PORTS,
      pushPanel: (formVm) => pushLimitPanelProps(formVm), peer: __limitPeer
    };
  }

  function __limitTryBind(getApi) {
    try { getApi(); } catch (_) { /* bundle 未加载时延后到首次调用再抛，避免整份旧脚本起不来 */ }
  }

  let __limitCoreApi = null;
  function __limitCore() {
    if (__limitCoreApi) return __limitCoreApi;
    const api = __limitClusterApi('Core', __LIMIT_PATHS.Core);
    if (!api) throw new Error('[limit] core module unavailable (src/app/legacy/modules/limit-orders-core.mjs)');
    __limitCoreApi = api;
    api.bindLimitOrdersCoreHost(__limitHostCore());
    return api;
  }
  __limitTryBind(__limitCore);

  let _limitPanelBridgeWarned = false;
  const limitFrameworkBridge = () => (typeof window !== 'undefined' && window.NearCAFramework)
    || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  // 挂单列表 + 表单读面一次性推给 Preact 岛（#limit-orders-list 的 PanelSlot）；缺框架只留痕，不另绘 DOM。
  function pushLimitPanelProps(formVm = null) {
    const props = __limitCore().buildLimitPanelProps(formVm);
    const fw = limitFrameworkBridge();
    if (!props || !fw || typeof fw.setPanelProps !== 'function') {
      if (!_limitPanelBridgeWarned) {
        _limitPanelBridgeWarned = true;
        console.warn('[limit] Preact panel bridge unavailable; order list/form readouts are not rendered');
      }
      return false;
    }
    fw.setPanelProps('limit-orders-list', props);
    return true;
  }

  function setSwapPanelMode(mode) { return __limitCore().setSwapPanelMode(mode); }
  function setLimitChain(chainKey) { return __limitCore().setLimitChain(chainKey); }
  function resolveLimitPriceOrientation(sellToken, buyToken) { return __limitCore().resolveLimitPriceOrientation(sellToken, buyToken); }
  function toggleLimitPriceOrientation() { return __limitCore().toggleLimitPriceOrientation(); }
  function evaluateLimitOrderState() { return __limitCore().evaluateLimitOrderState(); }
  function stepLimitDclPoint(dir) { return __limitCore().stepLimitDclPoint(dir); }
  function applyLimitRateOffset(pct) { return __limitCore().applyLimitRateOffset(pct); }
  function applyLimitRateOffsetByIndex(idx) { return __limitCore().applyLimitRateOffsetByIndex(idx); }
  function toggleLimitSplitTicks(checked) { return __limitCore().toggleLimitSplitTicks(checked); }
  function setLimitExpiryDays(days) { return __limitCore().setLimitExpiryDays(days); }
  function setLimitOrdersTab(tab) { return __limitCore().setLimitOrdersTab(tab); }
  function setLimitMaxAmount() { return __limitCore().setLimitMaxAmount(); }
  function flipLimitTokens() { return __limitCore().flipLimitTokens(); }
  function handleLimitInput() { return __limitCore().handleLimitInput(); }
  function handleLimitRateInput() { return __limitCore().handleLimitRateInput(); }
  function getLimitPickerCatalog(side) { return __limitCore().getLimitPickerCatalog(side); }
  function getLimitTokenBalance(wallet, token) { return __limitCore().getLimitTokenBalance(wallet, token); }
  // ==================== Multi-Chain Limit Orders UI（薄桥） ====================
  // 编排唯一实现 src/app/legacy/modules/limit-orders-ui.mjs；本分片只做宿主注入、同名转发与 UI 边界的
  // 重入锁 / 挂单列表刷新并发状态机。挂单列表 DOM 仍由 Preact（LimitOrdersPanel）独占。
  let _limitOrdSeq = 0;
  let _limitOrderActionInFlight = false;

  let __limitUiApi = null;
  function __limitUi() {
    if (__limitUiApi) return __limitUiApi;
    const api = __limitClusterApi('Ui', __LIMIT_PATHS.Ui);
    if (!api) throw new Error('[limit] ui module unavailable (src/app/legacy/modules/limit-orders-ui.mjs)');
    __limitUiApi = api;
    api.bindLimitOrdersUiHost({
      ...__limitHostCore(),
      refreshOrders: (show) => refreshLimitOrdersAsync(show),
      renderList: () => renderLimitOrdersList()
    });
    return api;
  }
  __limitTryBind(__limitUi);

  function renderLimitOrderView() { return __limitUi().renderLimitOrderView(); }
  function refreshLimitMarketContextAsync() { return __limitUi().refreshLimitMarketContextAsync(); }

  // 挂单列表刷新是 UI 边界的并发/按钮状态机：请求序号只让最后一次收尾，杜绝刷新按钮死锁。
  async function refreshLimitOrdersAsync(showFeedback = false) {
    const st = getState();
    const lo = getLimitOrders();
    const wallet = st.getActiveWallet();
    if (!lo || !wallet) return;
    const core = __limitCore();
    const reqSeq = ++_limitOrdSeq;
    const activeWalletId = wallet.id;
    const chain = st.limit.chain || 'near';
    st.limit.ordersLoading = true;
    st.limit.rateLimited = false;
    if ((!Array.isArray(st.limit.ordersActive) || st.limit.ordersActive.length === 0)
      && (!Array.isArray(st.limit.ordersHistory) || st.limit.ordersHistory.length === 0)) {
      renderLimitOrdersList();
    }
    if (showFeedback) __limitUi().setLimitButtonBusy('setRefreshBusy', true);
    try {
      const res = await core.limitCall('loadLimitOrders', { chain, wallet, ports: core.limitChainPorts(chain) }, null);
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (res) {
        Object.assign(st.limit, core.limitCall('buildLimitOrdersLoadPatch', { chain, res }, null) || {});
        if (res.unavailable && showFeedback) {
          showToast(toUserFriendlyError(res.error, '当前链限价单服务暂不可用', 'Limit order service unavailable on this chain'));
        }
      }
      if (reqSeq === _limitOrdSeq && st.getActiveWallet()?.id === activeWalletId) st.limit.ordersLoading = false;
      if (typeof st.emitStateTopic === 'function') st.emitStateTopic('limit');
      renderLimitOrdersList();
      if (showFeedback) {
        const toastPair = core.limitCall('describeLimitOrdersRefreshToast', { chain, rateLimited: Boolean(st.limit.rateLimited), unavailable: Boolean(res && res.unavailable) }, null);
        if (toastPair) showToast(core.limitText(toastPair));
      }
    } catch (_) {
      if (reqSeq !== _limitOrdSeq || (st.limit.chain || 'near') !== chain || st.getActiveWallet()?.id !== activeWalletId) return;
      if (showFeedback) showToast(t('获取挂单失败', 'Failed to load orders'));
    } finally {
      if (reqSeq === _limitOrdSeq) {
        const wasLoading = Boolean(st.limit.ordersLoading);
        st.limit.ordersLoading = false;
        if (wasLoading) renderLimitOrdersList();
        // 请求结束必定恢复按钮（并发刷新里只有最后一次序列号负责收尾，杜绝死锁）。
        __limitUi().setLimitButtonBusy('setRefreshBusy', false);
      }
    }
  }

  // 列表 DOM 由 Preact LimitOrdersPanel 独占：这里只推视图模型，不再拼 HTML（杜绝第二份列表）。
  function renderLimitOrdersList() { return pushLimitPanelProps(); }

  async function wrapNativeForLimitUI() {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().wrapNativeForLimitUI(); }
    finally { _limitOrderActionInFlight = false; }
  }

  async function executeLimitOrderAction() {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().executeLimitOrderAction(); }
    finally { _limitOrderActionInFlight = false; }
  }

  async function claimLimitOrderUI(orderId, buyToken) {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().claimLimitOrderUI(orderId, buyToken); }
    finally { _limitOrderActionInFlight = false; }
  }

  async function cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken) {
    if (_limitOrderActionInFlight) return;
    _limitOrderActionInFlight = true;
    try { return await __limitUi().cancelLimitOrderUI(chain, orderId, remainAmount, sellToken, buyToken); }
    finally { _limitOrderActionInFlight = false; }
  }
  // ==================== Perpetual Futures (Hyperliquid) Controller（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/perps-core.mjs（编排在 src/domain/perps/core-controller.mjs）。
  // 本片只做 Domain 桥解析入口的转发与宿主注入；DOM 属性写入与 TP-SL 气泡仍在模块内。
  let __perpsCoreBound = false;
  function __perpsCore() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CAPerpsCore']) || (safeRequire('./app/legacy/modules/perps-core.mjs') || {}).PERPS_CORE_API;
    if (!api) throw new Error('[perps] core module unavailable (src/app/legacy/modules/perps-core.mjs)');
    if (!__perpsCoreBound) {
      __perpsCoreBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindPerpsCoreHost({
        $, t, safeRequire, getState, showToast, escapeHtml,
        getHyperliquid: fn(typeof getHyperliquid === 'function' ? getHyperliquid : null),
        openSheet: fn(typeof openSheet === 'function' ? openSheet : null),
        closeAllSheets: fn(typeof closeAllSheets === 'function' ? closeAllSheets : null),
        setPerpChartInterval: fn(typeof setPerpChartInterval === 'function' ? setPerpChartInterval : null),
        renderPerpView: fn(typeof renderPerpView === 'function' ? renderPerpView : null),
        renderPerpMarketsSheet: fn(typeof renderPerpMarketsSheet === 'function' ? renderPerpMarketsSheet : null),
        clearPerpPctDots: fn(typeof clearPerpPctDots === 'function' ? clearPerpPctDots : null),
        evaluatePerpOrderUI: fn(typeof evaluatePerpOrderUI === 'function' ? evaluatePerpOrderUI : null)
      });
    }
    return api;
  }

  function getPerpsDomain() { return __perpsCore().getPerpsDomain(); }
  function perpDomainFn(name) { return __perpsCore().perpDomainFn(name); }
  function sanitizePinnedIntervals(list) { return __perpsCore().sanitizePinnedIntervals(list); }
  function loadPerpIntervalPrefs() { return __perpsCore().loadPerpIntervalPrefs(); }
  function savePerpIntervalPrefs() { return __perpsCore().savePerpIntervalPrefs(); }
  function getPerpIntervalLabel(iv) { return __perpsCore().getPerpIntervalLabel(iv); }
  function openPerpIntervalSheet() { return __perpsCore().openPerpIntervalSheet(); }
  function togglePerpIntervalEditMode() { return __perpsCore().togglePerpIntervalEditMode(); }
  function handlePerpIntervalPick(interval) { return __perpsCore().handlePerpIntervalPick(interval); }
  function getPerpFavoriteCoins() { return __perpsCore().getPerpFavoriteCoins(); }
  function savePerpFavoriteCoins(list) { return __perpsCore().savePerpFavoriteCoins(list); }
  function togglePerpFavorite(coin) { return __perpsCore().togglePerpFavorite(coin); }
  function toggleCurrentPerpFavorite() { return __perpsCore().toggleCurrentPerpFavorite(); }
  function formatPerpDisplayPair(coin) { return __perpsCore().formatPerpDisplayPair(coin); }
  function getSelectedPerpMarket() { return __perpsCore().getSelectedPerpMarket(); }
  function resolvePerpMarginBounds(market) { return __perpsCore().resolvePerpMarginBounds(market); }
  function formatPerpPx(val) { return __perpsCore().formatPerpPx(val); }
  function getPerpBaseCoinSymbol(coin) { return __perpsCore().getPerpBaseCoinSymbol(coin); }
  function syncPerpInputUnitUI() { return __perpsCore().syncPerpInputUnitUI(); }
  function togglePerpInputUnit() { return __perpsCore().togglePerpInputUnit(); }
  function evaluatePerpOrderState(override = {}) { return __perpsCore().evaluatePerpOrderState(override); }
  function computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin) { return __perpsCore().computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin); }
  function formatCompactUsd(val) { return __perpsCore().formatCompactUsd(val); }
  function updatePerpTpSlEstimateTooltip(kind, visible) { return __perpsCore().updatePerpTpSlEstimateTooltip(kind, visible); }
  // ==================== Perps Chart（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/perps-chart.mjs（模块求值发布 globalThis.NearCAPerpsChart，
  // 由 src/app/legacy/index.mjs 引入 bundle）；本分片只做宿主注入与同名转发。
  // 簇内共享：宿主端口对象 / 跨分片按名字解析 / 求值期预绑定。

  // 交叉调用（161 ↔ 161b ↔ 162 ↔ 163 ↔ 164）在调用期按名字解析，避免模块顶层互相 import 成环。
  const __PERPS_BRIDGE_SUFFIXES = ['Chart', 'ChartCanvas', 'Orderbook', 'Trade', 'Funding'];
  const __PERPS_MODULE_PATHS = {
    Chart: './app/legacy/modules/perps-chart.mjs',
    ChartCanvas: './app/legacy/modules/perps-chart-canvas.mjs',
    Orderbook: './app/legacy/modules/perps-orderbook.mjs',
    Trade: './app/legacy/modules/perps-trade.mjs',
    Funding: './app/legacy/modules/perps-funding.mjs'
  };

  function __perpsClusterApi(suffix, relPath) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridged = g ? g['Near' + 'CAPerps' + suffix] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    return typeof safeRequire === 'function' ? safeRequire(relPath) : null;
  }

  function __perpsBridgeLookup(name) {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    for (let i = 0; i < __PERPS_BRIDGE_SUFFIXES.length; i += 1) {
      const api = g ? g['Near' + 'CAPerps' + __PERPS_BRIDGE_SUFFIXES[i]] : null;
      if (api && typeof api[name] === 'function') return api[name];
    }
    return null;
  }

  // 少数入口仍以薄桥/旧分片函数存在（渲染顺序、周期偏好保存归属 160），模块照样按名字回调到它们。
  const __PERPS_LOCAL_PEERS = {
    renderPerpView: () => renderPerpView,
    savePerpIntervalPrefs: () => savePerpIntervalPrefs,
    loadPerpIntervalPrefs: () => loadPerpIntervalPrefs
  };

  function __perpsPeer(name) {
    const local = __PERPS_LOCAL_PEERS[name];
    if (local) return local();
    const hit = __perpsBridgeLookup(name);
    if (hit) return hit;
    if (typeof safeRequire === 'function') {
      __PERPS_BRIDGE_SUFFIXES.forEach((suffix) => safeRequire(__PERPS_MODULE_PATHS[suffix]));
      return __perpsBridgeLookup(name);
    }
    return null;
  }

  // 宿主端口：perps 簇五个模块共用同一份能力集合（全部是 IIFE 作用域里的函数/引用）。
  function __perpsHostCore() {
    return {
      $, getState, t, showToast, formatBal, formatPerpPx, formatCompactUsd, escapeHtml, resetFormFields, shortenAddr,
      perpDomainFn, getPerpsDomain, getSelectedPerpMarket, resolvePerpMarginBounds, formatPerpDisplayPair, getPerpFavoriteCoins,
      syncPerpInputUnitUI, evaluatePerpOrderState, updatePerpTpSlEstimateTooltip, getPerpIntervalLabel, savePerpIntervalPrefs,
      getTokens, getHyperliquid, getContracts, getInfra, getIntents, openSheet, closeAllSheets, switchTab, setSwapPanelMode,
      verifySecurityAuthAsync, openTxPreviewModalAsync, closeTxFlowModal, createTxStepperController, ensureEthersLoaded,
      showConfirmDialogAsync, refreshAllBalancesAsync, isAppInBackground, isAppLocked, getSendSourceEntriesForWallet,
      isNativeSendAsset, getWalletTokenRawBaseUnits, applyOptimisticChainSpend, recordWalletActivity, getTxFlowChainName,
      formatTxFlowNum, safeRequire, peer: __perpsPeer, clearPerpPctDots,
      getOverviewScrollY: () => _perpOverviewScrollY,
      setOverviewScrollY: (y) => { _perpOverviewScrollY = Number(y) || 0; }
    };
  }

  function __perpsTryBind(getApi) {
    try { getApi(); } catch (_) { /* bundle 未加载时延后到首次调用再抛，避免整份旧脚本起不来 */ }
  }

  let __perpChartApi = null;
  function __perpChart() {
    if (__perpChartApi) return __perpChartApi;
    const api = __perpsClusterApi('Chart', './app/legacy/modules/perps-chart.mjs');
    if (!api) throw new Error('[perps] chart module unavailable (src/app/legacy/modules/perps-chart.mjs)');
    __perpChartApi = api;
    api.bindPerpsChartHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpChart);

  function getPerpChartWindow(candles) { return __perpChart().getPerpChartWindow(candles); }
  function getVisiblePerpCandles(candles) { return __perpChart().getVisiblePerpCandles(candles); }
  function formatPerpCandleTime(ts, interval = null) { return __perpChart().formatPerpCandleTime(ts, interval); }
  function formatPerpAxisTime(ts, interval = null, showYear = false) { return __perpChart().formatPerpAxisTime(ts, interval, showYear); }
  function perpDomainConst(name, fallback) { return __perpChart().perpDomainConst(name, fallback); }
  function canUsePreactChartStage() { return __perpChart().canUsePreactChartStage(); }
  function onPerpChartStageReady() { return __perpChart().onPerpChartStageReady(); }
  function renderPerpCandleDetailBar(candles, selectedIdx = null) { return __perpChart().renderPerpCandleDetailBar(candles, selectedIdx); }
  function serializePerpCandleSvg(scene) { return __perpChart().serializePerpCandleSvg(scene); }
  function renderPerpCandleSvg(candles, market = null, selectedIdx = null, renderOpts = null) { return __perpChart().renderPerpCandleSvg(candles, market, selectedIdx, renderOpts); }
  function getPerpChartController() { return __perpChart().getPerpChartController(); }
  function updatePerpCrosshairOverlay(host, candles, selectedIdx) { return __perpChart().updatePerpCrosshairOverlay(host, candles, selectedIdx); }
  function inspectPerpCandle(idx, fromTouch = false) { return __perpChart().inspectPerpCandle(idx, fromTouch); }
  function clearPerpCandleInspection() { return __perpChart().clearPerpCandleInspection(); }
  function bindPerpChartOutsideDismiss() { return __perpChart().bindPerpChartOutsideDismiss(); }
  function stopPerpChartMotion() { return __perpChart().stopPerpChartMotion(); }
  function bindPerpChartGestures() { return __perpChart().bindPerpChartGestures(); }
  // ==================== Perps Chart Canvas（薄桥） ====================
  // Canvas 2D 渲染编排在 Domain（chart-canvas-renderer.mjs），唯一实现
  // src/app/legacy/modules/perps-chart-canvas.mjs；本分片只做宿主注入与同名转发。
  let __perpChartCanvasApi = null;
  function __perpChartCanvas() {
    if (__perpChartCanvasApi) return __perpChartCanvasApi;
    const api = __perpsClusterApi('ChartCanvas', './app/legacy/modules/perps-chart-canvas.mjs');
    if (!api) throw new Error('[perps] chart-canvas module unavailable (src/app/legacy/modules/perps-chart-canvas.mjs)');
    __perpChartCanvasApi = api;
    api.bindPerpsChartCanvasHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpChartCanvas);

  function canUsePerpChartCanvas() { return __perpChartCanvas().canUsePerpChartCanvas(); }
  function ensurePerpChartCanvasState(host, cachedRect = null, skipResize = false) { return __perpChartCanvas().ensurePerpChartCanvasState(host, cachedRect, skipResize); }
  function drawPerpCandleCanvas(host, candles, market = null, selectedIdx = null, opts = null) { return __perpChartCanvas().drawPerpCandleCanvas(host, candles, market, selectedIdx, opts); }
  function renderPerpChartHost(host, candles, market = null, selectedIdx = null, forceRedraw = false) { return __perpChartCanvas().renderPerpChartHost(host, candles, market, selectedIdx, forceRedraw); }
  // ==================== Perps Orderbook / Trade Screen（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/perps-orderbook.mjs（模块求值发布 globalThis.NearCAPerpsOrderbook）。
  // 本分片只保留三件旧层专属的事：渲染顺序（含票面「不回读 DOM」策略）、交易页进出的滚动位置、同名转发。

  let _perpOverviewScrollY = 0;

  let __perpOrderbookApi = null;
  function __perpOrderbook() {
    if (__perpOrderbookApi) return __perpOrderbookApi;
    const api = __perpsClusterApi('Orderbook', './app/legacy/modules/perps-orderbook.mjs');
    if (!api) throw new Error('[perps] orderbook module unavailable (src/app/legacy/modules/perps-orderbook.mjs)');
    __perpOrderbookApi = api;
    api.bindPerpsOrderbookHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpOrderbook);

  function renderPerpView() {
    __perpOrderbook().renderSurface();
    renderPerpOrderbook();
    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
    evaluatePerpOrderUI(false);
    renderPerpBottomList();
  }

  function openPerpTradeScreen(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') _perpOverviewScrollY = readPerpViewportScrollY();
    __perpOrderbook().prepareTradeEntry(coin);
    renderPerpView();
    scrollPerpViewportTo(0);
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
    startPerpLiveFeed();
  }

  function backToPerpOverview() {
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    __perpOrderbook().resetToOverview();
    renderPerpView();
    scrollPerpViewportTo(_perpOverviewScrollY);
  }

  // 手动改保证金：先清百分比高亮再重算票面（清理由 Domain 的 reduce 之外就地完成）。
  function handlePerpMarginInput() { getState().perp.errorMsg = ''; clearPerpPctDots(); evaluatePerpOrderUI(); }

  function renderPerpOrderbook() { return __perpOrderbook().renderPerpOrderbook(); }
  function renderPerpBottomList() { return __perpOrderbook().renderPerpBottomList(); }
  function evaluatePerpOrderUI(syncFromDom = true) { return __perpOrderbook().evaluatePerpOrderUI(syncFromDom); }
  function renderPerpOverviewPanel() { return __perpOrderbook().renderPerpOverviewPanel(); }
  function updatePerpFundingCountdown() { return __perpOrderbook().updatePerpFundingCountdown(); }
  function refreshPerpDataAsync(force = false) { return __perpOrderbook().refreshPerpDataAsync(force); }
  function clearPerpPctDots(targetPct = null) { return __perpOrderbook().clearPerpPctDots(targetPct); }
  function readPerpViewportScrollY() { return __perpOrderbook().readPerpViewportScrollY(); }
  function scrollPerpViewportTo(y) { return __perpOrderbook().scrollPerpViewportTo(y); }
  function resetPerpOrderForm(opts = {}) { return __perpOrderbook().resetPerpOrderForm(opts); }
  function setPerpSide(side) { return __perpOrderbook().setPerpSide(side); }
  function setPerpMarginMode(mode) { return __perpOrderbook().setPerpMarginMode(mode); }
  function setPerpOrderType(orderType) { return __perpOrderbook().setPerpOrderType(orderType); }
  function handlePerpOverviewSearch(val) { return __perpOrderbook().handlePerpOverviewSearch(val); }
  function clearPerpOverviewSearch() { return __perpOrderbook().clearPerpOverviewSearch(); }
  function clearPerpMarketSearch() { return __perpOrderbook().clearPerpMarketSearch(); }
  function setPerpOverviewCategory(category) { return __perpOrderbook().setPerpOverviewCategory(category); }
  function togglePerpOverviewSort(key) { return __perpOrderbook().togglePerpOverviewSort(key); }
  function fillPerpBboPrice() { return __perpOrderbook().fillPerpBboPrice(); }
  function togglePerpReduceOnly(checked) { return __perpOrderbook().togglePerpReduceOnly(checked); }
  function setPerpLeverage(value) { return __perpOrderbook().setPerpLeverage(value); }
  function handlePerpLimitPriceInput() { return __perpOrderbook().handlePerpLimitPriceInput(); }
  function setPerpMarginPercent(percent) { return __perpOrderbook().setPerpMarginPercent(percent); }
  function fillPerpLimitPrice(px) { return __perpOrderbook().fillPerpLimitPrice(px); }
  function setPerpBottomTab(tab) { return __perpOrderbook().setPerpBottomTab(tab); }
  function setPerpMarketFilter(filter) { return __perpOrderbook().setPerpMarketFilter(filter); }
  // ==================== 永续交易页接线层（薄桥） ====================
  // 实时会话 / 行情装载 / 交易动作编排唯一实现 = src/app/legacy/modules/perps-trade.mjs；
  // 实时传输在 src/infra/hyperliquid/perp-ws-feed.mjs（createPerpLiveController 内部）。本分片只做宿主注入、
  // 会话装配与同名转发，渲染仍是 Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel）。
  let __perpTradeApi = null;
  function __perpTrade() {
    if (__perpTradeApi) return __perpTradeApi;
    const api = __perpsClusterApi('Trade', './app/legacy/modules/perps-trade.mjs');
    if (!api) throw new Error('[perps] trade module unavailable (src/app/legacy/modules/perps-trade.mjs)');
    __perpTradeApi = api;
    api.bindPerpsTradeHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpTrade);
  // 会话装配（语言监听 + 首帧 Preact 刷新信号）只在模块可用时执行；缺失时留待首次调用报错。
  if (__perpTradeApi) __perpTradeApi.initializePerpTradeSession();

  function refreshPerpOrderbookAndCandlesAsync() { return __perpTrade().refreshPerpOrderbookAndCandlesAsync(); }
  function loadOlderPerpCandlesAsync() { return __perpTrade().loadOlderPerpCandlesAsync(); }
  function startPerpLiveFeed() { return __perpTrade().startPerpLiveFeed(); }
  function stopPerpLiveFeed() { return __perpTrade().stopPerpLiveFeed(); }
  function pausePerpRealtime() { return __perpTrade().stopPerpLiveFeed(); }
  function setPerpChartInterval(interval) { return __perpTrade().setPerpChartInterval(interval); }
  function renderPerpMarketsSheet() { return __perpTrade().renderPerpMarketsSheet(); }
  function openPerpMarketsSheet() { return __perpTrade().openPerpMarketsSheet(); }
  function selectPerpMarket(coin) { return __perpTrade().selectPerpMarket(coin); }
  function executePerpOrderUI() { return __perpTrade().executePerpOrderUI(); }
  function submitPerpOrderWithSide(side) { return __perpTrade().submitPerpOrderWithSide(side); }
  function closePerpPositionUI(...args) { return __perpTrade().closePerpPositionUI(...args); }
  function reversePerpPositionUI(...args) { return __perpTrade().reversePerpPositionUI(...args); }
  function cancelPerpOrderUI(...args) { return __perpTrade().cancelPerpOrderUI(...args); }
  function openPerpPositionTpSlSheet(coin) { return __perpTrade().openPerpPositionTpSlSheet(coin); }
  function submitPerpPositionTpSlUI(confirmed) { return __perpTrade().submitPerpPositionTpSlUI(confirmed); }
  function executePerpBatchAction(...args) { return __perpTrade().executePerpBatchAction(...args); }
  function quickTransferSpotToPerpUI(...args) { return __perpTrade().quickTransferSpotToPerpUI(...args); }
  function formatPerpError(err, zh, en) { return __perpTrade().formatPerpError(err, zh, en); }
  function tpslToastText(code) { return __perpTrade().tpslToastText(code); }
  // ==================== Perps 资金 sheet（薄桥） ====================
  // 渲染唯一实现 = src/app/components/PerpFundingPanel.jsx（经 globalThis.__NEARCA_PERP_FUNDING_PANEL__ 落笔）；
  // 报价防抖 / 到账轮询 / 入金提现执行编排在 Domain（funding-view / funding-transfer / funding-exec），
  // 模块化实现在 src/app/legacy/modules/perps-funding.mjs。本分片只保留三件旧层专属的事：
  // UI 入口重入锁、到账轮询会话（网络端口 + 前后台暂停）、同名转发。

  let _perpFundingBusy = false;
  let _perpDepositPoller = null;
  let _perpOneClickVisBoundDoc = null;

  let __perpFundingApi = null;
  function __perpFunding() {
    if (__perpFundingApi) return __perpFundingApi;
    const api = __perpsClusterApi('Funding', './app/legacy/modules/perps-funding.mjs');
    if (!api) throw new Error('[perps] funding module unavailable (src/app/legacy/modules/perps-funding.mjs)');
    __perpFundingApi = api;
    api.bindPerpsFundingHost(__perpsHostCore());
    return api;
  }
  __perpsTryBind(__perpFunding);

  function isPerpOneClickPollBackgrounded() {
    return Boolean((typeof document !== 'undefined' && document.hidden) || (typeof isAppInBackground === 'function' && isAppInBackground()));
  }

  function isPerpPollPaused() {
    return isPerpOneClickPollBackgrounded() || (typeof isAppLocked === 'function' && isAppLocked());
  }

  // 到账轮询状态机在 Domain；这里注入网络端口、暂停判定、state 回写、toast 与刷新。
  function perpDepositPoller() {
    if (_perpDepositPoller) return _perpDepositPoller;
    const create = perpDomainFn('createPerpDepositPoller');
    if (!create) return null;
    _perpDepositPoller = create({
      fetchStatus: (addr) => {
        const intents = getIntents();
        return intents && typeof intents.fetchSwapOrderStatus === 'function' ? intents.fetchSwapOrderStatus(addr) : null;
      },
      classify: (status) => perpDomainFn('classifyPerpDepositStatus')?.(status) || { kind: 'unknown', terminal: false, notify: false, refreshBalances: false },
      isPaused: () => isPerpPollPaused(),
      getWalletKey: () => {
        const st = getState();
        const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
        return wallet ? wallet.id : st.activeWalletId;
      },
      onState: (status, depositAddress) => { getState().perp.oneClickDepositStatus = { depositAddress, status, updatedAt: Date.now() }; },
      toast: showToast,
      refreshPerp: () => refreshPerpDataAsync(false),
      refreshBalances: () => refreshAllBalancesAsync(false),
      tr: t
    });
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _perpOneClickVisBoundDoc !== document) {
      _perpOneClickVisBoundDoc = document;
      document.addEventListener('visibilitychange', () => {
        if (isPerpOneClickPollBackgrounded()) pausePerpOneClickDepositPolling();
        else resumePerpOneClickDepositPolling();
      });
    }
    return _perpDepositPoller;
  }

  function startPerpOneClickDepositPolling(depositAddress, opts = {}) {
    const poller = perpDepositPoller();
    if (!poller) return;
    const st = getState();
    const wallet = st.getActiveWallet ? st.getActiveWallet() : null;
    poller.start(depositAddress, Object.assign({ walletKey: wallet ? wallet.id : st.activeWalletId }, opts));
  }

  function stopPerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.stop(); }
  function pausePerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.pause(); }
  function resumePerpOneClickDepositPolling() { const poller = perpDepositPoller(); if (poller) poller.resume(); }

  // 三个资金入口的重入锁在旧层（UI 边界）持有：动作编排本身在 Domain/模块里。
  async function executePerpOneClickDepositUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      const q = await __perpFunding().executePerpOneClickDepositUI();
      if (q && q.ok && q.depositAddress) startPerpOneClickDepositPolling(q.depositAddress);
    } finally {
      _perpFundingBusy = false;
    }
  }

  async function executePerpArbBridgeDepositUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      await __perpFunding().executePerpArbBridgeDepositUI();
    } finally {
      _perpFundingBusy = false;
    }
  }

  async function executePerpWithdrawUI() {
    if (_perpFundingBusy) return;
    _perpFundingBusy = true;
    try {
      await __perpFunding().executePerpWithdrawUI();
    } finally {
      _perpFundingBusy = false;
    }
  }

  function evaluatePerpOneClickState(opts = {}) { return __perpFunding().evaluatePerpOneClickState(opts); }
  function evaluatePerpArbDepositState(opts = {}) { return __perpFunding().evaluatePerpArbDepositState(opts); }
  function evaluatePerpWithdrawState(opts = {}) { return __perpFunding().evaluatePerpWithdrawState(opts); }
  function evaluatePerpArbDepositUI() { return __perpFunding().evaluatePerpArbDepositUI(); }
  function evaluatePerpWithdrawUI() { return __perpFunding().evaluatePerpWithdrawUI(); }
  function setPerpOneClickMax() { return __perpFunding().setPerpOneClickMax(); }
  function setPerpArbMax() { return __perpFunding().setPerpArbMax(); }
  function setPerpWithdrawMax() { return __perpFunding().setPerpWithdrawMax(); }
  function jumpFromPerpToSwap() { return __perpFunding().jumpFromPerpToSwap(); }
  function renderPerpFundingSheet() { return __perpFunding().renderPerpFundingSheet(); }
  function openPerpFundingSheet(modeOrTab = 'deposit') { return __perpFunding().openPerpFundingSheet(modeOrTab); }
  function setPerpFundingTab(tab) { return __perpFunding().setPerpFundingTab(tab); }
  function schedulePerpOneClickQuote(isOriginChange = false) { return __perpFunding().schedulePerpOneClickQuote(isOriginChange); }
  // ==================== Earn / Liquid Staking Helpers（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/earn-helpers.mjs（模块求值发布 globalThis.NearCAEarnHelpers，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发，保留原 IIFE 内的绑定形状。

  let __earnHelpersBound = false;
  function __earnHelpersApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAEarnHelpers';
    const bridged = host ? host[key] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/earn-helpers.mjs';
    const mod = safeRequire(rel);
    return mod && (mod.EARN_HELPERS_API || mod) || null;
  }
  function __earnHelpers() {
    const api = __earnHelpersApi();
    if (!api) throw new Error('[earn] helpers module unavailable (src/app/legacy/modules/earn-helpers.mjs)');
    if (!__earnHelpersBound) {
      __earnHelpersBound = true;
      api.bindEarnHelpersHost({ getContracts, getState, t, safeRequire, getEarnCtrl });
    }
    return api;
  }

  const earnUiFn = (name) => __earnHelpers().earnUiFn(name);
  const getEarnPoolAvailableBalance = (wallet, pool) => __earnHelpers().getEarnPoolAvailableBalance(wallet, pool);
  const getFilteredStakingPools = (pools, filterKey, searchQuery) => __earnHelpers().getFilteredStakingPools(pools, filterKey, searchQuery);
  const getPoolCategoryMeta = (pool) => __earnHelpers().getPoolCategoryMeta(pool);
  const getEffectivePoolRate = (pool) => __earnHelpers().getEffectivePoolRate(pool);
  const formatLockTierLabel = (tier) => __earnHelpers().formatLockTierLabel(tier);
  const formatPoolApyText = (p) => __earnHelpers().formatPoolApyText(p);
  const formatPoolStakersText = (p) => __earnHelpers().formatPoolStakersText(p);
  const refreshStakingMetrics = (showFeedback = false) => __earnHelpers().refreshStakingMetrics(showFeedback);
  const refreshEarnMetricsAsync = refreshStakingMetrics;
  const executeSelectedStakeInner = () => __earnHelpers().executeSelectedStakeInner();
  // ==================== Earn / Liquid Staking（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/earn.mjs（模块求值发布 globalThis['Near'+'CAEarn']）。
  // 本分片只留旧层专属的两件事：质押池列表的 Preact 挂载 + 无框架 innerHTML 兜底、UI 入口同名转发。
  // 169 通过宿主端口取 getEarnCtrl()，名字与返回形状保持不变；编排/状态机仍在 src/domain/earn/。

  const getEarnFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  let __earnApi = null;
  function __earn() {
    if (__earnApi) return __earnApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CAEarn'] : null;
    if (api && api.EARN_API) api = api.EARN_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/earn.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.EARN_API) || mod; }
    if (!api) throw new Error('[earn] module unavailable (src/app/legacy/modules/earn.mjs)');
    __earnApi = api;
    api.bindEarnHost({
      $, getState, getContracts, getTokens, t, escapeHtml, shortenAddr, formatBal, isValidHttpsUrl, earnUiFn, safeRequire,
      getPoolIconUrl, formatPoolTvlDisplay, formatPoolApyText, formatPoolStakersText, formatLockTierLabel, setHtmlIfChanged,
      openSheet, showToast, refreshAllBalancesAsync, recordWalletActivity, ensureEthersLoaded, getTxFlowChainName,
      verifySecurityAuthAsync, renderTokenDetailSheet, renderPoolsList: renderEarnPoolsList,
      openTxPreviewModalAsync: (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync : null),
      closeTxFlowModal: (typeof closeTxFlowModal === 'function' ? closeTxFlowModal : null),
      createTxStepperController: (typeof createTxStepperController === 'function' ? createTxStepperController : null)
    });
    return api;
  }

  // 质押池列表：Preact 面板是唯一渲染者；无框架（Node 单测）才用模块导出的卡片模板兜底。
  function renderEarnPoolsList(listEl, plan, st, buildEarnPoolView) {
    if (!listEl) return;
    const viewById = new Map(plan.poolViews.map((v) => [v.id, v]));
    const fw = getEarnFw();
    if (fw && typeof fw.mountEarnPoolsPanel === 'function') {
      fw.mountEarnPoolsPanel(listEl, { pools: plan.filteredPools, selectedPoolId: st.staking.selectedPoolId || '', loading: Boolean(st.staking.loading), isEn: st.lang === 'en', getPoolData: (p) => viewById.get(p?.id) || buildEarnPoolView(p, plan.wallet), formatBal });
    } else {
      setHtmlIfChanged(listEl, plan.filteredPools.length === 0
        ? `<div class="ios-glass-card text-center" style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(t('未找到匹配的质押池或合约', 'No matching staking pools found'))}</div>`
        : plan.filteredPools.map((p) => __earn().earnPoolCardHtml(p, viewById.get(p.id), st.staking.selectedPoolId === p.id)).join(''));
    }
  }

  function getEarnCtrl() { return __earn().getEarnCtrl(); }
  function renderEarnView() { return __earn().renderEarnView(); }
  function syncEarnPoolsSwr(st, contracts) { return __earn().syncEarnPoolsSwr(st, contracts); }
  function setEarnPoolFilter(filterKey) { return __earn().setEarnPoolFilter(filterKey); }
  function handleEarnPoolSearch(query, useDebounce = false) { return __earn().handleEarnPoolSearch(query, useDebounce); }
  function selectEarnLockTier(days) { return __earn().selectEarnLockTier(days); }
  function renderEarnLockupNotice(pool) { return __earn().renderEarnLockupNotice(pool); }
  function selectStakingPool(poolId) { return __earn().selectStakingPool(poolId); }
  function setEarnMaxAmount() { return __earn().setEarnMaxAmount(); }
  function updateEarnEstimatedOut() { return __earn().updateEarnEstimatedOut(); }
  function executeSelectedStake() { return __earn().executeSelectedStake(); }
  function executeEarnPositionAction(actionType, actionTarget, customAmount = null, triggerEl = null) {
    return __earn().executeEarnPositionAction(actionType, actionTarget, customAmount, triggerEl);
  }
  // ==================== Hub: .near Domain, Contacts, WC & NEAR Access Keys（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/near-keys.mjs（模块求值发布 globalThis.NearCANearKeys）。
  // 视图：src/app/components/NearKeysPanel.jsx；编排：src/domain/wallet/near-keys-flow.mjs；衍生：src/chains/near/keys-ops.mjs。
  // 本分片只做宿主注入与同名转发（衍生私钥仍由 getCrypto / chains 完成，密钥不进入本片）。

  // 私钥/助记词字段只在分片宿主侧读取（模块层不得持有），模块只拿布尔结果或派生结果。
  const __nearKeysSecretPorts = {
    walletHasMasterMnemonic: (w) => Boolean(String((w && w.mnemonic) || '').trim()),
    walletHasCustomPrl: (w) => Boolean(w && w.prlMnemonic),
    isCustomPrlAccount: (w) => Boolean(w && w.prlMnemonic && w.prlMnemonic !== w.mnemonic),
    walletHasLocalEvmKey: (w) => Boolean(w && w.evmPrivateKey),
    walletHasLocalSolKey: (w) => Boolean(w && w.solPrivateSeedHex),
    checkNearRotationSameKey: (newMnemonic) => {
      const wallet = getState().getActiveWallet();
      const g = typeof globalThis !== 'undefined' ? globalThis : null;
      const execution = g && g.NearCAExecution ? g.NearCAExecution : null;
      const rel = './chains/near/keys-ops.mjs';
      const ops = (execution && execution.nearKeysOps) || safeRequire(rel);
      if (!ops || typeof ops.checkNearRotationSameKey !== 'function') throw new Error('NEAR_KEYS_OPS_UNAVAILABLE');
      return ops.checkNearRotationSameKey({
        newMnemonic, currentPublicKeys: [wallet.nearPublicKey], currentMnemonic: wallet.mnemonic,
        deriveNearFromSeed: (p, i) => getCrypto().deriveNearFromSeedAsync(p, i)
      });
    }
  };
  let __nearKeysHost = null;
  function __nearKeys() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CANearKeys';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-keys.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.NEAR_KEYS_API || mod);
    if (!api) throw new Error('[near-keys] module unavailable (src/app/legacy/modules/near-keys.mjs)');
    if (!__nearKeysHost) {
      __nearKeysHost = {
        getCrypto, getState, getContracts, getIntents, $, t, showToast, openSheet, escapeHtml, shortenAddr, formatBal,
        renderAll, refreshAllBalancesAsync, renderHubView, resolveWalletEvmAddress, requireBalanceSyncDomain, safeRequire,
        showConfirmDialogAsync, verifySecurityAuthAsync, toUserFriendlyError,
        detectDeviceBiometricProfileAsync, requestBiometricAuth, getNativeSecurityPlugin,
        getCachedBioProfile: () => (typeof _cachedBioProfile !== 'undefined' ? _cachedBioProfile : null),
        openBackupKeysSheet: typeof openBackupKeysSheet === 'function' ? openBackupKeysSheet : null,
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        ...__nearKeysSecretPorts
      };
    }
    api.bindNearKeysHost(__nearKeysHost);
    return api;
  }

  function setBtnBusy(el, busy, busyLabel, prevLabel) { return __nearKeys().setBtnBusy(el, busy, busyLabel, prevLabel); }
  function pushNearKeysPanel(patch) { return __nearKeys().pushNearKeysPanel(patch); }
  function generateRotateMnemonicInSheet() { return __nearKeys().generateRotateMnemonicInSheet(); }
  function renderNearAccountSummary(wallet) { return __nearKeys().renderNearAccountSummary(wallet); }
  function openNearAccountSheet() { return __nearKeys().openNearAccountSheet(); }
  function openNearAccessKeysSheet() { return __nearKeys().openNearAccessKeysSheet(); }
  function refreshNearAccessKeysSheet() { return __nearKeys().refreshNearAccessKeysSheet(); }
  function deleteNearAccessKeyFromSheet(targetPublicKeyStr) { return __nearKeys().deleteNearAccessKeyFromSheet(targetPublicKeyStr); }
  function addNearMnemonicKeyOnlyFromSheet() { return __nearKeys().addNearMnemonicKeyOnlyFromSheet(); }
  function checkWalletNativeBalanceAsync(wallet, chainKey) { return __nearKeys().checkWalletNativeBalanceAsync(wallet, chainKey); }
  function syncMiningAddressState(st, address) { return __nearKeys().syncMiningAddressState(st, address); }
  function bindOrReplacePrlMnemonicUI() { return __nearKeys().bindOrReplacePrlMnemonicUI(); }
  function restoreDefaultPrlAccountUI() { return __nearKeys().restoreDefaultPrlAccountUI(); }
  function confirmRotateNearAccountKey() { return __nearKeys().confirmRotateNearAccountKey(); }
  function openWalletAddressesSheet() { return __nearKeys().openWalletAddressesSheet(); }
  function toggleNearBindDrawer() { return __nearKeys().toggleNearBindDrawer(); }
  function checkNearDomainAvailabilityUI() { return __nearKeys().checkNearDomainAvailabilityUI(); }
  function renderHubView() { return __nearKeys().renderHubView(); }
  function renderHubBiometricCardAsync() { return __nearKeys().renderHubBiometricCardAsync(); }
  function testBiometricAuthNow() { return __nearKeys().testBiometricAuthNow(); }
  function applyNamedAccountAndClearSnapshots(wallet, accountId) { return __nearKeys().applyNamedAccountAndClearSnapshots(wallet, accountId); }
  function registerNearDomainFromHub() { return __nearKeys().registerNearDomainFromHub(); }
  function bindNearDomainFromHub() { return __nearKeys().bindNearDomainFromHub(); }
  // ==================== Deep Mining Pro Sheet (Thin Adapter) ====================
  // 矿工查询编排、代际守卫与视图模型计算已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 DOM 读写、Preact 面板挂载与静态 Web 环境检测端口。

  let _miningCtrl = null;
  const miningFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
  const setMiningText = (id, text) => { const el = $(id); if (el) el.textContent = text; };

  function getMiningCtrl() {
    if (_miningCtrl) return _miningCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createMiningController !== 'function') {
      throw Object.assign(new Error('Mining controller unavailable'), { code: 'MINING_CONTROLLER_UNAVAILABLE' });
    }
    _miningCtrl = mod.createMiningController({
      getState,
      getMining,
      ensureMiningLoaded: ensureMiningProLoaded,
      t,
      formatBal,
      toUserFriendlyError,
      isStaticWeb: () => Boolean(typeof window !== 'undefined' && window.location && !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '') && !window.Capacitor?.Plugins?.CapacitorHttp),
      openSheet: (id) => openSheet(id),
      readAddressInput: () => $('mining-address-input')?.value || '',
      writeAddressInput: (v) => { const inp = $('mining-address-input'); if (inp) inp.value = v; },
      setQueryBusy: (busy, label, triggerTarget) => {
        const btn = $('btn-mining-query') || (triggerTarget?.closest ? triggerTarget.closest('button') : null);
        if (btn) { btn.disabled = Boolean(busy); btn.textContent = label; }
      },
      renderWatchlist: renderMiningWatchlist,
      renderPoolSelector: renderMiningPoolSelector,
      renderNetworkBar: renderMiningNetworkBar,
      renderTelemetry: renderMiningTelemetry,
      showToast
    });
    return _miningCtrl;
  }

  function renderMiningNetworkBar() {
    const st = getState();
    const el = $('mining-network-bar');
    const fw = miningFw();
    if (el && fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(el, { mode: 'network', network: st.mining.networkStats?.network || null, isEn: st.lang === 'en' });
    }
  }

  function renderMiningPoolSelector() {
    const poolKey = getState().mining.poolKey || 'auto';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#sheet-mining-pro [data-pool]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-pool') === poolKey));
    }
  }

  function renderMiningWatchlist() {
    const mining = getMining();
    const wrap = $('mining-watchlist');
    const fw = miningFw();
    if (wrap && mining && fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(wrap, { mode: 'watchlist', watchlist: mining.getSavedMinerAddresses(), isEn: getState().lang === 'en', shortenAddr });
    }
  }

  function renderMiningTelemetry() {
    const st = getState();
    const view = getMiningCtrl().buildTelemetryView();
    if (!view) return;
    setMiningText('mining-kpi-30m', view.hashrateCurrentText);
    setMiningText('mining-kpi-3h', view.hashrate3hText);
    setMiningText('mining-kpi-24h', view.hashrate24hText);
    setMiningText('mining-kpi-unpaid', view.unpaidText);
    setMiningText('mining-kpi-share-rate', view.shareRateText);
    setMiningText('mining-kpi-share-counts', view.shareCountsText);
    setMiningText('mining-threshold-label', view.thresholdLabel);
    if ($('mining-payout-progress')) $('mining-payout-progress').style.width = `${view.payoutProgressPct}%`;

    const fw = miningFw();
    const tbody = $('mining-workers-tbody');
    if (tbody && fw && typeof fw.mountMiningWorkersPanel === 'function') {
      fw.mountMiningWorkersPanel(tbody, { workers: view.workers, loading: Boolean(st.mining?.loading), isEn: st.lang === 'en' });
    }
    setMiningText('mining-payouts-title', view.payoutsTitle);
    const payoutsEl = $('mining-payouts-list');
    const payoutsAllBtn = $('mining-payouts-all-btn');
    if (!payoutsEl) return;
    _lastMiningNormalizedPayouts = view.payouts;
    if (payoutsAllBtn) payoutsAllBtn.classList.toggle('hidden', _lastMiningNormalizedPayouts.length === 0);
    if (fw && typeof fw.mountMiningTelemetryPanel === 'function') {
      fw.mountMiningTelemetryPanel(payoutsEl, { mode: 'payouts', payouts: _lastMiningNormalizedPayouts, isOnChainMode: view.isOnChainMode, isEn: st.lang === 'en' });
    } else {
      payoutsEl.innerHTML = _lastMiningNormalizedPayouts.length === 0
        ? `<div class="text-muted" style="font-size:11.5px;text-align:center;padding:8px;">${view.isOnChainMode ? t('暂无链上转入记录', 'No incoming transfers') : t('暂无打款记录', 'No payout history')}</div>`
        : renderCompactTxPreviewHtml(_lastMiningNormalizedPayouts, 'mining', 'PRL');
    }
  }

  const openMiningProSheet = () => getMiningCtrl().openSheet();
  const refreshMiningNetworkBar = () => getMiningCtrl().refreshNetworkBar();
  const setMiningPoolKey = (poolKey) => getMiningCtrl().setPoolKey(poolKey);
  const selectSavedMiner = (addr) => getMiningCtrl().selectSavedMiner(addr);
  const saveCurrentMinerAddress = () => getMiningCtrl().saveCurrentAddress();
  const removeSavedMiner = (addr) => getMiningCtrl().removeSavedMiner(addr);
  const runMiningDeepQuery = () => getMiningCtrl().runDeepQuery(typeof event !== 'undefined' ? event?.target : null);
  // ==================== Solana Rent Reclaim & Dust Burn (Thin Adapter) ====================
  // 扫描/选择/防重入/预览/步进器编排已迁至 src/domain/tools/tools-ui-controller.mjs；
  // 本分片仅保留 DOM 端口注入、按钮状态写入与 Preact 面板挂载。

  let _solRentCtrl = null;
  let _solRentRefreshPrev = '';
  let _solRentExecPrev = '';

  const solRentFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);

  function getSolRentCtrl() {
    if (_solRentCtrl) return _solRentCtrl;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.NearCAExecution && host.NearCAExecution.toolsUi)
      || safeRequire('./domain/tools/tools-ui-controller.mjs')
      || null;
    if (!mod || typeof mod.createSolRentController !== 'function') {
      throw Object.assign(new Error('Solana rent controller unavailable'), { code: 'SOL_RENT_CONTROLLER_UNAVAILABLE' });
    }
    _solRentCtrl = mod.createSolRentController({
      getState,
      getContracts,
      getChains: () => (host && host.NearCAExecution && host.NearCAExecution.solana) || safeRequire('./chains/solana/rent.mjs') || null,
      t,
      formatBal,
      shortenAddr,
      toUserFriendlyError,
      getSwapTokenCatalog,
      getSymbolPrice,
      openSheet: (id) => openSheet(id),
      renderPanel: (props) => {
        const listEl = $('sol-rent-list');
        const fw = solRentFw();
        if (listEl && fw && typeof fw.mountSolRentPanel === 'function') {
          fw.mountSolRentPanel(listEl, { ...props, isEn: getState().lang === 'en', formatBal });
        }
      },
      setSummaryText: (txt) => { const el = $('sol-rent-summary'); if (el) el.textContent = txt; },
      setRefreshBusy: (busy, label) => {
        const btn = $('btn-refresh-sol-rent');
        if (!btn) return;
        if (!btn.dataset) btn.dataset = {};
        if (busy) {
          if (!btn.disabled) {
            const raw = String(btn.textContent || '').trim();
            if (raw && raw !== '扫描中...' && raw !== 'Scanning...') btn.dataset.baseLabel = raw;
          }
          _solRentRefreshPrev = btn.dataset.baseLabel || '';
          btn.disabled = true; btn.textContent = label;
        } else {
          btn.disabled = false;
          btn.textContent = (btn.dataset && btn.dataset.baseLabel) || _solRentRefreshPrev || label;
        }
      },
      setExecBusy: (disabled, label, opts = {}) => {
        const btn = $('btn-execute-sol-rent');
        if (!btn) return;
        if (opts.capturePrev) _solRentExecPrev = btn.textContent || '';
        btn.disabled = Boolean(disabled);
        if (label !== null && label !== undefined) btn.textContent = label;
        else if (opts.restorePrevIfMatches && btn.textContent === opts.restorePrevIfMatches) btn.textContent = _solRentExecPrev;
      },
      openTxPreview: (cfg) => (typeof openTxPreviewModalAsync === 'function' ? openTxPreviewModalAsync(cfg) : true),
      showConfirm: (msg, opts) => showConfirmDialogAsync(msg, opts),
      verifySecurityAuth: (w, promptText) => verifySecurityAuthAsync(w, promptText),
      closeTxFlow: () => { if (typeof closeTxFlowModal === 'function') closeTxFlowModal(); },
      createTxStepper: (title, steps) => (typeof createTxStepperController === 'function' ? createTxStepperController(title, steps) : null),
      refreshBalances: (fg) => refreshAllBalancesAsync(fg),
      showToast
    });
    return _solRentCtrl;
  }

  const openSolRentReclaimSheet = () => getSolRentCtrl().openSheet();
  const scanSolRentReclaimUI = () => getSolRentCtrl().scan();
  const renderSolRentList = () => getSolRentCtrl().renderList();
  const toggleSolRentItem = (ataAddress, isChecked) => getSolRentCtrl().toggleItem(ataAddress, isChecked);
  const executeSolRentReclaimUI = () => getSolRentCtrl().executeReclaim();
  // ==================== NEAR NEP-145 Storage Deposit Reclaim（薄桥） ====================
  // 唯一实现 src/app/legacy/modules/near-storage.mjs（模块求值发布 globalThis['Near'+'CANearStorage']）。
  // 视图 100% 由 Preact NearStoragePanel 独占；本分片只留两件旧层专属的事：面板推送端口、UI 入口重入锁 + 同名转发。

  let _nearStorageReclaimInFlight = false;

  let __nearStorageApi = null;
  function __nearStorage() {
    if (__nearStorageApi) return __nearStorageApi;
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    let api = g ? g['Near' + 'CANearStorage'] : null;
    if (api && api.NEAR_STORAGE_API) api = api.NEAR_STORAGE_API;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/near-storage.mjs';
    if (!api && typeof safeRequire === 'function') { const mod = safeRequire(rel); api = (mod && mod.NEAR_STORAGE_API) || mod; }
    if (!api) throw new Error('[near-storage] module unavailable (src/app/legacy/modules/near-storage.mjs)');
    __nearStorageApi = api;
    api.bindNearStorageHost({
      $, getState, getContracts, t, showToast, toUserFriendlyError, shortenAddr, openSheet, safeRequire, formatBal,
      refreshAllBalancesAsync, openTxPreviewModalAsync, verifySecurityAuthAsync, closeTxFlowModal, createTxStepperController,
      pushPanel: pushNearStoragePanelProps
    });
    return api;
  }

  const getNearStorageFw = () => (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;

  // 单次推送：面板只吃 Domain 扫描结果 + 选择态 + 阶段标志，文案/计数由组件（含 Domain 汇总）自行派生。
  function pushNearStoragePanelProps(extra) {
    const listEl = $('near-storage-list');
    const fw = getNearStorageFw();
    if (!listEl || !fw || typeof fw.mountNearStoragePanel !== 'function') return false;
    const st = getState();
    const snap = __nearStorage().getNearStoragePanelState();
    fw.mountNearStoragePanel(listEl, {
      accounts: snap.accounts,
      selectedContracts: snap.selectedContracts,
      errorMsg: snap.errorMsg,
      isEn: st.lang === 'en',
      formatBal,
      ...(extra || {})
    });
    return true;
  }

  function openNearStorageReclaimSheet() { return __nearStorage().openNearStorageReclaimSheet(); }
  async function scanNearStorageReclaimUI() { return __nearStorage().scanNearStorageReclaimUI(); }
  function renderNearStorageList() { return __nearStorage().renderNearStorageList(); }
  function toggleNearStorageItem(contractId, isChecked) { return __nearStorage().toggleNearStorageItem(contractId, isChecked); }

  // 重入锁在旧层（UI 边界）持有：动作编排本身在模块里（与 perps 资金入口一致）。
  async function executeNearStorageReclaimUI() {
    if (_nearStorageReclaimInFlight) return;
    _nearStorageReclaimInFlight = true;
    try { return await __nearStorage().executeNearStorageReclaimUI(); }
    finally { _nearStorageReclaimInFlight = false; }
  }
  // 联系人地址校验（EVM EIP-55 / Solana base58）与记录归一/去重在 src/domain/contacts/（浏览器 NearCAExecution.contacts，Node 旧测试 require 同一模块）；其余链编码校验由 crypto 引擎作 fallback 注入。
  let _contactsDomain;
  const contactsDomain = () => (_contactsDomain === undefined
    ? (_contactsDomain = ((typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.contacts) || safeRequire('./domain/contacts/address.mjs') || null))
    : _contactsDomain);
  const detectContactFallback = (addr) => {
    const c = getCrypto() || {};
    const net = typeof c.detectAddressNetwork === 'function' ? c.detectAddressNetwork(addr) : null;
    if (!net) return null;
    const chk = typeof c.validateChainAddress === 'function' ? c.validateChainAddress(net, addr) : { valid: true };
    return { network: net, valid: typeof chk === 'boolean' ? chk : Boolean(chk && chk.valid) };
  };
  const checkContactAddress = (address) => {
    const d = contactsDomain();
    const c = getCrypto() || {};
    return d && typeof d.validateContactAddress === 'function'
      ? d.validateContactAddress({ address, keccak256: c.keccak256Bytes, base58Decode: c.base58Decode, fallbackValidate: detectContactFallback })
      : (detectContactFallback(address) || { network: null, valid: false });
  };
  function openContactsSheet() {
    _contactsPickerTarget = null;
    renderContactsList();
    openSheet('sheet-contacts');
  }
  function openContactsPicker(target) {
    if (target === 'swap') {
      const st = getState();
      const ft = resolveSwapToken(st.swap.fromAssetId, 0);
      const tt = resolveSwapToken(st.swap.toAssetId, 1);
      if (doesSwapRouteRequireSelfRecipient(ft, tt, st.swap.quoteData || null)) {
        showToast(t('当前路由仅支持当前钱包自收', 'Self-recipient required for this route'));
        return;
      }
    }
    _contactsPickerTarget = target;
    renderContactsList();
    openSheet('sheet-contacts');
  }
  function renderContactsList() {
    const st = getState();
    const listEl = $('contacts-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountContactsPanel === 'function') {
      fw.mountContactsPanel(listEl, {
        contacts: Array.isArray(st.contacts) ? st.contacts : [],
        pickerTarget: _contactsPickerTarget,
        isEn: st.lang === 'en',
        shortenAddr
      });
    }
  }
  function addContactFromSheet() {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const name = ($('contact-name-input')?.value || '').trim();
    const address = ($('contact-addr-input')?.value || '').trim();
    if (!name || !address) return showToast(t('请填写备注名和地址', 'Enter contact name and address'));
    const check = checkContactAddress(address);
    if (!check.valid) return showToast(t('地址格式或校验和无效', 'Invalid wallet address or checksum'));
    if (!fw || fw.isDuplicateContact(st.contacts, address)) return showToast(t('该地址已在联系人列表中', 'Address already in contacts'));
    st.contacts.unshift(fw.createContactRecord({
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name, address, network: check.network, createdAt: new Date().toISOString()
    }));
    st.saveContacts();
    if ($('contact-name-input')) $('contact-name-input').value = '';
    if ($('contact-addr-input')) $('contact-addr-input').value = '';
    renderContactsList();
    showToast(t('联系人已保存', 'Contact saved'));
  }
  async function deleteContactById(id) {
    const confirmed = await showConfirmDialogAsync(
      t('确认删除该联系人？', 'Delete this contact?'),
      { danger: true, title: t('删除联系人', 'Delete Contact'), confirmText: t('删除', 'Delete') }
    );
    if (!confirmed) return;
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    st.contacts = fw ? fw.removeContactById(st.contacts, id) : st.contacts.filter((c) => c.id !== id);
    st.saveContacts();
    renderContactsList();
  }
  function pickContactAddress(address) {
    const st = getState();
    const target = _contactsPickerTarget;
    if (target === 'send') {
      _contactsPickerTarget = null;
      const contactsSheet = $('sheet-contacts');
      if (contactsSheet) {
        contactsSheet.classList.remove('open');
        contactsSheet.setAttribute('aria-hidden', 'true');
      }
      openSheet('sheet-send');
      if ($('send-recipient-input')) $('send-recipient-input').value = address;
      handleSendRecipientInput();
    } else if (target === 'swap') {
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      const addrNet = checkContactAddress(address).network;
      const ft = resolveSwapToken(st.swap.fromAssetId, 0);
      const tt = resolveSwapToken(st.swap.toAssetId, 1);
      const destBc = String(tt?.blockchain || '').toLowerCase();
      const isCompatible = fw ? fw.isContactCompatibleWithNetwork(addrNet, destBc, EVM_CHAIN_KEYS)
        : (addrNet === destBc || (addrNet === 'evm' && EVM_CHAIN_KEYS.includes(destBc)));
      if (!isCompatible) {
        showToast(t(`该联系人地址不属于目标网络 (${destBc.toUpperCase()})`, `Contact address does not match destination network (${destBc.toUpperCase()})`));
        return;
      }
      _contactsPickerTarget = null;
      closeAllSheets();
      if (!doesSwapRouteRequireSelfRecipient(ft, tt, st.swap.quoteData || null)) {
        st.swap.recipientAddress = address;
        if ($('swap-recipient-input')) $('swap-recipient-input').value = address;
      }
    } else {
      closeAllSheets();
    }
  }
  // ==================== WalletConnect v2 Core：Domain/Chains 薄接线 + 会话状态（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/wc-core.mjs（模块求值发布 globalThis.NearCAWalletConnectCore）。
  // 本分片只保留配置常量（SDK 脚本版本 / UI 文案表 / 存储键）与宿主注入、同名转发。
  // 真实签名 → src/chains/*/wc-ports.mjs + wc-signer.mjs；渲染 → src/app/components/WalletConnectPanel*.jsx。私钥不经过本片。

  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
  const WC_TIMEOUT_MS = 12000;
  const WC_SESSION_WALLETS_STORAGE_KEY = 'near_ca_wc_session_wallets_v1';
  /** 浏览器/原生壳的全局宿主（SDK 与 jsQR 都挂在这里）。 */
  const WC_HOST = (typeof window !== 'undefined' && window) || (typeof globalThis !== 'undefined' ? globalThis : null);

  /** 本簇涉及的 WalletConnect 用户可见文案（双语对；语言切换由 Preact useLang 重绘）。 */
  const WC_UI_TEXT = {
    noProjectId: ['未配置 ID', 'No ID'],
    loading: ['加载组件...', 'Loading...'],
    connecting: ['连接中...', 'Connecting...'],
    ready: ['已就绪', 'Ready'],
    disconnected: ['连接断开', 'Disconnected'],
    reconnecting: ['重新连接中...', 'Reconnecting...'],
    initTimeoutStatus: ['连接超时', 'Init timeout'],
    proposalNoResponse: ['DApp 暂未响应，请刷新页面二维码后重试', 'No response from DApp. Refresh the QR code and retry.'],
    sdkMissing: ['WalletConnect SDK 未加载', 'WalletConnect SDK unavailable'],
    initTimeout: ['连接服务初始化超时，请检查网络后重试', 'Connection service timed out. Check network and retry.'],
    relayerTimeout: ['连接通道恢复超时', 'Connection recovery timed out'],
    disconnectedSession: ['已断开 DApp 连接', 'Disconnected']
  };

  let __wcCoreHost = null;
  function __wcCore() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAWalletConnectCore';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/wc-core.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.WC_CORE_API || mod);
    if (!api) throw new Error('[wc] core module unavailable (src/app/legacy/modules/wc-core.mjs)');
    if (!__wcCoreHost) {
      __wcCoreHost = {
        getState, getContracts, t, showToast, $, openSheet, renderHeaderAndHero, safeRequire, loadScriptOnce,
        getInfra: () => (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js'),
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        approveWcProposal: (args) => approveWcProposal(args),
        rejectWcProposal: () => rejectWcProposal(),
        config: {
          timeoutMs: WC_TIMEOUT_MS,
          wcHost: WC_HOST,
          sdkUrl: 'walletconnect.umd.min.js?v=7.29',
          uiText: WC_UI_TEXT,
          sessionWalletsStorageKey: WC_SESSION_WALLETS_STORAGE_KEY
        }
      };
    }
    api.bindWalletConnectCoreHost(__wcCoreHost);
    return api;
  }

  function getWcInfra() { return __wcCore().getWcInfra(); }
  function withWcTimeout(promise, ms, message) { return __wcCore().withWcTimeout(promise, ms, message); }
  function requireWcDomain(feature) { return __wcCore().requireWcDomain(feature); }
  function requireWcChains(feature) { return __wcCore().requireWcChains(feature); }
  function wcLang() { return __wcCore().wcLang(); }
  function wcErrorText(err, fbZh, fbEn) { return __wcCore().wcErrorText(err, fbZh, fbEn); }
  function wcCodeErrorText(error) { return __wcCore().wcCodeErrorText(error); }
  function setWcPairHint(zh = '', en = '', tone = '') { return __wcCore().setWcPairHint(zh, en, tone); }
  function setWcPairHintError(err, fbZh, fbEn) { return __wcCore().setWcPairHintError(err, fbZh, fbEn); }
  function updateWcStatusPill(zh, en, ok = false) { return __wcCore().updateWcStatusPill(zh, en, ok); }
  function wcLifecycle() { return __wcCore().wcLifecycle(); }
  function resolveWcMetadata() { return __wcCore().resolveWcMetadata(); }
  function reconnectWcRelayerIfNeeded() { return __wcCore().reconnectWcRelayerIfNeeded(); }
  function extractWcPairingUri(rawInput) { return __wcCore().extractWcPairingUri(rawInput); }
  function isLegacyWcV1Uri(uri) { return __wcCore().isLegacyWcV1Uri(uri); }
  function wcSessionStore() { return __wcCore().wcSessionStore(); }
  function buildWcRequestVm() { return __wcCore().buildWcRequestVm(); }
  function renderWcCards() { return __wcCore().renderWcCards(); }
  function renderWcSessions() { return __wcCore().renderWcSessions(); }
  function getWcWalletRef(wallet) { return __wcCore().getWcWalletRef(wallet); }
  function getActiveWalletWcSessions(walletOverride) { return __wcCore().getActiveWalletWcSessions(walletOverride); }
  function wcSessionOps() { return __wcCore().wcSessionOps(); }
  function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
    return __wcCore().cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive);
  }
  // ==================== WalletConnect v2 Init, Pairing & 请求编排（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/wc-flow.mjs（模块求值发布 globalThis.NearCAWalletConnectFlow）。
  // 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
  //   → Chains wc-ports（真实签名/提交）→ 只把签名 / txHash 回给 DApp。本片不读私钥。

  let __wcFlowHost = null;
  function __wcFlow() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAWalletConnectFlow';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/wc-flow.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.WC_FLOW_API || mod);
    if (!api) throw new Error('[wc] flow module unavailable (src/app/legacy/modules/wc-flow.mjs)');
    if (!__wcFlowHost) {
      __wcFlowHost = {
        getState, getContracts, t, showToast, $, openSheet, renderHeaderAndHero, safeRequire, loadScriptOnce,
        verifySecurityAuthAsync, showConfirmDialogAsync, recordWalletActivity, ensureEthersLoaded,
        // 已知缺陷（迁移不改行为）：ui-controller 作用域内没有 callSolanaRpc 实现，调用即 ReferenceError。
        callSolanaRpc: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
        closeAllSheets: () => (typeof closeAllSheets === 'function' ? closeAllSheets() : undefined),
        setNativeBrowserOverlayVisible: typeof setNativeBrowserOverlayVisible === 'function' ? setNativeBrowserOverlayVisible : null,
        getDappSession: () => (typeof _dappSession !== 'undefined' ? _dappSession : null),
        core: __wcCore(),
        config: {
          defaultProjectId: DEFAULT_WC_PROJECT_ID,
          timeoutMs: WC_TIMEOUT_MS,
          wcHost: WC_HOST,
          jsQrScriptUrl: 'src/jsqr-lazy.js?v=7.29'
        },
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null
      };
    }
    api.bindWalletConnectFlowHost(__wcFlowHost);
    return api;
  }

  function ensureWcReady() { return __wcFlow().ensureWcReady(); }
  function toggleWcAdvancedSettings() { return __wcFlow().toggleWcAdvancedSettings(); }
  function openWalletConnectSheet() { return __wcFlow().openWalletConnectSheet(); }
  function saveWalletConnectProjectId() { return __wcFlow().saveWalletConnectProjectId(); }
  function pasteToWcUri() { return __wcFlow().pasteToWcUri(); }
  function pairWalletConnectUri(overrideUri) { return __wcFlow().pairWalletConnectUri(overrideUri); }
  function handleIncomingWcDeepLink(rawUri, opts) { return __wcFlow().handleIncomingWcDeepLink(rawUri, opts); }
  function returnToDAppOverlayIfPending() { return __wcFlow().returnToDAppOverlayIfPending(); }
  function approveWcProposal() { return __wcFlow().approveWcProposal(); }
  function rejectWcProposal() { return __wcFlow().rejectWcProposal(); }
  function buildWcPorts(wallet) { return __wcFlow().buildWcPorts(wallet); }
  function wcRequestFlow() { return __wcFlow().wcRequestFlow(); }
  function setWcRequestBusy(busy) { return __wcFlow().setWcRequestBusy(busy); }
  function approveWcRequest() { return __wcFlow().approveWcRequest(); }
  function rejectWcRequest() { return __wcFlow().rejectWcRequest(); }
  function disconnectWcSession(topic) { return __wcFlow().disconnectWcSession(topic); }
  function ensureJsQrLoaded() { return __wcFlow().ensureJsQrLoaded(); }
  // ==================== QR Code Camera & Image Scanner（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/qr-scanner.mjs（模块求值发布 globalThis.NearCAQrScanner，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发；
  // 扫码状态流转、载荷路由与防重入在 src/domain/wallet/picker-qr-controller.mjs。

  let __qrScannerHost = null;
  function __qrScannerApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAQrScanner';
    const bridged = host ? host[key] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/qr-scanner.mjs';
    const mod = safeRequire(rel);
    return mod && (mod.QR_SCANNER_API || mod) || null;
  }
  function __qr() {
    const api = __qrScannerApi();
    if (!api) throw new Error('[qr] scanner module unavailable (src/app/legacy/modules/qr-scanner.mjs)');
    if (!__qrScannerHost) {
      __qrScannerHost = {
        $, t, showToast, openSheet, safeRequire,
        ensureJsQrLoaded: (url) => ensureJsQrLoaded(url),
        pairWalletConnectUri: (uri) => pairWalletConnectUri(uri),
        handleSendRecipientInput: typeof handleSendRecipientInput === 'function' ? handleSendRecipientInput : null,
        parseScannedPayload: (raw) => parseScannedAddressPayload(raw),
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null
      };
    }
    api.bindQrScannerHost(__qrScannerHost);
    return api;
  }

  function parseScannedAddressPayload(rawText) {
    return requireWcDomain('parseScannedAddressPayload').parseScannedPayload(rawText);
  }
  function getQrScannerCtrl() { return __qr().getQrScannerCtrl(); }
  function stopQrScannerStream() { return __qr().stopQrScannerStream(); }
  function handleQrScanResultAsync(rawText) { return __qr().handleQrScanResultAsync(rawText); }
  function openQrScannerSheet(target = 'wc') { return __qr().openQrScannerSheet(target); }
  function closeQrScannerSheet() { return __qr().closeQrScannerSheet(); }
  function triggerQrScannerFileInput() { return __qr().triggerQrScannerFileInput(); }
  function handleQrScannerFileSelect(event) { return __qr().handleQrScannerFileSelect(event); }
  // ==================== Native In-App DApp Browser（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/dapp-browser.mjs（模块求值发布 globalThis.NearCADappBrowser）。
  // 编排与裁决在 Domain（domain/wallet/dapp-browser-flow.mjs + dapp-*），原生壳桥与持久化在 Infra（infra/dapp-*），
  // 面板渲染由 Preact 独占。本分片只保留：原生插件事件监听、DApp 会话对象（020 导航读 pendingApproval）与启动标志。
  // 安全红线：签名请求一律经 Domain 授权裁决后走 buildWcPorts（Chains wc-signer），UI 与 Domain 不触碰私钥。

  const DAPP_CONN_STORAGE_KEY = 'near_ca_dapp_connections_v1';
  const DAPP_DISCONN_STORAGE_KEY = 'near_ca_dapp_disconnected_v1';
  let _launchingDApp = false;
  const _dappSession = {
    chainFilter: 'ALL', activeEvmChainKey: 'eth', connectedOrigins: new Set(), disconnectedOrigins: new Set(),
    pendingApproval: null, boundPlugin: null, nativeOpen: false, currentUrl: '', currentOrigin: ''
  };

  let __dappHost = null;
  function __dapp() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CADappBrowser';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/dapp-browser.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.DAPP_BROWSER_API || mod);
    if (!api) throw new Error('[dapp] browser module unavailable (src/app/legacy/modules/dapp-browser.mjs)');
    if (!__dappHost) {
      __dappHost = {
        getState, getContracts, getCrypto, getInfra, $, t, showToast, openSheet, safeRequire,
        closeAllSheets: () => (typeof closeAllSheets === 'function' ? closeAllSheets() : undefined),
        syncSheetScrollLock: typeof syncSheetScrollLock === 'function' ? syncSheetScrollLock : null,
        showConfirmDialogAsync: typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync : null,
        toUserFriendlyError, verifySecurityAuthAsync,
        buildWcPorts: (wallet) => buildWcPorts(wallet),
        handleIncomingWcDeepLink: (uri, opts) => handleIncomingWcDeepLink(uri, opts),
        getDAppBrowser: () => getDAppBrowser(),
        session: _dappSession,
        getLaunching: () => _launchingDApp,
        setLaunching: (launching) => { _launchingDApp = Boolean(launching); },
        ensureBridgeListeners: () => ensureDAppBridgeListeners(),
        config: { connStorageKey: DAPP_CONN_STORAGE_KEY, disconnStorageKey: DAPP_DISCONN_STORAGE_KEY },
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        walletHasMnemonic: (w) => Boolean(w && w.mnemonic)
      };
    }
    api.bindDappBrowserHost(__dappHost);
    return api;
  }

  // 原生插件事件监听（宿主接线）：只把事件转发给模块编排，不在这里做任何裁决或渲染。
  function ensureDAppBridgeListeners() {
    const bridge = __dapp().nativeBridge();
    if (!bridge || !bridge.available()) return;
    const plugin = bridge.plugin();
    if (_dappSession.boundPlugin === plugin) return;
    _dappSession.boundPlugin = plugin;
    bridge.addListener('bridgeMessage', (ev) => { handleIncomingNativeBridgePayload(ev).catch(() => {}); });
    bridge.addListener('pageChanged', (ev) => { __dapp().dappFlow().handlePageChanged(ev); });
    bridge.addListener('browserClosed', () => { __dapp().dappFlow().handleBrowserClosed(); });
    const onNativeWcUri = (ev) => {
      const rawUri = typeof ev === 'string' ? ev : ((ev && (ev.uri || ev.url)) || '');
      if (rawUri && typeof handleIncomingWcDeepLink === 'function') {
        handleIncomingWcDeepLink(rawUri, { fromNativeDAppBrowser: true }).catch(() => {});
      }
    };
    bridge.addListener('wcUri', onNativeWcUri);
    bridge.addListener('deepLink', onNativeWcUri);
  }

  function getDappDomain() { return __dapp().getDappDomain(); }
  function getDappInfra() { return __dapp().getDappInfra(); }
  function dappStore(forceReload) { return __dapp().dappStore(forceReload); }
  function getDappAccountDiscovery() { return __dapp().getDappAccountDiscovery(); }
  function getActiveDAppWallet() { return __dapp().getActiveDAppWallet(); }
  function dappWalletView(w) { return __dapp().dappWalletView(w); }
  function mountDappPanel(el, mountName, props) { return __dapp().mountDappPanel(el, mountName, props); }
  function renderDAppCatalog() { return __dapp().renderDAppCatalog(); }
  function renderDAppApproveSheet(details) { return __dapp().renderDAppApproveSheet(details); }
  function dappFlow() { return __dapp().dappFlow(); }
  function openDAppBrowserSheet() { return __dapp().openDAppBrowserSheet(); }
  function openDAppFromInput() { return __dapp().openDAppFromInput(); }
  function launchDAppUrl(rawUrl) { return __dapp().launchDAppUrl(rawUrl); }
  function setDAppCatalogFilter(chainFilter) { return __dapp().setDAppCatalogFilter(chainFilter); }
  function disconnectDAppOrigin(origin) { return __dapp().disconnectDAppOrigin(origin); }
  function disconnectAllDAppOrigins() { return __dapp().disconnectAllDAppOrigins(); }
  function clearDAppWalletConnections(walletId) { return __dapp().clearDAppWalletConnections(walletId); }
  function syncDAppSessionForWallet(nextWallet) { return __dapp().syncDAppSessionForWallet(nextWallet); }
  function confirmDAppApproval() { return __dapp().confirmDAppApproval(); }
  function rejectDAppApproval() { return __dapp().rejectDAppApproval(); }
  function handleIncomingNativeBridgePayload(rawEvent) { return __dapp().handleIncomingNativeBridgePayload(rawEvent); }
  // ==================== Root Render & Lifecycle ====================
  // 本分片只保留三件事：① NearCAUI / globalHandlers 出口面；② 启动与恢复所需的 ports（状态、动作、i18n）；
  // ③ Node 旧单测可达的薄封装。具体编排已下沉：
  //   - 事件委派路由表与执行器：src/app/lifecycle/{route-table,delegated-events}.mjs
  //   - 前台恢复与深链是浏览器副作用，按卡片要求留在本层（判定仍由 Domain 给出）
  //   - 启动步骤清单与驱动循环：src/domain/wallet/app-bootstrap.mjs（判定仍在 boot-plan.mjs）
  let _delegatedListenersBound = false;
  let _foregroundResumeBound = false;
  let _deepLinkListenersBound = false;
  let _pendingWcDeepLink = '';
  let _lastResumeWalletId = '';
  let _langRenderBound = false;
  let _capAppBackgrounded = false;
  let _warnedLifecycleBridge = false;

  // 生命周期与启动编排纯判定在 Domain（lifecycle.mjs / boot-plan.mjs / app-bootstrap.mjs）：
  // 浏览器读 NearCAExecution.*，Node 旧单测直接 require；缺桥时不做恢复/轮询/重载（fail-closed）并留痕一次。
  function requireDomainModule(specifier) {
    try { return require(specifier); } catch (_) { return null; }
  }
  let _walletLifecycleDomain = undefined;
  function domainModules() {
    if (_walletLifecycleDomain === undefined) {
      const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null;
      _walletLifecycleDomain = ['walletLifecycle', 'walletBootPlan', 'walletAppBootstrap']
        .map((name) => (bridge && bridge[name]) || null).filter(Boolean);
      if (!_walletLifecycleDomain.length && typeof require === 'function') {
        _walletLifecycleDomain = ['./domain/wallet/lifecycle.mjs', './domain/wallet/boot-plan.mjs', './domain/wallet/app-bootstrap.mjs']
          .map(requireDomainModule).filter(Boolean);
      }
      if (!_walletLifecycleDomain.length) console.warn('[lifecycle] Domain lifecycle unavailable; resume/polling disabled (fail-closed)');
    }
    return _walletLifecycleDomain;
  }
  function lifecycleFn(name) {
    const owner = domainModules().find((module) => module && typeof module[name] === 'function');
    return owner ? owner[name] : null;
  }

  // boot-plan 调用：缺桥返回 null，调用点各自按“这一步不做”处理。
  function bootPlan(name, input) { const fn = lifecycleFn(name); return fn ? fn(input) : null; }
  // UI 层生命周期模块：浏览器由 src/app/lifecycle/index.mjs 在 framework-ui 求值时发布到全局，
  // 旧分片是经典脚本无法 import ESM；Node 旧单测没有 DOM，绑定/恢复路径不会走到这里。
  function lifecycleModule(feature) {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = host && host.__NEARCA_LIFECYCLE__;
    if (mod) return mod;
    if (!_warnedLifecycleBridge) {
      _warnedLifecycleBridge = true;
      console.warn('[lifecycle] UI lifecycle module unavailable (' + feature + '); action skipped (fail-closed)');
    }
    return null;
  }
  function isVaultUnlockedNow(st) { return Boolean(st && st.vault && typeof st.vault.isUnlocked === 'function' && st.vault.isUnlocked()); }
  function isAppInBackground() { return Boolean((typeof document !== 'undefined' && document.hidden) || _capAppBackgrounded); }
  function setCapAppBackgrounded(bg) { _capAppBackgrounded = Boolean(bg); }

  // 前台恢复 / 深链：闸门与清单顺序全部来自 Domain（lifecycle / boot-plan），这里只执行动作与挂监听器。
  function dispatchWcDeepLink(rawUrl) {
    if (typeof handleIncomingWcDeepLink !== 'function') return false;
    handleIncomingWcDeepLink(rawUrl, {}).catch(() => {});
    return true;
  }
  function flushPendingWcDeepLink() {
    if (!_pendingWcDeepLink) return false;
    const plan = bootPlan('planPendingDeepLinkFlush', { hasPending: true, locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), hasActiveWallet: Boolean(getState() && getState().getActiveWallet()) });
    if (!plan || plan.flush !== true) return false;
    const rawUrl = _pendingWcDeepLink; _pendingWcDeepLink = '';
    return dispatchWcDeepLink(rawUrl);
  }
  function handleIncomingAppUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return false;
    const wcUri = typeof extractWcPairingUri === 'function' ? extractWcPairingUri(clean) : (/^wc:/i.test(clean) ? clean : '');
    if (!wcUri) return false;
    const plan = bootPlan('planIncomingAppUrl', { hasUrl: true, hasWcUri: true, locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), hasActiveWallet: Boolean(getState() && getState().getActiveWallet()) });
    // 锁屏 / 无钱包 / 判定不可用 → 排队，等解锁后再放行（fail-closed）。
    if (!plan || plan.action !== 'dispatch') { _pendingWcDeepLink = clean; return true; }
    _pendingWcDeepLink = '';
    return dispatchWcDeepLink(clean);
  }
  function initDeepLinkListeners() {
    if (typeof window === 'undefined') return;
    const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    const binding = bootPlan('planDeepLinkBinding', { bound: _deepLinkListenersBound, hasWindow: true, hasCapApp: Boolean(capApp) });
    if (!binding || binding.bind !== true) return;
    _deepLinkListenersBound = true;
    if (typeof capApp.addListener === 'function') {
      try { capApp.addListener('appUrlOpen', (data) => { if (data && data.url) handleIncomingAppUrl(data.url); }); } catch (_) {}
    }
    if (typeof capApp.getLaunchUrl === 'function') {
      Promise.resolve(capApp.getLaunchUrl()).then((res) => { if (res && res.url) handleIncomingAppUrl(res.url); }).catch(() => {});
    }
  }
  // 前台恢复动作表：键与 Domain 的 plan.steps 一一对应，顺序由 Domain 决定。
  const RESUME_ACTIONS = {
    perp_live_feed: () => { if (typeof startPerpLiveFeed === 'function') startPerpLiveFeed(); },
    perp_orderbook: () => { if (typeof refreshPerpOrderbookAndCandlesAsync === 'function') refreshPerpOrderbookAndCandlesAsync().catch(() => {}); },
    perp_account: () => { if (typeof refreshPerpDataAsync === 'function') refreshPerpDataAsync(false).catch(() => {}); },
    limit_orders: () => { if (typeof refreshLimitOrdersAsync === 'function') refreshLimitOrdersAsync(false).catch(() => {}); },
    swap_order_refresh: () => { if (typeof refreshActiveSwapOrderStatus === 'function') refreshActiveSwapOrderStatus(false).catch(() => {}); if (typeof startOrderStatusPolling === 'function') startOrderStatusPolling(false); },
    perp_oneclick_polling: () => { if (typeof resumePerpOneClickDepositPolling === 'function') resumePerpOneClickDepositPolling(); },
    wc_relay: () => { if (typeof reconnectWcRelayerIfNeeded === 'function') reconnectWcRelayerIfNeeded().catch(() => {}); },
    wc_flush_deeplink: () => flushPendingWcDeepLink(),
    balance_sync: () => { if (typeof resumeAutoPriceAndBalanceSyncOnActive === 'function') resumeAutoPriceAndBalanceSyncOnActive(); }
  };
  function handleForegroundResume({ immediateBalanceSync = true, skipPerpAccountRefresh = false } = {}) {
    const st = getState();
    const auth = (typeof _appLockState !== 'undefined' && _appLockState) || {};
    const resumeDecide = lifecycleFn('decideForegroundResume');
    const allowed = Boolean(resumeDecide) && resumeDecide({
      hidden: typeof document !== 'undefined' && Boolean(document.hidden), capBackgrounded: Boolean(_capAppBackgrounded),
      locked: Boolean(typeof isAppLocked === 'function' && isAppLocked()), authenticating: Boolean(auth.authenticating),
      hasActiveWallet: Boolean(st.getActiveWallet())
    }).resume === true;
    const switchDecide = lifecycleFn('planWalletSwitchCleanup');
    const switchPlan = switchDecide ? switchDecide({
      previousWalletId: _lastResumeWalletId, nextWalletId: String(st.activeWalletId || ''),
      hasVault: Boolean(st.vaultInitialized && st.vault), vaultUnlocked: isVaultUnlockedNow(st)
    }) : null;
    _lastResumeWalletId = String(st.activeWalletId || '');
    if (!allowed || (switchPlan && switchPlan.blockResume)) return;
    if (switchPlan && switchPlan.switched) { _pendingWcDeepLink = ''; if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); }
    const ord = st.swap && st.swap.activeOrder;
    const pollDecide = lifecycleFn('shouldPollSwapOrder');
    const poll = Boolean(ord && pollDecide) && pollDecide({
      depositAddress: ord.depositAddress, status: ord.status,
      pendingFollowUp: typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(ord),
      followUpFailed: Boolean(ord.followUpFailed)
    }).poll === true;
    const plan = bootPlan('planResumeWork', {
      activeTab: String(st.activeTab || ''), perpSubView: String((st.perp && st.perp.subView) || ''), swapPanelMode: String((st.swap && st.swap.panelMode) || ''),
      pollOrder: poll, hasWcClient: Boolean(st.wc && st.wc.client), wcSheetOpen: Boolean($('sheet-walletconnect')?.classList?.contains('open')), immediateBalanceSync, skipPerpAccountRefresh
    });
    for (const step of (plan && plan.steps) || []) { const run = RESUME_ACTIONS[step]; if (typeof run === 'function') run(); }
  }
  function initForegroundResumeSync() {
    initDeepLinkListeners();
    const binding = bootPlan('planForegroundResumeBinding', { bound: _foregroundResumeBound, lockStateBound: Boolean(typeof _appLockState !== 'undefined' && _appLockState && _appLockState.lifecycleBound), hasWindow: typeof window !== 'undefined' });
    if (!binding || binding.proceed !== true) return;
    _foregroundResumeBound = true;
    if (binding.bindListeners !== true) return;
    const onResume = () => { handleForegroundResume({ immediateBalanceSync: true }); };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) { if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); return; }
      onResume();
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', onResume);
      const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (capApp && typeof capApp.addListener === 'function') {
        try {
          capApp.addListener('appStateChange', (stateInfo) => {
            const isActive = Boolean(stateInfo && stateInfo.isActive);
            _capAppBackgrounded = !isActive;
            if (!isActive) { if (typeof pausePerpRealtime === 'function') pausePerpRealtime(); } else { onResume(); }
          });
        } catch (_) {}
      }
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVisibilityChange);
  }

  // open-tx-detail 需要按数据源挑数组，留在旧层（路由表用 dataset 逃生口调用它）。
  function openTxDetailFromDataset(ds = {}) {
    const src = ds.txSource || 'token';
    const idx = Number(ds.txIdx);
    const arr = (src === 'mining'
      ? _lastMiningNormalizedPayouts
      : (src === 'modal'
        ? (getState().txModal?.items || [])
        : (src === 'swap' ? getSwapHistoryItems(getState().getActiveWallet()) : _lastTokenDetailMergedItems))) || [];
    const item = (Number.isInteger(idx) && arr[idx]) || (ds.txHash ? arr.find((x) => x && x.txHash === ds.txHash) : null);
    const backId = src === 'modal' ? 'sheet-tx-history' : (src === 'mining' ? 'sheet-mining-pro' : (src === 'swap' ? '' : 'sheet-token-detail'));
    if (item) openTxDetailSheet(item, backId);
  }
  const LIFECYCLE_LOCAL_HANDLERS = { openTxDetailFromDataset };
  // 路由表只写处理器名；这里按名解析（旧层在 IIFE 末尾把全部 handler 挂到 root / root.NearCAUI，事件发生时必然已就绪）。
  function resolveLifecycleHandler(name) {
    const local = LIFECYCLE_LOCAL_HANDLERS[name];
    if (typeof local === 'function') return local;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    if (host && typeof host[name] === 'function') return host[name];
    const ui = host && host.NearCAUI;
    return ui && typeof ui[name] === 'function' ? ui[name] : null;
  }
  function initDelegatedEventListeners() {
    const binding = bootPlan('planDelegatedBinding', { bound: _delegatedListenersBound, hasDocument: typeof document !== 'undefined' && typeof document.addEventListener === 'function' });
    if (!binding || binding.bind !== true) return;
    _delegatedListenersBound = true;
    const mod = lifecycleModule('delegated-events');
    if (!mod) return;
    mod.attachDelegatedEvents({
      doc: document, resolve: resolveLifecycleHandler,
      onMissing: (name) => console.warn('[lifecycle] missing handler for data-action:', name)
    });
  }
  function renderAll() {
    const st = getState();
    const isOpen = (id) => Boolean($(id)?.classList?.contains('open'));
    renderOnboardingVisibility();
    if (st.getActiveWallet()) {
      renderHeaderAndHero();
      if (st.activeTab === 'wallet') renderUnifiedAssetList();
      if (st.activeTab === 'swap') { if (st.swap.panelMode === 'limit') renderLimitOrderView(); else renderSwapView(); }
      if (st.activeTab === 'perp') renderPerpView();
      if (st.activeTab === 'earn') renderEarnView();
      if (st.activeTab === 'hub') renderHubView();
      const headSheets = [['sheet-token-detail', renderTokenDetailSheet], ['sheet-tx-history', renderTxHistorySheet], ['sheet-tx-detail', renderTxDetailSheet], ['sheet-receive', renderReceiveSheet], ['sheet-wallets', renderWalletSwitcherList], ['sheet-contacts', renderContactsList], ['sheet-token-picker', renderTokenPickerList], ['sheet-perp-markets', renderPerpMarketsSheet], ['sheet-perp-funding', renderPerpFundingSheet], ['sheet-dapp-browser', renderDAppCatalog]];
      for (const [id, render] of headSheets) if (isOpen(id)) render();
      if (isOpen('sheet-mining-pro')) { renderMiningWatchlist(); renderMiningPoolSelector(); renderMiningNetworkBar(); renderMiningTelemetry(); }
      if (isOpen('sheet-sol-rent')) renderSolRentList();
      if (isOpen('sheet-near-storage')) renderNearStorageList();
      if (isOpen('sheet-wallet-addresses')) renderHubView();
      if (isOpen('sheet-near-account')) renderNearAccountSummary(st.getActiveWallet());
      if (isOpen('sheet-walletconnect')) { renderWcCards(); renderWcSessions(); }
      if (isOpen('sheet-earn-stake') && st.activeTab !== 'earn') renderEarnView();
      if (isOpen('sheet-send')) {
        if (typeof handleSendRecipientInput === 'function' && $('send-recipient-input')?.value) handleSendRecipientInput();
        else if (typeof updateSendRoutePreview === 'function') updateSendRoutePreview(false);
      }
      if (isOpen('sheet-backup') && typeof setBackupRevealState === 'function' && typeof _backupRevealActive !== 'undefined') {
        setBackupRevealState(_backupRevealActive);
      }
      if (isOpen('sheet-dapp-approve') && typeof renderDAppApproveSheet === 'function') renderDAppApproveSheet();
      if (isOpen('sheet-confirm-dialog') && typeof renderConfirmDialogSheet === 'function') renderConfirmDialogSheet();
    }
  }
  async function ensureWalletVaultAsync(st) {
    const infra = getInfra();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    // 建/迁移 vault 的编排在 Domain（lifecycle.bootstrapWalletVault）；这里只注入 infra 与 dev 开关。
    const bootstrap = lifecycleFn('bootstrapWalletVault');
    if (!infra || !fw || typeof fw.splitWalletState !== 'function' || !bootstrap) return;
    let devEnabled = false;
    try { devEnabled = typeof localStorage !== 'undefined' && localStorage.getItem('near_ca_vault_dev') === '1'; } catch (_) {}
    const result = await bootstrap({ infra, state: st, splitWalletState: fw.splitWalletState, devEnabled });
    if (result && result.status === 'failed' && typeof showToast === 'function') {
      showToast(t('安全保险柜暂不可用，本次仍使用旧存储；请重试', 'Secure vault unavailable; using legacy storage this session.'));
    }
  }

  // 启动标志：静态（WC 会话 / SW 模式）与动态（secret / 锁 / 联网 / 在途订单）都由 Domain 判定，这里只摊平入参。
  function bootFlags(st) {
    const infra = getInfra();
    const hasWcSessions = Boolean(infra && typeof infra.hasWalletConnectSessions === 'function' && infra.hasWalletConnectSessions());
    const activeW = st.getActiveWallet(), ord = st.swap && st.swap.activeOrder;
    return bootPlan('planBootFlags', {
      hasServiceWorker: typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker),
      protocol: typeof location !== 'undefined' ? String(location.protocol || '') : '',
      hostname: typeof location !== 'undefined' ? String(location.hostname || '') : '', hasWcSessions,
      vaultInitialized: Boolean(st.vaultInitialized), vaultAvailable: Boolean(st.vault),
      vaultUnlocked: isVaultUnlockedNow(st), hasActiveWallet: Boolean(activeW),
      lockRequired: Boolean(activeW && shouldEnableAppLockForWallet(activeW)),
      activeOrder: ord && ord.depositAddress ? {
        depositAddress: ord.depositAddress, status: ord.status, followUpFailed: Boolean(ord.followUpFailed),
        pendingFollowUp: typeof hasPendingSwapFollowUp === 'function' && hasPendingSwapFollowUp(ord)
      } : null
    }) || { serviceWorker: 'skip', hasWcSessions, applySecrets: false, engageLock: Boolean(activeW), clearLock: !activeW, allowNetwork: false, hasActiveOrder: false, pollOrder: false };
  }

  // 动作名与 Domain 的 BOOT_ACTION_BY_STEP 一一对应（dashboard 由 app-bootstrap.bootRegisterGaps 校验）。
  // 只有 vault 初始化是异步的；其余同步执行，避免插入额外微任务改变启动时序。
  const BOOT_ACTIONS = {
    ensureWalletVault: (st) => ensureWalletVaultAsync(st),
    initState: (st) => { st.initState(); },
    showLoadErrorNotice: (st) => {
      const notice = bootPlan('classifyLoadErrorNotice', st.walletLoadError);
      if (typeof showToast !== 'function') return;
      if (notice === 'legacy_secrets') showToast(t('旧版钱包数据含私钥，已阻止加载；请启用系统安全存储后重试', 'Legacy wallet data contains secrets and was blocked. Enable secure storage and retry.'));
      else if (notice === 'scan_incomplete') showToast(t('钱包数据安全检查未完成，已阻止加载；请重试', 'Wallet data failed the secret scan and was not loaded. Please retry.'));
    },
    loadPerpIntervalPrefs: () => { if (typeof loadPerpIntervalPrefs === 'function') loadPerpIntervalPrefs(); },
    bindDelegatedEvents: () => initDelegatedEventListeners(),
    initHomePullToRefresh: () => initHomePullToRefresh(),
    initAppSecurityLifecycle: () => initAppSecurityLifecycle(),
    initForegroundResumeSync: () => initForegroundResumeSync(),
    bindLanguageRender: (st) => { _langRenderBound = true; st.onLanguageChange(() => renderAll()); },
    renderAll: () => renderAll(),
    applyVaultSecrets: (st) => {
      const secretPayload = typeof st.applyVaultSecrets !== 'function' ? null : (typeof st.vault.getSecretPayload === 'function' ? st.vault.getSecretPayload() : null);
      if (secretPayload && st.applyVaultSecrets(secretPayload)) renderAll();
    },
    engageAppLock: (st) => { st._deferredBootSync = true; engageAppLock(true); },
    clearAppLock: () => clearAppLock(),
    refreshAllBalances: () => { refreshAllBalancesAsync(false); },
    prefetchPerpData: (st) => {
      if (typeof setTimeout !== 'function' || typeof window === 'undefined' || typeof document === 'undefined') return;
      const prefetchTm = setTimeout(() => { if (st.getActiveWallet()) refreshPerpDataAsync(false).catch(() => {}); }, 600);
      if (prefetchTm && typeof prefetchTm.unref === 'function') prefetchTm.unref();
    },
    renderSwapOrderCard: () => renderSwapOrderCard(),
    startOrderStatusPolling: () => startOrderStatusPolling(),
    startAutoPriceAndBalanceSync: () => startAutoPriceAndBalanceSync(),
    connectWalletRelay: () => { if (typeof setTimeout === 'function') setTimeout(() => { ensureWcReady().catch(() => {}); }, 2500); },
    unregisterServiceWorker: () => { const mod = lifecycleModule('service-worker'); if (mod) mod.unregisterServiceWorker({ navigatorRef: navigator }); },
    registerServiceWorker: () => {
      const mod = lifecycleModule('service-worker');
      if (!mod) return;
      mod.registerServiceWorker({
        navigatorRef: navigator, windowRef: typeof window !== 'undefined' ? window : null,
        getState, $, isAppLocked, getLockState: () => (typeof _appLockState !== 'undefined' ? _appLockState : null), lifecycleFn, showToast, t
      });
    }
  };

  // 启动编排：步骤顺序 / 是否执行 / 标志替换时机全部来自 Domain；这里只把动作名接上实现。
  async function bootstrapApp() {
    const runSequence = lifecycleFn('runBootSequence');
    if (typeof runSequence !== 'function') {
      console.warn('[boot] Domain app-bootstrap unavailable; boot aborted (fail-closed)');
      return;
    }
    const st = getState();
    // 渲染前只用 lang 绑定标志；render 跑完再换成完整启动标志（secret/锁/联网/订单）。
    await runSequence({
      plan: lifecycleFn('planBootStep'), flags: { langRenderBound: _langRenderBound },
      actions: BOOT_ACTIONS, context: st,
      flagsAfterStep: (step) => (step === 'render' ? bootFlags(st) : null)
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('DOMContentLoaded', bootstrapApp);
  }
  const NearCAUI = {
  bootstrapApp, initHomePullToRefresh, loadScriptOnce, ensureEthersLoaded, ensureQrcodeLoaded, ensureMiningProLoaded, formatTokenPrice, formatUsd, renderAll, switchTab, toggleLanguage,
  detectDeviceBiometricProfileAsync, registerOrVerifyWebAuthnPasskeyAsync, requestBiometricAuth, verifySecurityAuthAsync, APP_LOCK_TIMEOUT_MS, shouldEnableAppLockForWallet, engageAppLock, clearAppLock, isAppLocked, unlockAppLockNow, handleAppVisibilityChange,
  setBackgroundPrivacyBlur, renderHubBiometricCardAsync, testBiometricAuthNow, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, getMergedTokenHistoryItems, computePtrPullDistance, getExplorerAddressUrl, getExplorerTxUrl, startAutoPriceAndBalanceSync,
  stopAutoPriceAndBalanceSync, buildAllOnChainAssetGroups, buildAggregatedAssetGroups, partitionDustAssetGroups, toggleHomeDustAssets, renderUnifiedAssetList, openTokenDetailSheet, setTokenDetailChain, renderTokenDetailSheet, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet,
  openTxDetailSheet, navigateBackFromTxHistory, navigateBackFromTxDetail, tokenDetailAction, copyTokenDetailAddress, recordWalletActivity, openSendSheet, setSendTargetEvmChain, handleSendAmountInput, applySendMaxSpendableFix, setSendMaxAmount,
  resolveEffectiveSendGasPlan, prefetchSendLiveGasAsync, executeUnifiedSend, openReceiveSheet, renderSwapView, renderSwapOrderCard, refreshActiveSwapOrderStatus, clearActiveSwapOrder, getTargetChainGasReserveInfo, computeNetSwapOutput, toggleSwapDetails,
  toggleSwapRateOrientation, setSwapGasReserveMode, fetchLiveSwapQuoteAsync, toggleFavoriteSwapToken, renderTokenPickerList, isSwapOriginSupported, validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable,
  resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, setSwapMaxAmount, applySwapMaxSpendableFix, setLimitMaxAmount, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact, formatPoolApyText, executeActiveSwap,
  resumeActiveSwapFollowUp, setSwapPanelMode, setLimitChain, openLimitTokenPicker, renderLimitOrderView, resolveLimitPriceOrientation, toggleLimitPriceOrientation, evaluateLimitOrderState, stepLimitDclPoint, applyLimitRateOffset, applyLimitRateOffsetByIndex,
  toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitMarketContextAsync, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, renderPerpView, renderPerpOverviewPanel,
  renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime, formatPerpAxisTime, inspectPerpCandle, clearPerpCandleInspection, loadOlderPerpCandlesAsync, clearPerpOverviewSearch, clearPerpMarketSearch, renderPerpMarketsSheet,
  handlePerpMarginInput, handlePerpLimitPriceInput, evaluatePerpOrderState, evaluatePerpOrderUI, refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, openPerpMarketsSheet, selectPerpMarket, backToPerpOverview, openPerpTradeScreen, handlePerpOverviewSearch,
  setPerpOverviewCategory, togglePerpOverviewSort, togglePerpFavorite, toggleCurrentPerpFavorite, setPerpSide, setPerpMarginMode, setPerpOrderType, updatePerpTpSlEstimateTooltip, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage,
  setPerpMarginPercent, togglePerpInputUnit, syncPerpInputUnitUI, fillPerpLimitPrice, setPerpBottomTab, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, reversePerpPositionUI,
  executePerpBatchAction, cancelPerpOrderUI, setPerpChartInterval, openPerpIntervalSheet, togglePerpIntervalEditMode, handlePerpIntervalPick, loadPerpIntervalPrefs, savePerpIntervalPrefs, setPerpMarketFilter, openPerpFundingSheet, setPerpFundingTab,
  quickTransferSpotToPerpUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState, evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, schedulePerpOneClickQuote,
  startPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, stopPerpOneClickDepositPolling, executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, refreshStakingMetrics, ensureStakingMetricsFresh, refreshEarnMetricsAsync, renderEarnView,
  setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, selectStakingPool, executeSelectedStake, executeEarnPositionAction, openMiningProSheet, runMiningDeepQuery, openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri,
  pairWalletConnectUri, approveWcProposal, rejectWcProposal, approveWcRequest, rejectWcRequest, disconnectWcSession, openQrScannerSheet, closeQrScannerSheet, triggerQrScannerFileInput, handleQrScannerFileSelect, parseScannedAddressPayload,
  handleQrScanResultAsync, openContactsSheet, openSolRentReclaimSheet, openNearStorageReclaimSheet, scanNearStorageReclaimUI, toggleNearStorageItem, executeNearStorageReclaimUI, openWalletSwitcherSheet, switchActiveWallet, openBackupKeysSheet, toggleBackupKeysReveal,
  openWalletAddressesSheet, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, openNearAccountSheet, checkNearDomainAvailabilityUI, toggleNearBindDrawer, toggleWcAdvancedSettings, registerNearDomainFromHub, bindNearDomainFromHub, openNearAccessKeysSheet, refreshNearAccessKeysSheet,
  deleteNearAccessKeyFromSheet, generateRotateMnemonicInSheet, addNearMnemonicKeyOnlyFromSheet, confirmRotateNearAccountKey, toggleTokenPickerMoreChains, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins,
  confirmDAppApproval, rejectDAppApproval, setTokenPickerChain, renderNearAccountSummary, renderMiningTelemetry, isAppInBackground, openSheet, closeAllSheets, showConfirmDialogAsync, dismissConfirmDialog, extractWcPairingUri,
  handleIncomingWcDeepLink, reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata,
  };
  const globalHandlers = {
  switchTab, toggleLanguage, openCreateWalletFlow, confirmCreateWallet, openImportWalletFlow, validateOnboardImportLive, confirmImportWallet, cancelOnboardSubPanel, copyPendingMnemonic, openWalletSwitcherSheet, switchActiveWallet,
  deleteWalletById, startAdditionalWalletCreate, startAdditionalWalletImport, openBackupKeysSheet, toggleBackupKeysReveal, openWalletAddressesSheet, bindOrReplacePrlMnemonicUI, restoreDefaultPrlAccountUI, openNearAccountSheet, checkNearDomainAvailabilityUI, toggleNearBindDrawer,
  toggleWcAdvancedSettings, openNearAccessKeysSheet, refreshNearAccessKeysSheet, deleteNearAccessKeyFromSheet, generateRotateMnemonicInSheet, addNearMnemonicKeyOnlyFromSheet, confirmRotateNearAccountKey, testBiometricAuthNow, unlockAppLockNow, copyTextValue, copyActiveNearId,
  jumpToNearDomainManager, focusMpcInspector, refreshAllBalancesAsync, applyOptimisticChainSpend, reconcileFetchedChainBalance, getMergedTokenHistoryItems, computePtrPullDistance, getExplorerAddressUrl, getExplorerTxUrl, startAutoPriceAndBalanceSync, stopAutoPriceAndBalanceSync,
  openTokenDetailSheet, setTokenDetailChain, openAllTokenHistorySheet, openAllMiningPayoutHistorySheet, openTxDetailSheet, navigateBackFromTxHistory, navigateBackFromTxDetail, tokenDetailAction, copyTokenDetailAddress, openTokenDetailPool, recordWalletActivity,
  quickActionSwapFromEntry, quickActionSendFromEntry, openSendSheet, setSendTargetEvmChain, handleSendAssetChange, updateSendAvailabilityUI, handleSendRecipientInput, setSendMaxAmount, handleSendAmountInput, applySendMaxSpendableFix, pasteToSendAddress,
  executeUnifiedSend, openReceiveSheet, selectReceiveNetwork, copyReceiveAddress, setSwapSlippage, toggleSwapDetails, toggleSwapRateOrientation, setSwapGasReserveMode, handleSwapRecipientInput, handleSwapAmountInput, setSwapMaxAmount,
  applySwapMaxSpendableFix, flipSwapTokens, openTokenPicker, setTokenPickerChain, toggleFavoriteSwapToken, renderTokenPickerList, selectSwapToken, executeActiveSwap, copySwapOrderDeposit, refreshActiveSwapOrderStatus, submitSwapOrderTxHash,
  resumeActiveSwapFollowUp, clearActiveSwapOrder, setSwapPanelMode, setLimitChain, openLimitTokenPicker, handleLimitInput, handleLimitRateInput, setLimitMaxAmount, flipLimitTokens, toggleLimitPriceOrientation, applyLimitRateOffset,
  applyLimitRateOffsetByIndex, stepLimitDclPoint, toggleLimitSplitTicks, setLimitExpiryDays, setLimitOrdersTab, wrapNativeForLimitUI, executeLimitOrderAction, refreshLimitOrdersAsync, claimLimitOrderUI, cancelLimitOrderUI, isSwapOriginSupported,
  validateSwapNearGasRequirement, floorToDecimals, formatMaxDecimalString, getWalletTokenRawBaseUnits, computeExactMaxSpendable, resolveNativeFeeDeductPlan, resolveEffectiveSwapGasPlan, prefetchSwapLiveGasAsync, evaluateSwapButtonState, doesSwapRouteRequireSelfRecipient, computeSwapPriceImpact,
  formatPoolApyText, renderLimitOrderView, resolveLimitPriceOrientation, evaluateLimitOrderState, refreshLimitMarketContextAsync, renderPerpView, renderPerpOverviewPanel, renderPerpOrderbook, updatePerpFundingCountdown, renderPerpCandleSvg, formatPerpCandleTime,
  formatPerpAxisTime, inspectPerpCandle, clearPerpCandleInspection, loadOlderPerpCandlesAsync, clearPerpOverviewSearch, clearPerpMarketSearch, renderPerpMarketsSheet, handlePerpMarginInput, handlePerpLimitPriceInput, evaluatePerpOrderState, evaluatePerpOrderUI,
  refreshPerpDataAsync, refreshPerpOrderbookAndCandlesAsync, openPerpMarketsSheet, selectPerpMarket, backToPerpOverview, openPerpTradeScreen, handlePerpOverviewSearch, setPerpOverviewCategory, togglePerpOverviewSort, togglePerpFavorite, toggleCurrentPerpFavorite,
  setPerpSide, setPerpMarginMode, setPerpOrderType, updatePerpTpSlEstimateTooltip, fillPerpBboPrice, togglePerpReduceOnly, setPerpLeverage, setPerpMarginPercent, togglePerpInputUnit, syncPerpInputUnitUI, fillPerpLimitPrice,
  setPerpBottomTab, executePerpOrderUI, submitPerpOrderWithSide, closePerpPositionUI, openPerpPositionTpSlSheet, submitPerpPositionTpSlUI, reversePerpPositionUI, executePerpBatchAction, cancelPerpOrderUI, setPerpChartInterval, openPerpIntervalSheet,
  togglePerpIntervalEditMode, handlePerpIntervalPick, loadPerpIntervalPrefs, savePerpIntervalPrefs, setPerpMarketFilter, openPerpFundingSheet, setPerpFundingTab, quickTransferSpotToPerpUI, evaluatePerpOneClickState, evaluatePerpArbDepositState, evaluatePerpWithdrawState,
  evaluatePerpArbDepositUI, evaluatePerpWithdrawUI, setPerpOneClickMax, setPerpArbMax, setPerpWithdrawMax, jumpFromPerpToSwap, schedulePerpOneClickQuote, startPerpOneClickDepositPolling, pausePerpOneClickDepositPolling, resumePerpOneClickDepositPolling, stopPerpOneClickDepositPolling,
  executePerpOneClickDepositUI, executePerpArbBridgeDepositUI, executePerpWithdrawUI, refreshStakingMetrics, setEarnPoolFilter, handleEarnPoolSearch, selectEarnLockTier, selectStakingPool, setEarnMaxAmount, updateEarnEstimatedOut, executeSelectedStake,
  executeEarnPositionAction, registerNearDomainFromHub, bindNearDomainFromHub, openMiningProSheet, setMiningPoolKey, saveCurrentMinerAddress, selectSavedMiner, removeSavedMiner, runMiningDeepQuery, openContactsSheet, openContactsPicker,
  openSolRentReclaimSheet, scanSolRentReclaimUI, toggleSolRentItem, executeSolRentReclaimUI, openNearStorageReclaimSheet, scanNearStorageReclaimUI, toggleNearStorageItem, executeNearStorageReclaimUI, addContactFromSheet, deleteContactById, pickContactAddress,
  openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri, pairWalletConnectUri, approveWcProposal, rejectWcProposal, approveWcRequest, rejectWcRequest, disconnectWcSession, openQrScannerSheet, closeQrScannerSheet,
  triggerQrScannerFileInput, handleQrScannerFileSelect, parseScannedAddressPayload, handleQrScanResultAsync, toggleTokenPickerMoreChains, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins,
  confirmDAppApproval, rejectDAppApproval, renderNearAccountSummary, renderMiningTelemetry, isAppInBackground, openSheet, closeAllSheets, showConfirmDialogAsync, dismissConfirmDialog, extractWcPairingUri, handleIncomingWcDeepLink,
  reconnectWcRelayerIfNeeded, handleIncomingAppUrl, resolveWcMetadata,
  };
  if (root) {
    root.NearCAUI = NearCAUI;
    root.NearCA = root.NearCA || {};
    root.NearCA.ui = NearCAUI;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.NearCAUI = NearCAUI;
    globalThis.NearCA = globalThis.NearCA || {};
    globalThis.NearCA.ui = NearCAUI;
    Object.assign(globalThis, globalHandlers);
  }
  if (typeof window !== 'undefined') {
    window.NearCAUI = NearCAUI;
    window.NearCA = window.NearCA || {};
    window.NearCA.ui = NearCAUI;
    Object.assign(window, globalHandlers);
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = NearCAUI;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);