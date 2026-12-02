// 原 src/parts/ui-controller/229-walletconnect-core.part.js（273 行）→ ESM 唯一实现。
// 只保留：双语文案选择、钱包视图整形、视图模型推给 Preact、会话钱包缓存与生命周期接线。
// SDK 生命周期/超时/元数据/会话钱包缓存 → src/infra/walletconnect/；配对/归属/队列/裁决/计划/会话运维
// → src/domain/wallet/wc-*.mjs；真实签名 → src/chains/*/wc-ports.mjs + wc-signer.mjs。私钥不经过本模块。
//
// 宿主依赖（getState / getContracts / t / showToast / $ / openSheet / renderHeaderAndHero /
// safeRequire / loadScriptOnce / config 常量 / 230 的审批入口）由 229 分片薄桥在首次调用时注入。

let _host = null;
let _wcLifecycle = null;
let _wcSessionStore = null;
let _wcSessionOps = null;
let _wcBridge = null;

/** 审批在途标志（230 的审批流程写，229 的视图模型读，保证按钮禁用与文案同源）。 */
export const wcApproval = { proposal: false, request: false };

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindWalletConnectCoreHost(host) {
  const next = host && typeof host === 'object' ? host : null;
  // 同一份宿主对象重复注入是热路径（每次桥调用都会 bind），只有换宿主才重置单例缓存。
  if (next === _host) return;
  _host = next;
  _wcLifecycle = null;
  _wcSessionStore = null;
  _wcSessionOps = null;
  _wcBridge = null;
}

function host() {
  if (!_host) throw new Error('WC_CORE_HOST_MISSING');
  return _host;
}

const getState = () => host().getState();
const t = (zh, en) => host().t(zh, en);
const showToast = (...args) => host().showToast(...args);
const $ = (id) => host().$(id);
const openSheet = (id) => host().openSheet(id);
const renderHeaderAndHero = (...args) => host().renderHeaderAndHero(...args);
const getContracts = () => (typeof host().getContracts === 'function' ? host().getContracts() : null);
const config = () => host().config || {};

/** Infra 出口：浏览器取 NearCAInfra bundle，Node 旧测试/构建走 safeRequire；缺模块显式失败，不静默降级。 */
export function getWcInfra() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const infraKey = 'Near' + 'CAInfra';
  const injected = typeof host().getInfra === 'function' ? host().getInfra() : null;
  const mod = injected || (g && g[infraKey]) || host().safeRequire('./infra.js');
  if (!mod || typeof mod.createWcClientLifecycle !== 'function') {
    const err = new Error(t('WalletConnect 基础设施不可用，请更新应用后重试', 'WalletConnect infrastructure unavailable; please update the app'));
    err.code = 'WC_INFRA_UNAVAILABLE';
    throw err;
  }
  return mod;
}

export function withWcTimeout(promise, ms, message) {
  return getWcInfra().wcWithTimeout(promise, ms, message);
}

/** Domain/Chains 模块桥唯一实现：src/infra/walletconnect/module-bridge.mjs（浏览器走 NearCAExecution，Node 走 safeRequire）。 */
function wcModuleBridge() {
  if (_wcBridge) return _wcBridge;
  _wcBridge = getWcInfra().createWcModuleBridge({
    host: typeof globalThis !== 'undefined' ? globalThis : null,
    requireModule: host().safeRequire,
    errorText: (code) => (code === 'WC_DOMAIN_UNAVAILABLE'
      ? t('WalletConnect 模块不可用，请更新应用后重试', 'WalletConnect module unavailable; please update the app')
      : t('WalletConnect 签名模块不可用，请更新应用后重试', 'WalletConnect signer unavailable; please update the app'))
  });
  return _wcBridge;
}

export function requireWcDomain(feature) {
  return wcModuleBridge().requireDomain(feature);
}

export function requireWcChains(feature) {
  return wcModuleBridge().requireChains(feature);
}

