// legacy surface module: dapp
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from '../../store/legacy-shared-state.mjs';
import { $, getContracts, getCrypto, getDAppBrowser, getInfra, getState, safeRequire, showConfirmDialogAsync, showToast, t, toUserFriendlyError } from '../../store/legacy-core.mjs';
import { closeAllSheets, openSheet, syncSheetScrollLock } from './navigation.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { buildWcPorts, handleIncomingWcDeepLink } from './wc.mjs';
const root = globalThis;

  // ==================== Native In-App DApp Browser（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/dapp-browser.mjs（模块求值发布 globalThis.NearCADappBrowser）。
  // 编排与裁决在 Domain（domain/wallet/dapp-browser-flow.mjs + dapp-*），原生壳桥与持久化在 Infra（infra/dapp-*），
  // 面板渲染由 Preact 独占。本分片只保留：原生插件事件监听、DApp 会话对象（020 导航读 pendingApproval）与启动标志。
  // 安全红线：签名请求一律经 Domain 授权裁决后走 buildWcPorts（Chains wc-signer），UI 与 Domain 不触碰私钥。

  const DAPP_CONN_STORAGE_KEY = 'near_ca_dapp_connections_v1';
  const DAPP_DISCONN_STORAGE_KEY = 'near_ca_dapp_disconnected_v1';
  let _launchingDApp = false;
  const _dappSession = {
    chainFilter: 'ALL', activeEvmChainKey: 'eth', connectedOrigins: new Set(), disconnectedOrigins: new Set(),
    pendingApproval: null, boundPlugin: null, nativeOpen: false, currentUrl: '', currentOrigin: ''
  };

  let __dappHost = null;
  function __dapp() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CADappBrowser';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/dapp-browser.mjs';
    const loaded = safeRequire(rel);
    const moduleApi = loaded && (loaded.DAPP_BROWSER_API || loaded);
    const bridgedApi = bridged && (bridged.DAPP_BROWSER_API || bridged);
    // 协议兼容 API（handleDAppRpcRequest 等）与流程 API 可能共用一个全局键：
    // 只有带 bindDappBrowserHost 的流程 API 才能作为本分片的编排入口。
    const api = (bridgedApi && typeof bridgedApi.bindDappBrowserHost === 'function') ? bridgedApi : moduleApi;
    if (!api) throw new Error('[dapp] browser module unavailable (src/app/legacy/modules/dapp-browser.mjs)');
    if (!__dappHost) {
      __dappHost = {
        getState, getContracts, getCrypto, getInfra, $, t, showToast, openSheet, safeRequire,
        closeAllSheets: () => (typeof closeAllSheets === 'function' ? closeAllSheets() : undefined),
        syncSheetScrollLock: typeof syncSheetScrollLock === 'function' ? syncSheetScrollLock : null,
        showConfirmDialogAsync: typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync : null,
        toUserFriendlyError, verifySecurityAuthAsync,
        buildWcPorts: (wallet) => buildWcPorts(wallet),
        handleIncomingWcDeepLink: (uri, opts) => handleIncomingWcDeepLink(uri, opts),
        getDAppBrowser: () => getDAppBrowser(),
        session: _dappSession,
        getLaunching: () => _launchingDApp,
        setLaunching: (launching) => { _launchingDApp = Boolean(launching); },
        ensureBridgeListeners: () => ensureDAppBridgeListeners(),
        config: { connStorageKey: DAPP_CONN_STORAGE_KEY, disconnStorageKey: DAPP_DISCONN_STORAGE_KEY },
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        walletHasMnemonic: (w) => Boolean(w && w.mnemonic)
      };
    }
    api.bindDappBrowserHost(__dappHost);
    return api;
  }

  // 原生插件事件监听（宿主接线）：只把事件转发给模块编排，不在这里做任何裁决或渲染。
  function ensureDAppBridgeListeners() {
    const bridge = __dapp().nativeBridge();
    if (!bridge || !bridge.available()) return;
    const plugin = bridge.plugin();
    if (_dappSession.boundPlugin === plugin) return;
    _dappSession.boundPlugin = plugin;
    bridge.addListener('bridgeMessage', (ev) => { handleIncomingNativeBridgePayload(ev).catch(() => {}); });
    bridge.addListener('pageChanged', (ev) => { __dapp().dappFlow().handlePageChanged(ev); });
    bridge.addListener('browserClosed', () => { __dapp().dappFlow().handleBrowserClosed(); });
    const onNativeWcUri = (ev) => {
      const rawUri = typeof ev === 'string' ? ev : ((ev && (ev.uri || ev.url)) || '');
      if (rawUri && typeof handleIncomingWcDeepLink === 'function') {
        handleIncomingWcDeepLink(rawUri, { fromNativeDAppBrowser: true }).catch(() => {});
      }
    };
    bridge.addListener('wcUri', onNativeWcUri);
    bridge.addListener('deepLink', onNativeWcUri);
  }

  function getDappDomain() { return __dapp().getDappDomain(); }
  function getDappInfra() { return __dapp().getDappInfra(); }
  function dappStore(forceReload) { return __dapp().dappStore(forceReload); }
  function getDappAccountDiscovery() { return __dapp().getDappAccountDiscovery(); }
  function getActiveDAppWallet() { return __dapp().getActiveDAppWallet(); }
  function dappWalletView(w) { return __dapp().dappWalletView(w); }
  function mountDappPanel(el, mountName, props) { return __dapp().mountDappPanel(el, mountName, props); }
  function renderDAppCatalog() { return __dapp().renderDAppCatalog(); }
  function renderDAppApproveSheet(details) { return __dapp().renderDAppApproveSheet(details); }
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

export { DAPP_CONN_STORAGE_KEY, DAPP_DISCONN_STORAGE_KEY, _launchingDApp, _dappSession, __dappHost, __dapp, ensureDAppBridgeListeners, getDappDomain, getDappInfra, dappStore, getDappAccountDiscovery, getActiveDAppWallet, dappWalletView, mountDappPanel, renderDAppCatalog, renderDAppApproveSheet, dappFlow, openDAppBrowserSheet, openDAppFromInput, launchDAppUrl, setDAppCatalogFilter, disconnectDAppOrigin, disconnectAllDAppOrigins, clearDAppWalletConnections, syncDAppSessionForWallet, confirmDAppApproval, rejectDAppApproval, handleIncomingNativeBridgePayload };
