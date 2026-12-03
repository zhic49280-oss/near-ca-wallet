// Domain 层 · WalletConnect 核心（原 src/app/legacy/modules/wc-core.mjs 的最终落点）。
// 只保留：双语文案选择、钱包视图整形、视图模型推给 Preact、会话钱包缓存与生命周期接线。
// SDK 生命周期/超时/元数据/会话钱包缓存实现 → src/infra/walletconnect/（经 ports.getInfra 注入，Domain 不 import Infra）；
// 配对/归属/队列/裁决/计划/会话运维 → 同层 wc-pairing / wc-session / wc-request / wc-request-flow；
// 真实签名 → src/chains/*/wc-ports.mjs + wc-signer.mjs（由 ports 注入）。私钥不经过本模块。
//
// 分层：本模块零 DOM、零全局 —— 所有视图落笔经 ports.ui 交给 Preact 外壳 / 旧表面组合根。
// 宿主能力（getState / t / showToast / config / getContracts / getInfra / openSheet …）由
// store/wc-host.mjs 在求值时通过 createWcCoreFeature(ports) 注入；模块求值不再发布任何全局桥。
import * as wcPairing from './wc-pairing.mjs';
import * as wcSession from './wc-session.mjs';
import * as wcRequest from './wc-request.mjs';
import * as wcRequestFlow from './wc-request-flow.mjs';

/** 同层 WalletConnect 能力的唯一命名空间（surface 的 requireWcDomain 默认来源）。 */
export const WC_DOMAIN = Object.freeze({ ...wcPairing, ...wcSession, ...wcRequest, ...wcRequestFlow });

/** 审批在途标志（wc-flow 写、本模块视图模型读，保证按钮禁用与文案同源；全进程一份）。 */
export const wcApproval = { proposal: false, request: false };

let _wcDomainOverride = null;

/** 过渡期 Domain 覆盖口：测试经 ports.getWcDomain 或 setWcDomainPort 注入同名能力。 */
export function setWcDomainPort(override) {
  _wcDomainOverride = override && typeof override === 'object' ? override : null;
}

