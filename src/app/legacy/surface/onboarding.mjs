// legacy surface module: onboarding
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from '../../store/legacy-shared-state.mjs';
import { $, copyText, escapeHtml, getContracts, getCrypto, getState, resetFormFields, shortenAddr, showConfirmDialogAsync, showToast, t, toUserFriendlyError, unmountPreactContainer } from '../../store/legacy-core.mjs';
import { clearDAppWalletConnections, syncDAppSessionForWallet } from './dapp.mjs';
import { ensureWalletVaultAsync, renderAll } from './lifecycle.mjs';
import { closeAllSheets, openSheet, switchTab } from './navigation.mjs';
import { refreshPerpDataAsync, resetPerpOrderForm, stopPerpLiveFeed, stopPerpOneClickDepositPolling } from './perps.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { resolveWalletEvmAddress } from './swap.mjs';
import { hasPendingSwapFollowUp, startOrderStatusPolling, stopOrderStatusPolling } from './swap-exec.mjs';
import { _tokenDetailState, refreshAllBalancesAsync, renderHeaderAndHero } from './wallet.mjs';
import { cleanupWalletConnectForDeletedWalletAsync, renderWcCards, renderWcSessions } from './wc.mjs';
import { createOnboardingFeature } from '../../store/onboarding.mjs';
const root = globalThis;

  // ==================== Onboarding & Multi-Wallet（ESM 直连） ====================
  // 唯一实现 src/app/store/onboarding.mjs（Domain 编排 + DOM 端口装配）；本分片只做宿主注入与同名转发。
  // shared.backupRevealActive / shared.lastBackupRows 留在分片作用域（240-lifecycle 直接读 reveal 状态），由模块经访问器读写。

  let __onboardApi = null;
  function __onboard() {
    if (__onboardApi) return __onboardApi;
    const fn = (n) => (typeof n === 'function' ? n : null);
    __onboardApi = createOnboardingFeature({
      $, getState, getCrypto, getContracts, t, showToast, toUserFriendlyError,
      escapeHtml, shortenAddr, unmountPreactContainer, copyText, openSheet, closeAllSheets, switchTab,
      renderAll, renderHeaderAndHero, refreshAllBalancesAsync, ensureWalletVaultAsync, verifySecurityAuthAsync,
      showConfirmDialogAsync, resetFormFields, clearDAppWalletConnections, syncDAppSessionForWallet,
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
      backupState: () => ({ revealActive: shared.backupRevealActive, rows: shared.lastBackupRows }),
      setBackupRevealActive: (v) => { shared.backupRevealActive = Boolean(v); },
      setBackupRows: (rows) => { shared.lastBackupRows = rows; }
    });
    return __onboardApi;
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

export { __onboardApi, __onboard, renderWalletSwitcherList, renderOnboardingVisibility, cancelOnboardSubPanel, openCreateWalletFlow, copyPendingMnemonic, buildWalletFromMnemonic, confirmCreateWallet, openImportWalletFlow, validateOnboardImportLive, confirmImportWallet, startAdditionalWalletFlow, startAdditionalWalletCreate, startAdditionalWalletImport, openWalletSwitcherSheet, resetPerWalletTransientState, switchActiveWallet, deleteWalletById, clearBackupAutoHideTimer, setBackupRevealState, toggleBackupKeysReveal, openBackupKeysSheet, copyTextValue };
