// F4 组合根（唯一装配入口）：把旧 surface 出口与新分层实现接到一起。
//
// 求值顺序刻意保持迁移前 index.html 的脚本顺序：state -> intents/hyperliquid/limit-orders 全局出口
// -> 各 surface（求值即绑定各自的宿主）-> NearCAUI 发布 -> 端口注入 -> DOMContentLoaded 启动编排。
//
// 为什么放在 src/app/composition/：
// - 它是 UI 层的**唯一组合根**（旧 legacy/ui-surface.mjs 的继任者），必须同时读 Infra（crypto/tokens/
//   RPC 池）与 Chains（限价单适配器）才能组装过渡期全局；分层规则对 `src/app/legacy/` 有同样的
//   「组合根例外」，这里沿用并在 .dependency-cruiser.cjs 中声明（随过渡全局一起删除）。
// - 业务实现一律不在本目录：这里只做引用装配与同名转发，不新增任何逻辑。
import '../store/state-surface.mjs';
import '../store/intents.mjs';
import '../store/hyperliquid.mjs';
import './limit-orders-global.mjs';
import * as lifecycle from '../store/lifecycle.mjs';
import * as navigationHost from '../store/navigation-host.mjs';
import * as onboardingHost from '../store/onboarding-host.mjs';
import * as dappSession from '../store/dapp-session.mjs';
import * as security from '../legacy/surface/security.mjs';
import * as hub from '../legacy/surface/hub.mjs';
import * as perps from '../legacy/surface/perps.mjs';
import * as wallet from '../legacy/surface/wallet.mjs';
import * as swap from '../legacy/surface/swap.mjs';
import * as swapExec from '../legacy/surface/swap-exec.mjs';
import * as wc from '../legacy/surface/wc.mjs';
import * as limit from '../legacy/surface/limit.mjs';
import * as send from '../legacy/surface/send.mjs';
import * as earn from '../legacy/surface/earn.mjs';
import './nearca-ui.mjs';
import { buildInjectedProviderScript } from '../../infra/dapp/injected-provider.mjs';
import { registerTxDetailOpener } from '../store/tx-detail-actions.mjs';
import { LIMIT_ORDERS_API } from './limit-orders-global.mjs';
import hyperliquidApi from '../store/hyperliquid.mjs';

// 生命周期端口：跨 surface 的渲染/视图/轮询能力（surface 删除后改由对应 store 模块提供）。
lifecycle.installLifecyclePorts({
  renderDAppApproveSheet: dappSession.renderDAppApproveSheet,
  renderDAppCatalog: dappSession.renderDAppCatalog,
  renderEarnView: earn.renderEarnView,
  renderContactsList: hub.renderContactsList,
  renderHubView: hub.renderHubView,
  renderMiningNetworkBar: hub.renderMiningNetworkBar,
  renderMiningPoolSelector: hub.renderMiningPoolSelector,
  renderMiningTelemetry: hub.renderMiningTelemetry,
  renderMiningWatchlist: hub.renderMiningWatchlist,
  renderNearAccountSummary: hub.renderNearAccountSummary,
  renderNearStorageList: hub.renderNearStorageList,
  renderSolRentList: hub.renderSolRentList,
  refreshLimitOrdersAsync: limit.refreshLimitOrdersAsync,
  renderLimitOrderView: limit.renderLimitOrderView,
  renderOnboardingVisibility: onboardingHost.renderOnboardingVisibility,
  renderWalletSwitcherList: onboardingHost.renderWalletSwitcherList,
  setBackupRevealState: onboardingHost.setBackupRevealState,
  loadPerpIntervalPrefs: perps.loadPerpIntervalPrefs,
  pausePerpRealtime: perps.pausePerpRealtime,
  refreshPerpDataAsync: perps.refreshPerpDataAsync,
  refreshPerpOrderbookAndCandlesAsync: perps.refreshPerpOrderbookAndCandlesAsync,
  renderPerpFundingSheet: perps.renderPerpFundingSheet,
  renderPerpMarketsSheet: perps.renderPerpMarketsSheet,
  renderPerpView: perps.renderPerpView,
  resumePerpOneClickDepositPolling: perps.resumePerpOneClickDepositPolling,
  startPerpLiveFeed: perps.startPerpLiveFeed,
  clearAppLock: security.clearAppLock,
  engageAppLock: security.engageAppLock,
  initAppSecurityLifecycle: security.initAppSecurityLifecycle,
  isAppLocked: security.isAppLocked,
  shouldEnableAppLockForWallet: security.shouldEnableAppLockForWallet,
  handleSendRecipientInput: send.handleSendRecipientInput,
  updateSendRoutePreview: send.updateSendRoutePreview,
  renderSwapView: swap.renderSwapView,
  getSwapHistoryItems: swapExec.getSwapHistoryItems,
  hasPendingSwapFollowUp: swapExec.hasPendingSwapFollowUp,
  refreshActiveSwapOrderStatus: swapExec.refreshActiveSwapOrderStatus,
  renderSwapOrderCard: swapExec.renderSwapOrderCard,
  renderTokenPickerList: swapExec.renderTokenPickerList,
  startOrderStatusPolling: swapExec.startOrderStatusPolling,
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
  ensureWcReady: wc.ensureWcReady,
  extractWcPairingUri: wc.extractWcPairingUri,
  handleIncomingWcDeepLink: wc.handleIncomingWcDeepLink,
  reconnectWcRelayerIfNeeded: wc.reconnectWcRelayerIfNeeded,
  renderWcCards: wc.renderWcCards,
  renderWcSessions: wc.renderWcSessions,
  getAppLockState: () => security._appLockState,
  getLastTokenDetailMergedItems: () => wallet._lastTokenDetailMergedItems
});

