// Domain 层 · WalletConnect 核心（原 src/app/legacy/modules/wc-core.mjs 的最终落点）。
// 只保留：双语文案选择、钱包视图整形、视图模型推给 Preact、会话钱包缓存与生命周期接线。
// SDK 生命周期/超时/元数据/会话钱包缓存实现 → src/infra/walletconnect/（经 ports.getInfra 注入，Domain 不 import Infra）；
// 配对/归属/队列/裁决/计划/会话运维 → 同层 wc-pairing / wc-session / wc-request / wc-request-flow；
// 真实签名 → src/chains/*/wc-ports.mjs + wc-signer.mjs（由 ports 注入）。私钥不经过本模块。
//
// 分层：本模块零 DOM、零全局 —— 所有视图落笔经 ports.ui 交给 Preact 外壳 / 旧表面组合根。
// 宿主能力（getState / t / showToast / config / getContracts / getInfra / openSheet …）由
// store/wc-host.mjs 在求值时通过 createWcCoreFeature(ports) 注入；模块求值不再发布任何全局桥。
import * as wcPairing from './wc-pairing.ts';
import * as wcSession from './wc-session.ts';
import * as wcRequest from './wc-request.ts';
import * as wcRequestFlow from './wc-request-flow.ts';
import type { WcPendingRequestLike, WcSessionWalletStoreLike } from './wc-session.ts';
import type { EvmChainEntry, WcRequestVm } from './wc-request.ts';

/** 待处理提案（只读子集）。 */
export interface WcPendingProposalLike {
  id?: unknown;
  [key: string]: unknown;
}

/** SDK 客户端（本模块只用到会话查询与活动会话列表）。 */
export interface WcCoreClient {
  session?: { get(topic: string): unknown };
  getActiveSessions?(): unknown;
  [key: string]: unknown;
}

/** 钱包状态（wc 段必存在：与旧实现一致，缺 wc 即视为宿主装配错误）。 */
export interface WcCoreStateLike {
  lang?: string;
  wc: {
    projectId?: string;
    client?: WcCoreClient | null;
    pendingRequest?: WcPendingRequestLike | null;
    pendingProposal?: WcPendingProposalLike | null;
    _returnToDAppOnProposalDone?: boolean;
    [key: string]: unknown;
  };
  getActiveWallet?: () => unknown;
  [key: string]: unknown;
}

/** 配置端口（projectId / 超时 / 会话缓存键 / 双语文案表）。 */
export interface WcCoreConfig {
  timeoutMs?: number;
  wcHost?: unknown;
  sdkUrl?: unknown;
  defaultProjectId?: string;
  jsQrScriptUrl?: unknown;
  sessionWalletsStorageKey?: string;
  uiText?: Record<string, unknown>;
}

/** contracts 端口（本模块只读链配置与地址/凭证）。 */
export interface WcCoreContracts {
  EVM_CHAINS?: Record<string, EvmChainEntry>;
  resolveWalletEvmSender?: (wallet: unknown) => unknown;
  getWalletNearSignerCredentials?: (wallet: unknown) => Record<string, unknown> | null | undefined;
  ensureWalletSigningKeysAsync?: (wallet: unknown) => Promise<unknown>;
  requestNearMpcChainSignature?: (args: Record<string, unknown>) => Promise<unknown>;
  nearRpcPostAsync?: (payload: unknown, timeoutMs?: number) => Promise<unknown>;
  [key: string]: unknown;
}

/** SDK 客户端（Infra 生命周期 ensure 的返回面：配对与批/拒会话）。 */
export interface WcSdkSessionLike {
  topic?: string;
  [key: string]: unknown;
}
export interface WcSdkClientLike {
  core: { pairing: { pair(args: { uri: string }): Promise<unknown> } };
  approveSession(args: { id: unknown; namespaces: Record<string, unknown> }): Promise<WcSdkSessionLike | null>;
  rejectSession(args: { id: unknown; reason: { code: number; message: string } }): Promise<unknown>;
  [key: string]: unknown;
}

/** SDK 生命周期实例（Infra 实现）。 */
export interface WcLifecycleLike {
  reconnectIfNeeded(): unknown;
  ensure(projectId: string): Promise<WcSdkClientLike | null>;
  clearProposalTimer(): void;
  startProposalTimer(): void;
}

