// Domain 层 · 内置 DApp 浏览器的会话、请求分发与审批编排（纯编排：无 DOM、无 localStorage、无私钥）。
// 安全红线：只接触地址级钱包视图（walletView / walletRef），永不接收私钥或助记词；
// 签名类请求经 buildDappWcInvocation 授权裁决 + 弹窗审批 + 设备安全验证，再走注入的 WC 签名端口（Chains）。
//
// 类型口径：会话状态、桥接端口与委托函数只补类型；请求/计划对象形状沿用 wc-request.ts 的判别联合。
import {
  sanitizeDappUrl, resolveTrustedDappOrigin, resolveActiveEvmChain, toEvmChainList,
  resolvePageChangedState, buildInjectedProviderConfig, classifyDappMethod,
  buildDappWcInvocation, dappRpcError, serializeDappError
} from './dapp-policy.mjs';
import {
  createDappConnectionState, makeDappConnectionKey, markOriginConnected, markOriginDisconnected,
  disconnectOriginEverywhere, disconnectWalletOrigins, clearWalletConnections,
  isOriginConnected, isOriginDisconnected, connectedNamespacesFor,
  listConnectedOrigins, filterDappCatalog, isCatalogOrigin
} from './dapp-connections.mjs';
import { buildAccountsChangedEvents, buildDisconnectEvents, toDappWalletRef, buildApprovalDetails } from './dapp-context.mjs';
import { adaptDappResult, buildNearFinalExecutionOutcome } from './dapp-results.mjs';
import { pickCachedNearAccountName, mergeNearAccountLists } from './dapp-accounts.mjs';
import { runWcRequest } from './wc-request.ts';
import type { EvmChainEntry, WalletRefInput, WcEvent, WcRequestPlan, WcRequestPorts, WcRunResult, WcSessionLike } from './wc-request.ts';

const SIGNING_KEY_HYDRATE_TIMEOUT_MS = 5000;

/** 已连接来源视图（书签页列表行）。 */
export interface ConnectedOriginView {
  origin: string;
  host: string;
  badges: string;
}

/**
 * 同层 .mjs 端口在本模块调用点的窄接口断言：
 * 这些模块保持 JS（checkJs:false，默认参数会被推断成 never[]/null），
 * 因此在这里一次性声明真实入参/返回形状，实现体内不再散落断言。
 */
const makeConnState = createDappConnectionState as (raw: unknown) => DappConnectionState;
const buildAccountEvents = buildAccountsChangedEvents as (input: {
  evmAddress?: string;
  solAddress?: string;
  nearAccountId?: string;
  connectedNamespaces?: readonly string[];
}) => Array<[string, string, string]>;
const buildDisconnectEvts = buildDisconnectEvents as () => Array<[string, string, string]>;
const listConnected = listConnectedOrigins as (connectedSet: Set<string>, walletId: string) => ConnectedOriginView[];
const buildInvocation = buildDappWcInvocation as (input: {
  request?: Record<string, unknown>;
  origin?: string;
  url?: string;
  walletRef?: WalletRefInput;
  walletId?: string;
  connectedNamespaces?: readonly string[];
  evmChains?: readonly EvmChainEntry[];
  evmChainId?: number;
  solanaChain?: string;
  nearChain?: string;
  codecs?: unknown;
}) => DappWcInvocation | { ok: false; error: { code: number; message: string } };
const buildDetails = buildApprovalDetails as (input: {
  plan?: WcRequestPlan;
  origin?: string;
  method?: string;
  account?: string;
  approval?: unknown;
}) => DappApprovalDetails;
const adaptResult = adaptDappResult as (input: { namespace: string; method: string; result: unknown; codecs?: unknown }) => unknown;
const buildNearOutcome = buildNearFinalExecutionOutcome as (input: { accountId: string; receiverId: string; rawOutcome: unknown }) => unknown;
const resolveTrusted = resolveTrustedDappOrigin as (input: {
  nativeOrigin?: unknown;
  nativeUrl?: unknown;
  currentOrigin?: string;
  currentUrl?: string;
  nativeOpen?: boolean;
  sanitize?: (raw: unknown) => string | null;
}) => TrustedDappOrigin | null;
const buildInjectedConfig = buildInjectedProviderConfig as (input: {
  authorizedOrigin?: string;
  evmAddress?: string;
  solAddress?: string;
  nearAccountId?: string;
  nearPublicKey?: string;
  chainId?: number | string;
  connectedNamespaces?: readonly string[];
}) => unknown;

