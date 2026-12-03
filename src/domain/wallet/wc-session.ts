// Domain 层 · WalletConnect 会话（链无关纯函数）：主题↔钱包映射、账户归属判定、批准命名空间计划。
// 边界：只接收「钱包视图」（walletId + 已派生地址 + NEAR 账户名），绝不接收 wallet 记录/私钥/助记词；
// 不读 localStorage、不触网、不渲染。旧分片 229 负责持久化与 DOM，本模块负责判定与计划。
// 钱包视图形状：{ walletId, evmAddress(小写), solAddress, nearAccountId }

/** 钱包视图（授权裁决输入；地址级，不含密钥）。 */
export interface WalletRefInput {
  walletId?: unknown;
  evmAddress?: unknown;
  solAddress?: unknown;
  nearAccountId?: unknown;
}

/** 归一后的钱包视图（四个字段均为字符串）。 */
export interface WalletRef {
  walletId: string;
  evmAddress: string;
  solAddress: string;
  nearAccountId: string;
}

/** 会话命名空间声明（只读子集）。 */
export interface WcSessionNamespaceView {
  accounts?: unknown[];
  chains?: unknown[];
  methods?: unknown[];
  [key: string]: unknown;
}

/** WalletConnect 会话（只读子集；不含密钥）。 */
export interface WcSessionLike {
  topic?: string;
  namespaces?: Record<string, WcSessionNamespaceView>;
  peer?: { metadata?: { name?: string; [key: string]: unknown } | null } | null;
  [key: string]: unknown;
}

/** 会话状态里的待处理请求（只读子集）。 */
export interface WcPendingRequestLike {
  topic?: string;
  id?: unknown;
  [key: string]: unknown;
}

/** 会话状态（只读子集：pendingRequest / pendingProposal / client）。 */
export interface WcWalletStateLike {
  wc?: {
    pendingRequest?: WcPendingRequestLike | null;
    pendingProposal?: { id?: unknown; [key: string]: unknown } | null;
    client?: unknown;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

/** SDK 客户端（只用到断开/拒绝与会话排空；方法由 Infra 实例提供）。 */
export interface WcClientLike {
  disconnectSession(args: { topic: string; reason: { code: number; message: string } }): Promise<unknown>;
  rejectSession(args: { id: unknown; reason: { code: number; message: string } }): Promise<unknown>;
  getActiveSessions?(): unknown;
  _nexusDrainTopicRequests?(topic: string): void;
  [key: string]: unknown;
}

/** 会话钱包缓存（Infra 实现；Domain 只调用 sync/set/remove/save）。 */
export interface WcSessionWalletStoreLike {
  sync(): unknown;
  set(topic: string, walletId: string): unknown;
  remove(topic: string): unknown;
  save(): unknown;
  [key: string]: unknown;
}

/** 提案命名空间声明（宽松视图）。 */
export interface WcProposalNamespaceInput {
  chains?: unknown;
  [key: string]: unknown;
}

/** 批准后的命名空间计划项。 */
export interface WcProposalNamespace {
  chains: string[];
  accounts: string[];
  methods: string[];
  events: string[];
}

export const WC_DEFAULT_EVM_CHAINS = Object.freeze(['eip155:1', 'eip155:8453', 'eip155:56', 'eip155:42161']);
export const WC_DEFAULT_SOLANA_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const WC_DEFAULT_NEAR_CHAIN = 'near:mainnet';

export const WC_EVM_METHODS = Object.freeze([
  'eth_sendTransaction',
  'personal_sign',
  'eth_sign',
  'eth_signTypedData',
  'eth_signTypedData_v3',
  'eth_signTypedData_v4',
  'wallet_switchEthereumChain',
  'wallet_addEthereumChain'
]);
export const WC_EVM_EVENTS = Object.freeze(['chainChanged', 'accountsChanged']);
export const WC_SOLANA_METHODS = Object.freeze([
  'solana_signTransaction',
  'solana_signAllTransactions',
  'solana_signAndSendTransaction',
  'solana_signMessage'
]);
export const WC_NEAR_METHODS = Object.freeze([
  'near_signAndSendTransaction',
  'near_signAndSendTransactions',
  'near_signMessage'
]);

/** 钱包视图（无密钥）。地址缺失时对应命名空间不批准。 */
export function toWalletRef({ walletId = '', evmAddress = '', solAddress = '', nearAccountId = '' }: WalletRefInput = {}): WalletRef {
  return {
    walletId: String(walletId || ''),
    evmAddress: String(evmAddress || '').trim().toLowerCase(),
    solAddress: String(solAddress || '').trim(),
    nearAccountId: String(nearAccountId || '').trim()
  };
}

/** 持久化的 topic→walletId 映射归一（脏数据直接丢弃）。 */
export function normalizeTopicWalletMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [topic, walletId] of Object.entries(raw)) {
    if (topic && walletId) out[String(topic)] = String(walletId);
  }
  return out;
}

