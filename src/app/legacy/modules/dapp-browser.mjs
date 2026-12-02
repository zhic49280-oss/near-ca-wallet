// 原 src/parts/ui-controller/235-dapp-browser.part.js（278 行）→ ESM 唯一实现。
// 薄接线层：编排与裁决在 Domain（domain/wallet/dapp-browser-flow.mjs + dapp-*），
// 原生壳桥与持久化在 Infra（infra/dapp-*），注入脚本在 Infra（infra/dapp/injected-provider.mjs），
// 链签名/广播在 Chains（chains/*/dapp-request.mjs），面板渲染由 Preact 独占（NearCAFramework）。
// 安全红线：签名请求一律经 Domain 授权裁决后走 buildWcPorts（Chains wc-signer），UI 与 Domain 不触碰私钥。
// 宿主依赖（会话对象 / 启动标志 / 原生桥监听 / DOM 与安全验证端口）由 235 分片薄桥在首次调用时注入。
import { DAPP_COMPAT_API } from './dapp-browser-api.mjs';

let _host = null;
let _dappDomain = null;
let _dappInfra = null;
let _dappBridge = null;
let _dappAccountDiscovery = null;
let _dappStore = null;
let _dappFlow = null;
let _lastDappStorageRef = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindDappBrowserHost(host) {
  const next = host && typeof host === 'object' ? host : null;
  if (next === _host) return;
  _host = next;
  _dappDomain = null;
  _dappInfra = null;
  _dappBridge = null;
  _dappAccountDiscovery = null;
  _dappStore = null;
  _dappFlow = null;
  _lastDappStorageRef = null;
}

function host() {
  if (!_host) throw new Error('DAPP_BROWSER_HOST_MISSING');
  return _host;
}

const getState = () => host().getState();
const getContracts = () => (typeof host().getContracts === 'function' ? host().getContracts() : null);
const getCrypto = () => (typeof host().getCrypto === 'function' ? host().getCrypto() : null);
const getInfra = () => (typeof host().getInfra === 'function' ? host().getInfra() : null);
const $ = (id) => host().$(id);
const t = (zh, en) => host().t(zh, en);
const showToast = (...args) => host().showToast(...args);
const openSheet = (id) => host().openSheet(id);
const closeAllSheets = () => host().closeAllSheets();
const syncSheetScrollLock = () => (typeof host().syncSheetScrollLock === 'function' ? host().syncSheetScrollLock() : undefined);
const showConfirmDialogAsync = (msg, opts) => host().showConfirmDialogAsync(msg, opts);
const toUserFriendlyError = (err, zh, en) => host().toUserFriendlyError(err, zh, en);
const verifySecurityAuthAsync = (wallet, reason) => host().verifySecurityAuthAsync(wallet, reason);
const buildWcPorts = (wallet) => host().buildWcPorts(wallet);
const handleIncomingWcDeepLink = (uri, opts) => host().handleIncomingWcDeepLink(uri, opts);
const getDAppBrowser = () => host().getDAppBrowser();
const session = () => host().session;
const getStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

function dappBridgedModule(pickBridged, partPaths, isUsable) {
  const bridged = pickBridged();
  if (bridged && isUsable(bridged)) return bridged;
  const merged = {};
  (partPaths || []).forEach((relPath) => { const mod = host().safeRequire(relPath); if (mod) Object.assign(merged, mod); });
  return isUsable(merged) ? merged : null;
}

export function getDappDomain() {
  if (_dappDomain) return _dappDomain;
  const execution = typeof host().getExecution === 'function' ? host().getExecution() : null;
  const dappParts = ['dapp-policy', 'dapp-connections', 'dapp-context', 'dapp-results', 'dapp-accounts', 'dapp-browser-flow']
    .map((name) => `./domain/wallet/${name}.mjs`);
  _dappDomain = dappBridgedModule(
    () => (execution ? execution.dappBrowser : null),
    dappParts,
    (mod) => typeof mod.sanitizeDappUrl === 'function' && typeof mod.createDappBrowserFlow === 'function'
  );
  return _dappDomain;
}

