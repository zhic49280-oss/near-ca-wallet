import './legacy/boot-surface.mjs';
// 交易详情弹窗入口的唯一实现仍在 surface（token-detail 单例），由本组合根注册到 UI 层接线点。
import { openTxDetailSheet as surfaceOpenTxDetailSheet } from './legacy/surface/wallet.mjs';
import { registerTxDetailOpener } from './store/tx-detail-actions.mjs';
import { h, render } from 'preact';
import { App } from './App.jsx';
import { SwapHistoryPanel } from './components/SwapHistoryPanel.jsx';
import { AssetListPanel } from './components/AssetListPanel.jsx';
import { TokenPickerPanel } from './components/TokenPickerPanel.jsx';
import { PerpOverviewPanel } from './components/PerpOverviewPanel.jsx';
import { PerpOrderbookSidePanel, PerpBottomListPanel, PerpOverviewPositionsPanel } from './components/PerpOrderbookAndPositions.jsx';
import {
  PerpOrderbookSizeLabelPanel,
  PerpOrderbookMidPanel,
  PerpOrderbookPowerPanel,
  PerpFundingCountdownPanel
} from './components/PerpOrderbookPanels.jsx';
import { LimitOrdersPanel } from './components/LimitOrdersPanel.jsx';
import { EarnPoolsPanel } from './components/EarnPoolsPanel.jsx';
import { TokenHistoryPanel } from './components/TokenHistoryPanel.jsx';
import { ContactsPanel } from './components/ContactsPanel.jsx';
import { NearKeysPanel, SolRentPanel, NearStoragePanel } from './components/HubToolsPanels.jsx';
import { WalletListPanel, BackupSecretsPanel, WalletAddressesPanel } from './components/WalletManagerPanels.jsx';
import { SendFeeSummaryPanel, ReceiveAddressListPanel } from './components/SendReceivePanels.jsx';
import { TokenBreakdownPanel, TxDetailPanel, TxHistorySheetPanel } from './components/TokenDetailPanels.jsx';
import { SwapActiveOrderPanel, SwapRouteInfoPanel } from './components/SwapQuoteStatusPanel.jsx';
import { PerpMarketsSheetPanel, PerpFundingInfoPanel, PerpChartHudPanel } from './components/PerpDetailPanels.jsx';
import {
  PerpCoinNamePanel,
  PerpChangeBadgePanel,
  PerpMarketStatsPanel
} from './components/PerpTradePanel.jsx';
import { EarnStakeSheetPanel, EarnValidatorsPanel } from './components/EarnStakeSheetPanel.jsx';
import { MiningTelemetryPanel, MiningWorkersPanel } from './components/MiningProPanel.jsx';
import { WcSessionsPanel, WcProposalPanel } from './components/WalletConnectPanel.jsx';
import { DAppBookmarksPanel, DAppApprovePanel } from './components/DAppBrowserPanels.jsx';
import { ToastBanner } from './components/ui/ToastBanner.jsx';
import { TxFlowModal } from './components/TxFlowModals.jsx';
import { perpFavoritesApi } from './store/usePerpFavorites.js';
import {
  OnboardSeedGridPanel,
  TokenDetailIconPanel,
  TokenDetailChainsPanel,
  TokenDetailEarnPanel,
  TokenPickerPillsPanel
} from './components/RemainingIslandsPanels.jsx';
import {
  useWalletState,
  notifyFrameworkState,
  useLang,
  useActiveWallet,
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps,
  usePanelProps
} from './store/useWalletStore.js';
import {
  splitWalletState,
  splitWalletRecord,
  mergeWalletState,
  planLegacyWalletMigration,
  findSecretLeaks,
  scrubSecretLeaks,
  assertNoSecretFieldLeaks,
  normalizeReceiveNetwork,
  isQtcDepositExpired,
  resolveReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress
} from '../domain/wallet/index.mjs';
import {
  createContactRecord,
  isDuplicateContact,
  removeContactById,
  isContactCompatibleWithNetwork
} from '../domain/contacts/index.mjs';
import {
  SEND_LIVE_GAS_TTL_MS,
  isNativeSendAsset,
  resolveSendDecimals,
  resolveWalletNativeBalanceForToken,
  isSendMaxSweepActive,
  resolveSendGasPlan,
  dispatchSendOnChain,
  sendNearNativeTransfer,
  executeEvmTransferOnChain,
  executeEvmContractCallOnChain,
  executeEvmStepsOnChain,
  createEvmSignerCapability,
  createEvmCallAdapter,
  mapEvmSendError,
  createLegacyEvmSender,
  executePearlTransferOnChain,
  executeBitcoinTransferOnChain,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey,
  buildPearlTaprootTx,
  bitcoinScriptPubKey,
  bitcoinTaprootScriptPubKey,
  buildBitcoinTaprootTx,
  executeSolanaNativeTransferOnChain,
  executeSolanaSplTransferOnChain
} from '../domain/send/index.mjs';
import {
  computeSwapPriceImpact,
  getTargetChainGasReserveInfo,
  computeNetSwapOutput,
  validateSwapNearGasRequirement,
  resolveEffectiveSwapGasPlan,
  getSwapOrderStatusLabel,
  hasPendingSwapFollowUp
} from '../domain/swap/index.mjs';
import {
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  resolveEarnPoolAvailableBalance
} from '../domain/earn/index.mjs';
import {
  sanitizePinnedIntervals,
  formatPerpPx,
  formatCompactUsd,
  computePerpTpSlSideEstimate
} from '../domain/perps/index.mjs';
import { resolveLimitPriceOrientation, toLimitDisplayPrice } from '../domain/limit/index.mjs';
// 旧分片（135-near-storage-misc）通过 NearCAFramework.nearStorageTools 访问 Domain 工具模块；
// 浏览器 bundle 没有 require，只能在这里把命名空间挂上去。
import * as nearStorageTools from '../domain/tools/index.mjs';
// Swap 执行切片（110/120/121/122）在浏览器侧通过 NearCAFramework 平铺读取 Domain 纯函数；
// Node 下旧分片走 safeRequire 直连模块，浏览器只能在这里挂载。
import * as swapPlanDomain from '../domain/swap/index.mjs';
import {
  floorToDecimals,
  formatMaxDecimalString,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan
} from '../domain/amounts/index.mjs';