/** 会话某命名空间下已批准的账户地址（去掉 `ns:chain:` 前缀）。 */
export function sessionNamespaceAccounts(session: WcSessionLike | null | undefined, namespace: string, { lower = true }: { lower?: boolean } = {}): string[] {
  const ns = session && session.namespaces && session.namespaces[namespace];
  const accounts = ns && Array.isArray(ns.accounts) ? ns.accounts : [];
  return accounts
    .map((account) => {
      const addr = String(account).split(':')[2] || '';
      return lower ? addr.toLowerCase() : addr;
    })
    .filter(Boolean);
}

/** 已批准的链列表（`eip155:1` 等 CAIP-2）。缺 chains 数组时从 accounts 前缀推导。 */
export function sessionNamespaceChains(session: WcSessionLike | null | undefined, namespace: string): string[] {
  const ns = session && session.namespaces && session.namespaces[namespace];
  if (!ns) return [];
  if (Array.isArray(ns.chains) && ns.chains.length > 0) return ns.chains.map((c) => String(c));
  const accounts = Array.isArray(ns.accounts) ? ns.accounts : [];
  const derived = new Set<string>();
  for (const account of accounts) {
    const parts = String(account).split(':');
    if (parts.length >= 3) derived.add(`${parts[0]}:${parts[1]}`);
  }
  return Array.from(derived);
}

/** 已批准的方法列表；namеspace 缺失时返回空数组。 */
export function sessionNamespaceMethods(session: WcSessionLike | null | undefined, namespace: string): string[] {
  const ns = session && session.namespaces && session.namespaces[namespace];
  return ns && Array.isArray(ns.methods) ? ns.methods.map((m) => String(m)) : [];
}

/**
 * 会话是否属于该钱包：优先用 topic 绑定记录，其次回退到已批准账户地址。
 * 只比较地址/账户名，不接触任何密钥。
 */
export function sessionMatchesWallet(session: WcSessionLike | null | undefined, walletRef: WalletRefInput | null | undefined, { mappedWalletId = '' }: { mappedWalletId?: string } = {}): boolean {
  if (!session || !walletRef) return false;
  const ref = toWalletRef(walletRef);
  if (mappedWalletId) return String(mappedWalletId) === ref.walletId;
  const evmAccounts = sessionNamespaceAccounts(session, 'eip155', { lower: true });
  if (ref.evmAddress && evmAccounts.length > 0) return evmAccounts.includes(ref.evmAddress);
  const solAccounts = sessionNamespaceAccounts(session, 'solana', { lower: false });
  if (ref.solAddress && solAccounts.length > 0) return solAccounts.includes(ref.solAddress);
  const nearAccounts = sessionNamespaceAccounts(session, 'near', { lower: true });
  if (ref.nearAccountId && nearAccounts.length > 0) return nearAccounts.includes(ref.nearAccountId.toLowerCase());
  return false;
}

/** 过滤出属于该钱包的活跃会话。 */
export function filterSessionsForWallet(sessions: unknown, walletRef: WalletRefInput | null | undefined, mapping: unknown = {}): WcSessionLike[] {
  const ref = toWalletRef(walletRef || {});
  const map = normalizeTopicWalletMap(mapping);
  const list = Array.isArray(sessions) ? sessions : Object.values((sessions || {}) as Record<string, unknown>);
  return list.filter((session) => {
    if (!session) return false;
    const sess = session as WcSessionLike;
    const topic = sess.topic ? String(sess.topic) : '';
    return sessionMatchesWallet(sess, ref, { mappedWalletId: topic ? (map[topic] || '') : '' });
  }) as WcSessionLike[];
}

/** 剪掉已不存在的会话主题；返回 { map, removedTopics }。 */
export function pruneTopicWalletMap(mapping: unknown, liveTopics: unknown): { map: Record<string, string>; removedTopics: string[] } {
  const map = normalizeTopicWalletMap(mapping);
  const live = liveTopics instanceof Set ? liveTopics as Set<string> : new Set(Array.isArray(liveTopics) ? liveTopics as string[] : []);
  const removedTopics: string[] = [];
  for (const topic of Object.keys(map)) {
    if (!live.has(topic)) {
      delete map[topic];
      removedTopics.push(topic);
    }
  }
  return { map, removedTopics };
}

