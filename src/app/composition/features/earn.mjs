// 延迟功能包：Earn 质押/理财（视图 + 弹窗 + 面板 + Store + Domain）。
import { EarnView } from '../../views/EarnView.jsx';
import { EarnStakeSheet } from '../../sheets/EarnStakeSheet.jsx';
import { EarnPoolsPanel } from '../../components/EarnPoolsPanel.jsx';
import { EarnStakeSheetPanel, EarnValidatorsPanel } from '../../components/EarnStakeSheetPanel.jsx';
import * as earn from '../../store/earn-wiring.mjs';
import * as earnExecute from '../../../domain/earn/index.ts';
import * as earnMetrics from '../../../domain/earn/metrics.ts';
import * as earnRedeem from '../../../domain/earn/redeem.ts';
import * as earnExit from '../../../domain/earn/exit.ts';
import * as earnPositions from '../../../domain/earn/positions.ts';
import * as earnErrors from '../../../domain/earn/errors.ts';
import * as wallet from '../../store/wallet-host.mjs';
import * as security from '../../store/security-host.mjs';
import * as navigationHost from '../../store/navigation-host.mjs';
import * as txFlow from '../../store/tx-flow-host.mjs';
import { registerLegacyHostPorts } from '../../store/host-ports.mjs';
import { patchLifecyclePorts } from '../../store/lifecycle.mjs';
import { attachContractsSubHosts, patchContractsDomainPorts } from '../contracts-ports-boot.mjs';
import { createNearStakingContractsHost } from '../../../chains/near/staking-contracts-host.ts';
import { createNearStorageContractsHost } from '../../../chains/near/storage-contracts-host.ts';
import * as stakingPoolsModule from '../../../infra/staking-pools.ts';
import {
  registerLazyPanel,
  registerLazySheetGroup,
  registerLazyView
} from '../../store/feature-loader.mjs';

let _registered = false;

export function registerEarnFeature() {
  const api = { ...earn };
  if (_registered) return api;
  _registered = true;

  earn.bindEarnWiringPorts({
    openSheet: navigationHost.openSheet,
    verifySecurityAuthAsync: security.verifySecurityAuthAsync,
    closeTxFlowModal: txFlow.closeTxFlowModal,
    createTxStepperController: txFlow.createTxStepperController,
    getTxFlowChainName: txFlow.getTxFlowChainName,
    openTxPreviewModalAsync: txFlow.openTxPreviewModalAsync,
    formatPoolTvlDisplay: wallet.formatPoolTvlDisplay,
    getPoolIconUrl: wallet.getPoolIconUrl,
    recordWalletActivity: wallet.recordWalletActivity,
    refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
    renderTokenDetailSheet: wallet.renderTokenDetailSheet
  });

  registerLazyView('earn', EarnView);
  registerLazySheetGroup('earn-sheets', EarnStakeSheet);
  registerLazyPanel('earnPools', EarnPoolsPanel);
  registerLazyPanel('earnStakeSheet', EarnStakeSheetPanel);
  registerLazyPanel('earnValidators', EarnValidatorsPanel);

  patchContractsDomainPorts({
    earn: earnExecute,
    earnMetrics,
    earnRedeem,
    earnExit,
    earnPositions,
    earnErrors
  });
  attachContractsSubHosts({
    staking: createNearStakingContractsHost,
    storage: createNearStorageContractsHost
  }, { stakingPoolsModule });

  registerLegacyHostPorts({
    formatPoolApyText: earn.formatPoolApyText,
    getPoolCategoryMeta: earn.getPoolCategoryMeta,
    refreshStakingMetrics: earn.refreshStakingMetrics,
    renderEarnView: earn.renderEarnView,
    selectStakingPool: earn.selectStakingPool
  });

  patchLifecyclePorts({
    renderEarnView: earn.renderEarnView
  });

  navigationHost.patchNavigationHostPorts({
    renderEarnView: earn.renderEarnView
  });

  return api;
}

export default { registerFeature: registerEarnFeature };

/** 兼容别名：feature-loader 约定入口名。 */
export { registerEarnFeature as registerFeature };