export function getDappInfra() {
  if (_dappInfra) return _dappInfra;
  const infraParts = ['dapp-native-bridge', 'dapp-storage', 'dapp-account-discovery'].map((name) => `./infra/${name}.mjs`);
  _dappInfra = dappBridgedModule(
    () => getInfra(),
    infraParts,
    (mod) => typeof mod.createNativeDappBridge === 'function' && typeof mod.createDappOriginStore === 'function'
  );
  return _dappInfra;
}

function nativeBridge() {
  const infra = _dappBridge ? null : getDappInfra();
  if (infra) _dappBridge = infra.createNativeDappBridge({ host: typeof window !== 'undefined' ? window : globalThis });
  return _dappBridge;
}

function dappCodecs() {
  const source = (getInfra() || {}).crypto || getCrypto() || {};
  return {
    base64ToBytes: source.base64ToBytes, bytesToBase64: source.bytesToBase64,
    bytesToBase58: source.base58Encode, base58ToBytes: source.base58Decode
  };
}

export function dappStore(forceReload) {
  const infra = getDappInfra();
  const storage = getStorage();
  if (forceReload || !_dappStore || storage !== _lastDappStorageRef) {
    _lastDappStorageRef = storage;
    _dappStore = infra && typeof infra.createDappOriginStore === 'function'
      ? infra.createDappOriginStore({ storage, connectedKey: host().config.connStorageKey, disconnectedKey: host().config.disconnStorageKey })
      : null;
  }
  return _dappStore;
}

export function getDappAccountDiscovery() {
  if (_dappAccountDiscovery) return _dappAccountDiscovery;
  const infra = getDappInfra();
  if (!infra || typeof infra.createDappAccountDiscovery !== 'function') return null;
  _dappAccountDiscovery = infra.createDappAccountDiscovery({ fetchImpl: typeof fetch === 'function' ? fetch : null, timeoutMs: 3500 });
  return _dappAccountDiscovery;
}

function isDappLocalDevHost() {
  const hostname = typeof location !== 'undefined' && location ? String(location.hostname || '') : '';
  return getDappDomain().isLoopbackHostname(hostname);
}

export function getActiveDAppWallet() {
  try { return getState()?.getActiveWallet?.() || null; } catch (_) { return null; }
}
function getActiveDAppWalletId() {
  try { const w = getActiveDAppWallet(); return String((w && w.id) || getState()?.activeWalletId || ''); } catch (_) { return ''; }
}
export function dappWalletView(w) {
  if (!w) return null;
  const contracts = getContracts();
  const evmAddress = contracts?.resolveWalletEvmSender?.(w) || w.mpcEvmAddress || w.evmAddress || '';
  const nearCreds = contracts?.getWalletNearSignerCredentials?.(w) || { accountId: w.nearNamedAccount || w.nearAddress || '', publicKeyStr: w.nearPublicKey || '' };
  return {
    id: w.id ? String(w.id) : '', evmAddress: String(evmAddress || ''), solAddress: String(w.solAddress || ''),
    nearNamedAccount: String(w.nearNamedAccount || ''),
    nearAccountId: String(nearCreds.accountId || w.nearNamedAccount || w.nearAddress || ''),
    nearPublicKey: String(nearCreds.publicKeyStr || w.nearPublicKey || ''),
    discoveredNearAccounts: Array.isArray(w.discoveredNearAccounts) ? w.discoveredNearAccounts.slice() : [],
    hasMnemonic: host().walletHasMnemonic(w)
  };
}

// ==================== 渲染：Preact 面板独占（本模块不拼 HTML） ====================
export function mountDappPanel(containerEl, mountName, props) {
  if (!containerEl) return false;
  const fwKey = 'Near' + 'CAFramework';
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const fw = (typeof window !== 'undefined' && window[fwKey]) || (g && g[fwKey]) || null;
  const mount = fw && typeof fw[mountName] === 'function' ? fw[mountName] : null;
  return mount ? Boolean(mount(containerEl, Object.assign({ isEn: getState().lang === 'en' }, props))) : false;
}