/** Infra 出口（组合根注入；缺模块显式失败，不静默降级）。 */
export interface WcInfraLike {
  createWcClientLifecycle(input: Record<string, unknown>): WcLifecycleLike;
  wcWithTimeout(promise: Promise<unknown>, ms: number, message: string): Promise<unknown>;
  resolveWcMetadata(location: unknown): unknown;
  createWcSessionWalletStore(input: Record<string, unknown>): WcSessionWalletStoreLike;
  loadWcQrModule(input: Record<string, unknown>): Promise<unknown>;
  [key: string]: unknown;
}

/** Preact 侧 sheet 桥（提示条/状态胶囊/请求卡）。 */
export interface WcSheetTextLike {
  describeError(err: unknown, lang: 'zh' | 'en', fbZh?: string, fbEn?: string): string;
  describeCodeError(error: unknown, lang: 'zh' | 'en'): string;
  buildRequestText(vm: unknown, lang: 'zh' | 'en'): { highRisk?: unknown };
}
export interface WcSheetLike {
  request: (vm: unknown) => void;
  hint?: (pair: unknown) => void;
  status?: (pair: unknown) => void;
  text?: WcSheetTextLike;
}

/** UI 钩子（未实现的钩子静默跳过）。 */
export interface WcCoreUiPorts {
  sheet?: (() => WcSheetLike | null) | null;
  isSheetOpen?: () => boolean;
  renderProposalPanel?: (data: unknown, visible?: boolean) => void;
  toggleRequestCard?: (visible: boolean) => void;
  hasSessionsPane?: () => boolean;
  renderSessionsPanel?: (data: unknown) => void;
  [key: string]: unknown;
}

/** 宿主端口（组合根在求值时注入）。 */
export interface WcCorePorts {
  getState: () => WcCoreStateLike;
  t: (zh: string, en: string) => string;
  showToast: (...args: unknown[]) => void;
  getContracts?: (() => WcCoreContracts | null) | null;
  config?: WcCoreConfig;
  getInfra?: (() => WcInfraLike | null) | null;
  getLocation?: (() => unknown) | null;
  openSheet: (id: string) => void;
  renderHeaderAndHero: (...args: unknown[]) => void;
  approveWcProposal?: () => Promise<void>;
  rejectWcProposal?: () => void;
  getWcDomain?: (() => WcDomainSurface | null) | null;
  loadScriptOnce?: unknown;
  ui?: WcCoreUiPorts;
}

/** 会话运维能力（wc-session.createWcSessionOps 的返回面）。 */
export interface WcSessionOpsLike {
  bindSessionWallet(topic: unknown, walletId: unknown): void;
  disconnectSession(topic: string): Promise<void>;
  cleanupForDeletedWallet(wallet: unknown, opts?: { deletedActive?: boolean }): Promise<void>;
}

/** 同层 WC 能力的窄接口（WC_DOMAIN 与测试覆盖口共用）。 */
export interface WcDomainSurface {
  extractPairingUri(rawInput: unknown): string;
  isLegacyPairingUri(uri: unknown): boolean;
  normalizeTopicWalletMap(raw: unknown): Record<string, string>;
  pruneTopicWalletMap(mapping: unknown, liveTopics: unknown): { map: Record<string, string>; removedTopics: string[] };
  filterSessionsForWallet(sessions: unknown, walletRef: unknown, mapping?: unknown): unknown[];
  buildWcRequestVm(input: Record<string, unknown>): WcRequestVm;
  planProposalNamespaces(input: Record<string, unknown>): Record<string, unknown>;
  createWcSessionOps(input: Record<string, unknown>): WcSessionOpsLike;
  createWcRequestFlow(input: Record<string, unknown>): {
    approveRequest(opts?: { setBusy?: ((busy: boolean) => void) | null }): Promise<void>;
    rejectRequest(): Promise<void>;
  };
  [key: string]: unknown;
}