/** 地址级钱包视图（不含密钥；签名/密钥字段绝不进入本流程）。 */
export interface DappWalletView {
  id?: string;
  name?: string;
  evmAddress?: string;
  mpcEvmAddress?: string;
  solAddress?: string;
  nearAddress?: string;
  nearNamedAccount?: string;
  nearAccountId?: string;
  nearPublicKey?: string;
  hasMnemonic?: boolean;
  discoveredNearAccounts?: unknown;
  [key: string]: unknown;
}

/** 审批弹窗明细（buildApprovalDetails 的展示形状）。 */
export interface DappApprovalDetails {
  origin?: string;
  method?: string;
  account?: string;
  kind?: string;
  chainLabel?: string;
  summary?: string;
  isHighRisk?: boolean;
  riskWarning?: string;
  requireSecondConfirm?: boolean;
  [key: string]: unknown;
}

/** 待审批请求（resolve 由 Domain 持有，UI 只调用 confirm/reject）。 */
export interface DappPendingApproval {
  details: DappApprovalDetails;
  resolve: (accepted?: unknown) => void | Promise<void>;
}

/** 浏览器编排会话状态（非敏感，可整体交给 store 持久化）。 */
export interface DappBrowserSession {
  chainFilter: string;
  activeEvmChainKey: string;
  connectedOrigins: Set<string>;
  disconnectedOrigins: Set<string>;
  pendingApproval: DappPendingApproval | null;
  boundPlugin: unknown;
  nativeOpen: boolean;
  currentUrl: string;
  currentOrigin: string;
}

/** 连接状态（Set 由 dapp-connections 产生）。 */
export interface DappConnectionState {
  connected: Set<string>;
  disconnected: Set<string>;
}

/** 来源连接持久化端口（localStorage 由调用方注入）。 */
export interface DappOriginStore {
  load(): unknown;
  save(state: { connected: string[]; disconnected: string[] }): void;
}

/** 原生桥（Capacitor WebView 注入；DOM 不在 Domain）。 */
export interface DappBridge {
  available(): boolean;
  emitProviderEvent(namespace: string, name: string, payload: unknown): void;
  setOverlayVisible(visible: boolean): Promise<unknown> | unknown;
  sendResponse(message: { id: unknown; result?: unknown; error?: unknown }): Promise<unknown> | unknown;
  openUrl(options: { url: string; injectedScript: string }): Promise<unknown> | unknown;
}

/** .near 账户发现端口（冷却与缓存由调用方管理）。 */
export interface DappAccountDiscovery {
  isCoolingDown(walletId: string): boolean;
  fetchFastNearAccountIds(publicKey: string): Promise<unknown>;
  discover(options: { sources: Array<() => Promise<unknown> | unknown> }): Promise<unknown>;
  clear(walletId: string): void;
  markEmpty(walletId: string): void;
}

/** DApp 目录条目（只用于 isCatalogOrigin / 过滤展示）。 */
export type DappCatalogEntry = Record<string, unknown>;

/** UI 回调集合（未实现的回调由 callUi 静默忽略）。 */
export interface DappBrowserUi {
  [key: string]: unknown;
}

/** 可信来源（URL + origin）。 */
export interface TrustedDappOrigin {
  origin: string;
  url: string;
}

/** 授权通过的 WC 调用（buildDappWcInvocation 成功形状）。 */
export interface DappWcInvocation {
  ok: true;
  origin: string;
  url: string;
  namespace: string;
  method: string;
  wcMethod: string;
  walletRef: WalletRefInput;
  mappedWalletId: string;
  evmChains: EvmChainEntry[];
  event: WcEvent;
  session: WcSessionLike;
}

/** 方法分类（classifyDappMethod 返回形状）。 */
export interface DappMethodClass {
  namespace: string;
  method: string;
  wcMethod: string;
  kind: string;
}

