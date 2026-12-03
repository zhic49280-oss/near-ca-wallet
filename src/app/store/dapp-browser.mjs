// UI 层 · 内置 DApp 浏览器装配（原 legacy/modules/dapp-browser.mjs 的最终落点）。
//
// 分层归属：
// - 协议/签名/广播：Chains（chains/{evm,solana,near}/dapp-request.mjs + shared/dapp-router.mjs）
// - 会话/连接/授权裁决/只读上下文/结果整形：Domain（src/domain/dapp/ 业务服务出口）
// - 注入脚本、origin 持久化、原生壳桥、账户发现：Infra（src/infra/dapp-*）
// 本模块只做「UI 装配 + 端口注入」：不拼 HTML（面板由 Preact 独占），不持有私钥，
// 不直接 import Chains/Infra（由 legacy 组合根 surface/dapp.mjs 注入端口实现）。
//
// 安全红线：未授权签名在 Domain 裁决阶段本地 4100，永不进入旧只读/签名 handler；
// 授权签名经审批 → 设备验证 → WalletConnect 端口（Chains wc-signer）签名。
// 无限授权横幅 / eth_sign 盲签二次确认 / MPC yParity / WC 深链行为保持零变化。
import {
  createDappBrowserFlow,
  buildReadOnlyDappContext,
  isLoopbackHostname,
  DAPP_PROTOCOL,
  DAPP_CATALOG,
  toDappWalletView
} from '../../domain/dapp/index.mjs';
import { mountPanel } from './mount-panel.mjs';
import { DAppApprovePanel, DAppBookmarksPanel } from '../components/DAppBrowserPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';

const DAPP_PANELS = {
  mountDAppBookmarksPanel: DAppBookmarksPanel,
  mountDAppApprovePanel: DAppApprovePanel
};

/**
 * 创建 DApp 浏览器 UI 装配。
 *
 * @param {object} ports 宿主端口（全部由 legacy 组合根静态注入，模块不读取任何旧宿主全局）
 *   getState / getContracts / getCrypto / getInfra / $ / t / showToast / openSheet / closeAllSheets /
 *   syncSheetScrollLock / showConfirmDialogAsync / toUserFriendlyError / verifySecurityAuthAsync /
 *   session / getLaunching / setLaunching / getConnectionStorageKeys / buildWcPorts /
 *   handleIncomingWcDeepLink / buildInjectedScript / getProtocol / walletHasMnemonic /
 *   getDocument / getLocation / getStorage
 * @returns {object} 与迁移前 DAPP_BROWSER_API 同名同形的业务入口（不含宿主注入/协议解析入口）。
 */