export function wcLang() {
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
export function wcErrorText(err, fbZh, fbEn) {
  const sheet = wcSheet();
  return sheet && sheet.text ? sheet.text.describeError(err, wcLang(), fbZh, fbEn) : t(fbZh, fbEn);
}

export function wcCodeErrorText(error) {
  const sheet = wcSheet();
  return sheet && sheet.text ? sheet.text.describeCodeError(error, wcLang()) : t('该请求已被拒绝', 'Request rejected');
}

/** 提示条/状态胶囊一律推双语对，语言切换由 Preact 的 `useLang()` 重绘。 */
export function setWcPairHint(zh = '', en = '', tone = '') {
  const sheet = wcSheet();
  const pair = zh && typeof zh === 'object' ? zh : { zh: String(zh || ''), en: String(en || '') };
  if (sheet && sheet.hint) sheet.hint({ zh: pair.zh, en: pair.en, tone: tone || '' });
}

export function setWcPairHintError(err, fbZh, fbEn) {
  const sheet = wcSheet();
  const pair = sheet && sheet.text
    ? { zh: sheet.text.describeError(err, 'zh', fbZh, fbEn), en: sheet.text.describeError(err, 'en', fbZh, fbEn) }
    : { zh: t(fbZh, fbEn), en: t(fbZh, fbEn) };
  setWcPairHint(pair, '', 'error');
}

export function updateWcStatusPill(zh, en, ok = false) {
  const sheet = wcSheet();
  const pair = zh && typeof zh === 'object' ? zh : { zh: String(zh || '--'), en: String(en || '--') };
  if (sheet && sheet.status) sheet.status({ zh: pair.zh, en: pair.en, ok: Boolean(ok) });
}

/** SDK 生命周期实例（唯一实现在 Infra）：本模块只注入状态、Domain、缓存与视图钩子。 */
export function wcLifecycle() {
  if (!_wcLifecycle) {
    _wcLifecycle = getWcInfra().createWcClientLifecycle({
      timeoutMs: config().timeoutMs,
      sdk: { host: config().wcHost, url: config().sdkUrl, loadScript: host().loadScriptOnce },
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
        isSheetOpen: () => Boolean($('sheet-walletconnect')?.classList?.contains('open'))
      }
    });
  }
  return _wcLifecycle;
}

export function resolveWcMetadata() {
  return getWcInfra().resolveWcMetadata(typeof location !== 'undefined' ? location : null);
}

/** 前台/网络恢复时重开中继通道（Infra 生命周期）：失败则拆旧客户端重新初始化。 */
export function reconnectWcRelayerIfNeeded() {
  return wcLifecycle().reconnectIfNeeded();
}

/** 配对 URI 提取：唯一实现在 Domain（wc-pairing.mjs）。 */
export function extractWcPairingUri(rawInput) {
  return requireWcDomain('extractWcPairingUri').extractPairingUri(rawInput);
}

export function isLegacyWcV1Uri(uri) {
  return requireWcDomain('isLegacyWcV1Uri').isLegacyPairingUri(uri);
}

/** 会话钱包缓存（唯一实现在 Infra）：归一化/剪枝规则由 Domain 注入。 */
export function wcSessionStore() {
  if (!_wcSessionStore) {
    const domain = requireWcDomain('wcSessionStore');
    _wcSessionStore = getWcInfra().createWcSessionWalletStore({
      storageKey: config().sessionWalletsStorageKey,
      normalize: (raw) => domain.normalizeTopicWalletMap(raw),
      prune: (map, live) => domain.pruneTopicWalletMap(map, live)
    });
  }
  return _wcSessionStore;
}

/** 请求审批卡视图模型（Domain 唯一实现）：原始方法/参数 + 会话链/对端名 + 原生币金额与符号。 */
export function buildWcRequestVm() {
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

export function renderWcCards() {
  const st = getState();
  const fwKey = 'Near' + 'CAFramework';
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const fw = (typeof window !== 'undefined' && window[fwKey]) || (g && g[fwKey]);
  const pCard = $('wc-proposal-card');
  const p = st.wc.pendingProposal;
  if (pCard && fw && typeof fw.mountWcProposalPanel === 'function') {
    fw.mountWcProposalPanel(pCard, p
      ? { proposal: p, approving: Boolean(wcApproval.proposal), isEn: st.lang === 'en', onApprove: host().approveWcProposal, onReject: host().rejectWcProposal }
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

export function renderWcSessions() {
  const listEl = $('wc-sessions-list');
  if (!listEl) return;
  const fwKey = 'Near' + 'CAFramework';
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  const fw = (typeof window !== 'undefined' && window[fwKey]) || (g && g[fwKey]);
  if (!fw || typeof fw.mountWcSessionsPanel !== 'function') return;
  fw.mountWcSessionsPanel(listEl, { sessions: getActiveWalletWcSessions(), isEn: wcLang() === 'en' });
}

function getWcWalletEvmLower(wallet) {
  const contracts = getContracts();
  const addr = (wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function' ? contracts.resolveWalletEvmSender(wallet) : '')
    || (wallet && (wallet.mpcEvmAddress || wallet.evmAddress)) || '';
  return String(addr).trim().toLowerCase();
}

/** 钱包视图（只有 id/地址/账户名，绝无密钥）：交给 Domain 做归属判定。 */
export function getWcWalletRef(wallet) {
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

export function getActiveWalletWcSessions(walletOverride) {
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
export function wcSessionOps() {
  if (!_wcSessionOps) {
    _wcSessionOps = requireWcDomain('wcSessionOps').createWcSessionOps({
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
  return _wcSessionOps;
}

export async function cleanupWalletConnectForDeletedWalletAsync(wallet, deletedActive = false) {
  return wcSessionOps().cleanupForDeletedWallet(wallet, { deletedActive });
}

export const WC_CORE_API = {
  bindWalletConnectCoreHost,
  wcApproval,
  getWcInfra,
  withWcTimeout,
  requireWcDomain,
  requireWcChains,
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

const BRIDGE_KEY = 'Near' + 'CAWalletConnectCore';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = WC_CORE_API;
}
