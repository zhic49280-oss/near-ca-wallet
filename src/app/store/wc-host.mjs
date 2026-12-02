// UI 层 · WalletConnect v2 + 二维码扫描装配（原 src/app/legacy/surface/wc.mjs，装配上提到 store）。
//
// 唯一实现（与迁移前一致）：
// - 会话/配对/元数据/视图模型：src/domain/wallet/wc-core.mjs（createWcCoreFeature）
// - 请求流程编排：src/domain/wallet/wc-flow.mjs（createWcFlowFeature）
// - SDK 生命周期/超时/元数据/会话钱包缓存：src/infra/walletconnect/（组合根注入 infra 命名空间）
// - 链端口工厂与签名器：src/chains/{evm,solana,near}/wc-{ports,signer}.mjs（组合根注入 chains 命名空间）
// 卡片 UI 由 Preact 渲染；本文件只做输入框/按钮/抽屉的 DOM 读写与 Preact 挂载。
// 会反向依赖本文件的旧表面（navigation/dapp）经 store/host-ports.mjs 惰性端口表解析。
// 私钥不经过本文件：真实签名在 src/chains/*/wc-signer.mjs。

import { $, ensureEthersLoaded, getContracts, getState, loadScriptOnce, showConfirmDialogAsync, showToast, t } from './legacy-core.mjs';
import { recordWalletActivity, renderHeaderAndHero } from './wallet-host.mjs';
import { verifySecurityAuthAsync } from './security-host.mjs';
import { handleSendRecipientInput } from './send-host.mjs';
import { hostDeps, legacyHostPort } from './host-ports.mjs';
import { createQrScannerController } from '../../domain/wallet/picker-qr-controller.mjs';
import { createWcCoreFeature } from '../../domain/wallet/wc-core.mjs';
import { createWcFlowFeature } from '../../domain/wallet/wc-flow.mjs';

// ==================== WalletConnect v2 Core：Domain/Chains 接线 + 会话状态 ====================
// 本文件只保留配置常量（SDK 脚本版本 / UI 文案表 / 存储键）、宿主注入与同名转发。
export const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
export const WC_TIMEOUT_MS = 12000;
export const WC_SESSION_WALLETS_STORAGE_KEY = 'near_ca_wc_session_wallets_v1';
/** 浏览器/原生壳的全局宿主（SDK 与 jsQR 都挂在这里）。 */
export const WC_HOST = (typeof window !== 'undefined' && window) || (typeof globalThis !== 'undefined' ? globalThis : null);

/** 本簇涉及的 WalletConnect 用户可见文案（双语对；语言切换由 Preact useLang 重绘）。 */
export const WC_UI_TEXT = {
  noProjectId: ['未配置 ID', 'No ID'],
  loading: ['加载组件...', 'Loading...'],
  connecting: ['连接中...', 'Connecting...'],
  ready: ['已就绪', 'Ready'],
  disconnected: ['连接断开', 'Disconnected'],
  reconnecting: ['重新连接中...', 'Reconnecting...'],
  initTimeoutStatus: ['连接超时', 'Init timeout'],
  proposalNoResponse: ['DApp 暂未响应，请刷新页面二维码后重试', 'No response from DApp. Refresh the QR code and retry.'],
  sdkMissing: ['WalletConnect SDK 未加载', 'WalletConnect SDK unavailable'],
  initTimeout: ['连接服务初始化超时，请检查网络后重试', 'Connection service timed out. Check network and retry.'],
  relayerTimeout: ['连接通道恢复超时', 'Connection recovery timed out'],
  disconnectedSession: ['已断开 DApp 连接', 'Disconnected']
};

/** Preact 挂载入口（bundle 内模块发布到独立全局键）；缺桥只降级，不重建第二份渲染。 */
function wcFramework() {
  const key = 'Near' + 'CAFramework';
  return (typeof window !== 'undefined' && window[key]) || (typeof globalThis !== 'undefined' ? globalThis[key] : null);
}

/** Preact 侧唯一落笔入口（模态/提示条/状态胶囊/请求卡视图模型）。 */
function wcSheetBridge() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  return g ? g.__NEARCA_WC_SHEET__ : null;
}

// Infra / Chains 能力由组合根 src/app/legacy/host-wiring.mjs 注入端口表（UI 层不得直接 import）。
// 缺注入时显式失败（不静默降级、不伪造一份实现）。
function requirePlatformPort(name) {
  const value = legacyHostPort(name);
  if (!value) throw new Error(`[wc] platform port unavailable: ${name}`);
  return value;
}

