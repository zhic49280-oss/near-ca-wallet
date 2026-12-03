// Infra · WalletConnect v2 SDK 生命周期：初始化 / 复用 / 中继重连 / 事件接线 / 释放。
// 边界（分层红线）：
// - 只通过注入的 getState / domain / sessionWallets / ui 钩子与外部交互，不 import 上层，不碰私钥；
// - 不做国际化：所有用户可见文案由调用方以双语对注入（messages + lang），错误信息由 text(key) 取当前语言；
// - 请求队列与「pending 永远等于队首」语义唯一实现在 Domain（createRequestQueue），本模块只接线。
//
// 类型口径：SDK/relayer/队列均为第三方或注入对象，只声明本模块实际读写的成员（不引入宽松类型）；
// projectId 复用、teardown 顺序、状态机（ready/loading/connecting…）与迁移前逐字一致。
import { wcWithTimeout } from './timeout.ts';
import { loadWcSdk } from './sdk-loader.ts';
import type { GlobalBag, LoadScriptFn } from './sdk-loader.ts';

/** 中继通道（SDK 内部对象，只声明本模块读写的成员）。 */
interface WcRelayer {
  connected?: boolean;
  provider?: { connection?: { connected?: boolean } };
  restartTransport?: () => Promise<unknown>;
  transportOpen?: () => Promise<unknown>;
  transportClose?: () => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  off?: (event: string, handler: (...args: unknown[]) => void) => void;
}

/** SDK core（Web3Wallet 构造入参，同时挂着 relayer）。 */
interface WcCore {
  relayer?: WcRelayer;
}

/** 挂到 client 上的解绑句柄（teardown 时逐个 off）。 */
interface WcClientListeners {
  proposal?: (proposal: unknown) => void;
  request?: (event: unknown) => void;
  delete?: (event: unknown) => void;
  relayerDisconnect?: () => void;
  relayerConnect?: () => void;
}

/** teardown 能操作的最小面（初始化失败时传入 { core } 半成品）。 */
interface WcTeardownTarget {
  core?: WcCore;
  _nexusListeners?: WcClientListeners;
  off?(event: string, handler: (payload: unknown) => void): void;
  removeListener?(event: string, handler: (payload: unknown) => void): void;
}

/** WalletConnect 客户端（SDK 实例 + 本模块挂的 _nexus* 句柄）。 */
interface WcClient extends WcTeardownTarget {
  on(event: string, handler: (payload: unknown) => void): void;
  getActiveSessions?(): Record<string, unknown> | null;
  _nexusShiftNextRequest?: () => void;
  _nexusDrainTopicRequests?: (topic: unknown) => void;
  _nexusClearAllPendingRequests?: () => void;
}

/** 全局 SDK 面（Core 构造器 + Web3Wallet.init）。 */
interface WcSdkLike {
  Core: new (options: { projectId: string }) => WcCore;
  Web3Wallet: { init(options: { core: WcCore; metadata: unknown }): Promise<WcClient> };
}

/** Domain 注入的请求队列（唯一实现在 Domain）。 */
interface WcRequestQueue {
  pending: unknown;
  push(event: unknown): void;
  shift(): void;
  drainTopic(topic: unknown): void;
  clear(): void;
}

/** Domain 端口：只需 createRequestQueue。 */
interface WcDomainPort {
  createRequestQueue(): WcRequestQueue;
}

/** 会话钱包缓存 store（Infra 内另一个模块实现）。 */
interface WcSessionStore {
  sync(): unknown;
  save(): void;
  set(topic: unknown, walletId: unknown): boolean;
  remove(topic: unknown): boolean;
  pruneToLive(liveTopics: unknown): { removedTopics: string[] };
}

/** 全局钱包状态里 wc 切片（本模块读写的字段）。 */
interface WcStateSlice {
  client?: WcClient | null;
  initProjectId?: string;
  projectId?: string;
  pendingProposal?: unknown;
  pendingRequest?: unknown;
}

/** 全局钱包状态（只声明 wc 切片）。 */
interface WcHostState {
  wc?: WcStateSlice;
  [key: string]: unknown;
}

