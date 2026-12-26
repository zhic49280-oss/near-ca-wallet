// 延迟功能包：Limit 限价单（视图 + 面板 + Store + Chains Limit Adapter + Domain）。
import { LimitTabPanel } from '../../views/LimitTabPanel.jsx';
import { LimitOrdersPanel } from '../../components/LimitOrdersPanel.jsx';
import { LIMIT_ORDERS_API } from '../limit-orders-global.mjs';
import * as limit from '../../store/limit-ui.mjs';
import * as limitExecute from '../../../domain/limit/execute.ts';
import { createNearRefDexContractsHost } from '../../../chains/near/refdex-contracts-host.ts';
import { registerLegacyHostPorts } from '../../store/host-ports.mjs';
import { patchLifecyclePorts } from '../../store/lifecycle.mjs';
import { patchNavigationHostPorts } from '../../store/navigation-host.mjs';
import { attachContractsSubHosts, patchContractsDomainPorts } from '../contracts-ports-boot.mjs';
import { registerLazyPanel, registerLazyView } from '../../store/feature-loader.mjs';

let _registered = false;

export function registerLimitFeature() {
  const api = {
    ...limit,
    limitOrders: LIMIT_ORDERS_API
  };
  if (_registered) return api;
  _registered = true;

  registerLazyView('limit', LimitTabPanel);
  registerLazyPanel('limitOrders', LimitOrdersPanel);

  patchContractsDomainPorts({ limit: limitExecute });
  attachContractsSubHosts({ refdex: createNearRefDexContractsHost });
  registerLegacyHostPorts({ 'platform.limitOrders': LIMIT_ORDERS_API });

  patchLifecyclePorts({
    refreshLimitOrdersAsync: limit.refreshLimitOrdersAsync,
    renderLimitOrderView: limit.renderLimitOrderView
  });

  patchNavigationHostPorts({
    setSwapPanelMode: limit.setSwapPanelMode
  });

  const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
  if (nodeSurface) {
    nodeSurface.limitOrders = LIMIT_ORDERS_API;
  }
  return api;
}

export default { registerFeature: registerLimitFeature };

/** 兼容别名：feature-loader 约定入口名。 */
export { registerLimitFeature as registerFeature };
