// UI 层 · DApp 浏览器会话与宿主装配（原 src/app/legacy/surface/dapp.mjs 的最终落点）。
//
// DApp 浏览器已下沉：
// - UI 装配：src/app/store/dapp-browser.mjs（createDappBrowserFeature，Preact 独占面板、无 HTML 拼接）
// - 会话/连接/授权裁决/只读上下文：src/domain/dapp/
// - 协议/签名/广播：Chains（chains/*/dapp-request.mjs + shared/dapp-router.mjs）
// - 注入脚本/origin 持久化/原生壳桥：Infra（src/infra/dapp*）
// 本模块只保留：原生插件事件入口装配所需端口、DApp 会话对象（导航读 pendingApproval）与启动标志。
// 跨 surface / Infra 能力（安全验证、WalletConnect 端口、注入脚本）由组合根注入端口，
// 避免 store ↔ surface / UI → Infra 的静态依赖。
// 安全红线：签名请求一律经 Domain 授权裁决后走 buildWcPorts（Chains wc-signer），UI 与 Domain 不触碰私钥。

import { shared } from './legacy-shared-state.mjs';
import { $, getContracts, getCrypto, getInfra, getState, safeRequire, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from './legacy-core.mjs';
import { closeAllSheets, openSheet, syncSheetScrollLock } from './navigation-host.mjs';
import { DAPP_PROTOCOL } from '../../domain/dapp/index.mjs';
import { createDappBrowserFeature } from './dapp-browser.mjs';

const root = globalThis;

let _ports = Object.create(null);
export function installDappHostPorts(next) {
  _ports = next && typeof next === 'object' ? next : Object.create(null);
  return _ports;
}
const portFn = (name) => {
  const fn = _ports[name];
  return typeof fn === 'function' ? fn : null;
};
const verifySecurityAuthAsync = function dappVerifySecurityAuth(...args) {
  const fn = portFn('verifySecurityAuthAsync');
  return fn ? fn(...args) : undefined;
};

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
  buildWcPorts: (wallet) => {
    const fn = portFn('buildWcPorts');
    return fn ? fn(wallet) : null;
  },
  handleIncomingWcDeepLink: (uri, opts) => {
    const fn = portFn('handleIncomingWcDeepLink');
    return fn ? fn(uri, opts) : undefined;
  },
  buildInjectedScript: (...args) => {
    const fn = portFn('buildInjectedScript');
    if (!fn) throw new Error('[dapp] injected provider script unavailable (composition root not installed)');
    return fn(...args);
  },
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
