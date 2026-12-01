  // ==================== WalletConnect v2 Core：Domain/Chains 薄接线 + 会话状态 ====================
  // 分片只保留：双语文案选择、钱包视图整形、把视图模型推给 Preact。
  // SDK 生命周期/超时/元数据/会话钱包缓存 → src/infra/walletconnect/；配对/归属/队列/裁决/计划/会话运维 → src/domain/wallet/wc-*.mjs；
  // 真实签名 → src/chains/*/wc-ports.mjs + wc-signer.mjs；渲染 → src/app/components/WalletConnectPanel*.jsx。私钥不经过本片。

  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
  const WC_TIMEOUT_MS = 12000;
  const WC_SESSION_WALLETS_STORAGE_KEY = 'near_ca_wc_session_wallets_v1';
  /** 浏览器/原生壳的全局宿主（SDK 与 jsQR 都挂在这里）。 */
  const WC_HOST = (typeof window !== 'undefined' && window) || (typeof globalThis !== 'undefined' ? globalThis : null);

  /** 本片涉及的 WalletConnect 用户可见文案（双语对；语言切换由 Preact useLang 重绘）。 */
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

  /** Infra 出口：浏览器取 NearCAInfra bundle，Node 旧测试/构建走 safeRequire；缺模块显式失败，不静默降级。 */
  function getWcInfra() {
    const mod = (typeof globalThis !== 'undefined' && globalThis.NearCAInfra) || safeRequire('./infra.js');
    if (!mod || typeof mod.createWcClientLifecycle !== 'function') {
      const err = new Error(t('WalletConnect 基础设施不可用，请更新应用后重试', 'WalletConnect infrastructure unavailable; please update the app'));
      err.code = 'WC_INFRA_UNAVAILABLE';
      throw err;
    }
    return mod;
  }

  function withWcTimeout(promise, ms, message) {
    return getWcInfra().wcWithTimeout(promise, ms, message);
  }

  /** Domain/Chains 模块桥唯一实现：src/infra/walletconnect/module-bridge.mjs（浏览器走 NearCAExecution，Node 走 safeRequire）。 */
  const _wcBridge = getWcInfra().createWcModuleBridge({
    host: typeof globalThis !== 'undefined' ? globalThis : null,
    requireModule: safeRequire,
    errorText: (code) => (code === 'WC_DOMAIN_UNAVAILABLE'
      ? t('WalletConnect 模块不可用，请更新应用后重试', 'WalletConnect module unavailable; please update the app')
      : t('WalletConnect 签名模块不可用，请更新应用后重试', 'WalletConnect signer unavailable; please update the app'))
  });

  function requireWcDomain(feature) {
    return _wcBridge.requireDomain(feature);
  }

  function requireWcChains(feature) {
    return _wcBridge.requireChains(feature);
  }

  function wcLang() {
    const st = getState();
    return st && st.lang === 'en' ? 'en' : 'zh';
  }

  /** Preact 侧唯一落笔入口（bundle 内模块发布到独立全局键）；缺桥只降级文案，绝不重建第二份渲染。 */
  function wcSheet() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const b = g ? g.__NEARCA_WC_SHEET__ : null;
    return b && typeof b.request === 'function' ? b : null;
  }

  /** 当前语言错误文案（toast 用）。 */
  function wcErrorText(err, fbZh, fbEn) {
    const sheet = wcSheet();
    return sheet && sheet.text ? sheet.text.describeError(err, wcLang(), fbZh, fbEn) : t(fbZh, fbEn);
  }

  function wcCodeErrorText(error) {
    const sheet = wcSheet();
    return sheet && sheet.text ? sheet.text.describeCodeError(error, wcLang()) : t('该请求已被拒绝', 'Request rejected');
  }

  /** 提示条/状态胶囊一律推双语对，语言切换由 Preact 的 `useLang()` 重绘。 */
  function setWcPairHint(zh = '', en = '', tone = '') {
    const sheet = wcSheet();
    const pair = zh && typeof zh === 'object' ? zh : { zh: String(zh || ''), en: String(en || '') };
    if (sheet && sheet.hint) sheet.hint({ zh: pair.zh, en: pair.en, tone: tone || '' });
  }

  function setWcPairHintError(err, fbZh, fbEn) {
    const sheet = wcSheet();
    const pair = sheet && sheet.text
      ? { zh: sheet.text.describeError(err, 'zh', fbZh, fbEn), en: sheet.text.describeError(err, 'en', fbZh, fbEn) }
      : { zh: t(fbZh, fbEn), en: t(fbZh, fbEn) };
    setWcPairHint(pair, '', 'error');
  }

  function updateWcStatusPill(zh, en, ok = false) {
    const sheet = wcSheet();
    const pair = zh && typeof zh === 'object' ? zh : { zh: String(zh || '--'), en: String(en || '--') };
    if (sheet && sheet.status) sheet.status({ zh: pair.zh, en: pair.en, ok: Boolean(ok) });
  }

  /** SDK 生命周期实例（唯一实现在 Infra）：本片只注入状态、Domain、缓存与视图钩子。 */
  let _wcLifecycle = null;
  function wcLifecycle() {
    if (!_wcLifecycle) {
      _wcLifecycle = getWcInfra().createWcClientLifecycle({
        timeoutMs: WC_TIMEOUT_MS,
        sdk: { host: WC_HOST, url: 'walletconnect.umd.min.js?v=7.23', loadScript: loadScriptOnce },
        getState,
        domain: requireWcDomain('wcLifecycle'),
        sessionWallets: wcSessionStore,
        resolveMetadata: () => resolveWcMetadata(),
        messages: WC_UI_TEXT,
        lang: wcLang,
        ui: {
          status: (pair, ok) => updateWcStatusPill(pair, '', ok),
          pairHint: (pair, tone) => setWcPairHint(pair, '', tone),
          toast: (pair) => showToast(t(pair.zh, pair.en)),
          renderCards: renderWcCards,
          renderSessions: renderWcSessions,
          renderHeaderAndHero,
          openSheet: () => openSheet('sheet-walletconnect'),
          isSheetOpen: () => Boolean($('sheet-walletconnect')?.classList?.contains('open'))
        }
      });
    }
    return _wcLifecycle;
  }

  function resolveWcMetadata() {
    return getWcInfra().resolveWcMetadata(typeof location !== 'undefined' ? location : null);
  }

  /** 前台/网络恢复时重开中继通道（Infra 生命周期）：失败则拆旧客户端重新初始化。 */
  function reconnectWcRelayerIfNeeded() {
    return wcLifecycle().reconnectIfNeeded();
  }

  /** 配对 URI 提取：唯一实现在 Domain（wc-pairing.mjs）。 */
  function extractWcPairingUri(rawInput) {
    return requireWcDomain('extractWcPairingUri').extractPairingUri(rawInput);
  }

  function isLegacyWcV1Uri(uri) {
    return requireWcDomain('isLegacyWcV1Uri').isLegacyPairingUri(uri);
  }

  /** 会话钱包缓存（唯一实现在 Infra）：归一化/剪枝规则由 Domain 注入。 */
  let _wcSessionStore = null;
  function wcSessionStore() {
    if (!_wcSessionStore) {
      const domain = requireWcDomain('wcSessionStore');
      _wcSessionStore = getWcInfra().createWcSessionWalletStore({
        storageKey: WC_SESSION_WALLETS_STORAGE_KEY,
        normalize: (raw) => domain.normalizeTopicWalletMap(raw),
        prune: (map, live) => domain.pruneTopicWalletMap(map, live)
      });
    }
    return _wcSessionStore;
  }

  /** 请求审批卡视图模型（Domain 唯一实现）：原始方法/参数 + 会话链/对端名 + 原生币金额与符号。 */
  function buildWcRequestVm() {
    const st = getState();
    const ev = st && st.wc ? st.wc.pendingRequest : null;
    if (!ev) return { empty: true };
    const client = st.wc.client;
    const session = ev.topic && client && client.session && typeof client.session.get === 'function'
      ? client.session.get(ev.topic)
      : null;
    const contracts = getContracts();
    const vm = requireWcDomain('buildWcRequestVm').buildWcRequestVm({
      event: ev,
      session,
      approving: Boolean(_wcApprovingRequest),
      evmChains: contracts && contracts.EVM_CHAINS
    });
    // 高危判定取自 UI 文本模块（calldata 解码在 `WalletConnectPanelText.jsx`）。
    const sheet = wcSheet();
    vm.highRisk = Boolean(sheet && sheet.text && sheet.text.buildRequestText(vm, 'zh').highRisk);
    return vm;
  }

  function renderWcCards() {
    const st = getState();
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    const pCard = $('wc-proposal-card');
    const p = st.wc.pendingProposal;
    if (pCard && fw && typeof fw.mountWcProposalPanel === 'function') {
      fw.mountWcProposalPanel(pCard, p
        ? { proposal: p, approving: Boolean(_wcApprovingProposal), isEn: st.lang === 'en', onApprove: approveWcProposal, onReject: rejectWcProposal }
        : { proposal: null, approving: false, isEn: st.lang === 'en' });
      pCard.classList.toggle('hidden', !p);
    }
    const sheet = wcSheet();
    if (sheet) {
      sheet.request(buildWcRequestVm());
      return;
    }
    const rCard = $('wc-request-card');
    if (rCard) rCard.classList.toggle('hidden', !st.wc.pendingRequest);
  }

  function renderWcSessions() {
    const listEl = $('wc-sessions-list');
    if (!listEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (!fw || typeof fw.mountWcSessionsPanel !== 'function') return;
    fw.mountWcSessionsPanel(listEl, { sessions: getActiveWalletWcSessions(), isEn: wcLang() === 'en' });
  }

  function getWcWalletEvmLower(wallet) {
    const contracts = typeof getContracts === 'function' ? getContracts() : null;
    const addr = (wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function' ? contracts.resolveWalletEvmSender(wallet) : '')
      || (wallet && (wallet.mpcEvmAddress || wallet.evmAddress)) || '';
    return String(addr).trim().toLowerCase();
  }

  /** 钱包视图（只有 id/地址/账户名，绝无密钥）：交给 Domain 做归属判定。 */
  function getWcWalletRef(wallet) {
    const contracts = typeof getContracts === 'function' ? getContracts() : null;
    const nearCreds = (wallet && contracts && typeof contracts.getWalletNearSignerCredentials === 'function'
      ? contracts.getWalletNearSignerCredentials(wallet)
      : {}) || {};
    return {
      walletId: wallet ? String(wallet.id || '') : '',
      evmAddress: getWcWalletEvmLower(wallet),
      solAddress: wallet ? String(wallet.solAddress || '').trim() : '',
      nearAccountId: wallet ? String(nearCreds.accountId || wallet.nearNamedAccount || wallet.nearAddress || '').trim() : ''
    };
  }

  function getActiveWalletWcSessions(walletOverride) {
    const st = getState();
    const wallet = walletOverride || (st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null);
    const client = st && st.wc ? st.wc.client : null;
    if (!client || typeof client.getActiveSessions !== 'function' || !wallet) return [];
    return requireWcDomain('getActiveWalletWcSessions').filterSessionsForWallet(
      client.getActiveSessions() || {},
      getWcWalletRef(wallet),
      wcSessionStore().sync()
    );
  }

  /** 会话运维唯一实现在 Domain（wc-session.mjs）：断开单个会话 / 删除钱包时清理会话与待处理请求。 */
  let _wcSessionOps = null;
  function wcSessionOps() {
    if (!_wcSessionOps) {
      _wcSessionOps = requireWcDomain('wcSessionOps').createWcSessionOps({
        getState,
        getClient: () => {
          const st = getState();
          return st && st.wc ? st.wc.client : null;
        },
        getWalletRef: getWcWalletRef,
        store: wcSessionStore(),
        messages: { disconnected: WC_UI_TEXT.disconnectedSession },
        ui: {
          renderCards: renderWcCards,
          renderSessions: renderWcSessions,
          renderHeaderAndHero,
          toast: (pair) => showToast(t(pair.zh, pair.en))
        }
      });
    }
    return _wcSessionOps;
  }

  async function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
    return wcSessionOps().cleanupForDeletedWallet(wallet, { deletedActive });
  }
