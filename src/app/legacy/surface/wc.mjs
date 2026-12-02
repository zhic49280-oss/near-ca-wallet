// legacy surface module: wc
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。
//
// 本文件只剩旧 IIFE 端口注入与同名转发：
// - 会话/配对/元数据/视图模型：src/domain/wallet/wc-core.mjs（createWcCoreFeature）
// - 请求流程编排：src/domain/wallet/wc-flow.mjs（createWcFlowFeature）
// - SDK 生命周期/超时/元数据/会话钱包缓存：src/infra/walletconnect/（静态 import 后注入）
// - 链端口工厂与签名器：src/chains/{evm,solana,near}/wc-{ports,signer}.mjs（静态 import 后注入）
// 卡片 UI 由 Preact 渲染；本文件只做输入框/按钮/抽屉的 DOM 读写与 Preact 挂载。

import { $, ensureEthersLoaded, getContracts, getState, loadScriptOnce, showConfirmDialogAsync, showToast, t } from '../../store/legacy-core.mjs';
import { _dappSession } from '../../store/dapp-session.mjs';
import { closeAllSheets, openSheet } from '../../store/navigation-host.mjs';
import { verifySecurityAuthAsync } from './security.mjs';
import { handleSendRecipientInput } from './send.mjs';
import { recordWalletActivity, renderHeaderAndHero } from './wallet.mjs';
import { createQrScannerController } from '../../../domain/wallet/picker-qr-controller.mjs';
import { createWcCoreFeature } from '../../../domain/wallet/wc-core.mjs';
import { createWcFlowFeature } from '../../../domain/wallet/wc-flow.mjs';
import * as wcInfraBundle from '../../../infra/walletconnect/index.mjs';
import * as wcEvmSigner from '../../../chains/evm/wc-signer.mjs';
import * as wcSolanaSigner from '../../../chains/solana/wc-signer.mjs';
import * as wcNearSigner from '../../../chains/near/wc-signer.mjs';
import * as wcEvmPorts from '../../../chains/evm/wc-ports.mjs';
import * as wcSolanaPorts from '../../../chains/solana/wc-ports.mjs';
import * as wcNearPorts from '../../../chains/near/wc-ports.mjs';
import { createQrHardware } from '../../../infra/qr/scanner.mjs';

  // ==================== WalletConnect v2 Core：Domain/Chains 接线 + 会话状态（旧表面） ====================
  // 唯一实现：src/domain/wallet/wc-core.mjs / wc-flow.mjs（静态 import 装配）。
  // 本分片只保留配置常量（SDK 脚本版本 / UI 文案表 / 存储键）、宿主注入与同名转发。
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

  /** Infra 出口：浏览器优先 NearCAInfra 全局，其次同一份 Infra 模块（Node/构建期）。 */
  function wcInfraModule() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAInfra';
    return (g && g[key]) || wcInfraBundle;
  }

  /** Chains 签名能力：过渡期允许旧层接线测试用 NearCAExecution.wcChains 整体覆盖，默认静态 import。 */
  function wcChainsModule() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g['Near' + 'CAExecution'] : null;
    const override = bridge && bridge.wcChains;
    if (override && override.evm && override.solana && override.near) return override;
    return { evm: wcEvmSigner, solana: wcSolanaSigner, near: wcNearSigner };
  }

  /** Chains 端口工厂：同上，允许 NearCAExecution.wcChainPorts 覆盖（测试/调试注入），默认静态 import。 */
  function wcChainPortsModule() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g['Near' + 'CAExecution'] : null;
    const override = bridge && bridge.wcChainPorts;
    if (override && override.evm && override.solana && override.near) return override;
    return { evm: wcEvmPorts, solana: wcSolanaPorts, near: wcNearPorts };
  }

  const __wcCore = createWcCoreFeature({
    getState, getContracts, t, showToast, openSheet, renderHeaderAndHero, loadScriptOnce,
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
  });

  function getWcInfra() { return __wcCore.getWcInfra(); }
  function withWcTimeout(promise, ms, message) { return __wcCore.withWcTimeout(promise, ms, message); }
  function requireWcDomain(feature) { return __wcCore.requireWcDomain(feature); }
  function requireWcChains() { return wcChainsModule(); }
  function wcLang() { return __wcCore.wcLang(); }
  function wcErrorText(err, fbZh, fbEn) { return __wcCore.wcErrorText(err, fbZh, fbEn); }
  function wcCodeErrorText(error) { return __wcCore.wcCodeErrorText(error); }
  function setWcPairHint(zh = '', en = '', tone = '') { return __wcCore.setWcPairHint(zh, en, tone); }
  function setWcPairHintError(err, fbZh, fbEn) { return __wcCore.setWcPairHintError(err, fbZh, fbEn); }
  function updateWcStatusPill(zh, en, ok = false) { return __wcCore.updateWcStatusPill(zh, en, ok); }
  function wcLifecycle() { return __wcCore.wcLifecycle(); }
  function resolveWcMetadata() { return __wcCore.resolveWcMetadata(); }
  function reconnectWcRelayerIfNeeded() { return __wcCore.reconnectWcRelayerIfNeeded(); }
  function extractWcPairingUri(rawInput) { return __wcCore.extractWcPairingUri(rawInput); }
  function isLegacyWcV1Uri(uri) { return __wcCore.isLegacyWcV1Uri(uri); }
  function wcSessionStore() { return __wcCore.wcSessionStore(); }
  function buildWcRequestVm() { return __wcCore.buildWcRequestVm(); }
  function renderWcCards() { return __wcCore.renderWcCards(); }
  function renderWcSessions() { return __wcCore.renderWcSessions(); }
  function getWcWalletRef(wallet) { return __wcCore.getWcWalletRef(wallet); }
  function getActiveWalletWcSessions(walletOverride) { return __wcCore.getActiveWalletWcSessions(walletOverride); }
  function wcSessionOps() { return __wcCore.wcSessionOps(); }
  function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
    return __wcCore.cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive);
  }
  // ==================== WalletConnect v2 Init, Pairing & 请求编排（旧表面） ====================
  // 唯一实现：src/domain/wallet/wc-flow.mjs（createWcFlowFeature）。
  // 请求处理流程：Domain.authorizeRequest（本地权限裁决，不通过即本地拒绝）→ Domain.planRequest（计划对象）
  //   → Chains wc-ports（真实签名/提交）→ 只把签名 / txHash 回给 DApp。本片不读私钥。

  const __wcFlow = createWcFlowFeature({
    getState, getContracts, t, showToast, openSheet, renderHeaderAndHero, loadScriptOnce,
    core: __wcCore,
    verifySecurityAuthAsync, showConfirmDialogAsync, recordWalletActivity, ensureEthersLoaded,
    // 已知缺陷（迁移不改行为）：迁移前 ui-controller 作用域内没有 callSolanaRpc 实现，调用即 ReferenceError。
    // 这里保持同样的显式失败，不悄悄换一条实现（Solana WC 读取路径行为零变化）。
    callSolanaRpc: () => { throw new ReferenceError('callSolanaRpc is not defined'); },
    closeAllSheets: () => (typeof closeAllSheets === 'function' ? closeAllSheets() : undefined),
    // 已知缺陷（迁移不改行为）：迁移前同样是未声明标识符（typeof 恒为 undefined → null）。
    setNativeBrowserOverlayVisible: null,
    getDappSession: () => (typeof _dappSession !== 'undefined' ? _dappSession : null),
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
  });

  function ensureWcReady() { return __wcFlow.ensureWcReady(); }
  function toggleWcAdvancedSettings() { return __wcFlow.toggleWcAdvancedSettings(); }
  function openWalletConnectSheet() { return __wcFlow.openWalletConnectSheet(); }
  function saveWalletConnectProjectId() { return __wcFlow.saveWalletConnectProjectId(); }
  function pasteToWcUri() { return __wcFlow.pasteToWcUri(); }
  function pairWalletConnectUri(overrideUri) { return __wcFlow.pairWalletConnectUri(overrideUri); }
  function handleIncomingWcDeepLink(rawUri, opts) { return __wcFlow.handleIncomingWcDeepLink(rawUri, opts); }
  function returnToDAppOverlayIfPending() { return __wcFlow.returnToDAppOverlayIfPending(); }
  function approveWcProposal() { return __wcFlow.approveWcProposal(); }
  function rejectWcProposal() { return __wcFlow.rejectWcProposal(); }
  function buildWcPorts(wallet) { return __wcFlow.buildWcPorts(wallet); }
  function wcRequestFlow() { return __wcFlow.wcRequestFlow(); }
  function setWcRequestBusy(busy) { return __wcFlow.setWcRequestBusy(busy); }
  function approveWcRequest() { return __wcFlow.approveWcRequest(); }
  function rejectWcRequest() { return __wcFlow.rejectWcRequest(); }
  function disconnectWcSession(topic) { return __wcFlow.disconnectWcSession(topic); }
  function ensureJsQrLoaded() { return __wcFlow.ensureJsQrLoaded(); }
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

