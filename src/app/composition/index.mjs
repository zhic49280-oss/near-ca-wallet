// F4 组合根（首屏核心装配 + 5 个延迟分包注册）。
//
// 仅保留启动与钱包首页/发送/收款/安全/引导所需的静态模块；
// Perps / Earn / Limit / Hub-Tools / Swap 均注册为 Vite 动态 import() 分包，首屏零拉入。
import './platform-ports.mjs';
import { state } from '../store/state-surface.mjs';
import { NearCAIntents as intentsPort, ensureBootIntents } from '../store/intents.mjs';
import * as lifecycle from '../store/lifecycle.mjs';
import * as navigationHost from '../store/navigation-host.mjs';
import * as onboardingHost from '../store/onboarding-host.mjs';
import * as security from '../store/security-host.mjs';
import * as wallet from '../store/wallet-host.mjs';
import * as send from '../store/send-host.mjs';
import * as txFlow from '../store/tx-flow-host.mjs';
import { showToast, t } from '../store/legacy-core.mjs';
import {
  lazyFeatureMethod,
  registerFeatureLoader,
  setFeatureLoadErrorHandler
} from '../store/feature-loader.mjs';
import { NearCAUI, globalHandlers } from './nearca-ui.mjs';
import { registerLegacyHostPorts } from '../store/host-ports.mjs';
import { setCoreHostPorts } from '../store/core-host.mjs';
import { registerLegacyPeers } from '../store/legacy-peers.mjs';
import { registerTxDetailOpener } from '../store/tx-detail-actions.mjs';
import { installBootContractsDomainPorts } from './contracts-ports-boot.mjs';
import { installTestHooks } from './test-hooks.mjs';
import { createBalanceFanout, settleFetch } from '../../infra/balance-fanout.mjs';
import {
  hasCryptoRandomValues,
  hasWebAuthnCredentials,
  isFileProtocol,
  resolveNativeSecurityPlugin,
  resolveNavigator,
  resolvePublicKeyCredentialCtor,
  resolveRpId
} from '../../infra/security/device-auth.mjs';

// 5 个按需功能分包：首次切页、开弹窗或触发功能入口时单飞异步加载并自注册。
registerFeatureLoader('perps', () => import('./features/perps.mjs'));
registerFeatureLoader('earn', () => import('./features/earn.mjs'));
registerFeatureLoader('limit', () => import('./features/limit.mjs'));
registerFeatureLoader('hub-tools', () => import('./features/hub-tools.mjs'));
registerFeatureLoader('swap', () => import('./features/swap.mjs'));

setFeatureLoadErrorHandler((featureName) => {
  try {
    showToast(t(`功能模块加载失败 (${featureName})，请重试`, `Failed to load module (${featureName}). Please retry.`));
  } catch (_) { /* ignore */ }
});

