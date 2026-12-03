// F4 组合根（唯一装配入口）：把旧 surface 出口与新分层实现接到一起。
//
// 求值顺序刻意保持迁移前 index.html 的脚本顺序：state -> intents/hyperliquid/limit-orders 全局出口
// -> 各宿主模块（求值即绑定各自的宿主端口）-> NearCAUI 发布 -> 端口注入 -> DOMContentLoaded 启动编排。
//
// 为什么放在 src/app/composition/：
// - 它是 UI 层的**唯一组合根**（旧 legacy/ui-surface.mjs 的继任者），必须同时读 Infra（crypto/tokens/
//   RPC 池）与 Chains（限价单适配器）才能组装过渡期全局；分层规则对组合根有同样的例外，
//   这里沿用并在 .dependency-cruiser.cjs 中声明（随过渡全局一起删除）。
// - 业务实现一律不在本目录：这里只做引用装配与同名转发，不新增任何逻辑。
import './platform-ports.mjs';
import { state } from '../store/state-surface.mjs';
import { NearCAIntents as intentsPort } from '../store/intents.mjs';
import '../store/hyperliquid.mjs';
import './limit-orders-global.mjs';
import * as lifecycle from '../store/lifecycle.mjs';
import * as navigationHost from '../store/navigation-host.mjs';
import * as onboardingHost from '../store/onboarding-host.mjs';
import * as dappSession from '../store/dapp-session.mjs';
import * as security from '../store/security-host.mjs';
import * as hub from '../store/hub-wiring.mjs';
import * as perps from '../store/perps-ui.mjs';
import * as wallet from '../store/wallet-host.mjs';
import * as swap from '../store/swap-ui.mjs';
import * as swapExec from '../store/swap-exec-ui.mjs';
import * as wc from '../store/wc-host.mjs';
import * as limit from '../store/limit-ui.mjs';
import * as send from '../store/send-host.mjs';
import * as earn from '../store/earn-wiring.mjs';
import { NearCAUI, globalHandlers } from './nearca-ui.mjs';
import { registerLegacyHostPorts } from '../store/host-ports.mjs';
import { setCoreHostPorts } from '../store/core-host.mjs';
import { registerLegacyPeers } from '../store/legacy-peers.mjs';
import { buildInjectedProviderScript } from '../../infra/dapp/injected-provider.mjs';
import { registerTxDetailOpener } from '../store/tx-detail-actions.mjs';
import { LIMIT_ORDERS_API } from './limit-orders-global.mjs';
import hyperliquidApi from '../store/hyperliquid.mjs';
import { installContractsDomainPorts } from './contracts-ports.mjs';
import { installTestHooks } from './test-hooks.mjs';
// 平台能力（Infra / Chains）只在组合根 import：UI 层（store/*-host.mjs）不得直接依赖底层，
// 由本组合根以端口表注入 `platform.*`，保持 src/app → Domain → Chains → Infra 的依赖方向。
import * as wcInfra from '../../infra/walletconnect/index.mjs';
import * as wcEvmSigner from '../../chains/evm/wc-signer.mjs';
import * as wcSolanaSigner from '../../chains/solana/wc-signer.mjs';
import * as wcNearSigner from '../../chains/near/wc-signer.mjs';
import * as wcEvmPorts from '../../chains/evm/wc-ports.mjs';
import * as wcSolanaPorts from '../../chains/solana/wc-ports.mjs';
import * as wcNearPorts from '../../chains/near/wc-ports.mjs';
import * as nearKeysOps from '../../chains/near/keys-ops.mjs';
import * as solanaRentChains from '../../chains/solana/rent.mjs';
import { createQrHardware } from '../../infra/qr/scanner.mjs';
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

