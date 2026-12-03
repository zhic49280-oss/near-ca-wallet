// 延迟功能包：Hub + 工具箱（DApp 浏览器 / WalletConnect / 挖矿 Pro / NEAR 密钥 / 存储与租金回收）。
import { h, Fragment } from 'preact';
import { HubView } from '../../views/HubView.jsx';
import { MiningProSheet } from '../../sheets/MiningProSheet.jsx';
import { ChainUtilitySheets } from '../../sheets/ChainUtilitySheets.jsx';
import { DAppAndWcSheets } from '../../sheets/DAppAndWcSheets.jsx';
import { MiningTelemetryPanel, MiningWorkersPanel } from '../../components/MiningProPanel.jsx';
import { WcSessionsPanel, WcProposalPanel } from '../../components/WalletConnectPanel.jsx';
import { DAppBookmarksPanel, DAppApprovePanel } from '../../components/DAppBrowserPanels.jsx';
import { NearKeysPanel, SolRentPanel, NearStoragePanel } from '../../components/HubToolsPanels.jsx';
import * as hub from '../../store/hub-wiring.mjs';
import * as dappSession from '../../store/dapp-session.mjs';
import * as wc from '../../store/wc-host.mjs';
import * as wallet from '../../store/wallet-host.mjs';
import * as send from '../../store/send-host.mjs';
import * as security from '../../store/security-host.mjs';
import * as onboardingHost from '../../store/onboarding-host.mjs';
import * as navigationHost from '../../store/navigation-host.mjs';
import * as lifecycle from '../../store/lifecycle.mjs';
import * as txFlow from '../../store/tx-flow-host.mjs';
import * as wcInfra from '../../../infra/walletconnect/index.mjs';
import * as infraFullNamespace from '../../../infra/index.mjs';
import * as wcEvmSigner from '../../../chains/evm/wc-signer.ts';
import * as wcSolanaSigner from '../../../chains/solana/wc-signer.ts';
import * as wcNearSigner from '../../../chains/near/wc-signer.mjs';
import * as wcEvmPorts from '../../../chains/evm/wc-ports.ts';
import * as wcSolanaPorts from '../../../chains/solana/wc-ports.ts';
import * as wcEvmSigner from '../../../chains/evm/wc-signer.ts';
import * as wcSolanaSigner from '../../../chains/solana/wc-signer.ts';
import * as wcEvmPorts from '../../../chains/evm/wc-ports.ts';
import * as wcSolanaPorts from '../../../chains/solana/wc-ports.ts';
import * as wcNearPorts from '../../../chains/near/wc-ports.mjs';
import * as nearKeysOps from '../../../chains/near/keys-ops.mjs';
import * as solanaRentChains from '../../../chains/solana/rent.ts';
import * as nearStorageTools from '../../../domain/tools/index.mjs';
import { createMiningProApi } from '../../../domain/mining/index.mjs';
import { createLazyMiningStorage } from '../../store/core-host.mjs';
import { createQrHardware } from '../../../infra/qr/scanner.mjs';
import { buildInjectedProviderScript } from '../../../infra/dapp/injected-provider.mjs';
import { createNearStorageReclaimController } from '../../../chains/near/storage.mjs';
import { legacyHostPort, registerLegacyHostPorts } from '../../store/host-ports.mjs';
import { createNearStorageContractsHost } from '../../../chains/near/storage-contracts-host.mjs';
import { attachContractsSubHosts, patchContractsDomainPorts } from '../contracts-ports-boot.mjs';
import {
  lazyFeatureMethod,
  registerLazyPanel,
  registerLazySheetGroup,
  registerLazyView
} from '../../store/feature-loader.mjs';

function HubAndToolsSheets() {
  return h(
    Fragment,
    null,
    h(MiningProSheet, null),
    h(ChainUtilitySheets, null),
    h(DAppAndWcSheets, null)
  );
}

let _registered = false;