/** Infra 出口：浏览器优先 NearCAInfra 全局，其次组合根注入的同一份 Infra 模块。 */
function wcInfraModule() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const key = 'Near' + 'CAInfra';
  return (g && g[key]) || legacyHostPort('platform.wcInfra');
}

/** Chains 签名能力：过渡期允许旧层接线测试用 NearCAExecution.wcChains 整体覆盖，默认静态 import。 */
function wcChainsModule() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridge = g ? g['Near' + 'CAExecution'] : null;
  const override = bridge && bridge.wcChains;
  if (override && override.evm && override.solana && override.near) return override;
  return requirePlatformPort('platform.wcChains');
}

/** Chains 端口工厂：同上，允许 NearCAExecution.wcChainPorts 覆盖（测试/调试注入），默认静态 import。 */
function wcChainPortsModule() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const bridge = g ? g['Near' + 'CAExecution'] : null;
  const override = bridge && bridge.wcChainPorts;
  if (override && override.evm && override.solana && override.near) return override;
  return requirePlatformPort('platform.wcChainPorts');
}

const __wcCore = createWcCoreFeature(hostDeps({
  getState, getContracts, t, showToast, renderHeaderAndHero, loadScriptOnce,
  getInfra: wcInfraModule,
  getLocation: () => (typeof location !== 'undefined' ? location : null),
  approveWcProposal: () => approveWcProposal(),
  rejectWcProposal: () => rejectWcProposal(),
  config: {
    timeoutMs: WC_TIMEOUT_MS,
    wcHost: WC_HOST,
    sdkUrl: 'walletconnect.umd.min.js?v=7.29',
    uiText: WC_UI_TEXT,
    sessionWalletsStorageKey: WC_SESSION_WALLETS_STORAGE_KEY
  },
  ui: {
    sheet: wcSheetBridge,
    isSheetOpen: () => Boolean($('sheet-walletconnect')?.classList?.contains('open')),
    renderProposalPanel: (props, hasProposal) => {
      const pCard = $('wc-proposal-card');
      const fw = wcFramework();
      if (pCard && fw && typeof fw.mountWcProposalPanel === 'function') {
        fw.mountWcProposalPanel(pCard, props);
        pCard.classList.toggle('hidden', !hasProposal);
      }
    },
    toggleRequestCard: (visible) => {
      const rCard = $('wc-request-card');
      if (rCard) rCard.classList.toggle('hidden', !visible);
    },
    hasSessionsPane: () => {
      const listEl = $('wc-sessions-list');
      const fw = wcFramework();
      return Boolean(listEl) && Boolean(fw && typeof fw.mountWcSessionsPanel === 'function');
    },
    renderSessionsPanel: ({ sessions, isEn }) => {
      const listEl = $('wc-sessions-list');
      const fw = wcFramework();
      if (!listEl || !fw || typeof fw.mountWcSessionsPanel !== 'function') return;
      fw.mountWcSessionsPanel(listEl, { sessions, isEn });
    }
  }
}));

export function getWcInfra() { return __wcCore.getWcInfra(); }
export function withWcTimeout(promise, ms, message) { return __wcCore.withWcTimeout(promise, ms, message); }
export function requireWcDomain(feature) { return __wcCore.requireWcDomain(feature); }
export function requireWcChains() { return wcChainsModule(); }
export function wcLang() { return __wcCore.wcLang(); }
export function wcErrorText(err, fbZh, fbEn) { return __wcCore.wcErrorText(err, fbZh, fbEn); }
export function wcCodeErrorText(error) { return __wcCore.wcCodeErrorText(error); }
export function setWcPairHint(zh = '', en = '', tone = '') { return __wcCore.setWcPairHint(zh, en, tone); }
export function setWcPairHintError(err, fbZh, fbEn) { return __wcCore.setWcPairHintError(err, fbZh, fbEn); }
export function updateWcStatusPill(zh, en, ok = false) { return __wcCore.updateWcStatusPill(zh, en, ok); }
export function wcLifecycle() { return __wcCore.wcLifecycle(); }
export function resolveWcMetadata() { return __wcCore.resolveWcMetadata(); }
export function reconnectWcRelayerIfNeeded() { return __wcCore.reconnectWcRelayerIfNeeded(); }
export function extractWcPairingUri(rawInput) { return __wcCore.extractWcPairingUri(rawInput); }
export function isLegacyWcV1Uri(uri) { return __wcCore.isLegacyWcV1Uri(uri); }
export function wcSessionStore() { return __wcCore.wcSessionStore(); }
export function buildWcRequestVm() { return __wcCore.buildWcRequestVm(); }
export function renderWcCards() { return __wcCore.renderWcCards(); }
export function renderWcSessions() { return __wcCore.renderWcSessions(); }
export function getWcWalletRef(wallet) { return __wcCore.getWcWalletRef(wallet); }
export function getActiveWalletWcSessions(walletOverride) { return __wcCore.getActiveWalletWcSessions(walletOverride); }
export function wcSessionOps() { return __wcCore.wcSessionOps(); }
export function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
  return __wcCore.cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive);
}