/** wc-core 暴露给同层编排（wc-flow）的能力面。 */
export interface WcCoreFeature {
  wcApproval: { proposal: boolean; request: boolean };
  getWcInfra(): WcInfraLike;
  withWcTimeout(promise: Promise<unknown>, ms: number, message: string): Promise<unknown>;
  requireWcDomain(feature: string): WcDomainSurface;
  wcLang(): 'zh' | 'en';
  wcErrorText(err: unknown, fbZh: string, fbEn: string): string;
  wcCodeErrorText(error: unknown): string;
  setWcPairHint(zh?: unknown, en?: unknown, tone?: unknown): void;
  setWcPairHintError(err: unknown, fbZh: string, fbEn: string): void;
  updateWcStatusPill(zh?: unknown, en?: unknown, ok?: boolean): void;
  wcLifecycle(): WcLifecycleLike;
  resolveWcMetadata(): unknown;
  reconnectWcRelayerIfNeeded(): unknown;
  extractWcPairingUri(rawInput: unknown): string;
  isLegacyWcV1Uri(uri: unknown): boolean;
  wcSessionStore(): WcSessionWalletStoreLike;
  buildWcRequestVm(): WcRequestVm;
  renderWcCards(): void;
  renderWcSessions(): void;
  getWcWalletRef(wallet: unknown): wcSession.WalletRef;
  getActiveWalletWcSessions(walletOverride?: unknown): unknown[];
  wcSessionOps(): WcSessionOpsLike;
  cleanupWalletConnectForDeletedWalletAsync(wallet: unknown, deletedActive?: boolean): Promise<void>;
}

/** 同层 WalletConnect 能力的唯一命名空间（surface 的 requireWcDomain 默认来源）。 */
export const WC_DOMAIN = Object.freeze({ ...wcPairing, ...wcSession, ...wcRequest, ...wcRequestFlow });

/** 审批在途标志（wc-flow 写、本模块视图模型读，保证按钮禁用与文案同源；全进程一份）。 */
export const wcApproval = { proposal: false, request: false };

let _wcDomainOverride: WcDomainSurface | null = null;

/** 过渡期 Domain 覆盖口：测试经 ports.getWcDomain 或 setWcDomainPort 注入同名能力。 */
export function setWcDomainPort(override: unknown): void {
  _wcDomainOverride = override && typeof override === 'object' ? override as WcDomainSurface : null;
}