// 迁移期跨宿主端口登记（L3-F 终局）：宿主模块之间仍是「互相调用」（security 要 lifecycle.renderAll，
// lifecycle 要 security.isAppLocked；wallet 要 swap.*，swap 要 wallet.getSymbolPrice……），静态 import
// 会形成 no-circular 违规。这里在全部宿主模块求值完成后一次性登记同一份函数/对象引用（getter 保持活绑定），
// 使用方按名在调用期解析；平台能力（Infra / Chains）同样只经端口表交给 UI 层。
registerLegacyHostPorts({
  // —— 平台能力（Infra / Chains / 核心服务）：UI 宿主模块经端口表取用，不直接 import 底层 ——
  'platform.state': state,
  'platform.intents': intentsPort,
  'platform.limitOrders': LIMIT_ORDERS_API,
  'platform.hyperliquid': hyperliquidApi,
  'platform.wcInfra': wcInfra,
  'platform.wcChains': { evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner },
  'platform.wcChainPorts': { evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts },
  'platform.nearKeysOps': nearKeysOps,
  'platform.solanaRent': solanaRentChains,
  'platform.createQrHardware': createQrHardware,
  'platform.createBalanceFanout': createBalanceFanout,
  'platform.settleFetch': settleFetch,
  'platform.ethers': () => (typeof window !== 'undefined' && window.ethers) || (typeof globalThis !== 'undefined' && globalThis.ethers) || null,
  'platform.deviceAuth': {
    resolveNativeSecurityPlugin, resolveNavigator, resolvePublicKeyCredentialCtor,
    hasWebAuthnCredentials, isFileProtocol, resolveRpId, hasCryptoRandomValues
  },
  // navigation（wallet 的 sheet/滚动位置与切页）
  _sheetScrollPositions: navigationHost._sheetScrollPositions,
  closeAllSheets: navigationHost.closeAllSheets,
  openSheet: navigationHost.openSheet,
  saveSheetScrollPosition: navigationHost.saveSheetScrollPosition,
  switchTab: navigationHost.switchTab,
  // lifecycle（security 的前台恢复/渲染；wallet 的后台判定）
  handleForegroundResume: lifecycle.handleForegroundResume,
  isAppInBackground: lifecycle.isAppInBackground,
  renderAll: lifecycle.renderAll,
  setCapAppBackgrounded: lifecycle.setCapAppBackgrounded,
  // earn（wallet 的池分类/APY/质押刷新）
  formatPoolApyText: earn.formatPoolApyText,
  getPoolCategoryMeta: earn.getPoolCategoryMeta,
  refreshStakingMetrics: earn.refreshStakingMetrics,
  renderEarnView: earn.renderEarnView,
  selectStakingPool: earn.selectStakingPool,
  // hub
  openNearAccountSheet: hub.openNearAccountSheet,
  // swap（wallet 的币表/估值/兑换视图 + send 的 Gas/流程摘要）
  closeTxFlowModal: swap.closeTxFlowModal,
  createTxStepperController: swap.createTxStepperController,
  formatTxFlowNum: swap.formatTxFlowNum,
  formatTxFlowUsd: swap.formatTxFlowUsd,
  getSwapTokenAvailableBalance: swap.getSwapTokenAvailableBalance,
  getSwapTokenCatalog: swap.getSwapTokenCatalog,
  getTxFlowChainName: swap.getTxFlowChainName,
  getWalletDefaultRecipientForChain: swap.getWalletDefaultRecipientForChain,
  getWalletTokenRawBaseUnits: swap.getWalletTokenRawBaseUnits,
  isSwapTokenNative: swap.isSwapTokenNative,
  openTxPreviewModalAsync: swap.openTxPreviewModalAsync,
  renderSwapGasReserveRow: swap.renderSwapGasReserveRow,
  renderSwapView: swap.renderSwapView,
  resolveSwapToken: swap.resolveSwapToken,
  updateSwapPrimaryButtonState: swap.updateSwapPrimaryButtonState,
  updateSwapUsdEstimates: swap.updateSwapUsdEstimates,
  // swap-exec（send 的订单卡片/轮询；security 的前台暂停）
  hasPendingSwapFollowUp: swapExec.hasPendingSwapFollowUp,
  renderSwapOrderCard: swapExec.renderSwapOrderCard,
  startOrderStatusPolling: swapExec.startOrderStatusPolling,
  stopOrderStatusPolling: swapExec.stopOrderStatusPolling,
  // perps（security 的前台暂停实时流）
  pausePerpOneClickDepositPolling: perps.pausePerpOneClickDepositPolling,
  stopPerpOneClickDepositPolling: perps.stopPerpOneClickDepositPolling,
  pausePerpRealtime: perps.pausePerpRealtime,
  refreshPerpDataAsync: perps.refreshPerpDataAsync,
  stopPerpLiveFeed: perps.stopPerpLiveFeed,
  // dapp 会话（wc 的请求流程读取）
  _dappSession: dappSession._dappSession,
  // 四个宿主：互相解析同一份实现（wallet↔send↔wc↔security）
  ensureStakingMetricsFresh: wallet.ensureStakingMetricsFresh,
  refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
  stopAutoPriceAndBalanceSync: wallet.stopAutoPriceAndBalanceSync,
  handleSendRecipientInput: send.handleSendRecipientInput,
  openSendSheet: send.openSendSheet,
  getActiveWalletWcSessions: wc.getActiveWalletWcSessions,
  isAppLocked: security.isAppLocked,
  verifySecurityAuthAsync: security.verifySecurityAuthAsync
});