// ==================== WalletConnect v2 Init, Pairing & 请求编排 ====================
// 唯一实现：src/domain/wallet/wc-flow.mjs（createWcFlowFeature）。
// 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
//   → Chains wc-ports（真实签名/提交）→ 只把签名 / txHash 回给 DApp。本文件不读私钥。
const __wcFlow = createWcFlowFeature(hostDeps({
  getState, getContracts, t, showToast, renderHeaderAndHero, loadScriptOnce,
  core: __wcCore,
  verifySecurityAuthAsync, showConfirmDialogAsync, recordWalletActivity, ensureEthersLoaded,
  // 已知缺陷（迁移不改行为）：迁移前 ui-controller 作用域内没有 callSolanaRpc 实现，调用即 ReferenceError。
  // 这里保持同样的显式失败，不悄悄换一条实现（Solana WC 读取路径行为零变化）。
  callSolanaRpc: () => { throw new ReferenceError('callSolanaRpc is not defined'); },
  closeAllSheets: () => {
    const fn = legacyHostPort('closeAllSheets');
    return typeof fn === 'function' ? fn() : undefined;
  },
  // 已知缺陷（迁移不改行为）：迁移前同样是未声明标识符（typeof 恒为 undefined → null）。
  setNativeBrowserOverlayVisible: null,
  getDappSession: () => legacyHostPort('_dappSession'),
  getWcChains: wcChainsModule,
  getWcChainPorts: wcChainPortsModule,
  config: {
    defaultProjectId: DEFAULT_WC_PROJECT_ID,
    timeoutMs: WC_TIMEOUT_MS,
    wcHost: WC_HOST,
    jsQrScriptUrl: 'src/jsqr-lazy.js?v=7.29'
  },
  ui: {
    getUriInputValue: () => ($('wc-uri-input')?.value || ''),
    setUriInputValue: (value) => { const el = $('wc-uri-input'); if (el) el.value = value; },
    getProjectIdInputValue: () => ($('wc-project-id-input')?.value || ''),
    setProjectIdInputValue: (value) => { const el = $('wc-project-id-input'); if (el) el.value = value; },
    beginPairButton: (text) => {
      const btn = $('btn-wc-pair');
      const prevTxt = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = text; }
      return prevTxt;
    },
    endPairButton: (prevTxt) => {
      const btn = $('btn-wc-pair');
      if (btn) { btn.disabled = false; if (prevTxt) btn.textContent = prevTxt; }
    },
    toggleAdvancedDrawer: () => { $('wc-advanced-drawer')?.classList.toggle('hidden'); },
    setAdvancedDrawerHidden: (hidden) => {
      const drawer = $('wc-advanced-drawer');
      if (!drawer) return;
      if (hidden) drawer.classList.add('hidden');
      else drawer.classList.remove('hidden');
    },
    setSaveButtonBusy: (busy, text) => {
      const btn = typeof document !== 'undefined' ? document.querySelector('#wc-advanced-drawer .btn-secondary') : null;
      if (!btn) return;
      btn.disabled = Boolean(busy);
      if (busy && text) btn.textContent = text;
    }
  }
}));

export function ensureWcReady() { return __wcFlow.ensureWcReady(); }
export function toggleWcAdvancedSettings() { return __wcFlow.toggleWcAdvancedSettings(); }
export function openWalletConnectSheet() { return __wcFlow.openWalletConnectSheet(); }
export function saveWalletConnectProjectId() { return __wcFlow.saveWalletConnectProjectId(); }
export function pasteToWcUri() { return __wcFlow.pasteToWcUri(); }
export function pairWalletConnectUri(overrideUri) { return __wcFlow.pairWalletConnectUri(overrideUri); }
export function handleIncomingWcDeepLink(rawUri, opts) { return __wcFlow.handleIncomingWcDeepLink(rawUri, opts); }
export function returnToDAppOverlayIfPending() { return __wcFlow.returnToDAppOverlayIfPending(); }
export function approveWcProposal() { return __wcFlow.approveWcProposal(); }
export function rejectWcProposal() { return __wcFlow.rejectWcProposal(); }
export function buildWcPorts(wallet) { return __wcFlow.buildWcPorts(wallet); }
export function wcRequestFlow() { return __wcFlow.wcRequestFlow(); }
export function setWcRequestBusy(busy) { return __wcFlow.setWcRequestBusy(busy); }
export function approveWcRequest() { return __wcFlow.approveWcRequest(); }
export function rejectWcRequest() { return __wcFlow.rejectWcRequest(); }
export function disconnectWcSession(topic) { return __wcFlow.disconnectWcSession(topic); }
export function ensureJsQrLoaded() { return __wcFlow.ensureJsQrLoaded(); }