const __hasRealDom = (el) => {
  const doc = el && el.ownerDocument;
  return Boolean(doc && typeof doc.createElementNS === 'function' && typeof doc.createElement === 'function');
};

function mountOrDispatch(containerEl, Component, props) {
  if (!containerEl) return false;
  // Node 单测会注入最小 document 桩（无 createElementNS）：此时不挂载 Preact，
  // 只登记 props，避免把 DOM 依赖泄漏到无 DOM 环境（浏览器路径不受影响）。
  if (!__hasRealDom(containerEl)) {
    if (containerEl.id && isPanelSlotRegistered(containerEl.id)) setPanelProps(containerEl.id, props || {});
    return false;
  }
  const id = containerEl.id;
  if (id && isPanelSlotRegistered(id)) {
    setPanelProps(id, props || {});
    return true;
  }
  render(h(Component, props || {}), containerEl);
  return true;
}

function frameworkRender(vnode, containerEl) {
  if (!__hasRealDom(containerEl)) return undefined;
  if (vnode === null && containerEl && containerEl.id && isPanelSlotRegistered(containerEl.id)) {
    clearPanelProps(containerEl.id);
    return;
  }
  return render(vnode, containerEl);
}

export const mountSwapHistory = (containerEl, opts = {}) => mountOrDispatch(containerEl, SwapHistoryPanel, { getStatusLabel: opts.getStatusLabel });

export const mountAssetList = (containerEl, props = {}) => mountOrDispatch(containerEl, AssetListPanel, props);

export const mountTokenPicker = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenPickerPanel, props);

export const mountPerpOverview = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpOverviewPanel, props);

export const mountPerpOrderbookSide = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpOrderbookSidePanel, props);

export const mountPerpOrderbookSizeLabel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpOrderbookSizeLabelPanel, props);

export const mountPerpOrderbookMid = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpOrderbookMidPanel, props);

export const mountPerpOrderbookPower = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpOrderbookPowerPanel, props);

export const mountPerpFundingCountdown = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpFundingCountdownPanel, props);

export const mountPerpBottomList = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpBottomListPanel, props);

export function mountPerpOverviewPositionsPanel(containerEl, props = {}) {
  if (!containerEl) return false;
  const positions = props && Array.isArray(props.positions) ? props.positions : [];
  if (!positions.length) {
    if (containerEl.id && isPanelSlotRegistered(containerEl.id)) {
      clearPanelProps(containerEl.id);
    } else {
      render(null, containerEl);
    }
    return true;
  }
  return mountOrDispatch(containerEl, PerpOverviewPositionsPanel, props);
}

export const mountLimitOrdersPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, LimitOrdersPanel, props);

export const mountEarnPoolsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, EarnPoolsPanel, props);

export const mountTokenHistoryPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenHistoryPanel, props);

export const mountContactsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, ContactsPanel, props);

export const mountNearKeysPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, NearKeysPanel, props);

export const mountSolRentPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, SolRentPanel, props);

export const mountNearStoragePanel = (containerEl, props = {}) => mountOrDispatch(containerEl, NearStoragePanel, props);

export const mountWalletListPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, WalletListPanel, props);

export const mountBackupSecretsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, BackupSecretsPanel, props);

export const mountWalletAddressesPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, WalletAddressesPanel, props);

export const mountSendFeeSummaryPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, SendFeeSummaryPanel, props);

export const mountReceiveAddressListPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, ReceiveAddressListPanel, props);

export const mountTokenBreakdownPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenBreakdownPanel, props);

export const mountTxDetailPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TxDetailPanel, props);

export const mountTxHistorySheetPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TxHistorySheetPanel, props);

export const mountSwapActiveOrderPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, SwapActiveOrderPanel, props);

export const mountSwapRouteInfoPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, SwapRouteInfoPanel, props);

export const mountPerpMarketsSheetPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpMarketsSheetPanel, props);

export const mountPerpFundingInfoPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpFundingInfoPanel, props);

export const mountPerpChartHudPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpChartHudPanel, props);

export const mountPerpMarketStatsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpMarketStatsPanel, props);

export const mountPerpCoinNamePanel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpCoinNamePanel, props);

export const mountPerpChangeBadgePanel = (containerEl, props = {}) => mountOrDispatch(containerEl, PerpChangeBadgePanel, props);

export const mountEarnStakeSheetPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, EarnStakeSheetPanel, props);

export const mountEarnValidatorsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, EarnValidatorsPanel, props);

export const mountMiningTelemetryPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, MiningTelemetryPanel, props);

export const mountMiningWorkersPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, MiningWorkersPanel, props);

export const mountWcSessionsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, WcSessionsPanel, props);

export const mountWcProposalPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, WcProposalPanel, props);

export const mountDAppBookmarksPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, DAppBookmarksPanel, props);

export const mountDAppApprovePanel = (containerEl, props = {}) => mountOrDispatch(containerEl, DAppApprovePanel, props);

export const mountToastBanner = (containerEl, props = {}) => mountOrDispatch(containerEl, ToastBanner, props);

export const mountTxFlowModal = (containerEl, props = {}) => mountOrDispatch(containerEl, TxFlowModal, props);

export const mountOnboardSeedGrid = (containerEl, props = {}) => mountOrDispatch(containerEl, OnboardSeedGridPanel, props);

export const mountTokenDetailIcon = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenDetailIconPanel, props);

export const mountTokenDetailChains = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenDetailChainsPanel, props);

export const mountTokenDetailEarnList = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenDetailEarnPanel, props);

export const mountTokenPickerPills = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenPickerPillsPanel, props);