registerLegacyHostPorts({
  'platform.state': state,
  'platform.intents': intentsPort,
  'platform.createBalanceFanout': createBalanceFanout,
  'platform.settleFetch': settleFetch,
  'platform.ethers': () => (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers) || null,
  'platform.deviceAuth': {
    resolveNativeSecurityPlugin, resolveNavigator, resolvePublicKeyCredentialCtor,
    hasWebAuthnCredentials, isFileProtocol, resolveRpId, hasCryptoRandomValues
  },
  // navigation
  _sheetScrollPositions: navigationHost._sheetScrollPositions,
  closeAllSheets: navigationHost.closeAllSheets,
  openSheet: navigationHost.openSheet,
  saveSheetScrollPosition: navigationHost.saveSheetScrollPosition,
  switchTab: navigationHost.switchTab,
  // lifecycle
  handleForegroundResume: lifecycle.handleForegroundResume,
  isAppInBackground: lifecycle.isAppInBackground,
  renderAll: lifecycle.renderAll,
  setCapAppBackgrounded: lifecycle.setCapAppBackgrounded,
  // tx-flow（Send/Earn/Hub 公用，不拉入 swap 全量）
  closeTxFlowModal: txFlow.closeTxFlowModal,
  createTxStepperController: txFlow.createTxStepperController,
  formatTxFlowNum: txFlow.formatTxFlowNum,
  formatTxFlowUsd: txFlow.formatTxFlowUsd,
  getTxFlowChainName: txFlow.getTxFlowChainName,
  openTxPreviewModalAsync: txFlow.openTxPreviewModalAsync,
  // 延迟特征跨宿主转发（已加载时同步，未加载时自动按需加载）
  formatPoolApyText: lazyFeatureMethod('earn', 'formatPoolApyText'),
  getPoolCategoryMeta: lazyFeatureMethod('earn', 'getPoolCategoryMeta'),
  refreshStakingMetrics: lazyFeatureMethod('earn', 'refreshStakingMetrics'),
  renderEarnView: lazyFeatureMethod('earn', 'renderEarnView'),
  selectStakingPool: lazyFeatureMethod('earn', 'selectStakingPool'),
  openNearAccountSheet: lazyFeatureMethod('hub-tools', 'openNearAccountSheet'),
  getActiveWalletWcSessions: lazyFeatureMethod('hub-tools', 'getActiveWalletWcSessions'),
  getSwapTokenAvailableBalance: lazyFeatureMethod('swap', 'getSwapTokenAvailableBalance'),
  getSwapTokenCatalog: lazyFeatureMethod('swap', 'getSwapTokenCatalog'),
  getWalletDefaultRecipientForChain: txFlow.getWalletDefaultRecipientForChain,
  getWalletTokenRawBaseUnits: lazyFeatureMethod('swap', 'getWalletTokenRawBaseUnits'),
  isSwapTokenNative: lazyFeatureMethod('swap', 'isSwapTokenNative'),
  renderSwapGasReserveRow: lazyFeatureMethod('swap', 'renderSwapGasReserveRow'),
  renderSwapView: lazyFeatureMethod('swap', 'renderSwapView'),
  resolveSwapToken: lazyFeatureMethod('swap', 'resolveSwapToken'),
  updateSwapPrimaryButtonState: lazyFeatureMethod('swap', 'updateSwapPrimaryButtonState'),
  updateSwapUsdEstimates: lazyFeatureMethod('swap', 'updateSwapUsdEstimates'),
  hasPendingSwapFollowUp: lazyFeatureMethod('swap', 'hasPendingSwapFollowUp'),
  renderSwapOrderCard: lazyFeatureMethod('swap', 'renderSwapOrderCard'),
  startOrderStatusPolling: lazyFeatureMethod('swap', 'startOrderStatusPolling'),
  stopOrderStatusPolling: lazyFeatureMethod('swap', 'stopOrderStatusPolling'),
  pausePerpOneClickDepositPolling: lazyFeatureMethod('perps', 'pausePerpOneClickDepositPolling'),
  stopPerpOneClickDepositPolling: lazyFeatureMethod('perps', 'stopPerpOneClickDepositPolling'),
  pausePerpRealtime: lazyFeatureMethod('perps', 'pausePerpRealtime'),
  refreshPerpDataAsync: lazyFeatureMethod('perps', 'refreshPerpDataAsync'),
  stopPerpLiveFeed: lazyFeatureMethod('perps', 'stopPerpLiveFeed'),
  // 核心宿主
  ensureStakingMetricsFresh: wallet.ensureStakingMetricsFresh,
  refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
  stopAutoPriceAndBalanceSync: wallet.stopAutoPriceAndBalanceSync,
  handleSendRecipientInput: send.handleSendRecipientInput,
  openSendSheet: send.openSendSheet,
  isAppLocked: security.isAppLocked,
  verifySecurityAuthAsync: security.verifySecurityAuthAsync
});

registerLegacyPeers({
  isAppInBackground: lifecycle.isAppInBackground,
  openSheet: navigationHost.openSheet,
  closeAllSheets: navigationHost.closeAllSheets,
  switchTab: navigationHost.switchTab,
  isAppLocked: security.isAppLocked,
  verifySecurityAuthAsync: security.verifySecurityAuthAsync,
  getWalletNativeBalanceForToken: send.getWalletNativeBalanceForToken,
  recordWalletActivity: wallet.recordWalletActivity,
  getSendSourceEntriesForWallet: send.getSendSourceEntriesForWallet,
  isNativeSendAsset: send.isNativeSendAsset,
  getSymbolPrice: wallet.getSymbolPrice,
  getTokenUnitPrice: wallet.getTokenUnitPrice,
  applyOptimisticChainSpend: wallet.applyOptimisticChainSpend,
  refreshAllBalancesAsync: wallet.refreshAllBalancesAsync
});

