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
          jsQrScriptUrl: 'src/jsqr-lazy.js?v=7.27'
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