export {
  App,
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps,
  usePanelProps,
  splitWalletState,
  splitWalletRecord,
  mergeWalletState,
  planLegacyWalletMigration,
  findSecretLeaks,
  scrubSecretLeaks,
  assertNoSecretFieldLeaks,
  normalizeReceiveNetwork,
  isQtcDepositExpired,
  resolveReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress,
  createContactRecord,
  isDuplicateContact,
  removeContactById,
  isContactCompatibleWithNetwork,
  SEND_LIVE_GAS_TTL_MS,
  isNativeSendAsset,
  resolveSendDecimals,
  resolveWalletNativeBalanceForToken,
  isSendMaxSweepActive,
  resolveSendGasPlan,
  dispatchSendOnChain,
  sendNearNativeTransfer,
  executeEvmTransferOnChain,
  executeEvmContractCallOnChain,
  executeEvmStepsOnChain,
  createEvmSignerCapability,
  createEvmCallAdapter,
  mapEvmSendError,
  createLegacyEvmSender,
  executePearlTransferOnChain,
  executeBitcoinTransferOnChain,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey,
  buildPearlTaprootTx,
  bitcoinScriptPubKey,
  bitcoinTaprootScriptPubKey,
  buildBitcoinTaprootTx,
  executeSolanaNativeTransferOnChain,
  executeSolanaSplTransferOnChain,
  computeSwapPriceImpact,
  getTargetChainGasReserveInfo,
  computeNetSwapOutput,
  validateSwapNearGasRequirement,
  resolveEffectiveSwapGasPlan,
  getSwapOrderStatusLabel,
  hasPendingSwapFollowUp,
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  resolveEarnPoolAvailableBalance,
  sanitizePinnedIntervals,
  formatPerpPx,
  formatCompactUsd,
  computePerpTpSlSideEstimate,
  resolveLimitPriceOrientation,
  toLimitDisplayPrice,
  floorToDecimals,
  formatMaxDecimalString,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan
};

export function mountAppRoot(rootEl) {
  if (!rootEl) return false;
  render(h(App, null), rootEl);
  return true;
}

// Preact 面板 ↔ 交易详情弹窗的唯一接线：surface 持有 token-detail 单例，这里把它的入口注册到
// UI 层接线点（src/app/store/tx-detail-actions.mjs），面板因此不再读旧 UI 全局，也不反向 import surface。
registerTxDetailOpener(surfaceOpenTxDetailSheet);

// 运行时标记：Perps 下单票面/盘口已由 Preact 独占，旧分片不得再直写同一批 DOM。
// 注意：bundle 顶层 IIFE 会把 NearCAFramework 覆盖成命名导出集合，
// 所以标记必须挂在 globalThis 的独立键上，不能挂在框架对象里。
globalThis.__NEARCA_PREACT_PERP_TICKET__ = true;

