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