export function renderDAppConnectedSection() {
  const connected = dappFlow().getConnectedOriginsView();
  const sec = $('dapp-connected-section');
  if (!sec) return;
  sec.classList.toggle('hidden', connected.length === 0);
  mountDappPanel(sec, 'mountDAppBookmarksPanel', { mode: 'connected', connected });
}

export function renderDAppCatalog() {
  renderDAppConnectedSection();
  if (!getDAppBrowser()) return;
  const view = dappFlow().getCatalogView();
  mountDappPanel($('dapp-filter-bar'), 'mountDAppBookmarksPanel', { mode: 'filters', chainFilter: view.chainFilter });
  mountDappPanel($('dapp-catalog-list'), 'mountDAppBookmarksPanel', { mode: 'catalog', catalog: view.catalog, chainFilter: view.chainFilter });
}

export function renderDAppApproveSheet(detailsOverride) {
  const details = detailsOverride || (session().pendingApproval && session().pendingApproval.details);
  if (!details) return;
  mountDappPanel($('dapp-approve-body'), 'mountDAppApprovePanel', {
    origin: details.origin || '--', chainLabel: details.chainLabel || details.namespace || '--',
    method: details.method || '--', account: details.account || '--', summary: details.summary || '--',
    isHighRisk: Boolean(details.isHighRisk), riskWarning: details.riskWarning || '',
    approving: false, onConfirm: confirmDAppApproval, onReject: rejectDAppApproval
  });
}

export function closeDAppApprovalSheet() {
  const approveSheet = $('sheet-dapp-approve');
  if (approveSheet && approveSheet.classList.contains('open')) {
    approveSheet.classList.remove('open');
    approveSheet.setAttribute('aria-hidden', 'true');
  }
  const backdrop = $('sheet-backdrop');
  if (backdrop && !(typeof document !== 'undefined' && document.querySelector('.bottom-sheet.open'))) {
    backdrop.classList.remove('open');
  }
  syncSheetScrollLock();
}

export async function confirmBlindSignDialog(details) {
  if (typeof host().showConfirmDialogAsync !== 'function') return false;
  return showConfirmDialogAsync(
    t(
      `此请求要求对原始摘要进行高危盲签（eth_sign），可能导致资产被盗：\n${String((details && details.summary) || '')}\n\n仅在完全信任该应用时继续。`,
      `This request asks for high-risk blind signing (eth_sign), which can drain your assets:\n${String((details && details.summary) || '')}\n\nContinue only if you fully trust this DApp.`
    ),
    {
      danger: true, title: t('⚠️ 高危盲签二次确认', '⚠️ High-Risk Blind Sign'),
      confirmText: t('确认盲签', 'Confirm Blind Sign'), cancelText: t('拒绝', 'Reject')
    }
  );
}