/** 定时器 unref 端口（Node 的 Timeout 有 unref，浏览器返回 number）。 */
function unrefTimer(handle: unknown): void {
  if (handle && typeof (handle as { unref?: unknown }).unref === 'function') {
    (handle as { unref(): void }).unref();
  }
}

/**
 * @param {object} opts
 * @param {number} [opts.timeoutMs] SDK 初始化/脚本加载超时
 * @param {number} [opts.relayerTimeoutMs] 中继通道恢复超时
 * @param {number} [opts.proposalWaitMs] 配对后等待 DApp 提案的超时
 * @param {{url?: string, loadScript?: Function}} [opts.sdk] SDK 全局名缺失时的脚本注入参数
 * @param {() => object|null} [opts.getState] 取全局钱包状态（st.wc.client / st.wc.pendingX）
 * @param {object} [opts.domain] { createRequestQueue }（Domain 注入）
 * @param {object|Function} [opts.sessionWallets] 会话钱包缓存 store（或返回它的工厂）
 * @param {Function} [opts.loadSdk] 覆盖 SDK 加载（测试用）
 * @param {() => object} [opts.resolveMetadata] WC 客户端元数据
 * @param {Record<string, [string, string]>} [opts.messages] 双语文案对
 * @param {() => 'zh'|'en'} [opts.lang] 当前语言（只用于选择 Error 文案）
 * @param {object} [opts.ui] 视图钩子 { status, pairHint, toast, renderCards, renderSessions, renderHeaderAndHero, openSheet, isSheetOpen }
 */