// swap / swap-exec / limit / perps 四簇的跨簇端口（L3-F3）：它们需要的宿主能力（前后台判定、弹窗、
// 安全校验、余额读法、活动落盘、发送入口）在这里一次性登记；store 侧按名转发、调用期解析。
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

// 生命周期端口：跨宿主的渲染/视图/轮询能力。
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
  getLastTokenDetailMergedItems: () => wallet._lastTokenDetailMergedItems,
  resolveUiHandler: (name) => (typeof globalHandlers[name] === 'function'
    ? globalHandlers[name]
    : (typeof NearCAUI[name] === 'function' ? NearCAUI[name] : null))
});

// 导航端口：视图切换/关闭面板/语言重绘依赖的跨宿主能力。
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

// 交易详情弹窗：wallet-host 持有 token-detail 单例，注册到 UI 层接线点（面板不反向 import 宿主）。
registerTxDetailOpener(wallet.openTxDetailSheet);

// Chains 合约宿主所需的 UI 端口：在全部 store 模块求值完成后注入，避免与 contracts-ports.mjs 成环。
installContractsDomainPorts({
  ui: {
    openTxPreviewModalAsync: swap.openTxPreviewModalAsync,
    createTxStepperController: swap.createTxStepperController,
    closeTxFlowModal: swap.closeTxFlowModal,
    openSheet: navigationHost.openSheet,
    recordWalletActivity: wallet.recordWalletActivity,
    renderAll: lifecycle.renderAll,
    getTxFlowChainName: swap.getTxFlowChainName
  }
});

// 唯一 E2E 测试钩子契约（window.__TEST_HOOKS__）：在端口全部登记完毕后安装。
const testHooks = installTestHooks();

// Node 旧单测（node --test / Vitest）直接 require 构建产物：把组合根装配的 API 与测试端口注册器补进同一表面。
const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  nodeSurface.limitOrders = LIMIT_ORDERS_API;
  nodeSurface.hyperliquid = hyperliquidApi;
  nodeSurface.registerLegacyHostPorts = registerLegacyHostPorts;
  nodeSurface.setCoreHostPorts = setCoreHostPorts;
  nodeSurface.__TEST_HOOKS__ = testHooks;
}

// 启动编排：与原 ui-surface 一致，只在真实浏览器事件循环里触发。
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('DOMContentLoaded', lifecycle.bootstrapApp);
}