/** 浏览器编排依赖（storage/bridge/discovery/signing/ui 全部由调用方注入）。 */
export interface DappBrowserDeps {
  session?: DappBrowserSession;
  getWalletId?: () => string;
  getWalletView?: () => DappWalletView | null;
  getOriginStore?: (forceReload?: boolean) => DappOriginStore | null;
  getBridge?: () => DappBridge | null;
  getAccountDiscovery?: () => DappAccountDiscovery | null;
  getCodecs?: () => unknown;
  getEvmChains?: () => Record<string, EvmChainEntry> | null;
  getCatalog?: () => DappCatalogEntry[];
  isLocalDevHost?: () => boolean;
  ensureBridgeListeners?: () => void;
  ensureSigningKeys?: () => Promise<unknown> | unknown;
  discoverNearAccountsByPublicKey?: ((publicKey: string) => Promise<unknown>) | null;
  onNearAccountHydrated?: (info: { namedAccount: string; discovered: unknown; checked: boolean }) => void;
  decodeEvmApprovalCalldata?: (data: string) => unknown;
  buildSigningPorts?: ((input: {
    trusted: TrustedDappOrigin;
    invocation: DappWcInvocation;
    confirmRequest: (plan: WcRequestPlan) => Promise<boolean>;
    toNearOutcome: (item: unknown, tx: unknown) => unknown;
  }) => { evmChains: EvmChainEntry[]; ports: WcRequestPorts }) | null;
  executeReadOnlyRpc?: ((input: unknown) => Promise<unknown> | unknown) | null;
  buildInjectedScript?: ((config: unknown) => string) | null;
  verifySecurityAuth?: () => Promise<boolean> | boolean;
  runWcRequestImpl?: typeof runWcRequest;
  ui?: DappBrowserUi;
}

/** 浏览器编排控制器（返回给 UI 外壳的方法面）。 */
export interface DappBrowserFlow {
  session: DappBrowserSession;
  isOriginConnected: (origin: string, namespace: string, walletIdOverride?: string) => boolean;
  isOriginDisconnected: (origin: string, namespace: string, walletIdOverride?: string) => boolean;
  setOriginConnection: (origin: string, namespace: string, walletIdOverride: string | undefined, connect: boolean) => void;
  disconnectOrigin: (origin: unknown) => void;
  disconnectAllOrigins: () => void;
  clearWalletConnections: (walletId: string) => void;
  getConnectedOriginsView: () => ConnectedOriginView[];
  getCatalogView: () => { chainFilter: string; catalog: DappCatalogEntry[] };
  setCatalogFilter: (chainFilter?: string) => void;
  cancelPendingApproval: () => boolean;
  requestApproval: (details: DappApprovalDetails) => Promise<boolean>;
  confirmApproval: () => Promise<void>;
  rejectApproval: () => void;
  syncForWallet: (nextWalletView?: DappWalletView | null) => void;
  hydrateNearNamedAccount: (walletSnapshot: DappWalletView | null) => Promise<string>;
  handleIncomingBridgePayload: (rawEvent: unknown) => Promise<unknown>;
  handlePageChanged: (ev: { url?: string } | null) => void;
  handleBrowserClosed: () => void;
  launchUrl: (rawUrl: unknown) => Promise<boolean>;
}

export function createDappBrowserSession(): DappBrowserSession {
  return {
    chainFilter: 'ALL', activeEvmChainKey: 'eth',
    connectedOrigins: new Set(), disconnectedOrigins: new Set(),
    pendingApproval: null, boundPlugin: null, nativeOpen: false, currentUrl: '', currentOrigin: ''
  };
}