/** 该钱包要断开的会话主题（映射记录 + 账户归属，两路并集）。 */
export function collectWalletTopics({ mapping = {}, sessions = {}, walletRef = {}, walletId = '' }: {
  mapping?: unknown;
  sessions?: unknown;
  walletRef?: WalletRefInput | null;
  walletId?: unknown;
} = {}): string[] {
  const refSource: WalletRefInput = { ...(walletRef || {}), walletId: walletId || (walletRef && walletRef.walletId) || '' };
  const ref = toWalletRef(refSource);
  const map = normalizeTopicWalletMap(mapping);
  const topics = new Set<string>();
  for (const [topic, ownerId] of Object.entries(map)) {
    if (String(ownerId) === ref.walletId) topics.add(topic);
  }
  const list = Array.isArray(sessions) ? sessions : Object.values((sessions || {}) as Record<string, unknown>);
  for (const session of list) {
    if (!session || !(session as WcSessionLike).topic) continue;
    const sess = session as WcSessionLike;
    const topic = String(sess.topic);
    if (sessionMatchesWallet(sess, ref, { mappedWalletId: map[topic] || '' })) topics.add(topic);
  }
  return Array.from(topics);
}

/**
 * 生成要交给 DApp 的已批准命名空间（纯计划，不含任何签名能力）。
 * 与旧实现一致：EVM 默认批准 4 条主网 + 钱包支持的请求链；Solana/NEAR 只在钱包有对应地址时批准。
 */
export function planProposalNamespaces({
  proposal = null,
  walletRef = {},
  supportedEvmChainIds = []
}: {
  proposal?: unknown;
  walletRef?: WalletRefInput;
  supportedEvmChainIds?: readonly unknown[];
} = {}): Record<string, WcProposalNamespace> {
  const ref = toWalletRef(walletRef);
  const params = ((proposal && (proposal as { params?: Record<string, unknown> }).params) || {}) as Record<string, unknown>;
  const reqNs = (params.requiredNamespaces || {}) as Record<string, WcProposalNamespaceInput>;
  const optNs = (params.optionalNamespaces || {}) as Record<string, WcProposalNamespaceInput>;
  const namespaces: Record<string, WcProposalNamespace> = {};

  const wantsEvm = Boolean(
    reqNs.eip155 || optNs.eip155 || (!reqNs.solana && !reqNs.near && !optNs.solana && !optNs.near)
  );
  if (wantsEvm) {
    const supported = new Set((supportedEvmChainIds || []).map((c) => String(c)));
    const chainsSet = new Set(WC_DEFAULT_EVM_CHAINS.filter((c) => supported.size === 0 || supported.has(c)));
    for (const ns of [reqNs, optNs]) {
      const eip155 = ns.eip155;
      if (eip155 && Array.isArray(eip155.chains)) {
        for (const chain of eip155.chains) {
          if (supported.size === 0 || supported.has(String(chain))) chainsSet.add(String(chain));
        }
      }
    }
    const chains = Array.from(chainsSet);
    if (!ref.evmAddress) {
      const err = new Error('EVM address unavailable') as Error & { code: string };
      err.code = 'WC_EVM_ADDRESS_UNAVAILABLE';
      throw err;
    }
    namespaces.eip155 = {
      chains,
      accounts: chains.map((c) => `${c}:${ref.evmAddress}`),
      methods: [...WC_EVM_METHODS],
      events: [...WC_EVM_EVENTS]
    };
  }

  if ((reqNs.solana || optNs.solana) && ref.solAddress) {
    const solSet = new Set<string>();
    for (const ns of [reqNs, optNs]) {
      const solana = ns.solana;
      if (solana && Array.isArray(solana.chains)) (solana.chains as unknown[]).forEach((c) => solSet.add(String(c)));
    }
    const solChains = solSet.size > 0 ? Array.from(solSet) : [WC_DEFAULT_SOLANA_CHAIN];
    namespaces.solana = {
      chains: solChains,
      accounts: solChains.map((c) => `${c}:${ref.solAddress}`),
      methods: [...WC_SOLANA_METHODS],
      events: []
    };
  }

  if ((reqNs.near || optNs.near) && ref.nearAccountId) {
    const nearSet = new Set<string>();
    for (const ns of [reqNs, optNs]) {
      const near = ns.near;
      if (near && Array.isArray(near.chains)) (near.chains as unknown[]).forEach((c) => nearSet.add(String(c)));
    }
    const nearChains = nearSet.size > 0 ? Array.from(nearSet) : [WC_DEFAULT_NEAR_CHAIN];
    namespaces.near = {
      chains: nearChains,
      accounts: nearChains.map((c) => `${c}:${ref.nearAccountId}`),
      methods: [...WC_NEAR_METHODS],
      events: []
    };
  }

  return namespaces;
}