export function registerFeature() {
  const api = {
    ...hub,
    ...dappSession,
    ...wc,
    wcInfra,
    wcChains: { evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner },
    wcChainPorts: { evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts }
  };
  if (_registered) return api;
  _registered = true;

  hub.bindHubWiringPorts({
    openSheet: navigationHost.openSheet,
    closeAllSheets: navigationHost.closeAllSheets,
    renderAll: lifecycle.renderAll,
    openBackupKeysSheet: onboardingHost.openBackupKeysSheet,
    detectDeviceBiometricProfileAsync: security.detectDeviceBiometricProfileAsync,
    getNativeSecurityPlugin: security.getNativeSecurityPlugin,
    requestBiometricAuth: security.requestBiometricAuth,
    verifySecurityAuthAsync: security.verifySecurityAuthAsync,
    getCachedBioProfile: () => security._cachedBioProfile,
    getEvmChainKeys: () => send.EVM_CHAIN_KEYS,
    handleSendRecipientInput: send.handleSendRecipientInput,
    closeTxFlowModal: txFlow.closeTxFlowModal,
    createTxStepperController: txFlow.createTxStepperController,
    doesSwapRouteRequireSelfRecipient: lazyFeatureMethod('swap', 'doesSwapRouteRequireSelfRecipient'),
    getSwapTokenCatalog: () => {
      const fn = legacyHostPort('getSwapTokenCatalog');
      return typeof fn === 'function' ? fn() : [];
    },
    openTxPreviewModalAsync: txFlow.openTxPreviewModalAsync,
    resolveSwapToken: (...args) => {
      const fn = legacyHostPort('resolveSwapToken');
      return typeof fn === 'function' ? fn(...args) : null;
    },
    resolveWalletEvmAddress: txFlow.resolveWalletEvmAddress,
    getSymbolPrice: wallet.getSymbolPrice,
    refreshAllBalancesAsync: wallet.refreshAllBalancesAsync,
    renderCompactTxPreviewHtml: wallet.renderCompactTxPreviewHtml,
    requireBalanceSyncDomain: wallet.requireBalanceSyncDomain,
    createNearStorageReclaimController
  });

  dappSession.installDappHostPorts({
    verifySecurityAuthAsync: security.verifySecurityAuthAsync,
    buildWcPorts: wc.buildWcPorts,
    handleIncomingWcDeepLink: wc.handleIncomingWcDeepLink,
    buildInjectedScript: buildInjectedProviderScript
  });

  registerLazyView('hub-tools', HubView);
  registerLazySheetGroup('hub-tools-sheets', HubAndToolsSheets);

  registerLazyPanel('miningTelemetry', MiningTelemetryPanel);
  registerLazyPanel('miningWorkers', MiningWorkersPanel);
  registerLazyPanel('wcSessions', WcSessionsPanel);
  registerLazyPanel('wcProposal', WcProposalPanel);
  registerLazyPanel('dappBookmarks', DAppBookmarksPanel);
  registerLazyPanel('dappApprove', DAppApprovePanel);
  registerLazyPanel('nearKeys', NearKeysPanel);
  registerLazyPanel('solRent', SolRentPanel);
  registerLazyPanel('nearStorage', NearStoragePanel);

  patchContractsDomainPorts({ nearStorageTools });
  attachContractsSubHosts({ storage: createNearStorageContractsHost });

  const miningApi = createMiningProApi({ storage: createLazyMiningStorage() });

  registerLegacyHostPorts({
    'platform.infra': infraFullNamespace,
    'platform.mining': miningApi,
    'platform.wcInfra': wcInfra,
    'platform.wcChains': { evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner },
    'platform.wcChainPorts': { evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts },
    'platform.nearKeysOps': nearKeysOps,
    'platform.solanaRent': solanaRentChains,
    'platform.createQrHardware': createQrHardware,
    openNearAccountSheet: hub.openNearAccountSheet,
    _dappSession: dappSession._dappSession,
    getActiveWalletWcSessions: wc.getActiveWalletWcSessions
  });

  lifecycle.patchLifecyclePorts({
    renderDAppApproveSheet: dappSession.renderDAppApproveSheet,
    renderDAppCatalog: dappSession.renderDAppCatalog,
    renderContactsList: hub.renderContactsList,
    renderHubView: hub.renderHubView,
    renderMiningNetworkBar: hub.renderMiningNetworkBar,
    renderMiningPoolSelector: hub.renderMiningPoolSelector,
    renderMiningTelemetry: hub.renderMiningTelemetry,
    renderMiningWatchlist: hub.renderMiningWatchlist,
    renderNearAccountSummary: hub.renderNearAccountSummary,
    renderNearStorageList: hub.renderNearStorageList,
    renderSolRentList: hub.renderSolRentList,
    ensureWcReady: wc.ensureWcReady,
    extractWcPairingUri: wc.extractWcPairingUri,
    handleIncomingWcDeepLink: wc.handleIncomingWcDeepLink,
    reconnectWcRelayerIfNeeded: wc.reconnectWcRelayerIfNeeded,
    renderWcCards: wc.renderWcCards,
    renderWcSessions: wc.renderWcSessions
  });

  navigationHost.patchNavigationHostPorts({
    rejectDAppApproval: dappSession.rejectDAppApproval,
    stopQrScannerStream: wc.stopQrScannerStream,
    renderHubView: hub.renderHubView,
    getDappSession: () => dappSession._dappSession
  });

  onboardingHost.patchOnboardingHostPorts({
    clearDAppWalletConnections: dappSession.clearDAppWalletConnections,
    syncDAppSessionForWallet: dappSession.syncDAppSessionForWallet,
    renderWcCards: wc.renderWcCards,
    renderWcSessions: wc.renderWcSessions,
    cleanupWalletConnectForDeletedWalletAsync: wc.cleanupWalletConnectForDeletedWalletAsync
  });

  return api;
}

export default { registerFeature };
