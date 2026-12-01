// Domain 层 · 内置 DApp 浏览器的策略规则（纯函数：无 DOM、无 localStorage、无网络、无密钥）。
//
// 职责划分：
// - URL 策略：https-only（http 仅回环地址且显式放开），拒绝 javascript:/data:/file:/blob: 等危险协议；
// - 来源可信：原生壳上报的 nativeOrigin/nativeUrl 必须同源，绝不采信页面自报的 msg.origin；
// - 方法分类：把 DApp 的 JSON-RPC 方法切成「只读」与「签名」两类，签名类只允许走 WalletConnect 授权路径；
// - 授权裁决：把「已连接来源 + 命名空间 + 钱包视图」拼成 WC 会话视图，交给 wc-request.authorizeRequest；
// - 错误归一：返回给页面的 { code, message } 由本模块统一生成。
//
// 安全红线：本模块永不接收 wallet 记录（私钥/助记词/seed），只接收地址级「钱包视图」；
// 也永不持有任何签名单例——签名只能由调用方注入的 ports（Chains 的 wc-signer）执行。
import {
  WC_EVM_EVENTS,
  WC_EVM_METHODS,
  WC_NEAR_METHODS,
  WC_SOLANA_METHODS,
  toWalletRef
} from './wc-session.mjs';

export const DAPP_ALLOWED_NAMESPACES = Object.freeze(['evm', 'solana', 'near']);

export const DAPP_DEFAULT_SOLANA_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const DAPP_DEFAULT_NEAR_CHAIN = 'near:mainnet';

/** 危险/无关协议：一律拒绝（含大小写混写与空白绕过）。 */
export const DAPP_FORBIDDEN_SCHEMES = Object.freeze([
  'javascript:',
  'data:',
  'blob:',
  'file:',
  'filesystem:',
  'about:',
  'chrome:',
  'chrome-extension:',
  'moz-extension:',
  'vbscript:',
  'ftp:',
  'ws:',
  'wss:',
  'intent:',
  'market:',
  'itms-apps:',
  'nexuswallet:',
  'wc:'
]);

/** 不做任何签名、不读私钥的只读方法（EVM）。 */
export const DAPP_EVM_READ_METHODS = Object.freeze([
  'eth_accounts',
  'eth_requestAccounts',
  'eth_coinbase',
  'eth_chainId',
  'net_version',
  'wallet_watchAsset',
  'wallet_switchEthereumChain',
  'wallet_addEthereumChain',
  'web3_clientVersion',
  'eth_blockNumber',
  'eth_getBalance',
  'eth_call',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_feeHistory',
  'eth_maxPriorityFeePerGas',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getCode',
  'eth_getStorageAt',
  'eth_getLogs',
  'eth_getBlockByNumber',
  'eth_getBlockByHash'
]);

export const DAPP_SOLANA_READ_METHODS = Object.freeze(['connect', 'disconnect']);
export const DAPP_NEAR_READ_METHODS = Object.freeze(['getAccountId', 'getAccounts', 'requestSignIn', 'signOut']);

/** 需要签名/广播的方法：只能经 runWcRequest 执行（先 authorizeRequest，再由 Chains 签名）。 */
export const DAPP_EVM_SIGN_METHODS = Object.freeze([
  'personal_sign',
  'eth_sign',
  'eth_signTypedData',
  'eth_signTypedData_v3',
  'eth_signTypedData_v4',
  'eth_sendTransaction'
]);
export const DAPP_SOLANA_SIGN_METHODS = Object.freeze([
  'signMessage',
  'signTransaction',
  'signAllTransactions',
  'signAndSendTransaction'
]);
export const DAPP_NEAR_SIGN_METHODS = Object.freeze([
  'signMessage',
  'signAndSendTransaction',
  'signAndSendTransactions'
]);

export const DAPP_READ_METHODS = Object.freeze({
  evm: DAPP_EVM_READ_METHODS,
  solana: DAPP_SOLANA_READ_METHODS,
  near: DAPP_NEAR_READ_METHODS
});

export const DAPP_SIGN_METHODS = Object.freeze({
  evm: DAPP_EVM_SIGN_METHODS,
  solana: DAPP_SOLANA_SIGN_METHODS,
  near: DAPP_NEAR_SIGN_METHODS
});