export function createWcClientLifecycle({
  timeoutMs = 12000,
  relayerTimeoutMs = 6000,
  proposalWaitMs = 18000,
  sdk = {},
  getState = () => null,
  domain = null,
  sessionWallets = null,
  loadSdk = null,
  resolveMetadata = () => ({}),
  messages = {},
  lang = () => 'zh',
  ui = {}
}: {
  timeoutMs?: number;
  relayerTimeoutMs?: number;
  proposalWaitMs?: number;
  sdk?: { url?: string; loadScript?: LoadScriptFn | null; host?: GlobalBag | null };
  getState?: () => WcHostState | null;
  domain?: WcDomainPort | null;
  sessionWallets?: WcSessionStore | (() => WcSessionStore | null) | null;
  loadSdk?: (() => Promise<unknown>) | null;
  resolveMetadata?: () => unknown;
  messages?: Record<string, unknown>;
  lang?: () => string;
  ui?: Record<string, unknown>;
} = {}) {
  let initPromise: Promise<WcClient> | null = null;
  let initProjectId = '';
  let proposalTimer: ReturnType<typeof setTimeout> | null = null;

  const pairOf = (key: string): { zh: string; en: string } => {
    const pair = messages[key];
    return Array.isArray(pair)
      ? { zh: String(pair[0] || ''), en: String(pair[1] || '') }
      : { zh: '--', en: '--' };
  };
  const text = (key: string): string => (lang() === 'en' ? pairOf(key).en : pairOf(key).zh);
  const call = (name: string, ...args: unknown[]): unknown => {
    const fn = ui[name];
    if (typeof fn === 'function') return (fn as (...a: unknown[]) => unknown).apply(ui, args);
    return undefined;
  };
  const status = (key: string, ok = false): void => { call('status', pairOf(key), Boolean(ok)); };
  const toast = (key: string): void => { call('toast', pairOf(key)); };
  const store = (): WcSessionStore | null => (typeof sessionWallets === 'function' ? sessionWallets() : sessionWallets);

  function requireDomain(): WcDomainPort {
    if (!domain || typeof domain.createRequestQueue !== 'function') {
      const err = new Error('WalletConnect domain bridge unavailable') as Error & { code?: string };
      err.code = 'WC_DOMAIN_UNAVAILABLE';
      throw err;
    }
    return domain;
  }

  async function teardown(client: WcTeardownTarget | null | undefined): Promise<void> {
    if (!client) return;
    try {
      const listeners = client._nexusListeners;
      if (listeners) {
        const offFn = typeof client.off === 'function'
          ? client.off.bind(client)
          : (typeof client.removeListener === 'function' ? client.removeListener.bind(client) : null);
        if (offFn) {
          if (listeners.proposal) offFn('session_proposal', listeners.proposal);
          if (listeners.request) offFn('session_request', listeners.request);
          if (listeners.delete) offFn('session_delete', listeners.delete);
        }
        const relayer = client.core && client.core.relayer;
        if (relayer && typeof relayer.off === 'function') {
          if (listeners.relayerDisconnect) relayer.off('relayer_disconnect', listeners.relayerDisconnect);
          if (listeners.relayerConnect) relayer.off('relayer_connect', listeners.relayerConnect);
        }
      }
      if (client.core && client.core.relayer && typeof client.core.relayer.transportClose === 'function') {
        await client.core.relayer.transportClose().catch(() => {});
      }
    } catch (_) {}
  }

  /** 中继通道已断开时重开；没有可用开通道方法时视为正常（与旧行为一致）。 */
  async function ensureRelayerConnected(client: WcTeardownTarget | null | undefined, ms = relayerTimeoutMs): Promise<boolean> {
    const relayer = client && client.core && client.core.relayer;
    if (!relayer) return true;
    const isConnected = relayer.connected !== false
      && (!relayer.provider || !relayer.provider.connection || relayer.provider.connection.connected !== false);
    if (isConnected) return true;
    const openFn = typeof relayer.restartTransport === 'function'
      ? relayer.restartTransport.bind(relayer)
      : (typeof relayer.transportOpen === 'function' ? relayer.transportOpen.bind(relayer) : null);
    if (!openFn) return true;
    await wcWithTimeout(openFn(), ms, text('relayerTimeout'));
    return true;
  }

  function clearProposalTimer(): void {
    if (proposalTimer) {
      clearTimeout(proposalTimer);
      proposalTimer = null;
    }
  }

  function startProposalTimer(): void {
    clearProposalTimer();
    proposalTimer = setTimeout(() => {
      proposalTimer = null;
      const st = getState();
      if (st && st.wc && !st.wc.pendingProposal && call('isSheetOpen')) {
        call('pairHint', pairOf('proposalNoResponse'), 'error');
        toast('proposalNoResponse');
      }
    }, proposalWaitMs);
    unrefTimer(proposalTimer);
  }

  /** 事件接线：提案/请求/删除 + 队列游标 + 中继连接状态 + 会话钱包缓存剪枝。 */
  function attach(client: WcClient, st: WcHostState, projectId: string): WcClient {
    const wc = st.wc as WcStateSlice;
    const queue = requireDomain().createRequestQueue();
    const onProposal = (proposal: unknown): void => {
      clearProposalTimer();
      call('pairHint', { zh: '', en: '' }, '');
      wc.pendingProposal = proposal;
      call('renderCards');
      call('openSheet');
    };
    const onRequest = (event: unknown): void => {
      queue.push(event);
      wc.pendingRequest = queue.pending;
      call('renderCards');
      call('openSheet');
    };
    const drainTopicRequests = (topic: unknown): void => {
      if (!topic) return;
      queue.drainTopic(topic);
      wc.pendingRequest = queue.pending;
      call('renderCards');
    };
    const onDelete = (ev: unknown): void => {
      const event = ev as { topic?: unknown } | null;
      if (event && event.topic) {
        drainTopicRequests(event.topic);
        const sessionStore = store();
        if (sessionStore) {
          sessionStore.sync();
          if (sessionStore.remove(event.topic)) sessionStore.save();
        }
      }
      call('renderSessions');
      call('renderHeaderAndHero');
    };
    client.on('session_proposal', onProposal);
    client.on('session_request', onRequest);
    client._nexusShiftNextRequest = () => {
      queue.shift();
      wc.pendingRequest = queue.pending;
      call('renderCards');
    };
    client._nexusDrainTopicRequests = drainTopicRequests;
    client._nexusClearAllPendingRequests = () => {
      queue.clear();
      wc.pendingRequest = null;
      wc.pendingProposal = null;
      call('renderCards');
    };
    const listeners: WcClientListeners = {
      proposal: onProposal,
      request: onRequest,
      delete: onDelete
    };
    client._nexusListeners = listeners;
    if (client.core && client.core.relayer && typeof client.core.relayer.on === 'function') {
      const onRelayerDisconnect = (): void => { status('disconnected'); };
      const onRelayerConnect = (): void => { status('ready', true); };
      client.core.relayer.on('relayer_disconnect', onRelayerDisconnect);
      client.core.relayer.on('relayer_connect', onRelayerConnect);
      listeners.relayerDisconnect = onRelayerDisconnect;
      listeners.relayerConnect = onRelayerConnect;
    }
    client.on('session_delete', onDelete);

    wc.client = client;
    wc.initProjectId = projectId;
    const sessionStore = store();
    if (sessionStore) {
      sessionStore.sync();
      const liveTopics = new Set(Object.keys((typeof client.getActiveSessions === 'function' ? client.getActiveSessions() : null) || {}));
      sessionStore.pruneToLive(liveTopics);
    }
    status('ready', true);
    call('renderSessions');
    call('renderHeaderAndHero');
    return client;
  }

  /**
   * 取（或新建）SDK 客户端：
   * - projectId 为空 → 状态提示后返回 null；
   * - 已初始化且 projectId 未变 → 先确认中继通道，失败则拆掉旧客户端重建；
   * - projectId 变更 → 拆旧客户端并清空待处理提案/请求；
   * - 并发调用复用同一个 initPromise。
   */
  async function ensure(projectIdRaw: unknown): Promise<WcClient | null> {
    const st = getState();
    if (!st || !st.wc) return null;
    const wc = st.wc;
    const projectId = String(projectIdRaw || '').trim();
    if (!projectId) {
      status('noProjectId');
      return null;
    }
    requireDomain();
    if (wc.client && wc.initProjectId === projectId) {
      try {
        await ensureRelayerConnected(wc.client, relayerTimeoutMs);
        status('ready', true);
        return wc.client;
      } catch (_) {
        const deadClient = wc.client;
        wc.client = null;
        wc.initProjectId = '';
        await teardown(deadClient);
      }
    }
    if (wc.client && wc.initProjectId !== projectId) {
      const prevClient = wc.client;
      wc.client = null;
      wc.initProjectId = '';
      wc.pendingProposal = null;
      wc.pendingRequest = null;
      await teardown(prevClient);
    }
    if (initPromise && initProjectId === projectId) return initPromise;

    const initTask = (async (): Promise<WcClient> => {
      const sdkLib = (typeof loadSdk === 'function'
        ? await loadSdk()
        : await loadWcSdk({
          scriptUrl: sdk.url,
          timeoutMs,
          loadScript: sdk.loadScript,
          globalObj: sdk.host || undefined,
          onLoading: () => status('loading')
        })) as WcSdkLike | null;
      if (!sdkLib || !sdkLib.Core || !sdkLib.Web3Wallet) throw new Error(text('sdkMissing'));

      status('connecting');
      const core = new sdkLib.Core({ projectId });
      let client: WcClient;
      try {
        client = await wcWithTimeout(
          sdkLib.Web3Wallet.init({ core, metadata: resolveMetadata() }),
          timeoutMs,
          text('initTimeout')
        );
      } catch (err) {
        await teardown({ core });
        status('initTimeoutStatus');
        throw err;
      }
      return attach(client, st, projectId);
    })();
    initProjectId = projectId;
    initPromise = initTask.finally(() => {
      if (initPromise === initTask || initProjectId === projectId) {
        initPromise = null;
        initProjectId = '';
      }
    });
    return initPromise;
  }

  /** 前台恢复/网络恢复时调用：中继断开则重开，重开失败拆旧客户端重新初始化。 */
  async function reconnectIfNeeded(): Promise<boolean> {
    const st = getState();
    if (!st || !st.wc || !st.wc.client) return false;
    const wc = st.wc;
    try {
      await ensureRelayerConnected(wc.client, relayerTimeoutMs);
      status('ready', true);
      return true;
    } catch (_) {
      const dead = wc.client;
      wc.client = null;
      wc.initProjectId = '';
      await teardown(dead);
      status('reconnecting');
      try {
        await ensure(wc.projectId);
        return true;
      } catch (_) {
        status('disconnected');
        return false;
      }
    }
  }

  return { ensure, ensureRelayerConnected, reconnectIfNeeded, teardown, clearProposalTimer, startProposalTimer };
}