// 生命周期端口：首屏核心即时注入；延迟功能加载时再通过 patchLifecyclePorts 补齐。
lifecycle.installLifecyclePorts({
  renderOnboardingVisibility: onboardingHost.renderOnboardingVisibility,
  renderWalletSwitcherList: onboardingHost.renderWalletSwitcherList,
  setBackupRevealState: onboardingHost.setBackupRevealState,
  clearAppLock: security.clearAppLock,
  engageAppLock: security.engageAppLock,
  initAppSecurityLifecycle: security.initAppSecurityLifecycle,
  isAppLocked: security.isAppLocked,
  shouldEnableAppLockForWallet: security.shouldEnableAppLockForWallet,
  handleSendRecipientInput: send.handleSendRecipientInput,
  updateSendRoutePreview: send.updateSendRoutePreview,
  initHomePullToRefresh: wallet.initHomePullToRefresh,
  openTxDetailSheet: wallet.openTxDetailSheet,
  refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
  renderHeaderAndHero: wallet.renderHeaderAndHero,
  renderReceiveSheet: wallet.renderReceiveSheet,
  renderTokenDetailSheet: wallet.renderTokenDetailSheet,
  renderTxDetailSheet: wallet.renderTxDetailSheet,
  renderTxHistorySheet: wallet.renderTxHistorySheet,
  renderUnifiedAssetList: wallet.renderUnifiedAssetList,
  resumeAutoPriceAndBalanceSyncOnActive: wallet.resumeAutoPriceAndBalanceSyncOnActive,
  startAutoPriceAndBalanceSync: wallet.startAutoPriceAndBalanceSync,
  getAppLockState: () => security._appLockState,
  getLastTokenDetailMergedItems: () => wallet._lastTokenDetailMergedItems,
  resolveUiHandler: (name) => (typeof globalHandlers[name] === 'function'
    ? globalHandlers[name]
    : (typeof NearCAUI[name] === 'function' ? NearCAUI[name] : null))
});

// 导航端口：首屏核心即时注入；延迟功能加载时通过 patchNavigationHostPorts 补齐。
navigationHost.installNavigationHostPorts({
  renderAll: lifecycle.renderAll,
  clearBackupAutoHideTimer: onboardingHost.clearBackupAutoHideTimer,
  renderOnboardingVisibility: onboardingHost.renderOnboardingVisibility,
  ensureStakingMetricsFresh: wallet.ensureStakingMetricsFresh,
  renderWalletView: wallet.renderWalletView,
  closeTxFlowModal: txFlow.closeTxFlowModal,
  isTxFlowBusy: txFlow.isTxFlowBusy,
  isLangRenderBound: () => lifecycle._langRenderBound
});

// 引导/多钱包端口：首屏核心即时注入；延迟功能加载时通过 patchOnboardingHostPorts 补齐。
onboardingHost.installOnboardingHostPorts({
  verifySecurityAuthAsync: security.verifySecurityAuthAsync,
  resolveWalletEvmAddress: txFlow.resolveWalletEvmAddress,
  refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
  renderHeaderAndHero: wallet.renderHeaderAndHero,
  getTokenDetailState: () => wallet._tokenDetailState
});

registerTxDetailOpener(wallet.openTxDetailSheet);

installBootContractsDomainPorts({
  ui: {
    openTxPreviewModalAsync: txFlow.openTxPreviewModalAsync,
    createTxStepperController: txFlow.createTxStepperController,
    closeTxFlowModal: txFlow.closeTxFlowModal,
    openSheet: navigationHost.openSheet,
    recordWalletActivity: wallet.recordWalletActivity,
    renderAll: lifecycle.renderAll,
    getTxFlowChainName: txFlow.getTxFlowChainName
  }
});

const testHooks = installTestHooks();

const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  nodeSurface.registerLegacyHostPorts = registerLegacyHostPorts;
  nodeSurface.setCoreHostPorts = setCoreHostPorts;
  nodeSurface.__TEST_HOOKS__ = testHooks;
}

export function startAppBootstrap() {
  // 首帧后再预热 near-intents 宿主工厂分包（不阻塞首屏渲染；余额/兑换等异步 API 会等待同一次加载）。
  const loaded = lifecycle.bootstrapApp();
  ensureBootIntents().catch(() => null);
  return loaded;
}
