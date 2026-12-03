// Domain 层 · 内置 DApp 浏览器：WC 会话拼装与签名调用裁决（纯函数，无私钥）。
import {
  WC_EVM_EVENTS,
  WC_EVM_METHODS,
  WC_NEAR_METHODS,
  WC_SOLANA_METHODS,
  toWalletRef
} from './wc-session.mjs';
import {
  DAPP_ALLOWED_NAMESPACES,
  DAPP_DEFAULT_SOLANA_CHAIN,
  DAPP_DEFAULT_NEAR_CHAIN,
  classifyDappMethod,
  dappChainIdForNamespace,
  normalizeDappEvmChains,
  dappRpcError,
  serializeDappError
} from './dapp-policy-rules.mjs';

/** 注入脚本参数（只放「已授权」地址；未授权命名空间一律空串）。 */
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

function normalizeNamespaces(list) {
  const source = Array.isArray(list) ? list : [];
  const out = [];
  for (const ns of DAPP_ALLOWED_NAMESPACES) {
    if (source.map((x) => String(x || '').toLowerCase()).includes(ns)) out.push(ns);
  }
  return out;
}

/** 由「已连接来源的命名空间」拼出 WC 会话视图（只含地址，无密钥）。 */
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

/** 把注入 provider 的参数整形为 WalletConnect 规范参数。 */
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

/** 签名请求 → 授权裁决 + WC 事件（唯一入口）。 */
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