export function createDappBrowserFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};

  let _dappBridge = null;
  let _dappStore = null;
  let _lastDappStorageRef = null;
  let _accountDiscovery = null;
  let _dappFlow = null;

  function dep(name) {
    const fn = p[name];
    return typeof fn === 'function' ? fn : null;
  }

  function getState() { const fn = dep('getState'); return fn ? fn() : null; }
  function getContracts() { const fn = dep('getContracts'); return fn ? fn() : null; }
  function getCrypto() { const fn = dep('getCrypto'); return fn ? fn() : null; }
  function getInfra() { const fn = dep('getInfra'); return fn ? fn() : null; }
  function $(id) { const fn = dep('$'); return fn ? fn(id) : null; }
  function t(zh, en) { const fn = dep('t'); return fn ? fn(zh, en) : zh; }
  function showToast(...args) { const fn = dep('showToast'); if (fn) return fn(...args); return undefined; }
  function openSheet(id) { const fn = dep('openSheet'); if (fn) return fn(id); return undefined; }
  function closeAllSheets() { const fn = dep('closeAllSheets'); if (fn) return fn(); return undefined; }
  function syncSheetScrollLock() { const fn = dep('syncSheetScrollLock'); if (fn) return fn(); return undefined; }
  function showConfirmDialogAsync(msg, opts) { const fn = dep('showConfirmDialogAsync'); return fn ? fn(msg, opts) : Promise.resolve(false); }
  function toUserFriendlyError(err, zh, en) { const fn = dep('toUserFriendlyError'); return fn ? fn(err, zh, en) : t(zh, en); }
  function verifySecurityAuthAsync(wallet, reason) { const fn = dep('verifySecurityAuthAsync'); return fn ? fn(wallet, reason) : Promise.resolve(false); }
  function session() {
    const s = p.session;
    if (s && typeof s === 'object') return s;
    const fn = dep('session');
    return fn ? fn() : {};
  }
  function getDocument() { const fn = dep('getDocument'); return fn ? fn() : (typeof document !== 'undefined' ? document : null); }
  function getLocation() { const fn = dep('getLocation'); return fn ? fn() : (typeof location !== 'undefined' ? location : null); }
  function getStorage() {
    const fn = dep('getStorage');
    if (fn) return fn();
    return typeof localStorage !== 'undefined' ? localStorage : null;
  }
  function getProtocol() { const fn = dep('getProtocol'); return fn ? fn() : DAPP_PROTOCOL; }

  function getDappInfra() {
    const infra = getInfra();
    return infra && typeof infra === 'object' ? infra : null;
  }

  function nativeBridge() {
    if (_dappBridge) return _dappBridge;
    const infra = getDappInfra();
    if (infra && typeof infra.createNativeDappBridge === 'function') {
      _dappBridge = infra.createNativeDappBridge({ host: typeof window !== 'undefined' ? window : globalThis });
    }
    return _dappBridge;
  }

  function dappCodecs() {
    const source = (getInfra() || {}).crypto || getCrypto() || {};
    return {
      base64ToBytes: source.base64ToBytes,
      bytesToBase64: source.bytesToBase64,
      bytesToBase58: source.base58Encode,
      base58ToBytes: source.base58Decode
    };
  }

  function dappStore(forceReload) {
    const infra = getDappInfra();
    const storage = getStorage();
    if (forceReload || !_dappStore || storage !== _lastDappStorageRef) {
      _lastDappStorageRef = storage;
      const keysFn = dep('getConnectionStorageKeys');
      const keys = (keysFn && keysFn()) || {};
      _dappStore = infra && typeof infra.createDappOriginStore === 'function'
        ? infra.createDappOriginStore({ storage, connectedKey: keys.connStorageKey, disconnectedKey: keys.disconnStorageKey })
        : null;
    }
    return _dappStore;
  }

  function getDappAccountDiscovery() {
    if (_accountDiscovery) return _accountDiscovery;
    const infra = getDappInfra();
    if (!infra || typeof infra.createDappAccountDiscovery !== 'function') return null;
    _accountDiscovery = infra.createDappAccountDiscovery({
      fetchImpl: typeof fetch === 'function' ? fetch : null,
      timeoutMs: 3500
    });
    return _accountDiscovery;
  }

  function isDappLocalDevHost() {
    const loc = getLocation();
    const hostname = loc ? String(loc.hostname || '') : '';
    return isLoopbackHostname(hostname);
  }

  function getActiveDAppWallet() {
    try { return getState()?.getActiveWallet?.() || null; } catch (_) { return null; }
  }
  function getActiveDAppWalletId() {
    try {
      const w = getActiveDAppWallet();
      return String((w && w.id) || getState()?.activeWalletId || '');
    } catch (_) { return ''; }
  }

  function dappWalletView(w) {
    const contracts = getContracts();
    return toDappWalletView(w, {
      resolveEvmSender: (wallet) => (contracts?.resolveWalletEvmSender ? contracts.resolveWalletEvmSender(wallet) : ''),
      getNearSignerCredentials: (wallet) => (contracts?.getWalletNearSignerCredentials ? contracts.getWalletNearSignerCredentials(wallet) : null),
      hasMnemonic: (wallet) => {
        const fn = dep('walletHasMnemonic');
        return fn ? fn(wallet) : Boolean(wallet && wallet.mnemonic);
      }
    });
  }

  // ==================== 渲染：Preact 面板独占（本模块不拼 HTML） ====================
  function mountDappPanel(containerEl, mountName, props) {
    if (!containerEl) return false;
    const nextProps = Object.assign({ isEn: getState()?.lang === 'en' }, props);
    const customFw = dep('getFramework')?.() || legacyHostPort('testHooks.dappFramework') || legacyHostPort('testHooks.framework');
    const customMount = customFw && typeof customFw[mountName] === 'function' ? customFw[mountName] : null;
    if (customMount) return Boolean(customMount(containerEl, nextProps));
    const Panel = DAPP_PANELS[mountName];
    return Panel ? Boolean(mountPanel(containerEl, Panel, nextProps)) : false;
  }

  function renderDAppConnectedSection() {
    const connected = dappFlow().getConnectedOriginsView();
    const sec = $('dapp-connected-section');
    if (!sec) return;
    sec.classList.toggle('hidden', connected.length === 0);
    mountDappPanel(sec, 'mountDAppBookmarksPanel', { mode: 'connected', connected });
  }

  function renderDAppCatalog() {
    renderDAppConnectedSection();
    const view = dappFlow().getCatalogView();
    mountDappPanel($('dapp-filter-bar'), 'mountDAppBookmarksPanel', { mode: 'filters', chainFilter: view.chainFilter });
    mountDappPanel($('dapp-catalog-list'), 'mountDAppBookmarksPanel', { mode: 'catalog', catalog: view.catalog, chainFilter: view.chainFilter });
  }

  function renderDAppApproveSheet(detailsOverride) {
    const details = detailsOverride || (session().pendingApproval && session().pendingApproval.details);
    if (!details) return;
    mountDappPanel($('dapp-approve-body'), 'mountDAppApprovePanel', {
      origin: details.origin || '--',
      chainLabel: details.chainLabel || details.namespace || '--',
      method: details.method || '--',
      account: details.account || '--',
      summary: details.summary || '--',
      isHighRisk: Boolean(details.isHighRisk),
      riskWarning: details.riskWarning || '',
      approving: false,
      onConfirm: confirmDAppApproval,
      onReject: rejectDAppApproval
    });
  }

  function closeDAppApprovalSheet() {
    const approveSheet = $('sheet-dapp-approve');
    if (approveSheet && approveSheet.classList.contains('open')) {
      approveSheet.classList.remove('open');
      approveSheet.setAttribute('aria-hidden', 'true');
    }
    const backdrop = $('sheet-backdrop');
    const doc = getDocument();
    if (backdrop && !(doc && typeof doc.querySelector === 'function' && doc.querySelector('.bottom-sheet.open'))) {
      backdrop.classList.remove('open');
    }
    syncSheetScrollLock();
  }

  async function confirmBlindSignDialog(details) {
    if (typeof p.showConfirmDialogAsync !== 'function') return false;
    return showConfirmDialogAsync(
      t(
        `此请求要求对原始摘要进行高危盲签（eth_sign），可能导致资产被盗：\n${String((details && details.summary) || '')}\n\n仅在完全信任该应用时继续。`,
        `This request asks for high-risk blind signing (eth_sign), which can drain your assets:\n${String((details && details.summary) || '')}\n\nContinue only if you fully trust this DApp.`
      ),
      {
        danger: true,
        title: t('⚠️ 高危盲签二次确认', '⚠️ High-Risk Blind Sign'),
        confirmText: t('确认盲签', 'Confirm Blind Sign'),
        cancelText: t('拒绝', 'Reject')
      }
    );
  }

  // ==================== 原生壳事件监听（只转发，不裁决、不渲染） ====================
  function ensureDAppBridgeListeners() {
    const bridge = nativeBridge();
    if (!bridge || !bridge.available()) return;
    const plugin = bridge.plugin();
    const s = session();
    if (s.boundPlugin === plugin) return;
    s.boundPlugin = plugin;
    bridge.addListener('bridgeMessage', (ev) => { handleIncomingNativeBridgePayload(ev).catch(() => {}); });
    bridge.addListener('pageChanged', (ev) => { dappFlow().handlePageChanged(ev); });
    bridge.addListener('browserClosed', () => { dappFlow().handleBrowserClosed(); });
    const onNativeWcUri = (ev) => {
      const rawUri = typeof ev === 'string' ? ev : ((ev && (ev.uri || ev.url)) || '');
      const deepLink = dep('handleIncomingWcDeepLink');
      if (rawUri && deepLink) {
        deepLink(rawUri, { fromNativeDAppBrowser: true }).catch(() => {});
      }
    };
    bridge.addListener('wcUri', onNativeWcUri);
    bridge.addListener('deepLink', onNativeWcUri);
  }

  function dappFlow() {
    if (_dappFlow) return _dappFlow;
    const contracts = getContracts();
    _dappFlow = createDappBrowserFlow({
      session: session(),
      getWalletId: getActiveDAppWalletId,
      getWalletView: () => dappWalletView(getActiveDAppWallet()),
      getOriginStore: dappStore,
      getBridge: nativeBridge,
      getAccountDiscovery: getDappAccountDiscovery,
      getCodecs: dappCodecs,
      getEvmChains: () => (getContracts() || {}).EVM_CHAINS || null,
      getCatalog: () => DAPP_CATALOG,
      isLocalDevHost: isDappLocalDevHost,
      ensureBridgeListeners: ensureDAppBridgeListeners,
      ensureSigningKeys: () => {
        const w = getActiveDAppWallet();
        const fn = getContracts()?.ensureWalletSigningKeysAsync;
        return w && typeof fn === 'function' ? fn(w) : Promise.resolve();
      },
      discoverNearAccountsByPublicKey: (pk) => getContracts()?.discoverNearAccountsByPublicKeyAsync?.(pk) || Promise.resolve([]),
      onNearAccountHydrated: ({ namedAccount, discovered, checked }) => {
        const st = getState();
        const w = getActiveDAppWallet();
        if (!w) return;
        w.nearNamedAccount = namedAccount;
        w.discoveredNearAccounts = discovered;
        if (checked) w._nearAccountChecked = true;
        st?.saveWalletsDebounced?.();
      },
      decodeEvmApprovalCalldata: (data) => {
        const fn = getProtocol()?.decodeEvmApprovalCalldata;
        return typeof fn === 'function' ? (fn(data || '') || null) : null;
      },
      buildSigningPorts: ({ confirmRequest, toNearOutcome }) => {
        const wallet = getActiveDAppWallet();
        const buildWcPorts = dep('buildWcPorts');
        const built = buildWcPorts ? buildWcPorts(wallet) : null;
        const basePorts = (built && built.ports) || {};
        return {
          evmChains: (built && built.evmChains) || [],
          ports: Object.assign({}, basePorts, {
            confirmRequest,
            sendNearTransactions: async (plan) => {
              const raw = await basePorts.sendNearTransactions(plan);
              return Array.isArray(raw) ? raw.map((item, i) => toNearOutcome(item, plan.txs[i])) : toNearOutcome(raw, plan.txs[0]);
            },
            sendEvmTransaction: async (plan) => (await contracts.sendEvmContractCall({
              wallet, mode: 'auto', chainKey: plan.chainKey, to: plan.to, data: plan.data, value: plan.valueWei, gasLimit: plan.gasLimit
            }))?.txHash || ''
          })
        };
      },
      executeReadOnlyRpc: ({ request, origin, url, title, activeEvmChainKey, hooks }) => {
        const ctx = buildReadOnlyDappContext({
          contracts: getContracts(),
          codecs: dappCodecs(),
          wallet: getActiveDAppWallet(),
          origin, url, title, activeEvmChainKey, hooks
        });
        return getProtocol().handleDAppRpcRequest({ ...request, origin, url }, ctx);
      },
      buildInjectedScript: (cfg) => {
        const fn = dep('buildInjectedScript');
        return fn ? (fn(cfg) || '') : '';
      },
      verifySecurityAuth: () => verifySecurityAuthAsync(getActiveDAppWallet(), t('批准 DApp 请求', 'Approve DApp request')),
      ui: {
        renderConnectedSection: renderDAppConnectedSection,
        renderCatalog: renderDAppCatalog,
        toast: (zh, en) => showToast(t(zh, en)),
        toastError: (err, zh, en) => showToast(toUserFriendlyError(err, zh, en)),
        hasApproveSheet: () => Boolean(getDocument()) && Boolean($('sheet-dapp-approve')),
        isApproveSheetOpen: () => Boolean($('sheet-dapp-approve')?.classList?.contains('open')),
        renderApproveSheet: renderDAppApproveSheet,
        openApproveSheet: () => openSheet('sheet-dapp-approve'),
        closeApproveSheet: closeDAppApprovalSheet,
        confirmBlindSign: confirmBlindSignDialog,
        setUrlInput: (val) => { if ($('dapp-url-input')) $('dapp-url-input').value = val; },
        closeAllSheets: () => closeAllSheets(),
        openWebFallback: (url) => {
          if (typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(url, '_blank', 'noopener,noreferrer');
            showToast(t('已在新窗口打开（原生 App 内可自动注入多链钱包）', 'Opened in new tab (native App enables full wallet injection)'));
          }
        },
        onLaunchStateChange: (launching) => { const fn = dep('setLaunching'); if (fn) fn(launching); }
      }
    });
    return _dappFlow;
  }

  function disconnectDAppOrigin(origin) { return dappFlow().disconnectOrigin(origin); }
  function disconnectAllDAppOrigins() { return dappFlow().disconnectAllOrigins(); }
  function clearDAppWalletConnections(walletId) { return dappFlow().clearWalletConnections(walletId); }
  function syncDAppSessionForWallet(nextWallet) { return dappFlow().syncForWallet(dappWalletView(nextWallet)); }
  function setDAppCatalogFilter(chainFilter) { return dappFlow().setCatalogFilter(chainFilter); }
  function openDAppBrowserSheet() {
    ensureDAppBridgeListeners();
    renderDAppCatalog();
    openSheet('sheet-dapp-browser');
  }
  function confirmDAppApproval() { return dappFlow().confirmApproval(); }
  function rejectDAppApproval() { return dappFlow().rejectApproval(); }
  function handleIncomingNativeBridgePayload(rawEvent) { return dappFlow().handleIncomingBridgePayload(rawEvent); }
  function launchDAppUrl(rawUrl) { return dappFlow().launchUrl(rawUrl); }
  function openDAppFromInput() {
    const input = $('dapp-url-input');
    launchDAppUrl(input ? input.value : '').catch(() => {});
  }
  function getLaunchingDApp() { const fn = dep('getLaunching'); return fn ? fn() : false; }

  return {
    getActiveDAppWallet,
    dappWalletView,
    mountDappPanel,
    renderDAppConnectedSection,
    renderDAppCatalog,
    renderDAppApproveSheet,
    closeDAppApprovalSheet,
    confirmBlindSignDialog,
    ensureDAppBridgeListeners,
    dappFlow,
    disconnectDAppOrigin,
    disconnectAllDAppOrigins,
    clearDAppWalletConnections,
    syncDAppSessionForWallet,
    setDAppCatalogFilter,
    openDAppBrowserSheet,
    confirmDAppApproval,
    rejectDAppApproval,
    handleIncomingNativeBridgePayload,
    launchDAppUrl,
    openDAppFromInput,
    getLaunchingDApp
  };
}
