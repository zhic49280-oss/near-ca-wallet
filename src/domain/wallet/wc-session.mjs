// Domain 层 · WalletConnect 会话（链无关纯函数）：主题↔钱包映射、账户归属判定、批准命名空间计划。
// 边界：只接收「钱包视图」（walletId + 已派生地址 + NEAR 账户名），绝不接收 wallet 记录/私钥/助记词；
// 不读 localStorage、不触网、不渲染。旧分片 229 负责持久化与 DOM，本模块负责判定与计划。
// 钱包视图形状：{ walletId, evmAddress(小写), solAddress, nearAccountId }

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
export function toWalletRef({ walletId = '', evmAddress = '', solAddress = '', nearAccountId = '' } = {}) {
  return {
    walletId: String(walletId || ''),
    evmAddress: String(evmAddress || '').trim().toLowerCase(),
    solAddress: String(solAddress || '').trim(),
    nearAccountId: String(nearAccountId || '').trim()
  };
}

/** 持久化的 topic→walletId 映射归一（脏数据直接丢弃）。 */
export function normalizeTopicWalletMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [topic, walletId] of Object.entries(raw)) {
    if (topic && walletId) out[String(topic)] = String(walletId);
  }
  return out;
}

/** 会话某命名空间下已批准的账户地址（去掉 `ns:chain:` 前缀）。 */
export function sessionNamespaceAccounts(session, namespace, { lower = true } = {}) {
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
export function sessionNamespaceChains(session, namespace) {
  const ns = session && session.namespaces && session.namespaces[namespace];
  if (!ns) return [];
  if (Array.isArray(ns.chains) && ns.chains.length > 0) return ns.chains.map((c) => String(c));
  const accounts = Array.isArray(ns.accounts) ? ns.accounts : [];
  const derived = new Set();
  for (const account of accounts) {
    const parts = String(account).split(':');
    if (parts.length >= 3) derived.add(`${parts[0]}:${parts[1]}`);
  }
  return Array.from(derived);
}

/** 已批准的方法列表；namеspace 缺失时返回空数组。 */
export function sessionNamespaceMethods(session, namespace) {
  const ns = session && session.namespaces && session.namespaces[namespace];
  return ns && Array.isArray(ns.methods) ? ns.methods.map((m) => String(m)) : [];
}

/**
 * 会话是否属于该钱包：优先用 topic 绑定记录，其次回退到已批准账户地址。
 * 只比较地址/账户名，不接触任何密钥。
 */
export function sessionMatchesWallet(session, walletRef, { mappedWalletId = '' } = {}) {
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
export function filterSessionsForWallet(sessions, walletRef, mapping = {}) {
  const ref = toWalletRef(walletRef);
  const map = normalizeTopicWalletMap(mapping);
  const list = Array.isArray(sessions) ? sessions : Object.values(sessions || {});
  return list.filter((session) => {
    if (!session) return false;
    const topic = session.topic ? String(session.topic) : '';
    return sessionMatchesWallet(session, ref, { mappedWalletId: topic ? (map[topic] || '') : '' });
  });
}

/** 剪掉已不存在的会话主题；返回 { map, removedTopics }。 */
export function pruneTopicWalletMap(mapping, liveTopics) {
  const map = normalizeTopicWalletMap(mapping);
  const live = liveTopics instanceof Set ? liveTopics : new Set(Array.isArray(liveTopics) ? liveTopics : []);
  const removedTopics = [];
  for (const topic of Object.keys(map)) {
    if (!live.has(topic)) {
      delete map[topic];
      removedTopics.push(topic);
    }
  }
  return { map, removedTopics };
}

/** 该钱包要断开的会话主题（映射记录 + 账户归属，两路并集）。 */
export function collectWalletTopics({ mapping = {}, sessions = {}, walletRef = {}, walletId = '' } = {}) {
  const ref = toWalletRef({ ...walletRef, walletId: walletId || (walletRef && walletRef.walletId) || '' });
  const map = normalizeTopicWalletMap(mapping);
  const topics = new Set();
  for (const [topic, ownerId] of Object.entries(map)) {
    if (String(ownerId) === ref.walletId) topics.add(topic);
  }
  const list = Array.isArray(sessions) ? sessions : Object.values(sessions || {});
  for (const session of list) {
    if (!session || !session.topic) continue;
    const topic = String(session.topic);
    if (sessionMatchesWallet(session, ref, { mappedWalletId: map[topic] || '' })) topics.add(topic);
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
} = {}) {
  const ref = toWalletRef(walletRef);
  const params = (proposal && proposal.params) || {};
  const reqNs = params.requiredNamespaces || {};
  const optNs = params.optionalNamespaces || {};
  const namespaces = {};

  const wantsEvm = Boolean(
    reqNs.eip155 || optNs.eip155 || (!reqNs.solana && !reqNs.near && !optNs.solana && !optNs.near)
  );
  if (wantsEvm) {
    const supported = new Set((supportedEvmChainIds || []).map((c) => String(c)));
    const chainsSet = new Set(WC_DEFAULT_EVM_CHAINS.filter((c) => supported.size === 0 || supported.has(c)));
    for (const ns of [reqNs, optNs]) {
      if (ns.eip155 && Array.isArray(ns.eip155.chains)) {
        for (const chain of ns.eip155.chains) {
          if (supported.size === 0 || supported.has(String(chain))) chainsSet.add(String(chain));
        }
      }
    }
    const chains = Array.from(chainsSet);
    if (!ref.evmAddress) {
      const err = new Error('EVM address unavailable');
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
    const solSet = new Set();
    for (const ns of [reqNs, optNs]) {
      if (ns.solana && Array.isArray(ns.solana.chains)) ns.solana.chains.forEach((c) => solSet.add(String(c)));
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
    const nearSet = new Set();
    for (const ns of [reqNs, optNs]) {
      if (ns.near && Array.isArray(ns.near.chains)) ns.near.chains.forEach((c) => nearSet.add(String(c)));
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
} = {}) {
  const call = (name, ...args) => { if (typeof ui[name] === 'function') return ui[name](...args); return undefined; };
  const pairOf = (key) => (Array.isArray(messages[key])
    ? { zh: String(messages[key][0] || ''), en: String(messages[key][1] || '') }
    : { zh: '', en: '' });

  function drainPending(st, client, topics) {
    if (!st || !st.wc) return;
    if (client) {
      for (const topic of topics) {
        if (typeof client._nexusDrainTopicRequests === 'function') client._nexusDrainTopicRequests(topic);
        else if (st.wc.pendingRequest && st.wc.pendingRequest.topic === topic) st.wc.pendingRequest = null;
      }
    } else if (st.wc.pendingRequest && topics.has(st.wc.pendingRequest.topic)) {
      st.wc.pendingRequest = null;
    }
  }

  /** 记录「会话 topic → walletId」映射（批准会话后调用）：写缓存并落盘。 */
  function bindSessionWallet(topic, walletId) {
    if (!store || !topic || !walletId) return;
    store.sync();
    store.set(topic, walletId);
    store.save();
  }

  /** 内置 DApp 断开单个会话：断链 + 清缓存 + 排空该会话排队请求 + toast。 */
  async function disconnectSession(topic) {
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
  async function cleanupForDeletedWallet(wallet, { deletedActive = false } = {}) {
    if (!wallet || !wallet.id) return;
    const walletId = String(wallet.id);
    const st = getState();
    const client = getClient();
    const mapping = store ? store.sync() : {};
    const topics = new Set(collectWalletTopics({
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
