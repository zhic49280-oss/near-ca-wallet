import { h, render } from 'preact';
import { isPanelSlotRegistered, setPanelProps, clearPanelProps } from './store/useWalletStore.js';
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
import {
  OnboardSeedGridPanel,
  TokenDetailIconPanel,
  TokenDetailChainsPanel,
  TokenDetailEarnPanel,
  TokenPickerPillsPanel
} from './components/RemainingIslandsPanels.jsx';

const __hasRealDom = (el) => {
  const doc = el && el.ownerDocument;
  return Boolean(doc && typeof doc.createElementNS === 'function' && typeof doc.createElement === 'function');
};

function mountOrDispatch(containerEl, Component, props) {
  if (!containerEl) return false;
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

export function frameworkRender(vnode, containerEl) {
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