const NearCAFramework = {
  nearStorageTools,
  ...swapPlanDomain,
  h,
  render: frameworkRender,
  App,
  mountAppRoot,
  perpFavorites: perpFavoritesApi,
  useWalletState,
  notifyFrameworkState,
  useLang,
  useActiveWallet,
  registerPanelSlot,
  isPanelSlotRegistered,
  setPanelProps,
  clearPanelProps,
  usePanelProps,
  splitWalletState,
  splitWalletRecord,
  mergeWalletState,
  planLegacyWalletMigration,
  findSecretLeaks,
  scrubSecretLeaks,
  assertNoSecretFieldLeaks,
  normalizeReceiveNetwork,
  isQtcDepositExpired,
  resolveReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress,
  createContactRecord,
  isDuplicateContact,
  removeContactById,
  isContactCompatibleWithNetwork,
  SEND_LIVE_GAS_TTL_MS,
  isNativeSendAsset,
  resolveSendDecimals,
  resolveWalletNativeBalanceForToken,
  isSendMaxSweepActive,
  resolveSendGasPlan,
  dispatchSendOnChain,
  sendNearNativeTransfer,
  executeEvmTransferOnChain,
  executeEvmContractCallOnChain,
  executeEvmStepsOnChain,
  createEvmSignerCapability,
  createEvmCallAdapter,
  mapEvmSendError,
  createLegacyEvmSender,
  executePearlTransferOnChain,
  executeBitcoinTransferOnChain,
  pearlScriptPubKey,
  pearlTaprootScriptPubKey,
  buildPearlTaprootTx,
  bitcoinScriptPubKey,
  bitcoinTaprootScriptPubKey,
  buildBitcoinTaprootTx,
  executeSolanaNativeTransferOnChain,
  executeSolanaSplTransferOnChain,
  computeSwapPriceImpact,
  getTargetChainGasReserveInfo,
  computeNetSwapOutput,
  validateSwapNearGasRequirement,
  resolveEffectiveSwapGasPlan,
  getSwapOrderStatusLabel,
  hasPendingSwapFollowUp,
  getFilteredStakingPools,
  getPoolCategoryMeta,
  getEffectivePoolRate,
  formatLockTierLabel,
  formatPoolApyText,
  resolveEarnPoolAvailableBalance,
  sanitizePinnedIntervals,
  formatPerpPx,
  formatCompactUsd,
  computePerpTpSlSideEstimate,
  resolveLimitPriceOrientation,
  toLimitDisplayPrice,
  floorToDecimals,
  formatMaxDecimalString,
  computeExactMaxSpendable,
  resolveNativeFeeDeductPlan,
  mountSwapHistory,
  mountAssetList,
  mountTokenPicker,
  mountPerpOverview,
  mountPerpOrderbookSide,
  mountPerpOrderbookSizeLabel,
  mountPerpOrderbookMid,
  mountPerpOrderbookPower,
  mountPerpFundingCountdown,
  mountPerpBottomList,
  mountPerpOverviewPositionsPanel,
  mountLimitOrdersPanel,
  mountEarnPoolsPanel,
  mountTokenHistoryPanel,
  mountContactsPanel,
  mountNearKeysPanel,
  mountSolRentPanel,
  mountNearStoragePanel,
  mountWalletListPanel,
  mountBackupSecretsPanel,
  mountWalletAddressesPanel,
  mountSendFeeSummaryPanel,
  mountReceiveAddressListPanel,
  mountTokenBreakdownPanel,
  mountTxDetailPanel,
  mountTxHistorySheetPanel,
  mountSwapActiveOrderPanel,
  mountSwapRouteInfoPanel,
  mountPerpMarketsSheetPanel,
  mountPerpFundingInfoPanel,
  mountPerpChartHudPanel,
  mountPerpMarketStatsPanel,
  mountPerpCoinNamePanel,
  mountPerpChangeBadgePanel,
  mountEarnStakeSheetPanel,
  mountEarnValidatorsPanel,
  mountMiningTelemetryPanel,
  mountMiningWorkersPanel,
  mountWcSessionsPanel,
  mountWcProposalPanel,
  mountDAppBookmarksPanel,
  mountDAppApprovePanel,
  mountToastBanner,
  mountTxFlowModal,
  mountOnboardSeedGrid,
  mountTokenDetailIcon,
  mountTokenDetailChains,
  mountTokenDetailEarnList,
  mountTokenPickerPills
};

if (typeof globalThis !== 'undefined') {
  globalThis.NearCAFramework = NearCAFramework;
}
if (typeof window !== 'undefined') {
  window.NearCAFramework = NearCAFramework;
}

// 只在**真实浏览器 DOM** 下自动挂载：Node 单测会 require 本 bundle 并注入最小 document 桩，
// 桩里没有 createElementNS/addEventListener，若仍在此处挂载会让 Preact 直接抛错。
const __canAutoMount = typeof document !== 'undefined'
  && typeof document.createElementNS === 'function'
  && typeof document.addEventListener === 'function';
if (__canAutoMount) {
  const __startApp = () => {
    const appRoot = document.getElementById('app-root');
    if (appRoot) mountAppRoot(appRoot);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', __startApp);
  else __startApp();
}

export default NearCAFramework;

// 旧分片 160 通过框架命名空间上的 perpFavorites 委托自选读写，旧分片 state/000 通过 notifyFrameworkState 派发主题；
// 浏览器里该命名空间最终是 bundle 的命名导出集合（不是上面的字面量），
// 所以必须作为命名导出暴露，否则旧分片取不到。
export { perpFavoritesApi as perpFavorites, notifyFrameworkState };