// ==================== 会话运维（断开 / 删除钱包时的会话与待处理请求清理） ====================
// 只通过注入的 client / store / state / ui 钩子动作：不碰私钥、不发网络请求（DApp 连接动作由 SDK client 提供）、
// 不读 localStorage（持久化由 Infra 的会话钱包 store 完成）。
export function createWcSessionOps({
  getState = () => null,
  getClient = () => null,
  getWalletRef = () => ({}),
  store = null,
  ui = {},
  messages = {}
}: {
  getState?: () => WcWalletStateLike | null;
  getClient?: () => WcClientLike | null;
  getWalletRef?: (wallet: unknown) => WalletRefInput;
  store?: WcSessionWalletStoreLike | null;
  ui?: Record<string, unknown>;
  messages?: Record<string, unknown>;
} = {}) {
  const call = (name: string, ...args: unknown[]): unknown => {
    const fn = ui[name];
    if (typeof fn === 'function') return (fn as (...a: unknown[]) => unknown)(...args);
    return undefined;
  };
  const pairOf = (key: string): { zh: string; en: string } => (Array.isArray(messages[key])
    ? { zh: String((messages[key] as unknown[])[0] || ''), en: String((messages[key] as unknown[])[1] || '') }
    : { zh: '', en: '' });

  function drainPending(st: WcWalletStateLike | null, client: WcClientLike | null, topics: Set<string>): void {
    if (!st || !st.wc) return;
    if (client) {
      for (const topic of topics) {
        if (typeof client._nexusDrainTopicRequests === 'function') client._nexusDrainTopicRequests(topic);
        else if (st.wc.pendingRequest && st.wc.pendingRequest.topic === topic) st.wc.pendingRequest = null;
      }
    } else if (st.wc.pendingRequest && topics.has(st.wc.pendingRequest.topic as string)) {
      st.wc.pendingRequest = null;
    }
  }

  /** 记录「会话 topic → walletId」映射（批准会话后调用）：写缓存并落盘。 */
  function bindSessionWallet(topic: unknown, walletId: unknown): void {
    if (!store || !topic || !walletId) return;
    store.sync();
    store.set(topic as string, walletId as string);
    store.save();
  }

  /** 内置 DApp 断开单个会话：断链 + 清缓存 + 排空该会话排队请求 + toast。 */
  async function disconnectSession(topic: string): Promise<void> {
    const st = getState();
    const client = getClient();
    if (!client) return;
    try { await client.disconnectSession({ topic, reason: { code: 6000, message: 'Disconnected' } }); } catch (_) {}
    if (store) {
      store.sync();
      if (store.remove(topic)) store.save();
    }
    if (typeof client._nexusDrainTopicRequests === 'function') {
      client._nexusDrainTopicRequests(topic);
    } else if (st && st.wc && st.wc.pendingRequest && st.wc.pendingRequest.topic === topic) {
      st.wc.pendingRequest = null;
      call('renderCards');
    }
    call('renderSessions');
    call('renderHeaderAndHero');
    call('toast', pairOf('disconnected'));
  }

  /** 删除钱包前清理：映射记录 + 账户归属两路并集，断开会话并排空待处理请求。 */
  async function cleanupForDeletedWallet(wallet: unknown, { deletedActive = false }: { deletedActive?: boolean } = {}): Promise<void> {
    if (!wallet || !(wallet as { id?: unknown }).id) return;
    const walletId = String((wallet as { id?: unknown }).id);
    const st = getState();
    const client = getClient();
    const mapping = store ? store.sync() : {};
    const topics = new Set<string>(collectWalletTopics({
      mapping,
      sessions: client && typeof client.getActiveSessions === 'function' ? (client.getActiveSessions() || {}) : {},
      walletRef: getWalletRef(wallet),
      walletId
    }));

    if (store) {
      for (const topic of topics) store.remove(topic);
      store.save();
    }

    if (st && st.wc) {
      if (deletedActive && st.wc.pendingProposal) {
        const pendingProposal = st.wc.pendingProposal;
        st.wc.pendingProposal = null;
        if (client && typeof client.rejectSession === 'function') {
          await client.rejectSession({ id: pendingProposal.id, reason: { code: 5000, message: 'Wallet removed' } }).catch(() => {});
        }
      }
      drainPending(st, client, topics);
    }

    if (client && typeof client.disconnectSession === 'function' && topics.size > 0) {
      const tasks = Array.from(topics).map((topic) =>
        client.disconnectSession({ topic, reason: { code: 6000, message: 'Wallet removed' } }).catch(() => {})
      );
      await Promise.race([
        Promise.allSettled(tasks),
        new Promise((resolve) => setTimeout(resolve, 400))
      ]);
    }

    call('renderCards');
    call('renderSessions');
  }

  return { bindSessionWallet, disconnectSession, cleanupForDeletedWallet };
}