/** 注入 provider 的裸方法名 → WalletConnect 规范化方法名（EVM 同名）。 */
export const DAPP_WC_METHODS = Object.freeze({
  evm: Object.freeze({
    personal_sign: 'personal_sign',
    eth_sign: 'eth_sign',
    eth_signTypedData: 'eth_signTypedData',
    eth_signTypedData_v3: 'eth_signTypedData_v3',
    eth_signTypedData_v4: 'eth_signTypedData_v4',
    eth_sendTransaction: 'eth_sendTransaction'
  }),
  solana: Object.freeze({
    signMessage: 'solana_signMessage',
    signTransaction: 'solana_signTransaction',
    signAllTransactions: 'solana_signAllTransactions',
    signAndSendTransaction: 'solana_signAndSendTransaction'
  }),
  near: Object.freeze({
    signMessage: 'near_signMessage',
    signAndSendTransaction: 'near_signAndSendTransaction',
    signAndSendTransactions: 'near_signAndSendTransactions'
  })
});

/** 回环地址：只有这些主机允许走 http（本地开发服务器）。 */
export function isLoopbackHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function hasForbiddenScheme(value) {
  const lower = String(value || '').trim().toLowerCase();
  return DAPP_FORBIDDEN_SCHEMES.some((scheme) => lower.startsWith(scheme));
}

/**
 * DApp URL 闸门。返回规范化后的 URL 或 null（调用方必须按 null 拦截，禁止兜底放行）。
 * - 只允许 https；
 * - http 仅在 `allowHttpLocalhost` 且主机为回环地址时放行（本地开发）；
 * - 其它协议（javascript:/data:/file:/blob: …）与带用户名/密码的 URL 一律拒绝。
 */
