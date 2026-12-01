// Infra · WalletConnect v2 SDK 生命周期：初始化 / 复用 / 中继重连 / 事件接线 / 释放。
// 边界（分层红线）：
// - 只通过注入的 getState / domain / sessionWallets / ui 钩子与外部交互，不 import 上层，不碰私钥；
// - 不做国际化：所有用户可见文案由调用方以双语对注入（messages + lang），错误信息由 text(key) 取当前语言；
// - 请求队列与「pending 永远等于队首」语义唯一实现在 Domain（createRequestQueue），本模块只接线。
import { wcWithTimeout } from './timeout.mjs';
import { loadWcSdk } from './sdk-loader.mjs';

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
} = {}) {
  let initPromise = null;
  let initProjectId = '';
  let proposalTimer = null;

  const pairOf = (key) => (Array.isArray(messages[key])
    ? { zh: String(messages[key][0] || ''), en: String(messages[key][1] || '') }
    : { zh: '--', en: '--' });
  const text = (key) => (lang() === 'en' ? pairOf(key).en : pairOf(key).zh);
  const call = (name, ...args) => { if (typeof ui[name] === 'function') return ui[name](...args); return undefined; };
  const status = (key, ok = false) => { call('status', pairOf(key), Boolean(ok)); };
  const toast = (key) => { call('toast', pairOf(key)); };
  const store = () => (typeof sessionWallets === 'function' ? sessionWallets() : sessionWallets);

  function requireDomain() {
    if (!domain || typeof domain.createRequestQueue !== 'function') {
      const err = new Error('WalletConnect domain bridge unavailable');
      err.code = 'WC_DOMAIN_UNAVAILABLE';
      throw err;
    }
    return domain;
  }

  async function teardown(client) {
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
  async function ensureRelayerConnected(client, ms = relayerTimeoutMs) {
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

  function clearProposalTimer() {
    if (proposalTimer) {
      clearTimeout(proposalTimer);
      proposalTimer = null;
    }
  }

  function startProposalTimer() {
    clearProposalTimer();
    proposalTimer = setTimeout(() => {
      proposalTimer = null;
      const st = getState();
      if (st && st.wc && !st.wc.pendingProposal && call('isSheetOpen')) {
        call('pairHint', pairOf('proposalNoResponse'), 'error');
        toast('proposalNoResponse');
      }
    }, proposalWaitMs);
    if (proposalTimer && typeof proposalTimer.unref === 'function') proposalTimer.unref();
  }

  /** 事件接线：提案/请求/删除 + 队列游标 + 中继连接状态 + 会话钱包缓存剪枝。 */
  function attach(client, st, projectId) {
    const queue = requireDomain().createRequestQueue();
    const onProposal = (proposal) => {
      clearProposalTimer();
      call('pairHint', { zh: '', en: '' }, '');
      st.wc.pendingProposal = proposal;
      call('renderCards');
      call('openSheet');
    };
    const onRequest = (event) => {
      queue.push(event);
      st.wc.pendingRequest = queue.pending;
      call('renderCards');
      call('openSheet');
    };
    const drainTopicRequests = (topic) => {
      if (!topic) return;
      queue.drainTopic(topic);
      st.wc.pendingRequest = queue.pending;
      call('renderCards');
    };
    const onDelete = (ev) => {
      if (ev && ev.topic) {
        drainTopicRequests(ev.topic);
        const sessionStore = store();
        if (sessionStore) {
          sessionStore.sync();
          if (sessionStore.remove(ev.topic)) sessionStore.save();
        }
      }
      call('renderSessions');
      call('renderHeaderAndHero');
    };
    client.on('session_proposal', onProposal);
    client.on('session_request', onRequest);
    client._nexusShiftNextRequest = () => {
      queue.shift();
      st.wc.pendingRequest = queue.pending;
      call('renderCards');
    };
    client._nexusDrainTopicRequests = drainTopicRequests;
    client._nexusClearAllPendingRequests = () => {
      queue.clear();
      st.wc.pendingRequest = null;
      st.wc.pendingProposal = null;
      call('renderCards');
    };
    client._nexusListeners = {
      proposal: onProposal,
      request: onRequest,
      delete: onDelete
    };
    if (client.core && client.core.relayer && typeof client.core.relayer.on === 'function') {
      const onRelayerDisconnect = () => status('disconnected');
      const onRelayerConnect = () => status('ready', true);
      client.core.relayer.on('relayer_disconnect', onRelayerDisconnect);
      client.core.relayer.on('relayer_connect', onRelayerConnect);
      client._nexusListeners.relayerDisconnect = onRelayerDisconnect;
      client._nexusListeners.relayerConnect = onRelayerConnect;
    }
    client.on('session_delete', onDelete);

    st.wc.client = client;
    st.wc.initProjectId = projectId;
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
  async function ensure(projectIdRaw) {
    const st = getState();
    if (!st || !st.wc) return null;
    const projectId = String(projectIdRaw || '').trim();
    if (!projectId) {
      status('noProjectId');
      return null;
    }
    requireDomain();
    if (st.wc.client && st.wc.initProjectId === projectId) {
      try {
        await ensureRelayerConnected(st.wc.client, relayerTimeoutMs);
        status('ready', true);
        return st.wc.client;
      } catch (_) {
        const deadClient = st.wc.client;
        st.wc.client = null;
        st.wc.initProjectId = '';
        await teardown(deadClient);
      }
    }
    if (st.wc.client && st.wc.initProjectId !== projectId) {
      const prevClient = st.wc.client;
      st.wc.client = null;
      st.wc.initProjectId = '';
      st.wc.pendingProposal = null;
      st.wc.pendingRequest = null;
      await teardown(prevClient);
    }
    if (initPromise && initProjectId === projectId) return initPromise;

    const initTask = (async () => {
      const sdkLib = typeof loadSdk === 'function'
        ? await loadSdk()
        : await loadWcSdk({
          scriptUrl: sdk.url,
          timeoutMs,
          loadScript: sdk.loadScript,
          globalObj: sdk.host || undefined,
          onLoading: () => status('loading')
        });
      if (!sdkLib || !sdkLib.Core || !sdkLib.Web3Wallet) throw new Error(text('sdkMissing'));

      status('connecting');
      const core = new sdkLib.Core({ projectId });
      let client;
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
  async function reconnectIfNeeded() {
    const st = getState();
    if (!st || !st.wc || !st.wc.client) return false;
    try {
      await ensureRelayerConnected(st.wc.client, relayerTimeoutMs);
      status('ready', true);
      return true;
    } catch (_) {
      const dead = st.wc.client;
      st.wc.client = null;
      st.wc.initProjectId = '';
      await teardown(dead);
      status('reconnecting');
      try {
        await ensure(st.wc.projectId);
        return true;
      } catch (_) {
        status('disconnected');
        return false;
      }
    }
  }

  return { ensure, ensureRelayerConnected, reconnectIfNeeded, teardown, clearProposalTimer, startProposalTimer };
}
