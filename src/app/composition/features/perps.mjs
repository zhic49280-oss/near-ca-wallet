// 延迟功能包：Perps 永续合约（Hyperliquid 视图 + 面板 + 弹窗 + Domain + Infra）。
import { PerpView } from '../../views/PerpsView.jsx';
import { PerpToolsSheets } from '../../sheets/PerpToolsSheets.jsx';
import { PerpOverviewPanel } from '../../components/PerpOverviewPanel.jsx';
import {
  PerpOrderbookSidePanel,
  PerpBottomListPanel,
  PerpOverviewPositionsPanel
} from '../../components/PerpOrderbookAndPositions.jsx';
import {
  PerpOrderbookSizeLabelPanel,
  PerpOrderbookMidPanel,
  PerpOrderbookPowerPanel,
  PerpFundingCountdownPanel
} from '../../components/PerpOrderbookPanels.jsx';
import {
  PerpMarketsSheetPanel,
  PerpFundingInfoPanel,
  PerpChartHudPanel,
  PerpIntervalsSheetPanel
} from '../../components/PerpDetailPanels.jsx';
import {
  PerpCoinNamePanel,
  PerpChangeBadgePanel,
  PerpMarketStatsPanel
} from '../../components/PerpTradePanel.jsx';
import * as perps from '../../store/perps-ui.mjs';
import hyperliquidApi from '../../store/hyperliquid.mjs';
import { resolvePerpFundingSheetView } from '../../../domain/perps/index.ts';
import { registerLegacyHostPorts } from '../../store/host-ports.mjs';
import { patchLifecyclePorts } from '../../store/lifecycle.mjs';
import { patchNavigationHostPorts } from '../../store/navigation-host.mjs';
import { patchOnboardingHostPorts } from '../../store/onboarding-host.mjs';
import {
  registerLazyPanel,
  registerLazySheetGroup,
  registerLazyView
} from '../../store/feature-loader.mjs';

let _registered = false;

export function registerPerpsFeature() {
  const api = {
    ...perps,
    hyperliquid: hyperliquidApi,
    resolvePerpFundingSheetView
  };
  if (_registered) return api;
  _registered = true;

  registerLazyView('perps', PerpView);
  registerLazySheetGroup('perps-sheets', PerpToolsSheets);

  registerLazyPanel('perpOverview', PerpOverviewPanel);
  registerLazyPanel('perpOverviewPositions', PerpOverviewPositionsPanel);
  registerLazyPanel('perpOrderbookSide', PerpOrderbookSidePanel);
  registerLazyPanel('perpOrderbookSizeLabel', PerpOrderbookSizeLabelPanel);
  registerLazyPanel('perpOrderbookMid', PerpOrderbookMidPanel);
  registerLazyPanel('perpOrderbookPower', PerpOrderbookPowerPanel);
  registerLazyPanel('perpFundingCountdown', PerpFundingCountdownPanel);
  registerLazyPanel('perpBottomList', PerpBottomListPanel);
  registerLazyPanel('perpMarketsSheet', PerpMarketsSheetPanel);
  registerLazyPanel('perpFundingInfo', PerpFundingInfoPanel);
  registerLazyPanel('perpChartHud', PerpChartHudPanel);
  registerLazyPanel('perpCoinName', PerpCoinNamePanel);
  registerLazyPanel('perpChangeBadge', PerpChangeBadgePanel);
  registerLazyPanel('perpMarketStats', PerpMarketStatsPanel);
  registerLazyPanel('perpIntervalsSheet', PerpIntervalsSheetPanel);

  registerLegacyHostPorts({
    'platform.hyperliquid': hyperliquidApi,
    pausePerpOneClickDepositPolling: perps.pausePerpOneClickDepositPolling,
    stopPerpOneClickDepositPolling: perps.stopPerpOneClickDepositPolling,
    pausePerpRealtime: perps.pausePerpRealtime,
    refreshPerpDataAsync: perps.refreshPerpDataAsync,
    stopPerpLiveFeed: perps.stopPerpLiveFeed
  });

  patchLifecyclePorts({
    loadPerpIntervalPrefs: perps.loadPerpIntervalPrefs,
    pausePerpRealtime: perps.pausePerpRealtime,
    refreshPerpDataAsync: perps.refreshPerpDataAsync,
    refreshPerpOrderbookAndCandlesAsync: perps.refreshPerpOrderbookAndCandlesAsync,
    renderPerpFundingSheet: perps.renderPerpFundingSheet,
    renderPerpMarketsSheet: perps.renderPerpMarketsSheet,
    renderPerpView: perps.renderPerpView,
    resumePerpOneClickDepositPolling: perps.resumePerpOneClickDepositPolling,
    startPerpLiveFeed: perps.startPerpLiveFeed
  });

  patchNavigationHostPorts({
    stopPerpChartMotion: perps.stopPerpChartMotion,
    stopPerpLiveFeed: perps.stopPerpLiveFeed,
    renderPerpView: perps.renderPerpView,
    refreshPerpDataAsync: perps.refreshPerpDataAsync
  });

  patchOnboardingHostPorts({
    refreshPerpDataAsync: perps.refreshPerpDataAsync,
    resetPerpOrderForm: perps.resetPerpOrderForm,
    stopPerpLiveFeed: perps.stopPerpLiveFeed,
    stopPerpOneClickDepositPolling: perps.stopPerpOneClickDepositPolling
  });

  const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
  if (nodeSurface) {
    nodeSurface.hyperliquid = hyperliquidApi;
  }
  return api;
}

export default { registerFeature: registerPerpsFeature };

/** 兼容别名：feature-loader 约定入口名。 */
export { registerPerpsFeature as registerFeature };