export function dappFlow() {
  if (_dappFlow) return _dappFlow;
  _dappFlow = getDappDomain().createDappBrowserFlow({
    session: session(),
    getWalletId: getActiveDAppWalletId,
    getWalletView: () => dappWalletView(getActiveDAppWallet()),
    getOriginStore: dappStore,
    getBridge: nativeBridge,
    getAccountDiscovery: getDappAccountDiscovery,
    getCodecs: dappCodecs,
    getEvmChains: () => (getContracts() || {}).EVM_CHAINS || null,
    getCatalog: () => (getDAppBrowser() || {}).DAPP_CATALOG || [],
    isLocalDevHost: isDappLocalDevHost,
    ensureBridgeListeners: () => host().ensureBridgeListeners(),
    ensureSigningKeys: () => {
      const w = getActiveDAppWallet(); const fn = getContracts()?.ensureWalletSigningKeysAsync;
      return w && typeof fn === 'function' ? fn(w) : Promise.resolve();
    },
    discoverNearAccountsByPublicKey: (pk) => getContracts()?.discoverNearAccountsByPublicKeyAsync?.(pk) || Promise.resolve([]),
    onNearAccountHydrated: ({ namedAccount, discovered, checked }) => {
      const st = getState(); const w = getActiveDAppWallet();
      if (!w) return;
      w.nearNamedAccount = namedAccount; w.discoveredNearAccounts = discovered;
      if (checked) w._nearAccountChecked = true;
      st?.saveWalletsDebounced?.();
    },
    decodeEvmApprovalCalldata: (data) => getDAppBrowser()?.decodeEvmApprovalCalldata?.(data || '') || null,
    buildSigningPorts: ({ confirmRequest, toNearOutcome }) => {
      const wallet = getActiveDAppWallet(); const built = buildWcPorts(wallet);
      const basePorts = (built && built.ports) || {}; const contracts = getContracts();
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
      const ctx = getDappDomain().buildReadOnlyDappContext({
        contracts: getContracts(), codecs: dappCodecs(), wallet: getActiveDAppWallet(),
        origin, url, title, activeEvmChainKey, hooks
      });
      return getDAppBrowser().handleDAppRpcRequest({ ...request, origin, url }, ctx);
    },
    buildInjectedScript: (cfg) => getDAppBrowser()?.buildInjectedProviderScript?.(cfg) || '',
    verifySecurityAuth: () => verifySecurityAuthAsync(getActiveDAppWallet(), t('批准 DApp 请求', 'Approve DApp request')),
    ui: {
      renderConnectedSection: renderDAppConnectedSection,
      renderCatalog: renderDAppCatalog,
      toast: (zh, en) => showToast(t(zh, en)),
      toastError: (err, zh, en) => showToast(toUserFriendlyError(err, zh, en)),
      hasApproveSheet: () => typeof document !== 'undefined' && Boolean($('sheet-dapp-approve')),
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
      onLaunchStateChange: (launching) => { host().setLaunching(launching); }
    }
  });
  return _dappFlow;
}

export function disconnectDAppOrigin(origin) { return dappFlow().disconnectOrigin(origin); }
export function disconnectAllDAppOrigins() { return dappFlow().disconnectAllOrigins(); }
export function clearDAppWalletConnections(walletId) { return dappFlow().clearWalletConnections(walletId); }
export function syncDAppSessionForWallet(nextWallet) { return dappFlow().syncForWallet(dappWalletView(nextWallet)); }
export function setDAppCatalogFilter(chainFilter) { return dappFlow().setCatalogFilter(chainFilter); }
export function openDAppBrowserSheet() { host().ensureBridgeListeners(); renderDAppCatalog(); openSheet('sheet-dapp-browser'); }
export function confirmDAppApproval() { return dappFlow().confirmApproval(); }
export function rejectDAppApproval() { return dappFlow().rejectApproval(); }
export function handleIncomingNativeBridgePayload(rawEvent) { return dappFlow().handleIncomingBridgePayload(rawEvent); }
export function launchDAppUrl(rawUrl) { return dappFlow().launchUrl(rawUrl); }
export function openDAppFromInput() { const input = $('dapp-url-input'); launchDAppUrl(input ? input.value : '').catch(() => {}); }
export const getLaunchingDApp = () => host().getLaunching();

export const DAPP_BROWSER_API = {
  bindDappBrowserHost,
  getDappDomain,
  getDappInfra,
  nativeBridge,
  dappStore,
  getDappAccountDiscovery,
  getActiveDAppWallet,
  dappWalletView,
  mountDappPanel,
  renderDAppConnectedSection,
  renderDAppCatalog,
  renderDAppApproveSheet,
  closeDAppApprovalSheet,
  confirmBlindSignDialog,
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

const BRIDGE_KEY = 'Near' + 'CADappBrowser';

// 兼容旧调用方：全局桥同时暴露流程 API 与协议 API。
// 协议方法放在原型上，保证测试/宿主对 DAPP_COMPAT_API 的运行时替换（如签名闸门计数）
// 会被 `globalThis[BRIDGE_KEY].handleDAppRpcRequest` 实时看到，而不是复制成固定引用。
if (typeof Object.setPrototypeOf === 'function') {
  Object.setPrototypeOf(DAPP_BROWSER_API, DAPP_COMPAT_API);
}
if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = DAPP_BROWSER_API;
}