/** 创建内置 DApp 浏览器编排控制器（storage/bridge/discovery/signing/ui 均由调用方注入）。 */
export function createDappBrowserFlow(deps: DappBrowserDeps = {}): DappBrowserFlow {
  const {
    session = createDappBrowserSession(),
    getWalletId = () => '', getWalletView = () => null, getOriginStore = () => null,
    getBridge = () => null, getAccountDiscovery = () => null, getCodecs = () => null,
    getEvmChains = () => null, getCatalog = () => [], isLocalDevHost = () => false,
    ensureBridgeListeners = () => {}, ensureSigningKeys = async () => {},
    discoverNearAccountsByPublicKey = null, onNearAccountHydrated = () => {},
    decodeEvmApprovalCalldata = () => null, buildSigningPorts = null, executeReadOnlyRpc = null,
    buildInjectedScript = null, verifySecurityAuth = async () => false,
    runWcRequestImpl = runWcRequest, ui = {}
  } = deps;
  let _bridgeQueue: Promise<unknown> = Promise.resolve();
  let _launching = false;
  let _lastStoreRef: DappOriginStore | null = null;

  const callUi = (name: string, ...args: unknown[]): unknown => {
    const fn = ui[name];
    return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown)(...args) : undefined;
  };
  const sanitizeUrl = (raw: unknown): string | null => sanitizeDappUrl(raw, { allowHttpLocalhost: Boolean(isLocalDevHost()) }) as string | null;
  const connState = (): DappConnectionState => ({ connected: session.connectedOrigins, disconnected: session.disconnectedOrigins });
  const walletIdOf = (override?: unknown): string => (override !== undefined ? String(override || '') : String(getWalletId() || ''));

  function syncStore({ forceReload = false }: { forceReload?: boolean } = {}): DappOriginStore | null {
    const store = getOriginStore(forceReload);
    if (!store) return null;
    if (forceReload || store !== _lastStoreRef) {
      _lastStoreRef = store;
      const loaded = makeConnState(store.load());
      session.connectedOrigins = loaded.connected;
      session.disconnectedOrigins = loaded.disconnected;
    }
    return store;
  }

  function applyConnState(next: DappConnectionState): void {
    session.connectedOrigins = next.connected;
    session.disconnectedOrigins = next.disconnected;
    const store = getOriginStore(false);
    if (store) store.save({ connected: Array.from(next.connected), disconnected: Array.from(next.disconnected) });
  }

  function emitProviderEvents(events?: Array<[string, string, string]> | null): void {
    const bridge = getBridge();
    if (!session.nativeOpen || !bridge || !bridge.available()) return;
    for (const [ns, name, payload] of events || []) bridge.emitProviderEvent(ns, name, payload);
  }

  function isOriginConnectedForWallet(origin: string, namespace: string, walletIdOverride?: string): boolean {
    syncStore();
    return isOriginConnected(connState(), walletIdOf(walletIdOverride), namespace, origin) as boolean;
  }
  function isOriginDisconnectedForWallet(origin: string, namespace: string, walletIdOverride?: string): boolean {
    syncStore();
    return isOriginDisconnected(connState(), walletIdOf(walletIdOverride), namespace, origin) as boolean;
  }
  function setOriginConnection(origin: string, namespace: string, walletIdOverride: string | undefined, connect: boolean): void {
    syncStore();
    const key = makeDappConnectionKey(walletIdOf(walletIdOverride), namespace, origin);
    if (!key) return;
    const state = connState();
    applyConnState((connect ? markOriginConnected(state, key) : markOriginDisconnected(state, key)) as DappConnectionState);
    callUi('renderConnectedSection');
  }
  function disconnectOrigin(origin: unknown): void {
    syncStore();
    const clean = String(origin || '').trim(); const wid = walletIdOf();
    if (!clean || !wid) return;
    applyConnState(disconnectOriginEverywhere(connState(), wid, clean) as DappConnectionState);
    if (session.nativeOpen && session.currentOrigin === clean) emitProviderEvents(buildDisconnectEvts());
    callUi('renderCatalog'); callUi('toast', '已断开 DApp 授权', 'DApp disconnected');
  }
  function disconnectAllOrigins(): void {
    syncStore();
    const wid = walletIdOf();
    if (!wid) return;
    applyConnState(disconnectWalletOrigins(connState(), wid) as DappConnectionState);
    emitProviderEvents(buildDisconnectEvts());
    callUi('renderCatalog'); callUi('toast', '已断开全部 DApp 授权', 'All DApps disconnected');
  }
  function clearConnectionsForWallet(walletId: string): void {
    syncStore();
    const wid = String(walletId || '').trim();
    if (!wid) return;
    applyConnState(clearWalletConnections(connState(), wid) as DappConnectionState);
    cancelPendingApproval(); callUi('renderConnectedSection');
  }
  function getConnectedOriginsView(): ConnectedOriginView[] { syncStore(); return listConnected(session.connectedOrigins, walletIdOf()); }
  function getCatalogView(): { chainFilter: string; catalog: DappCatalogEntry[] } {
    const filter = session.chainFilter || 'ALL';
    return { chainFilter: filter, catalog: filterDappCatalog(getCatalog(), filter) as DappCatalogEntry[] };
  }
  function setCatalogFilter(chainFilter?: string): void { session.chainFilter = chainFilter || 'ALL'; callUi('renderCatalog'); }

  function cancelPendingApproval(): boolean {
    const pending = session.pendingApproval;
    if (!pending || typeof pending.resolve !== 'function') return false;
    session.pendingApproval = null;
    pending.resolve(false);
    return true;
  }

  function requestApproval(details: DappApprovalDetails): Promise<boolean> {
    return new Promise<boolean>(async (resolve) => {
      cancelPendingApproval();
      if (!callUi('hasApproveSheet')) { resolve(false); return; }
      const bridge = getBridge();
      if (session.nativeOpen && bridge) {
        await bridge.setOverlayVisible(false);
        if (!session.nativeOpen) return void resolve(false);
      }
      session.pendingApproval = {
        details,
        resolve: async (accepted?: unknown) => {
          session.pendingApproval = null;
          callUi('closeApproveSheet');
          if (!accepted && session.nativeOpen && bridge) await bridge.setOverlayVisible(true);
          resolve(Boolean(accepted));
        }
      };
      callUi('renderApproveSheet', details);
      callUi('openApproveSheet');
    });
  }

  async function confirmApproval(): Promise<void> {
    const pending = session.pendingApproval;
    if (!pending || typeof pending.resolve !== 'function') return;
    const details = pending.details || {};
    if (details.requireSecondConfirm || details.method === 'eth_sign') {
      const confirmedBlind = await callUi('confirmBlindSign', details);
      if (!confirmedBlind) { rejectApproval(); return; }
    }
    if (session.pendingApproval === pending) pending.resolve(true);
  }

  function rejectApproval(): void {
    if (cancelPendingApproval()) return;
    callUi('closeApproveSheet');
    if (session.nativeOpen) {
      const bridge = getBridge();
      if (bridge) bridge.setOverlayVisible(true);
    }
  }

  function syncForWallet(nextWalletView?: DappWalletView | null): void {
    cancelPendingApproval();
    session.activeEvmChainKey = 'eth';
    syncStore({ forceReload: true });

    const wid = nextWalletView && nextWalletView.id ? String(nextWalletView.id) : walletIdOf();
    const curOrigin = session.currentOrigin;
    emitProviderEvents(buildAccountEvents({
      evmAddress: (nextWalletView && nextWalletView.evmAddress) || '',
      solAddress: (nextWalletView && nextWalletView.solAddress) || '',
      nearAccountId: (nextWalletView && (nextWalletView.nearNamedAccount || nextWalletView.nearAccountId)) || '',
      connectedNamespaces: curOrigin ? connectedNamespacesFor(connState(), wid, curOrigin) as string[] : []
    }));
    callUi('renderConnectedSection');
  }

  async function hydrateNearNamedAccount(walletSnapshot: DappWalletView | null): Promise<string> {
    if (!walletSnapshot) return '';
    const existing = String(walletSnapshot.nearNamedAccount || '').trim().toLowerCase();
    if (existing) return existing;

    const cached = pickCachedNearAccountName(walletSnapshot.discoveredNearAccounts) as { namedAccount: string; discovered: unknown } | null;
    if (cached) {
      onNearAccountHydrated({ namedAccount: cached.namedAccount, discovered: cached.discovered, checked: false });
      return cached.namedAccount;
    }

    let rawPk = String(walletSnapshot.nearPublicKey || '').trim();
    if (!rawPk && walletSnapshot.hasMnemonic) {
      await Promise.resolve(ensureSigningKeys()).catch(() => {});
      const refreshed = getWalletView();
      rawPk = String((refreshed && refreshed.nearPublicKey) || '').trim();
    }
    if (!rawPk) return '';
    const pk = rawPk.startsWith('ed25519:') ? rawPk : `ed25519:${rawPk}`;
    const wid = String(walletSnapshot.id || pk);

    const discovery = getAccountDiscovery();
    if (!discovery || discovery.isCoolingDown(wid)) return '';
    const sources: Array<() => Promise<unknown> | unknown> = [() => discovery.fetchFastNearAccountIds(pk)];
    if (typeof discoverNearAccountsByPublicKey === 'function') sources.push(() => discoverNearAccountsByPublicKey(pk));
    const discovered = mergeNearAccountLists(await discovery.discover({ sources })) as string[];
    if (discovered.length > 0) {
      discovery.clear(wid);
      onNearAccountHydrated({ namedAccount: discovered[0], discovered, checked: true });
      return discovered[0];
    }
    discovery.markEmpty(wid);
    return '';
  }

  async function verifySecurityAuthWithOverlay(): Promise<boolean> {
    const bridge = getBridge();
    if (session.nativeOpen && bridge) await bridge.setOverlayVisible(false);
    try {
      return Boolean(await verifySecurityAuth());
    } finally {
      if (session.nativeOpen && bridge && !callUi('isApproveSheetOpen')) await bridge.setOverlayVisible(true);
    }
  }

  async function executeSigningRequest({ msg, trusted, walletView }: { msg: Record<string, unknown>; trusted: TrustedDappOrigin; walletView: DappWalletView | null }): Promise<unknown> {
    syncStore();
    const walletId = walletView && walletView.id ? String(walletView.id) : '';
    const walletRef = toDappWalletRef(walletView) as WalletRefInput;
    const evmChainsRecord = getEvmChains();
    const chainCfg = resolveActiveEvmChain(evmChainsRecord, session.activeEvmChainKey) as EvmChainEntry;
    const codecs = getCodecs();
    const invocation = buildInvocation({
      request: msg, origin: trusted.origin, url: trusted.url, walletRef, walletId,
      connectedNamespaces: connectedNamespacesFor(connState(), walletId, trusted.origin) as string[],
      evmChains: toEvmChainList(evmChainsRecord) as EvmChainEntry[],
      evmChainId: Number(chainCfg && chainCfg.chainId) || 1,
      codecs
    });
    if (!invocation.ok) throw dappRpcError(invocation.error.code, invocation.error.message);
    if (typeof buildSigningPorts !== 'function') throw dappRpcError(-32603, 'DApp signing ports unavailable');

    const accountFor = (ns: string): string => (ns === 'evm' ? walletRef.evmAddress || '' : (ns === 'solana' ? walletRef.solAddress || '' : walletRef.nearAccountId || ''));
    const confirmRequest = async (plan: WcRequestPlan): Promise<boolean> => {
      const approval = plan && plan.kind === 'evm_transaction' ? decodeEvmApprovalCalldata(plan.data || '') : null;
      const details = buildDetails({
        plan, origin: trusted.origin, method: invocation.method,
        account: accountFor(invocation.namespace), approval
      });
      if (!(await requestApproval(details))) return false;
      if (!(await verifySecurityAuthWithOverlay())) return false;
      await Promise.resolve(ensureSigningKeys()).catch(() => {});
      return true;
    };
    const toNearOutcome = (item: unknown, tx: unknown): unknown => buildNearOutcome({
      accountId: walletRef.nearAccountId || '', receiverId: String((tx && (tx as Record<string, unknown>).receiverId) || ''), rawOutcome: item
    });

    const { evmChains, ports } = buildSigningPorts({ trusted, invocation, confirmRequest, toNearOutcome });
    const outcome = await runWcRequestImpl({
      event: invocation.event, session: invocation.session, walletRef: invocation.walletRef,
      mappedWalletId: invocation.mappedWalletId, evmChains, ports
    }) as WcRunResult;
    if (outcome.cancelled) throw dappRpcError(4001, 'User rejected the request.');
    if (!outcome.ok) throw dappRpcError(outcome.error && outcome.error.code, (outcome.error && outcome.error.message) || 'DApp request failed');
    return adaptResult({ namespace: invocation.namespace, method: invocation.method, result: outcome.result, codecs });
  }

  async function executeReadRequest({ msg, trusted, walletView }: { msg: Record<string, unknown>; trusted: TrustedDappOrigin; walletView: DappWalletView | null }): Promise<unknown> {
    if (typeof executeReadOnlyRpc !== 'function') throw dappRpcError(-32603, 'DApp read handler unavailable');
    const walletId = walletView && walletView.id ? String(walletView.id) : '';
    const bridge = getBridge();
    return executeReadOnlyRpc({
      request: msg, origin: trusted.origin, url: trusted.url,
      title: msg.title || '', activeEvmChainKey: session.activeEvmChainKey,
      hooks: {
        isOriginConnected: (origin: string, ns: string) => isOriginConnectedForWallet(origin, ns, walletId),
        isOriginDisconnected: (origin: string, ns: string) => isOriginDisconnectedForWallet(origin, ns, walletId),
        markOriginConnected: (origin: string, ns: string) => setOriginConnection(origin, ns, walletId, true),
        markOriginDisconnected: (origin: string, ns: string) => setOriginConnection(origin, ns, walletId, false),
        setEvmChain: (key: string) => { session.activeEvmChainKey = key || 'eth'; },
        onSessionChainChanged: (chainHex: unknown) => { if (bridge) bridge.emitProviderEvent('evm', 'chainChanged', chainHex); },
        requestApprovalAsync: requestApproval,
        hydrateNearNamedAccountAsync: () => hydrateNearNamedAccount(getWalletView())
      }
    });
  }

  async function processBridgePayload(rawEvent: unknown): Promise<void> {
    const bridge = getBridge();
    const rawObj = (rawEvent && typeof rawEvent === 'object' ? rawEvent : {}) as Record<string, unknown>;
    let msg: unknown = rawEvent && rawObj.payload !== undefined ? rawObj.payload : rawEvent;
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg); } catch (_) { return; }
    }
    const msgObj = (msg && typeof msg === 'object' ? msg : {}) as Record<string, unknown>;
    if (!msg || !msgObj.id) return;

    const trusted = resolveTrusted({
      nativeOrigin: rawEvent && typeof rawEvent === 'object' ? rawObj.nativeOrigin : '',
      nativeUrl: rawEvent && typeof rawEvent === 'object' ? rawObj.nativeUrl : '',
      currentOrigin: session.currentOrigin, currentUrl: session.currentUrl,
      nativeOpen: session.nativeOpen, sanitize: sanitizeUrl
    });
    if (!trusted) {
      if (bridge) await bridge.sendResponse({ id: msgObj.id, error: serializeDappError(dappRpcError(4100, 'Untrusted DApp origin')) });
      return;
    }

    const cls = classifyDappMethod(msgObj.namespace, msgObj.method) as DappMethodClass;
    const walletView = getWalletView();
    try {
      if (cls.kind === 'unsupported') {
        throw dappRpcError(4200, `Unsupported ${String(msgObj.namespace || '').toUpperCase()} method: ${msgObj.method || ''}`);
      }
      const result = cls.kind === 'sign'
        ? await executeSigningRequest({ msg: msgObj, trusted, walletView })
        : await executeReadRequest({ msg: msgObj, trusted, walletView });
      if (bridge) await bridge.sendResponse({ id: msgObj.id, result: result === undefined ? null : result });
    } catch (err) {
      if (bridge) await bridge.sendResponse({ id: msgObj.id, error: serializeDappError(err) });
    } finally {
      if (session.nativeOpen && !callUi('isApproveSheetOpen') && bridge) await bridge.setOverlayVisible(true);
    }
  }

  function handleIncomingBridgePayload(rawEvent: unknown): Promise<unknown> {
    const run = (): Promise<void> => processBridgePayload(rawEvent);
    _bridgeQueue = _bridgeQueue.then(run, run);
    return _bridgeQueue;
  }

  function handlePageChanged(ev: { url?: string } | null): void {
    if (!ev || !ev.url) return;
    const next = resolvePageChangedState({ url: ev.url, sanitize: sanitizeUrl }) as { currentUrl: string; currentOrigin: string };
    session.currentUrl = next.currentUrl;
    session.currentOrigin = next.currentOrigin;
    callUi('setUrlInput', ev.url);
  }

  function handleBrowserClosed(): void {
    session.nativeOpen = false;
    session.currentUrl = '';
    session.currentOrigin = '';
    cancelPendingApproval();
  }

  async function launchUrl(rawUrl: unknown): Promise<boolean> {
    const safeUrl = sanitizeUrl(rawUrl);
    if (!safeUrl) {
      callUi('toast', '仅支持安全的 https:// DApp 网址', 'Only valid https:// DApp URLs are allowed');
      return false;
    }
    if (_launching) return false;
    _launching = true;
    callUi('onLaunchStateChange', true);
    try {
      ensureBridgeListeners();
      let walletView = getWalletView();
      if (walletView && !walletView.nearNamedAccount) await hydrateNearNamedAccount(walletView).catch(() => {});
      if (walletView) {
        await Promise.race([
          Promise.resolve(ensureSigningKeys()).catch(() => {}),
          new Promise((resolve) => {
            const tm = setTimeout(resolve, SIGNING_KEY_HYDRATE_TIMEOUT_MS) as unknown as { unref?: () => void };
            if (tm && typeof tm.unref === 'function') tm.unref();
          })
        ]);
      }
      walletView = getWalletView();

      let originUrl = '';
      try {
        originUrl = new URL(safeUrl).origin;
        if (isCatalogOrigin(safeUrl, getCatalog())) {
          const autoNamespaces = walletView && walletView.nearNamedAccount ? ['evm', 'solana', 'near'] : ['evm', 'solana'];
          autoNamespaces.forEach((ns) => {
            if (!isOriginDisconnectedForWallet(originUrl, ns)) setOriginConnection(originUrl, ns, undefined, true);
          });
        }
      } catch (_) {}

      const chainCfg = resolveActiveEvmChain(getEvmChains(), session.activeEvmChainKey) as EvmChainEntry;
      const connectedNamespaces = ['evm', 'solana', 'near'].filter((ns) => originUrl && isOriginConnectedForWallet(originUrl, ns));
      const cfg = buildInjectedConfig({
        authorizedOrigin: originUrl,
        evmAddress: (walletView && walletView.evmAddress) || '',
        solAddress: (walletView && walletView.solAddress) || '',
        nearAccountId: (walletView && walletView.nearAccountId) || '',
        nearPublicKey: (walletView && walletView.nearPublicKey) || '',
        chainId: chainCfg && chainCfg.chainId,
        connectedNamespaces
      });
      const injectedScript = typeof buildInjectedScript === 'function' ? buildInjectedScript(cfg) : '';

      const bridge = getBridge();
      if (bridge && bridge.available()) {
        callUi('closeAllSheets');
        session.nativeOpen = true;
        session.currentUrl = safeUrl;
        session.currentOrigin = originUrl;
        try {
          await bridge.openUrl({ url: safeUrl, injectedScript });
          return true;
        } catch (err) {
          session.nativeOpen = false;
          session.currentUrl = '';
          session.currentOrigin = '';
          callUi('toastError', err, '无法打开 DApp 浏览器', 'Failed to open DApp browser');
          return false;
        }
      }

      callUi('openWebFallback', safeUrl);
      return true;
    } finally {
      _launching = false;
      callUi('onLaunchStateChange', false);
    }
  }

  return {
    session, isOriginConnected: isOriginConnectedForWallet, isOriginDisconnected: isOriginDisconnectedForWallet,
    setOriginConnection, disconnectOrigin, disconnectAllOrigins, clearWalletConnections: clearConnectionsForWallet,
    getConnectedOriginsView, getCatalogView, setCatalogFilter, cancelPendingApproval,
    requestApproval, confirmApproval, rejectApproval, syncForWallet, hydrateNearNamedAccount,
    handleIncomingBridgePayload, handlePageChanged, handleBrowserClosed, launchUrl
  };
}
