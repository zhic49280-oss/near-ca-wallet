// legacy surface module: dapp
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。
//
// DApp 浏览器已下沉：
// - UI 装配：src/app/store/dapp-browser.mjs（createDappBrowserFeature，Preact 独占面板、无 HTML 拼接）
// - 会话/连接/授权裁决/只读上下文：src/domain/dapp/（业务服务出口）
// - 协议/签名/广播：Chains（chains/*/dapp-request.mjs + shared/dapp-router.mjs）
// - 注入脚本/origin 持久化/原生壳桥：Infra（src/infra/dapp*）
// 本分片只保留：原生插件事件入口装配所需端口、DApp 会话对象（020 导航读 pendingApproval）与启动标志。
// 安全红线：签名请求一律经 Domain 授权裁决后走 buildWcPorts（Chains wc-signer），UI 与 Domain 不触碰私钥。

import { shared } from '../../store/legacy-shared-state.mjs';
import { $, getContracts, getCrypto, getInfra, getState, safeRequire, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from '../../store/legacy-core.mjs';
import { closeAllSheets, openSheet, syncSheetScrollLock } from './navigation.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { buildWcPorts, handleIncomingWcDeepLink } from './wc.mjs';
import { DAPP_PROTOCOL } from '../../../domain/dapp/index.mjs';
import { buildInjectedProviderScript } from '../../../infra/dapp/injected-provider.mjs';
import { createDappBrowserFeature } from '../../store/dapp-browser.mjs';
const root = globalThis;

  // ==================== Native In-App DApp Browser（UI 装配） ====================
  const DAPP_CONN_STORAGE_KEY = 'near_ca_dapp_connections_v1';
  const DAPP_DISCONN_STORAGE_KEY = 'near_ca_dapp_disconnected_v1';
  let _launchingDApp = false;
  const _dappSession = {
    chainFilter: 'ALL', activeEvmChainKey: 'eth', connectedOrigins: new Set(), disconnectedOrigins: new Set(),
    pendingApproval: null, boundPlugin: null, nativeOpen: false, currentUrl: '', currentOrigin: ''
  };

  const __dappFeature = createDappBrowserFeature({
    getState, getContracts, getCrypto, getInfra, $, t, showToast, openSheet, closeAllSheets,
    syncSheetScrollLock: () => (typeof syncSheetScrollLock === 'function' ? syncSheetScrollLock() : undefined),
    showConfirmDialogAsync: typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync : null,
    toUserFriendlyError, verifySecurityAuthAsync,
    session: _dappSession,
    getLaunching: () => _launchingDApp,
    setLaunching: (launching) => { _launchingDApp = Boolean(launching); },
    getConnectionStorageKeys: () => ({ connStorageKey: DAPP_CONN_STORAGE_KEY, disconnStorageKey: DAPP_DISCONN_STORAGE_KEY }),
    buildWcPorts: (wallet) => buildWcPorts(wallet),
    handleIncomingWcDeepLink: (uri, opts) => handleIncomingWcDeepLink(uri, opts),
    buildInjectedScript: buildInjectedProviderScript,
    getProtocol: () => DAPP_PROTOCOL,
    walletHasMnemonic: (w) => Boolean(w && w.mnemonic),
    getLocation: () => (typeof location !== 'undefined' ? location : null)
  });

  function __dapp() { return __dappFeature; }

  // 同名转发：其余表面/分片仍按原函数名调用（函数声明提升，跨模块调用环安全）。
  function ensureDAppBridgeListeners() { return __dapp().ensureDAppBridgeListeners(); }
  function getActiveDAppWallet() { return __dapp().getActiveDAppWallet(); }
  function dappWalletView(w) { return __dapp().dappWalletView(w); }
  function mountDappPanel(el, mountName, props) { return __dapp().mountDappPanel(el, mountName, props); }
  function renderDAppConnectedSection() { return __dapp().renderDAppConnectedSection(); }
  function renderDAppCatalog() { return __dapp().renderDAppCatalog(); }
  function renderDAppApproveSheet(details) { return __dapp().renderDAppApproveSheet(details); }
  function closeDAppApprovalSheet() { return __dapp().closeDAppApprovalSheet(); }
  function confirmBlindSignDialog(details) { return __dapp().confirmBlindSignDialog(details); }
  function dappFlow() { return __dapp().dappFlow(); }
  function openDAppBrowserSheet() { return __dapp().openDAppBrowserSheet(); }
  function openDAppFromInput() { return __dapp().openDAppFromInput(); }
  function launchDAppUrl(rawUrl) { return __dapp().launchDAppUrl(rawUrl); }
  function setDAppCatalogFilter(chainFilter) { return __dapp().setDAppCatalogFilter(chainFilter); }
  function disconnectDAppOrigin(origin) { return __dapp().disconnectDAppOrigin(origin); }
  function disconnectAllDAppOrigins() { return __dapp().disconnectAllDAppOrigins(); }
  function clearDAppWalletConnections(walletId) { return __dapp().clearDAppWalletConnections(walletId); }
  function syncDAppSessionForWallet(nextWallet) { return __dapp().syncDAppSessionForWallet(nextWallet); }
  function confirmDAppApproval() { return __dapp().confirmDAppApproval(); }
  function rejectDAppApproval() { return __dapp().rejectDAppApproval(); }
  function handleIncomingNativeBridgePayload(rawEvent) { return __dapp().handleIncomingNativeBridgePayload(rawEvent); }
  function getLaunchingDApp() { return __dapp().getLaunchingDApp(); }

export { DAPP_CONN_STORAGE_KEY, DAPP_DISCONN_STORAGE_KEY, _launchingDApp, _dappSession, __dapp, ensureDAppBridgeListeners, getActiveDAppWallet, dappWalletView, mountDappPanel, renderDAppConnectedSection, renderDAppCatalog, renderDAppApproveSheet, closeDAppApprovalSheet, confirmBlindSignDialog, dappFlow, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins, clearDAppWalletConnections, syncDAppSessionForWallet, confirmDAppApproval, rejectDAppApproval, handleIncomingNativeBridgePayload, getLaunchingDApp };
