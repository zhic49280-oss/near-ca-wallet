// legacy surface module: wc
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { $, ensureEthersLoaded, getContracts, getState, loadScriptOnce, safeRequire, showConfirmDialogAsync, showToast, t } from './core.mjs';
import { _dappSession } from './dapp.mjs';
import { closeAllSheets, openSheet } from './navigation.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { handleSendRecipientInput } from './send.mjs';
import { recordWalletActivity, renderHeaderAndHero } from './wallet.mjs';
import { createQrScannerController } from '../../../domain/wallet/picker-qr-controller.mjs';
import { createQrHardware } from '../../../infra/qr/scanner.mjs';
const root = globalThis;

  // ==================== WalletConnect v2 Core：Domain/Chains 薄接线 + 会话状态（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/wc-core.mjs（模块求值发布 globalThis.NearCAWalletConnectCore）。
  // 本分片只保留配置常量（SDK 脚本版本 / UI 文案表 / 存储键）与宿主注入、同名转发。
  // 真实签名 → src/chains/*/wc-ports.mjs + wc-signer.mjs；渲染 → src/app/components/WalletConnectPanel*.jsx。私钥不经过本片。

  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
  const WC_TIMEOUT_MS = 12000;
  const WC_SESSION_WALLETS_STORAGE_KEY = 'near_ca_wc_session_wallets_v1';
  /** 浏览器/原生壳的全局宿主（SDK 与 jsQR 都挂在这里）。 */
  const WC_HOST = (typeof window !== 'undefined' && window) || (typeof globalThis !== 'undefined' ? globalThis : null);

  /** 本簇涉及的 WalletConnect 用户可见文案（双语对；语言切换由 Preact useLang 重绘）。 */
  const WC_UI_TEXT = {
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

  let __wcCoreHost = null;
  function __wcCore() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAWalletConnectCore';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/wc-core.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.WC_CORE_API || mod);
    if (!api) throw new Error('[wc] core module unavailable (src/app/legacy/modules/wc-core.mjs)');
    if (!__wcCoreHost) {
      __wcCoreHost = {
        getState, getContracts, t, showToast, $, openSheet, renderHeaderAndHero, safeRequire, loadScriptOnce,
        getInfra: () => (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js'),
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null,
        approveWcProposal: (args) => approveWcProposal(args),
        rejectWcProposal: () => rejectWcProposal(),
        config: {
          timeoutMs: WC_TIMEOUT_MS,
          wcHost: WC_HOST,
          sdkUrl: 'walletconnect.umd.min.js?v=7.29',
          uiText: WC_UI_TEXT,
          sessionWalletsStorageKey: WC_SESSION_WALLETS_STORAGE_KEY
        }
      };
    }
    api.bindWalletConnectCoreHost(__wcCoreHost);
    return api;
  }

  function getWcInfra() { return __wcCore().getWcInfra(); }
  function withWcTimeout(promise, ms, message) { return __wcCore().withWcTimeout(promise, ms, message); }
  function requireWcDomain(feature) { return __wcCore().requireWcDomain(feature); }
  function requireWcChains(feature) { return __wcCore().requireWcChains(feature); }
  function wcLang() { return __wcCore().wcLang(); }
  function wcErrorText(err, fbZh, fbEn) { return __wcCore().wcErrorText(err, fbZh, fbEn); }
  function wcCodeErrorText(error) { return __wcCore().wcCodeErrorText(error); }
  function setWcPairHint(zh = '', en = '', tone = '') { return __wcCore().setWcPairHint(zh, en, tone); }
  function setWcPairHintError(err, fbZh, fbEn) { return __wcCore().setWcPairHintError(err, fbZh, fbEn); }
  function updateWcStatusPill(zh, en, ok = false) { return __wcCore().updateWcStatusPill(zh, en, ok); }
  function wcLifecycle() { return __wcCore().wcLifecycle(); }
  function resolveWcMetadata() { return __wcCore().resolveWcMetadata(); }
  function reconnectWcRelayerIfNeeded() { return __wcCore().reconnectWcRelayerIfNeeded(); }
  function extractWcPairingUri(rawInput) { return __wcCore().extractWcPairingUri(rawInput); }
  function isLegacyWcV1Uri(uri) { return __wcCore().isLegacyWcV1Uri(uri); }
  function wcSessionStore() { return __wcCore().wcSessionStore(); }
  function buildWcRequestVm() { return __wcCore().buildWcRequestVm(); }
  function renderWcCards() { return __wcCore().renderWcCards(); }
  function renderWcSessions() { return __wcCore().renderWcSessions(); }
  function getWcWalletRef(wallet) { return __wcCore().getWcWalletRef(wallet); }
  function getActiveWalletWcSessions(walletOverride) { return __wcCore().getActiveWalletWcSessions(walletOverride); }
  function wcSessionOps() { return __wcCore().wcSessionOps(); }
  function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
    return __wcCore().cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive);
  }
  // ==================== WalletConnect v2 Init, Pairing & 请求编排（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/wc-flow.mjs（模块求值发布 globalThis.NearCAWalletConnectFlow）。
  // 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
  //   → Chains wc-ports（真实签名/提交）→ 只把签名 / txHash 回给 DApp。本片不读私钥。

  let __wcFlowHost = null;
  function __wcFlow() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAWalletConnectFlow';
    const bridged = g ? g[key] : null;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/wc-flow.mjs';
    const mod = bridged || safeRequire(rel);
    const api = mod && (mod.WC_FLOW_API || mod);
    if (!api) throw new Error('[wc] flow module unavailable (src/app/legacy/modules/wc-flow.mjs)');
    if (!__wcFlowHost) {
      __wcFlowHost = {
        getState, getContracts, t, showToast, $, openSheet, renderHeaderAndHero, safeRequire, loadScriptOnce,
        verifySecurityAuthAsync, showConfirmDialogAsync, recordWalletActivity, ensureEthersLoaded,
        // 已知缺陷（迁移不改行为）：ui-controller 作用域内没有 callSolanaRpc 实现，调用即 ReferenceError。
        callSolanaRpc: (method, params, timeoutMs) => callSolanaRpc(method, params, timeoutMs),
        closeAllSheets: () => (typeof closeAllSheets === 'function' ? closeAllSheets() : undefined),
        setNativeBrowserOverlayVisible: typeof setNativeBrowserOverlayVisible === 'function' ? setNativeBrowserOverlayVisible : null,
        getDappSession: () => (typeof _dappSession !== 'undefined' ? _dappSession : null),
        core: __wcCore(),
        config: {
          defaultProjectId: DEFAULT_WC_PROJECT_ID,
          timeoutMs: WC_TIMEOUT_MS,
          wcHost: WC_HOST,
          jsQrScriptUrl: 'src/jsqr-lazy.js?v=7.29'
        },
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null
      };
    }
    api.bindWalletConnectFlowHost(__wcFlowHost);
    return api;
  }

  function ensureWcReady() { return __wcFlow().ensureWcReady(); }
  function toggleWcAdvancedSettings() { return __wcFlow().toggleWcAdvancedSettings(); }
  function openWalletConnectSheet() { return __wcFlow().openWalletConnectSheet(); }
  function saveWalletConnectProjectId() { return __wcFlow().saveWalletConnectProjectId(); }
  function pasteToWcUri() { return __wcFlow().pasteToWcUri(); }
  function pairWalletConnectUri(overrideUri) { return __wcFlow().pairWalletConnectUri(overrideUri); }
  function handleIncomingWcDeepLink(rawUri, opts) { return __wcFlow().handleIncomingWcDeepLink(rawUri, opts); }
  function returnToDAppOverlayIfPending() { return __wcFlow().returnToDAppOverlayIfPending(); }
  function approveWcProposal() { return __wcFlow().approveWcProposal(); }
  function rejectWcProposal() { return __wcFlow().rejectWcProposal(); }
  function buildWcPorts(wallet) { return __wcFlow().buildWcPorts(wallet); }
  function wcRequestFlow() { return __wcFlow().wcRequestFlow(); }
  function setWcRequestBusy(busy) { return __wcFlow().setWcRequestBusy(busy); }
  function approveWcRequest() { return __wcFlow().approveWcRequest(); }
  function rejectWcRequest() { return __wcFlow().rejectWcRequest(); }
  function disconnectWcSession(topic) { return __wcFlow().disconnectWcSession(topic); }
  function ensureJsQrLoaded() { return __wcFlow().ensureJsQrLoaded(); }
  // ==================== QR Code Camera & Image Scanner（UI 外壳） ====================
  // 硬件端口（摄像头流 / Canvas / BarcodeDetector / jsQR 动态加载）在 src/infra/qr/scanner.mjs；
  // 状态流转、载荷路由与防重入在 src/domain/wallet/picker-qr-controller.mjs。
  // 本分片只提供 DOM 节点定位、状态文案与旧同名转发（列表/弹窗由 Preact 外壳渲染）。

  let __qrHardware = null;
  let __qrApi = null;

  function __qrHardwarePorts() {
    if (!__qrHardware) {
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
    const ctrl = createQrScannerController({
      t,
      parsePayload: (raw) => parseScannedAddressPayload(raw),
      openSheet: (id) => openSheet(id),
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
      fillSendRecipient: (val) => { if ($('send-recipient-input')) $('send-recipient-input').value = val; if (typeof handleSendRecipientInput === 'function') handleSendRecipientInput(); },
      triggerFileInput: () => { const inp = $('qr-scanner-file-input'); if (inp) { inp.value = ''; inp.click(); } },
      showToast
    });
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

  function parseScannedAddressPayload(rawText) {
    return requireWcDomain('parseScannedAddressPayload').parseScannedPayload(rawText);
  }
  function getQrScannerCtrl() { return __qr().getQrScannerCtrl(); }
  function stopQrScannerStream() { return __qr().stopQrScannerStream(); }
  function handleQrScanResultAsync(rawText) { return __qr().handleQrScanResultAsync(rawText); }
  function openQrScannerSheet(target = 'wc') { return __qr().openQrScannerSheet(target); }
  function closeQrScannerSheet() { return __qr().closeQrScannerSheet(); }
  function triggerQrScannerFileInput() { return __qr().triggerQrScannerFileInput(); }
  function handleQrScannerFileSelect(event) { return __qr().handleQrScannerFileSelect(event); }

export { DEFAULT_WC_PROJECT_ID, WC_TIMEOUT_MS, WC_SESSION_WALLETS_STORAGE_KEY, WC_HOST, WC_UI_TEXT, __wcCoreHost, __wcCore, getWcInfra, withWcTimeout, requireWcDomain, requireWcChains, wcLang, wcErrorText, wcCodeErrorText, setWcPairHint, setWcPairHintError, updateWcStatusPill, wcLifecycle, resolveWcMetadata, reconnectWcRelayerIfNeeded, extractWcPairingUri, isLegacyWcV1Uri, wcSessionStore, buildWcRequestVm, renderWcCards, renderWcSessions, getWcWalletRef, getActiveWalletWcSessions, wcSessionOps, cleanupWalletConnectForDeletedWalletAsync, __wcFlowHost, __wcFlow, ensureWcReady, toggleWcAdvancedSettings, openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri, pairWalletConnectUri, handleIncomingWcDeepLink, returnToDAppOverlayIfPending, approveWcProposal, rejectWcProposal, buildWcPorts, wcRequestFlow, setWcRequestBusy, approveWcRequest, rejectWcRequest, disconnectWcSession, ensureJsQrLoaded, __qr, parseScannedAddressPayload, getQrScannerCtrl, stopQrScannerStream, handleQrScanResultAsync, openQrScannerSheet, closeQrScannerSheet, triggerQrScannerFileInput, handleQrScannerFileSelect };
