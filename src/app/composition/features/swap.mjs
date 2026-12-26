// 延迟功能包：Swap 闪兑（视图 + 订单/路径面板 + Store + Domain）。
import { SwapLimitView } from '../../views/SwapLimitView.jsx';
import { SwapHistoryPanel } from '../../components/SwapHistoryPanel.jsx';
import { SwapActiveOrderPanel, SwapRouteInfoPanel } from '../../components/SwapQuoteStatusPanel.jsx';
import * as swap from '../../store/swap-ui.mjs';
import * as swapExec from '../../store/swap-exec-ui.mjs';
import { __intentsCore } from '../../store/intents.mjs';
import { attachSwapIntentsHosts } from '../../../domain/swap/intents-hosts-swap.ts';
import * as swapDomain from '../../../domain/swap/index.ts';
import * as limitExecute from '../../../domain/limit/execute.ts';
import { createNearRefDexContractsHost } from '../../../chains/near/refdex-contracts-host.ts';
import { attachContractsSubHosts, patchContractsDomainPorts } from '../contracts-ports-boot.mjs';
import { registerLegacyHostPorts } from '../../store/host-ports.mjs';
import { patchLifecyclePorts } from '../../store/lifecycle.mjs';
import { patchNavigationHostPorts } from '../../store/navigation-host.mjs';
import { patchOnboardingHostPorts } from '../../store/onboarding-host.mjs';
import { registerLazyPanel, registerLazyView } from '../../store/feature-loader.mjs';
import * as infraBridges from '../../../infra/bridges.ts';

let _registered = false;

export function registerSwapFeature() {
  const api = {
    ...swap,
    ...swapExec,
    swapDomain
  };
  if (_registered) return api;
  _registered = true;

  __intentsCore().__attachSwapHosts((hosts, consts) => attachSwapIntentsHosts(hosts, consts, { bridges: infraBridges }));
  patchContractsDomainPorts({ limit: limitExecute });
  attachContractsSubHosts({ refdex: createNearRefDexContractsHost });

  registerLazyView('swap', SwapLimitView);
  registerLazyPanel('swapHistory', SwapHistoryPanel);
  registerLazyPanel('swapActiveOrder', SwapActiveOrderPanel);
  registerLazyPanel('swapRouteInfo', SwapRouteInfoPanel);

  registerLegacyHostPorts({
    getSwapTokenAvailableBalance: swap.getSwapTokenAvailableBalance,
    getSwapTokenCatalog: swap.getSwapTokenCatalog,
    getWalletDefaultRecipientForChain: swap.getWalletDefaultRecipientForChain,
    getWalletTokenRawBaseUnits: swap.getWalletTokenRawBaseUnits,
    isSwapTokenNative: swap.isSwapTokenNative,
    renderSwapGasReserveRow: swap.renderSwapGasReserveRow,
    renderSwapView: swap.renderSwapView,
    resolveSwapToken: swap.resolveSwapToken,
    doesSwapRouteRequireSelfRecipient: swap.doesSwapRouteRequireSelfRecipient,
    updateSwapPrimaryButtonState: swap.updateSwapPrimaryButtonState,
    updateSwapUsdEstimates: swap.updateSwapUsdEstimates,
    hasPendingSwapFollowUp: swapExec.hasPendingSwapFollowUp,
    renderSwapOrderCard: swapExec.renderSwapOrderCard,
    startOrderStatusPolling: swapExec.startOrderStatusPolling,
    stopOrderStatusPolling: swapExec.stopOrderStatusPolling
  });

  patchLifecyclePorts({
    renderSwapView: swap.renderSwapView,
    getSwapHistoryItems: swapExec.getSwapHistoryItems,
    hasPendingSwapFollowUp: swapExec.hasPendingSwapFollowUp,
    refreshActiveSwapOrderStatus: swapExec.refreshActiveSwapOrderStatus,
    renderSwapOrderCard: swapExec.renderSwapOrderCard,
    renderTokenPickerList: swapExec.renderTokenPickerList,
    startOrderStatusPolling: swapExec.startOrderStatusPolling
  });

  patchNavigationHostPorts({
    scheduleSwapQuote: swap.scheduleSwapQuote,
    renderSwapView: swap.renderSwapView
  });

  patchOnboardingHostPorts({
    hasPendingSwapFollowUp: swapExec.hasPendingSwapFollowUp,
    startOrderStatusPolling: swapExec.startOrderStatusPolling,
    stopOrderStatusPolling: swapExec.stopOrderStatusPolling
  });

  return api;
}

export default { registerFeature: registerSwapFeature };

/** 兼容别名：feature-loader 约定入口名。 */
export { registerSwapFeature as registerFeature };