// ==================== QR Code Camera & Image Scanner（UI 外壳） ====================
// 硬件端口（摄像头流 / Canvas / BarcodeDetector / jsQR 动态加载）在 src/infra/qr/scanner.mjs；
// 状态流转、载荷路由与防重入在 src/domain/wallet/picker-qr-controller.mjs。
let __qrHardware = null;
let __qrApi = null;

function __qrHardwarePorts() {
  if (!__qrHardware) {
    const createQrHardware = requirePlatformPort('platform.createQrHardware');
    __qrHardware = createQrHardware({
      getVideoEl: () => $('qr-scanner-video'),
      ensureJsQrLoaded: (url) => ensureJsQrLoaded(url)
    });
  }
  return __qrHardware;
}

function __qr() {
  if (__qrApi) return __qrApi;
  const hardware = __qrHardwarePorts();
  const ctrl = createQrScannerController(hostDeps({
    t,
    parsePayload: (raw) => parseScannedAddressPayload(raw),
    setStatusText: (msg, isDynamic) => {
      const el = $('qr-scanner-status');
      if (!el) return;
      if (isDynamic) el.setAttribute('data-i18n-dynamic', '1');
      el.textContent = msg;
    },
    hasCameraSupport: hardware.hasCameraSupport,
    isScannerOpen: () => Boolean($('sheet-qr-scanner')?.classList?.contains('open')),
    requestCameraStream: hardware.requestCameraStream,
    attachStreamAndPlay: hardware.attachStreamAndPlay,
    stopStreamResources: hardware.stopStreamResources,
    bindVisibilityHandler: hardware.bindVisibilityHandler,
    startCameraLoop: hardware.startCameraLoop,
    decodeImageFile: hardware.decodeImageFile,
    fillWcUriAndPair: async (uri) => { if ($('wc-uri-input')) $('wc-uri-input').value = uri; await pairWalletConnectUri(); },
    fillSendRecipient: (val) => {
      if ($('send-recipient-input')) $('send-recipient-input').value = val;
      if (typeof handleSendRecipientInput === 'function') handleSendRecipientInput();
    },
    triggerFileInput: () => { const inp = $('qr-scanner-file-input'); if (inp) { inp.value = ''; inp.click(); } },
    showToast
  }));
  __qrApi = {
    getHardware: () => hardware,
    getQrScannerCtrl: () => ctrl,
    stopQrScannerStream: () => hardware.stopStreamResources(),
    handleQrScanResultAsync: (rawText) => ctrl.handleScanResult(rawText),
    openQrScannerSheet: (target = 'wc') => ctrl.openScanner(target),
    closeQrScannerSheet: () => ctrl.closeScanner(),
    triggerQrScannerFileInput: () => ctrl.triggerFileInput(),
    handleQrScannerFileSelect: (event) => ctrl.handleFileSelect(event?.target?.files?.[0] || null)
  };
  return __qrApi;
}

export function parseScannedAddressPayload(rawText) {
  return requireWcDomain('parseScannedAddressPayload').parseScannedPayload(rawText);
}
export function getQrScannerCtrl() { return __qr().getQrScannerCtrl(); }
export function stopQrScannerStream() { return __qr().stopQrScannerStream(); }
export function handleQrScanResultAsync(rawText) { return __qr().handleQrScanResultAsync(rawText); }
export function openQrScannerSheet(target = 'wc') { return __qr().openQrScannerSheet(target); }
export function closeQrScannerSheet() { return __qr().closeQrScannerSheet(); }
export function triggerQrScannerFileInput() { return __qr().triggerQrScannerFileInput(); }
export function handleQrScannerFileSelect(event) { return __qr().handleQrScannerFileSelect(event); }

export { __wcCore, __wcFlow, __qr };