/**
 * 创建 WalletConnect 核心能力。
 *
 * @param {object} ports
 *   getState / t / showToast / getContracts / config / getInfra / getLocation /
 *   openSheet / renderHeaderAndHero / approveWcProposal / rejectWcProposal /
 *   getWcDomain? / ui: { sheet, isSheetOpen, renderProposalPanel, toggleRequestCard,
 *                        hasSessionsPane, renderSessionsPanel }
 * @returns {object} 与迁移前 WC_CORE_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createWcCoreFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const ui = p.ui && typeof p.ui === 'object' ? p.ui : {};
  let wcLifecycleInstance = null;
  let wcSessionStoreInstance = null;
  let wcSessionOpsInstance = null;

  const getState = () => p.getState();
  const t = (zh, en) => p.t(zh, en);
  const showToast = (...args) => p.showToast(...args);
  const getContracts = () => (typeof p.getContracts === 'function' ? p.getContracts() : null);
  const config = () => p.config || {};
  const openSheet = (id) => p.openSheet(id);
  const renderHeaderAndHero = (...args) => p.renderHeaderAndHero(...args);
  const getLocation = () => (typeof p.getLocation === 'function' ? p.getLocation() : null);

  /** Infra 出口：由组合根注入（缺模块显式失败，不静默降级）。 */
  function getWcInfra() {
    const injected = typeof p.getInfra === 'function' ? p.getInfra() : null;
    if (!injected || typeof injected.createWcClientLifecycle !== 'function') {
      const err = new Error(t('WalletConnect 基础设施不可用，请更新应用后重试', 'WalletConnect infrastructure unavailable; please update the app'));
      err.code = 'WC_INFRA_UNAVAILABLE';
      throw err;
    }
    return injected;
  }

  function withWcTimeout(promise, ms, message) {
    return getWcInfra().wcWithTimeout(promise, ms, message);
  }

  /** 同层域能力解析：允许测试经 ports.getWcDomain 或 setWcDomainPort 整体覆盖。 */
  function requireWcDomain(feature) {
    const portOverride = typeof p.getWcDomain === 'function' ? p.getWcDomain() : null;
    const override = portOverride || _wcDomainOverride;
    const ns = override && typeof override === 'object' ? override : WC_DOMAIN;
    if (typeof ns !== 'object' || ns === null) {
      const err = new Error(t('WalletConnect 模块不可用，请更新应用后重试', 'WalletConnect module unavailable; please update the app'));
      err.code = 'WC_DOMAIN_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }
    return ns;
  }

  function wcLang() {
    const st = getState();
    return st && st.lang === 'en' ? 'en' : 'zh';
  }

  /** Preact 侧唯一落笔入口（bundle 内模块发布到独立全局键）；缺桥只降级文案，绝不重建第二份渲染。 */
  function wcSheet() {
    const sheet = typeof ui.sheet === 'function' ? ui.sheet() : null;
    return sheet && typeof sheet.request === 'function' ? sheet : null;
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

  /** SDK 生命周期实例（唯一实现在 Infra）：本模块只注入状态、Domain、缓存与视图钩子。 */
  function wcLifecycle() {
    if (!wcLifecycleInstance) {
      wcLifecycleInstance = getWcInfra().createWcClientLifecycle({
        timeoutMs: config().timeoutMs,
        sdk: { host: config().wcHost, url: config().sdkUrl, loadScript: p.loadScriptOnce },
        getState,
        domain: requireWcDomain('wcLifecycle'),
        sessionWallets: wcSessionStore,
        resolveMetadata: () => resolveWcMetadata(),
        messages: config().uiText,
        lang: wcLang,
        ui: {
          status: (pair, ok) => updateWcStatusPill(pair, '', ok),
          pairHint: (pair, tone) => setWcPairHint(pair, '', tone),
          toast: (pair) => showToast(t(pair.zh, pair.en)),
          renderCards: renderWcCards,
          renderSessions: renderWcSessions,
          renderHeaderAndHero,
          openSheet: () => openSheet('sheet-walletconnect'),
          isSheetOpen: () => (typeof ui.isSheetOpen === 'function' ? Boolean(ui.isSheetOpen()) : false)
        }
      });
    }
    return wcLifecycleInstance;
  }

  function resolveWcMetadata() {
    return getWcInfra().resolveWcMetadata(getLocation());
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
  function wcSessionStore() {
    if (!wcSessionStoreInstance) {
      const domain = requireWcDomain('wcSessionStore');
      wcSessionStoreInstance = getWcInfra().createWcSessionWalletStore({
        storageKey: config().sessionWalletsStorageKey,
        normalize: (raw) => domain.normalizeTopicWalletMap(raw),
        prune: (map, live) => domain.pruneTopicWalletMap(map, live)
      });
    }
    return wcSessionStoreInstance;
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
      approving: Boolean(wcApproval.request),
      evmChains: contracts && contracts.EVM_CHAINS
    });
    // 高危判定取自 UI 文本模块（calldata 解码在 `WalletConnectPanelText.jsx`）。
    const sheet = wcSheet();
    vm.highRisk = Boolean(sheet && sheet.text && sheet.text.buildRequestText(vm, 'zh').highRisk);
    return vm;
  }

  function renderWcCards() {
    const st = getState();
    const proposal = st.wc.pendingProposal;
    if (typeof ui.renderProposalPanel === 'function') {
      ui.renderProposalPanel(proposal
        ? { proposal, approving: Boolean(wcApproval.proposal), isEn: st.lang === 'en', onApprove: p.approveWcProposal, onReject: p.rejectWcProposal }
        : { proposal: null, approving: false, isEn: st.lang === 'en' }, Boolean(proposal));
    }
    const sheet = wcSheet();
    if (sheet) {
      sheet.request(buildWcRequestVm());
      return;
    }
    if (typeof ui.toggleRequestCard === 'function') ui.toggleRequestCard(Boolean(st.wc.pendingRequest));
  }

  function renderWcSessions() {
    // 先做「面板是否可渲染」判定，再计算会话列表（与迁移前短路顺序一致，避免多余缓存剪枝）。
    if (typeof ui.hasSessionsPane === 'function' && !ui.hasSessionsPane()) return;
    if (typeof ui.renderSessionsPanel !== 'function') return;
    ui.renderSessionsPanel({ sessions: getActiveWalletWcSessions(), isEn: wcLang() === 'en' });
  }

  function getWcWalletEvmLower(wallet) {
    const contracts = getContracts();
    const addr = (wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function' ? contracts.resolveWalletEvmSender(wallet) : '')
      || (wallet && (wallet.mpcEvmAddress || wallet.evmAddress)) || '';
    return String(addr).trim().toLowerCase();
  }

  /** 钱包视图（只有 id/地址/账户名，绝无密钥）：交给 Domain 做归属判定。 */
  function getWcWalletRef(wallet) {
    const contracts = getContracts();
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
  function wcSessionOps() {
    if (!wcSessionOpsInstance) {
      wcSessionOpsInstance = requireWcDomain('wcSessionOps').createWcSessionOps({
        getState,
        getClient: () => {
          const st = getState();
          return st && st.wc ? st.wc.client : null;
        },
        getWalletRef: getWcWalletRef,
        store: wcSessionStore(),
        messages: { disconnected: config().uiText ? config().uiText.disconnectedSession : ['已断开 DApp 连接', 'Disconnected'] },
        ui: {
          renderCards: renderWcCards,
          renderSessions: renderWcSessions,
          renderHeaderAndHero,
          toast: (pair) => showToast(t(pair.zh, pair.en))
        }
      });
    }
    return wcSessionOpsInstance;
  }

  async function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
    return wcSessionOps().cleanupForDeletedWallet(wallet, { deletedActive });
  }

  return {
    wcApproval,
    getWcInfra,
    withWcTimeout,
    requireWcDomain,
    wcLang,
    wcErrorText,
    wcCodeErrorText,
    setWcPairHint,
    setWcPairHintError,
    updateWcStatusPill,
    wcLifecycle,
    resolveWcMetadata,
    reconnectWcRelayerIfNeeded,
    extractWcPairingUri,
    isLegacyWcV1Uri,
    wcSessionStore,
    buildWcRequestVm,
    renderWcCards,
    renderWcSessions,
    getWcWalletRef,
    getActiveWalletWcSessions,
    wcSessionOps,
    cleanupWalletConnectForDeletedWalletAsync
  };
}