/**
 * 创建 WalletConnect 核心能力。
 *
 * @param ports
 *   getState / t / showToast / getContracts / config / getInfra / getLocation /
 *   openSheet / renderHeaderAndHero / approveWcProposal / rejectWcProposal /
 *   getWcDomain? / ui: { sheet, isSheetOpen, renderProposalPanel, toggleRequestCard,
 *                        hasSessionsPane, renderSessionsPanel }
 * @returns 与迁移前 WC_CORE_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createWcCoreFeature(ports: WcCorePorts = {} as WcCorePorts): WcCoreFeature {
  const p = (ports && typeof ports === 'object' ? ports : {}) as WcCorePorts;
  const ui = p.ui && typeof p.ui === 'object' ? p.ui : {};
  let wcLifecycleInstance: WcLifecycleLike | null = null;
  let wcSessionStoreInstance: WcSessionWalletStoreLike | null = null;
  let wcSessionOpsInstance: WcSessionOpsLike | null = null;

  const getState = (): WcCoreStateLike => p.getState();
  const t = (zh: string, en: string): string => p.t(zh, en);
  const showToast = (...args: unknown[]): void => p.showToast(...args);
  const getContracts = (): WcCoreContracts | null => (typeof p.getContracts === 'function' ? p.getContracts() : null);
  const config = (): WcCoreConfig => p.config || {};
  const openSheet = (id: string): void => p.openSheet(id);
  const renderHeaderAndHero = (...args: unknown[]): void => p.renderHeaderAndHero(...args);
  const getLocation = (): unknown => (typeof p.getLocation === 'function' ? p.getLocation() : null);

  /** Infra 出口：由组合根注入（缺模块显式失败，不静默降级）。 */
  function getWcInfra(): WcInfraLike {
    const injected = typeof p.getInfra === 'function' ? p.getInfra() : null;
    if (!injected || typeof injected.createWcClientLifecycle !== 'function') {
      const err = new Error(t('WalletConnect 基础设施不可用，请更新应用后重试', 'WalletConnect infrastructure unavailable; please update the app')) as Error & { code: string };
      err.code = 'WC_INFRA_UNAVAILABLE';
      throw err;
    }
    return injected;
  }

  function withWcTimeout(promise: Promise<unknown>, ms: number, message: string): Promise<unknown> {
    return getWcInfra().wcWithTimeout(promise, ms, message);
  }

  /** 同层域能力解析：允许测试经 ports.getWcDomain 或 setWcDomainPort 整体覆盖。 */
  function requireWcDomain(feature: string): WcDomainSurface {
    const portOverride = typeof p.getWcDomain === 'function' ? p.getWcDomain() : null;
    const override = portOverride || _wcDomainOverride;
    const ns: unknown = override && typeof override === 'object' ? override : WC_DOMAIN;
    if (typeof ns !== 'object' || ns === null) {
      const err = new Error(t('WalletConnect 模块不可用，请更新应用后重试', 'WalletConnect module unavailable; please update the app')) as Error & { code: string; feature?: string };
      err.code = 'WC_DOMAIN_UNAVAILABLE';
      err.feature = feature;
      throw err;
    }
    return ns as unknown as WcDomainSurface;
  }

  function wcLang(): 'zh' | 'en' {
    const st = getState();
    return st && st.lang === 'en' ? 'en' : 'zh';
  }

  /** Preact 侧唯一落笔入口（bundle 内模块发布到独立全局键）；缺桥只降级文案，绝不重建第二份渲染。 */
  function wcSheet(): WcSheetLike | null {
    const sheet = typeof ui.sheet === 'function' ? ui.sheet() : null;
    return sheet && typeof sheet.request === 'function' ? sheet : null;
  }

  /** 当前语言错误文案（toast 用）。 */
  function wcErrorText(err: unknown, fbZh: string, fbEn: string): string {
    const sheet = wcSheet();
    return sheet && sheet.text ? sheet.text.describeError(err, wcLang(), fbZh, fbEn) : t(fbZh, fbEn);
  }

  function wcCodeErrorText(error: unknown): string {
    const sheet = wcSheet();
    return sheet && sheet.text ? sheet.text.describeCodeError(error, wcLang()) : t('该请求已被拒绝', 'Request rejected');
  }

  /** 提示条/状态胶囊一律推双语对，语言切换由 Preact 的 `useLang()` 重绘。 */
  function setWcPairHint(zh: unknown = '', en: unknown = '', tone: unknown = ''): void {
    const sheet = wcSheet();
    const pair = (zh && typeof zh === 'object' ? zh : { zh: String(zh || ''), en: String(en || '') }) as { zh?: unknown; en?: unknown };
    if (sheet && sheet.hint) sheet.hint({ zh: pair.zh, en: pair.en, tone: tone || '' });
  }

  function setWcPairHintError(err: unknown, fbZh: string, fbEn: string): void {
    const sheet = wcSheet();
    const pair = sheet && sheet.text
      ? { zh: sheet.text.describeError(err, 'zh', fbZh, fbEn), en: sheet.text.describeError(err, 'en', fbZh, fbEn) }
      : { zh: t(fbZh, fbEn), en: t(fbZh, fbEn) };
    setWcPairHint(pair, '', 'error');
  }

  function updateWcStatusPill(zh: unknown, en?: unknown, ok = false): void {
    const sheet = wcSheet();
    const pair = (zh && typeof zh === 'object' ? zh : { zh: String(zh || '--'), en: String(en || '--') }) as { zh?: unknown; en?: unknown };
    if (sheet && sheet.status) sheet.status({ zh: pair.zh, en: pair.en, ok: Boolean(ok) });
  }

  /** SDK 生命周期实例（唯一实现在 Infra）：本模块只注入状态、Domain、缓存与视图钩子。 */
  function wcLifecycle(): WcLifecycleLike {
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
          status: (pair: { zh?: unknown; en?: unknown }, ok?: boolean) => updateWcStatusPill(pair, '', ok),
          pairHint: (pair: { zh?: unknown; en?: unknown }, tone?: unknown) => setWcPairHint(pair, '', tone),
          toast: (pair: { zh: string; en: string }) => showToast(t(pair.zh, pair.en)),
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

  function resolveWcMetadata(): unknown {
    return getWcInfra().resolveWcMetadata(getLocation());
  }

  /** 前台/网络恢复时重开中继通道（Infra 生命周期）：失败则拆旧客户端重新初始化。 */
  function reconnectWcRelayerIfNeeded(): unknown {
    return wcLifecycle().reconnectIfNeeded();
  }

  /** 配对 URI 提取：唯一实现在 Domain（wc-pairing.ts）。 */
  function extractWcPairingUri(rawInput: unknown): string {
    return requireWcDomain('extractWcPairingUri').extractPairingUri(rawInput);
  }

  function isLegacyWcV1Uri(uri: unknown): boolean {
    return requireWcDomain('isLegacyWcV1Uri').isLegacyPairingUri(uri);
  }

  /** 会话钱包缓存（唯一实现在 Infra）：归一化/剪枝规则由 Domain 注入。 */
  function wcSessionStore(): WcSessionWalletStoreLike {
    if (!wcSessionStoreInstance) {
      const domain = requireWcDomain('wcSessionStore');
      wcSessionStoreInstance = getWcInfra().createWcSessionWalletStore({
        storageKey: config().sessionWalletsStorageKey,
        normalize: (raw: unknown) => domain.normalizeTopicWalletMap(raw),
        prune: (map: unknown, live: unknown) => domain.pruneTopicWalletMap(map, live)
      });
    }
    return wcSessionStoreInstance;
  }

  /** 请求审批卡视图模型（Domain 唯一实现）：原始方法/参数 + 会话链/对端名 + 原生币金额与符号。 */
  function buildWcRequestVm(): WcRequestVm {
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

  function renderWcCards(): void {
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

  function renderWcSessions(): void {
    // 先做「面板是否可渲染」判定，再计算会话列表（与迁移前短路顺序一致，避免多余缓存剪枝）。
    if (typeof ui.hasSessionsPane === 'function' && !ui.hasSessionsPane()) return;
    if (typeof ui.renderSessionsPanel !== 'function') return;
    ui.renderSessionsPanel({ sessions: getActiveWalletWcSessions(), isEn: wcLang() === 'en' });
  }

  function getWcWalletEvmLower(wallet: unknown): string {
    const contracts = getContracts();
    const w = (wallet || {}) as Record<string, unknown>;
    const addr = (wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function' ? contracts.resolveWalletEvmSender(wallet) : '')
      || (wallet && (w.mpcEvmAddress || w.evmAddress)) || '';
    return String(addr).trim().toLowerCase();
  }

  /** 钱包视图（只有 id/地址/账户名，绝无密钥）：交给 Domain 做归属判定。 */
  function getWcWalletRef(wallet: unknown): wcSession.WalletRef {
    const contracts = getContracts();
    const w = (wallet || {}) as Record<string, unknown>;
    const nearCreds = ((wallet && contracts && typeof contracts.getWalletNearSignerCredentials === 'function'
      ? contracts.getWalletNearSignerCredentials(wallet)
      : {}) || {}) as Record<string, unknown>;
    return {
      walletId: wallet ? String(w.id || '') : '',
      evmAddress: getWcWalletEvmLower(wallet),
      solAddress: wallet ? String(w.solAddress || '').trim() : '',
      nearAccountId: wallet ? String(nearCreds.accountId || w.nearNamedAccount || w.nearAddress || '').trim() : ''
    };
  }

  function getActiveWalletWcSessions(walletOverride?: unknown): unknown[] {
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

  /** 会话运维唯一实现在 Domain（wc-session.ts）：断开单个会话 / 删除钱包时清理会话与待处理请求。 */
  function wcSessionOps(): WcSessionOpsLike {
    if (!wcSessionOpsInstance) {
      wcSessionOpsInstance = requireWcDomain('wcSessionOps').createWcSessionOps({
        getState,
        getClient: () => {
          const st = getState();
          return st && st.wc ? st.wc.client : null;
        },
        getWalletRef: getWcWalletRef,
        store: wcSessionStore(),
        messages: { disconnected: config().uiText ? (config().uiText as Record<string, unknown>).disconnectedSession : ['已断开 DApp 连接', 'Disconnected'] },
        ui: {
          renderCards: renderWcCards,
          renderSessions: renderWcSessions,
          renderHeaderAndHero,
          toast: (pair: { zh: string; en: string }) => showToast(t(pair.zh, pair.en))
        }
      });
    }
    return wcSessionOpsInstance;
  }

  async function cleanupWalletConnectForDeletedWalletAsync(wallet: unknown, deletedActive = false): Promise<void> {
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
