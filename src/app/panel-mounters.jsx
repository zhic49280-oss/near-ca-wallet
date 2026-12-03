import { h, render } from 'preact';
import { isPanelSlotRegistered, setPanelProps, clearPanelProps } from './store/useWalletStore.js';
import { ensureFeatureLoaded, getLazyPanel } from './store/feature-loader.mjs';
import { AssetListPanel } from './components/AssetListPanel.jsx';
import { TokenPickerPanel } from './components/TokenPickerPanel.jsx';
import { TokenHistoryPanel } from './components/TokenHistoryPanel.jsx';
import { ContactsPanel } from './components/ContactsPanel.jsx';
import { WalletListPanel, BackupSecretsPanel, WalletAddressesPanel } from './components/WalletManagerPanels.jsx';
import { SendFeeSummaryPanel, ReceiveAddressListPanel } from './components/SendReceivePanels.jsx';
import { TokenBreakdownPanel, TxDetailPanel, TxHistorySheetPanel } from './components/TokenDetailPanels.jsx';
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

function lazyMount(featureName, panelKey, containerEl, props = {}) {
  if (!containerEl) return false;
  const Comp = getLazyPanel(panelKey);
  if (Comp) return mountOrDispatch(containerEl, Comp, props);
  if (!__hasRealDom(containerEl)) return false;
  ensureFeatureLoaded(featureName).then(() => {
    const Loaded = getLazyPanel(panelKey);
    if (Loaded) mountOrDispatch(containerEl, Loaded, props);
  }).catch(() => {});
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

export const mountSwapHistory = (containerEl, opts = {}) => lazyMount('swap', 'swapHistory', containerEl, { getStatusLabel: opts.getStatusLabel });
export const mountAssetList = (containerEl, props = {}) => mountOrDispatch(containerEl, AssetListPanel, props);
export const mountTokenPicker = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenPickerPanel, props);
export const mountPerpOverview = (containerEl, props = {}) => lazyMount('perps', 'perpOverview', containerEl, props);
export const mountPerpOrderbookSide = (containerEl, props = {}) => lazyMount('perps', 'perpOrderbookSide', containerEl, props);
export const mountPerpOrderbookSizeLabel = (containerEl, props = {}) => lazyMount('perps', 'perpOrderbookSizeLabel', containerEl, props);
export const mountPerpOrderbookMid = (containerEl, props = {}) => lazyMount('perps', 'perpOrderbookMid', containerEl, props);
export const mountPerpOrderbookPower = (containerEl, props = {}) => lazyMount('perps', 'perpOrderbookPower', containerEl, props);
export const mountPerpFundingCountdown = (containerEl, props = {}) => lazyMount('perps', 'perpFundingCountdown', containerEl, props);
export const mountPerpBottomList = (containerEl, props = {}) => lazyMount('perps', 'perpBottomList', containerEl, props);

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
  return lazyMount('perps', 'perpOverviewPositions', containerEl, props);
}

export const mountLimitOrdersPanel = (containerEl, props = {}) => lazyMount('limit', 'limitOrders', containerEl, props);
export const mountEarnPoolsPanel = (containerEl, props = {}) => lazyMount('earn', 'earnPools', containerEl, props);
export const mountTokenHistoryPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenHistoryPanel, props);
export const mountContactsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, ContactsPanel, props);
export const mountNearKeysPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'nearKeys', containerEl, props);
export const mountSolRentPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'solRent', containerEl, props);
export const mountNearStoragePanel = (containerEl, props = {}) => lazyMount('hub-tools', 'nearStorage', containerEl, props);
export const mountWalletListPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, WalletListPanel, props);
export const mountBackupSecretsPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, BackupSecretsPanel, props);
export const mountWalletAddressesPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, WalletAddressesPanel, props);
export const mountSendFeeSummaryPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, SendFeeSummaryPanel, props);
export const mountReceiveAddressListPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, ReceiveAddressListPanel, props);
export const mountTokenBreakdownPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenBreakdownPanel, props);
export const mountTxDetailPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TxDetailPanel, props);
export const mountTxHistorySheetPanel = (containerEl, props = {}) => mountOrDispatch(containerEl, TxHistorySheetPanel, props);
export const mountSwapActiveOrderPanel = (containerEl, props = {}) => lazyMount('swap', 'swapActiveOrder', containerEl, props);
export const mountSwapRouteInfoPanel = (containerEl, props = {}) => lazyMount('swap', 'swapRouteInfo', containerEl, props);
export const mountPerpMarketsSheetPanel = (containerEl, props = {}) => lazyMount('perps', 'perpMarketsSheet', containerEl, props);
export const mountPerpFundingInfoPanel = (containerEl, props = {}) => lazyMount('perps', 'perpFundingInfo', containerEl, props);
export const mountPerpChartHudPanel = (containerEl, props = {}) => lazyMount('perps', 'perpChartHud', containerEl, props);
export const mountPerpMarketStatsPanel = (containerEl, props = {}) => lazyMount('perps', 'perpMarketStats', containerEl, props);
export const mountPerpCoinNamePanel = (containerEl, props = {}) => lazyMount('perps', 'perpCoinName', containerEl, props);
export const mountPerpChangeBadgePanel = (containerEl, props = {}) => lazyMount('perps', 'perpChangeBadge', containerEl, props);
export const mountEarnStakeSheetPanel = (containerEl, props = {}) => lazyMount('earn', 'earnStakeSheet', containerEl, props);
export const mountEarnValidatorsPanel = (containerEl, props = {}) => lazyMount('earn', 'earnValidators', containerEl, props);
export const mountMiningTelemetryPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'miningTelemetry', containerEl, props);
export const mountMiningWorkersPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'miningWorkers', containerEl, props);
export const mountWcSessionsPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'wcSessions', containerEl, props);
export const mountWcProposalPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'wcProposal', containerEl, props);
export const mountDAppBookmarksPanel = (containerEl, props = {}) => lazyMount('hub-tools', 'dappBookmarks', containerEl, props);
export const mountDAppApprovePanel = (containerEl, props = {}) => lazyMount('hub-tools', 'dappApprove', containerEl, props);
export const mountToastBanner = (containerEl, props = {}) => mountOrDispatch(containerEl, ToastBanner, props);
export const mountTxFlowModal = (containerEl, props = {}) => mountOrDispatch(containerEl, TxFlowModal, props);
export const mountOnboardSeedGrid = (containerEl, props = {}) => mountOrDispatch(containerEl, OnboardSeedGridPanel, props);
export const mountTokenDetailIcon = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenDetailIconPanel, props);
export const mountTokenDetailChains = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenDetailChainsPanel, props);
export const mountTokenDetailEarnList = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenDetailEarnPanel, props);
export const mountTokenPickerPills = (containerEl, props = {}) => mountOrDispatch(containerEl, TokenPickerPillsPanel, props);