export { DEFAULT_WC_PROJECT_ID, WC_TIMEOUT_MS, WC_SESSION_WALLETS_STORAGE_KEY, WC_HOST, WC_UI_TEXT, __wcCore, __wcFlow, getWcInfra, withWcTimeout, requireWcDomain, requireWcChains, wcLang, wcErrorText, wcCodeErrorText, setWcPairHint, setWcPairHintError, updateWcStatusPill, wcLifecycle, resolveWcMetadata, reconnectWcRelayerIfNeeded, extractWcPairingUri, isLegacyWcV1Uri, wcSessionStore, buildWcRequestVm, renderWcCards, renderWcSessions, getWcWalletRef, getActiveWalletWcSessions, wcSessionOps, cleanupWalletConnectForDeletedWalletAsync, ensureWcReady, toggleWcAdvancedSettings, openWalletConnectSheet, saveWalletConnectProjectId, pasteToWcUri, pairWalletConnectUri, handleIncomingWcDeepLink, returnToDAppOverlayIfPending, approveWcProposal, rejectWcProposal, buildWcPorts, wcRequestFlow, setWcRequestBusy, approveWcRequest, rejectWcRequest, disconnectWcSession, ensureJsQrLoaded, __qr, parseScannedAddressPayload, getQrScannerCtrl, stopQrScannerStream, handleQrScanResultAsync, openQrScannerSheet, closeQrScannerSheet, triggerQrScannerFileInput, handleQrScannerFileSelect };