// 导航端口：视图切换/关闭面板/语言重绘依赖的跨 surface 能力。
navigationHost.installNavigationHostPorts({
  renderAll: lifecycle.renderAll,
  rejectDAppApproval: dappSession.rejectDAppApproval,
  stopQrScannerStream: wc.stopQrScannerStream,
  clearBackupAutoHideTimer: onboardingHost.clearBackupAutoHideTimer,
  renderOnboardingVisibility: onboardingHost.renderOnboardingVisibility,
  stopPerpChartMotion: perps.stopPerpChartMotion,
  stopPerpLiveFeed: perps.stopPerpLiveFeed,
  setSwapPanelMode: limit.setSwapPanelMode,
  scheduleSwapQuote: swap.scheduleSwapQuote,
  renderPerpView: perps.renderPerpView,
  refreshPerpDataAsync: perps.refreshPerpDataAsync,
  renderEarnView: earn.renderEarnView,
  ensureStakingMetricsFresh: wallet.ensureStakingMetricsFresh,
  renderHubView: hub.renderHubView,
  renderWalletView: wallet.renderWalletView,
  closeTxFlowModal: swap.closeTxFlowModal,
  isTxFlowBusy: swap.isTxFlowBusy,
  getDappSession: () => dappSession._dappSession,
  isLangRenderBound: () => lifecycle._langRenderBound
});

// 引导/多钱包端口：切钱包时的清理链与备份面板状态。
onboardingHost.installOnboardingHostPorts({
  clearDAppWalletConnections: dappSession.clearDAppWalletConnections,
  syncDAppSessionForWallet: dappSession.syncDAppSessionForWallet,
  refreshPerpDataAsync: perps.refreshPerpDataAsync,
  resetPerpOrderForm: perps.resetPerpOrderForm,
  stopPerpLiveFeed: perps.stopPerpLiveFeed,
  stopPerpOneClickDepositPolling: perps.stopPerpOneClickDepositPolling,
  verifySecurityAuthAsync: security.verifySecurityAuthAsync,
  resolveWalletEvmAddress: swap.resolveWalletEvmAddress,
  hasPendingSwapFollowUp: swapExec.hasPendingSwapFollowUp,
  startOrderStatusPolling: swapExec.startOrderStatusPolling,
  stopOrderStatusPolling: swapExec.stopOrderStatusPolling,
  refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
  renderHeaderAndHero: wallet.renderHeaderAndHero,
  renderWcCards: wc.renderWcCards,
  renderWcSessions: wc.renderWcSessions,
  cleanupWalletConnectForDeletedWalletAsync: wc.cleanupWalletConnectForDeletedWalletAsync,
  getTokenDetailState: () => wallet._tokenDetailState
});

// DApp 会话端口：安全验证、WalletConnect 端口与注入脚本（Infra 只在组合根读取）。
dappSession.installDappHostPorts({
  verifySecurityAuthAsync: security.verifySecurityAuthAsync,
  buildWcPorts: wc.buildWcPorts,
  handleIncomingWcDeepLink: wc.handleIncomingWcDeepLink,
  buildInjectedScript: buildInjectedProviderScript
});

// 交易详情弹窗：surface 持有 token-detail 单例，注册到 UI 层接线点（面板不反向 import surface）。
registerTxDetailOpener(wallet.openTxDetailSheet);

// Node 旧单测（node --test / Vitest）直接 require 构建产物：把组合根装配的两个 API 补进同一表面。
const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  nodeSurface.limitOrders = LIMIT_ORDERS_API;
  nodeSurface.hyperliquid = hyperliquidApi;
}

// 启动编排：与原 ui-surface 一致，只在真实浏览器事件循环里触发。
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('DOMContentLoaded', lifecycle.bootstrapApp);
}
