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

function mountOrDispatch(containerEl, Component, props) {
  if (!containerEl) return false;
  const id = containerEl.id;
  if (id && isPanelSlotRegistered(id)) {
    setPanelProps(id, props || {});
    return true;
  }
  render(h(Component, props || {}), containerEl);
  return true;
}

function frameworkRender(vnode, containerEl) {
  if (vnode === null && containerEl && containerEl.id && isPanelSlotRegistered(containerEl.id)) {
    clearPanelProps(containerEl.id);
    return;
  }
  return render(vnode, containerEl);
}

export function mountSwapHistory(containerEl, opts = {}) {
  return mountOrDispatch(containerEl, SwapHistoryPanel, { getStatusLabel: opts.getStatusLabel });
}

export function mountAssetList(containerEl, props = {}) {
  return mountOrDispatch(containerEl, AssetListPanel, props);
}

export function mountTokenPicker(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenPickerPanel, props);
}

export function mountPerpOverview(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpOverviewPanel, props);
}

export function mountPerpOrderbookSide(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpOrderbookSidePanel, props);
}

export function mountPerpOrderbookSizeLabel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpOrderbookSizeLabelPanel, props);
}

export function mountPerpOrderbookMid(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpOrderbookMidPanel, props);
}

export function mountPerpOrderbookPower(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpOrderbookPowerPanel, props);
}

export function mountPerpFundingCountdown(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpFundingCountdownPanel, props);
}

export function mountPerpBottomList(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpBottomListPanel, props);
}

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

export function mountLimitOrdersPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, LimitOrdersPanel, props);
}

export function mountEarnPoolsPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, EarnPoolsPanel, props);
}

export function mountTokenHistoryPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenHistoryPanel, props);
}

export function mountContactsPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, ContactsPanel, props);
}

export function mountNearKeysPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, NearKeysPanel, props);
}

export function mountSolRentPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, SolRentPanel, props);
}

export function mountNearStoragePanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, NearStoragePanel, props);
}

export function mountWalletListPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, WalletListPanel, props);
}

export function mountBackupSecretsPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, BackupSecretsPanel, props);
}

export function mountWalletAddressesPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, WalletAddressesPanel, props);
}

export function mountSendFeeSummaryPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, SendFeeSummaryPanel, props);
}

export function mountReceiveAddressListPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, ReceiveAddressListPanel, props);
}

export function mountTokenBreakdownPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenBreakdownPanel, props);
}

export function mountTxDetailPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TxDetailPanel, props);
}

export function mountTxHistorySheetPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TxHistorySheetPanel, props);
}

export function mountSwapActiveOrderPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, SwapActiveOrderPanel, props);
}

export function mountSwapRouteInfoPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, SwapRouteInfoPanel, props);
}

export function mountPerpMarketsSheetPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpMarketsSheetPanel, props);
}

export function mountPerpFundingInfoPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpFundingInfoPanel, props);
}

export function mountPerpChartHudPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpChartHudPanel, props);
}

export function mountPerpMarketStatsPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpMarketStatsPanel, props);
}

export function mountPerpCoinNamePanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpCoinNamePanel, props);
}

export function mountPerpChangeBadgePanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, PerpChangeBadgePanel, props);
}

export function mountEarnStakeSheetPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, EarnStakeSheetPanel, props);
}

export function mountEarnValidatorsPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, EarnValidatorsPanel, props);
}

export function mountMiningTelemetryPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, MiningTelemetryPanel, props);
}

export function mountMiningWorkersPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, MiningWorkersPanel, props);
}

export function mountWcSessionsPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, WcSessionsPanel, props);
}

export function mountWcProposalPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, WcProposalPanel, props);
}

export function mountDAppBookmarksPanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, DAppBookmarksPanel, props);
}

export function mountDAppApprovePanel(containerEl, props = {}) {
  return mountOrDispatch(containerEl, DAppApprovePanel, props);
}

export function mountToastBanner(containerEl, props = {}) {
  return mountOrDispatch(containerEl, ToastBanner, props);
}

export function mountTxFlowModal(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TxFlowModal, props);
}

export function mountOnboardSeedGrid(containerEl, props = {}) {
  return mountOrDispatch(containerEl, OnboardSeedGridPanel, props);
}

export function mountTokenDetailIcon(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenDetailIconPanel, props);
}

export function mountTokenDetailChains(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenDetailChainsPanel, props);
}

export function mountTokenDetailEarnList(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenDetailEarnPanel, props);
}

export function mountTokenPickerPills(containerEl, props = {}) {
  return mountOrDispatch(containerEl, TokenPickerPillsPanel, props);
}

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

if (typeof document !== 'undefined') {
  const appRoot = document.getElementById('app-root');
  if (appRoot) {
    mountAppRoot(appRoot);
  }
}

export default NearCAFramework;

// 旧分片 160 通过框架命名空间上的 perpFavorites 委托自选读写，旧分片 state/000 通过 notifyFrameworkState 派发主题；
// 浏览器里该命名空间最终是 bundle 的命名导出集合（不是上面的字面量），
// 所以必须作为命名导出暴露，否则旧分片取不到。
export { perpFavoritesApi as perpFavorites, notifyFrameworkState };