export function sanitizeDappUrl(rawInput, { allowHttpLocalhost = false } = {}) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f<>]/.test(trimmed)) return null;
  if (hasForbiddenScheme(trimmed)) return null;

  let candidate = trimmed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|[?#]|$)/i.test(trimmed)) {
    candidate = `http://${trimmed}`;
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    candidate = trimmed;
  } else if (/^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d+)?([/?#].*)?$/.test(trimmed)) {
    candidate = `https://${trimmed}`;
  } else {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_) {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;

  const proto = String(parsed.protocol || '').toLowerCase();
  if (hasForbiddenScheme(proto)) return null;
  if (proto === 'https:') return parsed.toString();
  if (proto === 'http:' && allowHttpLocalhost && isLoopbackHostname(parsed.hostname)) {
    return parsed.toString();
  }
  return null;
}

/**
 * 来源可信判定：原生壳上报的 origin/url 必须同源；页面自报的 msg.origin 一律忽略。
 * 返回 { origin, url } 或 null（null = 未授权来源，调用方必须回 4100）。
 */
export function resolveTrustedDappOrigin({
  nativeOrigin = '',
  nativeUrl = '',
  currentOrigin = '',
  currentUrl = '',
  nativeOpen = false,
  sanitize = sanitizeDappUrl
} = {}) {
  const rawOrigin = String(nativeOrigin || '').trim();
  const rawUrl = String(nativeUrl || '').trim();
  if (rawOrigin || rawUrl) {
    const sanitizedNative = sanitize(rawOrigin || rawUrl);
    const sanitizedUrl = rawUrl ? sanitize(rawUrl) : sanitizedNative;
    if (!sanitizedNative) return null;
    try {
      const originParsed = new URL(sanitizedNative).origin;
      if (sanitizedUrl) {
        const urlOrigin = new URL(sanitizedUrl).origin;
        // 有 nativeOrigin 时必须与 nativeUrl 同源，否则视为伪造。
        if (rawOrigin && originParsed !== urlOrigin) return null;
        return { origin: originParsed, url: sanitizedUrl };
      }
      return { origin: originParsed, url: sanitizedNative };
    } catch (_) {
      return null;
    }
  }
  if (nativeOpen && currentOrigin) {
    return { origin: String(currentOrigin), url: String(currentUrl || currentOrigin) };
  }
  return null;
}

/** 当前激活 EVM 链配置（链表缺失时退回 eth，再缺失退回 chainId 1 —— 仅结构默认，不含任何报价/余额）。 */
export function resolveActiveEvmChain(evmChainsRecord, chainKey) {
  const chains = evmChainsRecord && typeof evmChainsRecord === 'object' ? evmChainsRecord : {};
  const key = String(chainKey || 'eth');
  return chains[key] || chains.eth || { chainId: 1 };
}

/** EVM 链表（contracts.EVM_CHAINS 形状）→ 归一化数组，供会话/计划使用。 */
export function toEvmChainList(evmChainsRecord) {
  const chains = evmChainsRecord && typeof evmChainsRecord === 'object' ? evmChainsRecord : {};
  return normalizeDappEvmChains(Object.entries(chains).map(([key, cfg]) => ({
    key,
    chainId: cfg && cfg.chainId,
    symbol: cfg && cfg.symbol
  })));
}

/** 原生壳 pageChanged：URL 过策略闸门后得到可信 currentUrl/currentOrigin（非法即清空）。 */
export function resolvePageChangedState({ url = '', sanitize = sanitizeDappUrl } = {}) {
  const safe = sanitize(String(url || ''));
  if (!safe) return { currentUrl: '', currentOrigin: '' };
  let currentOrigin = '';
  try { currentOrigin = new URL(safe).origin; } catch (_) {}
  return { currentUrl: safe, currentOrigin };
}

/** 注入脚本参数（只放「已授权」地址；未授权命名空间一律空串，页面拿不到任何地址）。 */
export function buildInjectedProviderConfig({
  authorizedOrigin = '',
  evmAddress = '',
  solAddress = '',
  nearAccountId = '',
  nearPublicKey = '',
  chainId = 1,
  connectedNamespaces = [],
  walletName = 'Nexus Wallet'
} = {}) {
  const yes = (ns) => connectedNamespaces.includes(ns);
  const id = Number(chainId);
  return {
    authorizedOrigin: String(authorizedOrigin || ''),
    evmAddress: yes('evm') ? String(evmAddress || '') : '',
    chainIdHex: `0x${(Number.isFinite(id) && id > 0 ? id : 1).toString(16)}`,
    solanaPublicKey: yes('solana') ? String(solAddress || '') : '',
    nearAccountId: yes('near') ? String(nearAccountId || '') : '',
    nearPublicKey: yes('near') ? String(nearPublicKey || '') : '',
    walletName: String(walletName || 'Nexus Wallet')
  };
}

/** 方法分类：read（无签名）/ sign（必须走 WC 授权路径）/ unsupported。 */
export function classifyDappMethod(namespace, method) {
  const ns = String(namespace || '').trim().toLowerCase();
  const name = String(method || '').trim();
  const base = { namespace: ns, method: name, wcMethod: '' };
  if (!DAPP_ALLOWED_NAMESPACES.includes(ns) || !name) return { ...base, kind: 'unsupported' };
  const wcMap = DAPP_WC_METHODS[ns] || {};
  if (DAPP_SIGN_METHODS[ns].includes(name)) {
    return { ...base, kind: 'sign', wcMethod: wcMap[name] || '' };
  }
  if (DAPP_READ_METHODS[ns].includes(name)) return { ...base, kind: 'read' };
  return { ...base, kind: 'unsupported' };
}

/** 命名空间对应的 WalletConnect CAIP-2 链 ID。 */
export function dappChainIdForNamespace({
  namespace,
  evmChainId = 1,
  solanaChain = DAPP_DEFAULT_SOLANA_CHAIN,
  nearChain = DAPP_DEFAULT_NEAR_CHAIN
} = {}) {
  const ns = String(namespace || '').toLowerCase();
  if (ns === 'evm') {
    const id = Number(evmChainId);
    return `eip155:${Number.isFinite(id) && id > 0 ? id : 1}`;
  }
  if (ns === 'solana') return String(solanaChain || DAPP_DEFAULT_SOLANA_CHAIN);
  if (ns === 'near') return String(nearChain || DAPP_DEFAULT_NEAR_CHAIN);
  return '';
}

/** EVM 链表归一：只保留 chainId 合法项，按 chainId 升序（会话与计划共用同一份）。 */
export function normalizeDappEvmChains(evmChains) {
  const list = Array.isArray(evmChains) ? evmChains : Object.values(evmChains || {});
  const out = [];
  const seen = new Set();
  for (const chain of list) {
    if (!chain) continue;
    const chainId = Number(chain.chainId);
    if (!Number.isFinite(chainId) || chainId <= 0 || seen.has(chainId)) continue;
    seen.add(chainId);
    out.push({ key: String(chain.key || ''), chainId, symbol: String(chain.symbol || '') });
  }
  return out.sort((a, b) => a.chainId - b.chainId);
}

function normalizeNamespaces(list) {
  const source = Array.isArray(list) ? list : [];
  const out = [];
  for (const ns of DAPP_ALLOWED_NAMESPACES) {
    if (source.map((x) => String(x || '').toLowerCase()).includes(ns)) out.push(ns);
  }
  return out;
}

/**
 * 由「已连接来源的命名空间」拼出 WC 会话视图（只含地址，无密钥）。
 * 这是授权裁决的唯一输入：未连接的命名空间不会出现在会话里，authorizeRequest 必然拒绝。
 */
export function createDappSession({
  walletRef = {},
  connectedNamespaces = [],
  evmChains = [],
  solanaChain = DAPP_DEFAULT_SOLANA_CHAIN,
  nearChain = DAPP_DEFAULT_NEAR_CHAIN
} = {}) {
  const ref = toWalletRef(walletRef);
  const namespaces = {};
  const chains = normalizeDappEvmChains(evmChains);

  if (connectedNamespaces.includes('evm') && ref.evmAddress && chains.length > 0) {
    namespaces.eip155 = {
      chains: chains.map((c) => `eip155:${c.chainId}`),
      methods: WC_EVM_METHODS.slice(),
      events: WC_EVM_EVENTS.slice(),
      accounts: chains.map((c) => `eip155:${c.chainId}:${ref.evmAddress}`)
    };
  }
  if (connectedNamespaces.includes('solana') && ref.solAddress) {
    namespaces.solana = {
      chains: [solanaChain],
      methods: WC_SOLANA_METHODS.slice(),
      accounts: [`${solanaChain}:${ref.solAddress}`]
    };
  }
  if (connectedNamespaces.includes('near') && ref.nearAccountId) {
    namespaces.near = {
      chains: [nearChain],
      methods: WC_NEAR_METHODS.slice(),
      accounts: [`${nearChain}:${ref.nearAccountId.toLowerCase()}`]
    };
  }
  return Object.keys(namespaces).length > 0 ? { namespaces } : null;
}

function requireCodecs(codecs) {
  if (!codecs || typeof codecs.base64ToBytes !== 'function' || typeof codecs.bytesToBase58 !== 'function') {
    throw dappRpcError(-32603, 'DApp bridge codecs unavailable');
  }
  return codecs;
}

/**
 * 把注入 provider 的参数整形为 WalletConnect 规范参数（不改语义，只改编码口径）。
 * Solana 的消息/交易在 WC 侧以 base58/base64 表达，必须显式转换，禁止把 base64 当 base58 解析。
 */
export function buildDappWcParams({ namespace, method, params, codecs = null } = {}) {
  const list = Array.isArray(params) ? params : (params === undefined || params === null ? [] : [params]);
  const ns = String(namespace || '').toLowerCase();
  const arg0 = list[0] && typeof list[0] === 'object' ? list[0] : {};

  if (ns === 'solana') {
    if (method === 'signMessage') {
      const c = requireCodecs(codecs);
      const b64 = String(arg0.messageBase64 || '');
      if (!b64) throw dappRpcError(-32602, 'Solana message payload is missing');
      const bytes = c.base64ToBytes(b64);
      return [{ message: c.bytesToBase58(bytes) }];
    }
    if (method === 'signTransaction') {
      const b64 = String(arg0.transactionBase64 || arg0.transaction || '');
      if (!b64) throw dappRpcError(-32602, 'Missing Solana transaction');
      return [{ transaction: b64 }];
    }
    if (method === 'signAllTransactions') {
      const txs = Array.isArray(arg0.transactionsBase64) ? arg0.transactionsBase64.map((x) => String(x || '')) : [];
      if (txs.length === 0) throw dappRpcError(-32602, 'Missing Solana transactions');
      return [{ transactions: txs }];
    }
    if (method === 'signAndSendTransaction') {
      const b64 = String(arg0.transactionBase64 || arg0.transaction || '');
      if (!b64) throw dappRpcError(-32602, 'Missing Solana transaction');
      return [{ transaction: b64, options: arg0.options || {} }];
    }
    return list;
  }

  if (ns === 'near') {
    if (method === 'signAndSendTransactions') {
      if (Array.isArray(arg0)) return [{ transactions: arg0 }];
      if (Array.isArray(arg0.transactions)) return [{ transactions: arg0.transactions }];
      return [{ transactions: list }];
    }
    return list;
  }

  return list;
}

/** 统一错误对象：{ code, message } 契约与 WalletConnect 一致，页面只认这两个字段。 */
export function dappRpcError(code, message, data) {
  const err = new Error(message || 'DApp request failed');
  err.code = Number.isFinite(Number(code)) ? Number(code) : -32603;
  if (data !== undefined) err.data = data;
  return err;
}

export function serializeDappError(err) {
  if (!err) return { code: -32603, message: 'Unknown error' };
  const numeric = Number(err.code);
  return {
    code: Number.isFinite(numeric) && numeric !== 0 ? numeric : -32603,
    message: err.message ? String(err.message) : 'Request failed',
    ...(err.data !== undefined ? { data: err.data } : {})
  };
}

/**
 * 签名请求 → 授权裁决 + WC 事件（唯一入口）。
 * 顺序固定：方法分类 → 来源可信 → 命名空间已连接 → 会话视图 → 事件。
 * 任何一步不通过都返回 { ok:false }，调用方不得继续调用任何签名 port（0 次签名）。
 */
export function buildDappWcInvocation({
  request = {},
  origin = '',
  url = '',
  walletRef = {},
  walletId = '',
  connectedNamespaces = [],
  evmChains = [],
  evmChainId = 1,
  solanaChain = DAPP_DEFAULT_SOLANA_CHAIN,
  nearChain = DAPP_DEFAULT_NEAR_CHAIN,
  codecs = null
} = {}) {
  const deny = (code, message) => ({ ok: false, error: { code, message } });
  const cls = classifyDappMethod(request.namespace, request.method);
  if (cls.kind !== 'sign') {
    return deny(4200, cls.kind === 'read'
      ? `Method ${request.method} does not require signing`
      : `Unsupported method: ${request.method || ''}`);
  }
  if (!origin) return deny(4100, 'Untrusted DApp origin');

  const namespaces = normalizeNamespaces(connectedNamespaces);
  if (!namespaces.includes(cls.namespace)) {
    return deny(4100, `DApp origin is not connected for ${cls.namespace}`);
  }
  if (!cls.wcMethod) return deny(4200, `Unsupported method: ${request.method || ''}`);

  const ref = toWalletRef(walletRef);
  const chains = normalizeDappEvmChains(evmChains);
  const session = createDappSession({ walletRef: ref, connectedNamespaces: namespaces, evmChains: chains, solanaChain, nearChain });
  if (!session) return deny(4100, `Wallet has no ${cls.namespace} account for this DApp`);

  const chainId = dappChainIdForNamespace({ namespace: cls.namespace, evmChainId, solanaChain, nearChain });
  let params;
  try {
    params = buildDappWcParams({ namespace: cls.namespace, method: cls.method, params: request.params, codecs });
  } catch (err) {
    return { ok: false, error: serializeDappError(err) };
  }

  return {
    ok: true,
    origin: String(origin),
    url: String(url || origin),
    namespace: cls.namespace,
    method: cls.method,
    wcMethod: cls.wcMethod,
    walletRef: ref,
    mappedWalletId: String(walletId || ref.walletId || ''),
    evmChains: chains,
    event: {
      id: request.id === undefined ? null : request.id,
      topic: `dapp:${origin}`,
      params: { chainId, request: { method: cls.wcMethod, params } }
    },
    session
  };
}
