// UI 层 · 引导流程与多钱包表面装配（原 src/app/legacy/surface/onboarding.mjs 的最终落点）。
// 唯一实现 src/app/store/onboarding.mjs（Domain 编排 + DOM 端口装配）；本模块只做宿主端口注入与
// 同名转发。跨 surface 能力由组合根（src/app/composition/nearca-ui.mjs）通过
// installOnboardingHostPorts 注入，避免 store ↔ surface 成环。
// shared.backupRevealActive / shared.lastBackupRows 留在本模块作用域（lifecycle 直接读 reveal 状态），
// 由模块经访问器读写。

import { legacyHostPort } from './host-ports.mjs';
import { mountPanel } from './mount-panel.mjs';
import { BackupSecretsPanel, WalletListPanel } from '../components/WalletManagerPanels.jsx';
import { OnboardSeedGridPanel } from '../components/RemainingIslandsPanels.jsx';
import { shared } from './legacy-shared-state.mjs';
import { $, copyText, escapeHtml, getContracts, getCrypto, getState, resetFormFields, shortenAddr, showConfirmDialogAsync, showToast, t, toUserFriendlyError, unmountPreactContainer } from './legacy-core.mjs';
import { ensureWalletVaultAsync, renderAll } from './lifecycle.mjs';
import { closeAllSheets, openSheet, switchTab } from './navigation-host.mjs';
import { createOnboardingFeature } from './onboarding.mjs';

let __onboardApi = null;

let _ports = Object.create(null);
export function installOnboardingHostPorts(next) {
  _ports = next && typeof next === 'object' ? next : Object.create(null);
  __onboardApi = null;
  return _ports;
}
export function patchOnboardingHostPorts(next) {
  if (next && typeof next === 'object') Object.assign(_ports, next);
  return _ports;
}
const portFn = (name) => {
  const fn = _ports[name];
  return typeof fn === 'function' ? fn : null;
};
const port = (name) => function onboardingPortCall(...args) {
  const fn = portFn(name);
  return fn ? fn(...args) : undefined;
};
const portValue = (name, fallback = null) => {
  const fn = portFn(name);
  return fn ? fn() : fallback;
};

const clearDAppWalletConnections = port('clearDAppWalletConnections');
const syncDAppSessionForWallet = port('syncDAppSessionForWallet');
const refreshPerpDataAsync = port('refreshPerpDataAsync');
const resetPerpOrderForm = port('resetPerpOrderForm');
const stopPerpLiveFeed = port('stopPerpLiveFeed');
const stopPerpOneClickDepositPolling = port('stopPerpOneClickDepositPolling');
const verifySecurityAuthAsync = port('verifySecurityAuthAsync');
const resolveWalletEvmAddress = port('resolveWalletEvmAddress');
const hasPendingSwapFollowUp = port('hasPendingSwapFollowUp');
const startOrderStatusPolling = port('startOrderStatusPolling');
const stopOrderStatusPolling = port('stopOrderStatusPolling');
const refreshAllBalancesAsync = port('refreshAllBalancesAsync');
const renderHeaderAndHero = port('renderHeaderAndHero');
const renderWcCards = port('renderWcCards');
const renderWcSessions = port('renderWcSessions');
const cleanupWalletConnectForDeletedWalletAsync = port('cleanupWalletConnectForDeletedWalletAsync');

const __onboardingFramework = {
  mountBackupSecretsPanel: (containerEl, props = {}) => mountPanel(containerEl, BackupSecretsPanel, props),
  mountOnboardSeedGrid: (containerEl, props = {}) => mountPanel(containerEl, OnboardSeedGridPanel, props),
  mountWalletListPanel: (containerEl, props = {}) => mountPanel(containerEl, WalletListPanel, props)
};

function __onboard() {
  if (__onboardApi) return __onboardApi;
  const fn = (n) => (typeof n === 'function' ? n : null);
  __onboardApi = createOnboardingFeature({
    $, getState, getCrypto, getContracts, t, showToast, toUserFriendlyError,
    escapeHtml, shortenAddr, unmountPreactContainer, copyText, openSheet, closeAllSheets, switchTab,
    renderAll, renderHeaderAndHero, refreshAllBalancesAsync, ensureWalletVaultAsync, verifySecurityAuthAsync,
    showConfirmDialogAsync, resetFormFields, clearDAppWalletConnections, syncDAppSessionForWallet,
    getFramework: () => __onboardingFramework,
    stopPerpLiveFeed: fn(typeof stopPerpLiveFeed === 'function' ? stopPerpLiveFeed : null),
    stopOrderStatusPolling: fn(typeof stopOrderStatusPolling === 'function' ? stopOrderStatusPolling : null),
    stopPerpOneClickDepositPolling: fn(typeof stopPerpOneClickDepositPolling === 'function' ? stopPerpOneClickDepositPolling : null),
    stopPerpOneClickDepositPollingFallback: () => {
      const fnRef = legacyHostPort('stopPerpOneClickDepositPolling');
      return typeof fnRef === 'function' ? fnRef() : undefined;
    },
    hasPendingSwapFollowUp: fn(typeof hasPendingSwapFollowUp === 'function' ? hasPendingSwapFollowUp : null),
    startOrderStatusPolling: fn(typeof startOrderStatusPolling === 'function' ? startOrderStatusPolling : null),
    resetPerpOrderForm: fn(typeof resetPerpOrderForm === 'function' ? resetPerpOrderForm : null),
    resolveWalletEvmAddress: fn(typeof resolveWalletEvmAddress === 'function' ? resolveWalletEvmAddress : null),
    renderWcCards: fn(typeof renderWcCards === 'function' ? renderWcCards : null),
    renderWcSessions: fn(typeof renderWcSessions === 'function' ? renderWcSessions : null),
    refreshPerpDataAsync: fn(typeof refreshPerpDataAsync === 'function' ? refreshPerpDataAsync : null),
    cleanupWalletConnectForDeletedWalletAsync: fn(typeof cleanupWalletConnectForDeletedWalletAsync === 'function' ? cleanupWalletConnectForDeletedWalletAsync : null),
    getTokenDetailState: () => portValue('getTokenDetailState'),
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
