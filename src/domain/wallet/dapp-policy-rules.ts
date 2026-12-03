// Domain 层 · 内置 DApp 浏览器：URL、来源可信与方法分类策略规则。
/** EVM 链配置的宽松视图（调用方可能传 contracts.EVM_CHAINS 的任意字段）。 */
export interface EvmChainLike {
  key?: unknown;
  chainId?: unknown;
  symbol?: unknown;
  [key: string]: unknown;
}

/** 归一后的 EVM 链条目（chainId 必为有限正数）。 */
export interface NormalizedEvmChain {
  key: string;
  chainId: number;
  symbol: string;
}

/** 可信来源（URL + origin）。 */
export interface TrustedDappOrigin {
  origin: string;
  url: string;
}

/** 方法分类结果（kind 决定走只读通道还是签名通道）。 */
export interface DappMethodClassification {
  namespace: string;
  method: string;
  wcMethod: string;
  kind: 'sign' | 'read' | 'unsupported';
}

/** 序列化后的 DApp 错误载荷。 */
export interface DappRpcErrorPayload {
  code: number;
  message: string;
  data?: unknown;
}

export const DAPP_ALLOWED_NAMESPACES = Object.freeze(['evm', 'solana', 'near']);

export const DAPP_DEFAULT_SOLANA_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
export const DAPP_DEFAULT_NEAR_CHAIN = 'near:mainnet';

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

export function isLoopbackHostname(hostname: unknown): boolean {
  const h = String(hostname || '').trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function hasForbiddenScheme(value: unknown): boolean {
  const lower = String(value || '').trim().toLowerCase();
  return DAPP_FORBIDDEN_SCHEMES.some((scheme) => lower.startsWith(scheme));
}

export function sanitizeDappUrl(rawInput: unknown, { allowHttpLocalhost = false }: { allowHttpLocalhost?: boolean } = {}): string | null {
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

  let parsed: URL;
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

export function resolveTrustedDappOrigin({
  nativeOrigin = '',
  nativeUrl = '',
  currentOrigin = '',
  currentUrl = '',
  nativeOpen = false,
  sanitize = sanitizeDappUrl
}: {
  nativeOrigin?: unknown;
  nativeUrl?: unknown;
  currentOrigin?: string;
  currentUrl?: string;
  nativeOpen?: boolean;
  sanitize?: (raw: unknown) => string | null;
} = {}): TrustedDappOrigin | null {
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

export function resolveActiveEvmChain(evmChainsRecord: unknown, chainKey: unknown): EvmChainLike {
  const chains: Record<string, EvmChainLike> = evmChainsRecord && typeof evmChainsRecord === 'object'
    ? evmChainsRecord as Record<string, EvmChainLike>
    : {};
  const key = String(chainKey || 'eth');
  return chains[key] || chains.eth || { chainId: 1 };
}

export function normalizeDappEvmChains(evmChains: unknown): NormalizedEvmChain[] {
  const list: unknown[] = Array.isArray(evmChains) ? evmChains : Object.values((evmChains || {}) as Record<string, unknown>);
  const out: NormalizedEvmChain[] = [];
  const seen = new Set<number>();
  for (const chain of list) {
    if (!chain) continue;
    const entry = chain as EvmChainLike;
    const chainId = Number(entry.chainId);
    if (!Number.isFinite(chainId) || chainId <= 0 || seen.has(chainId)) continue;
    seen.add(chainId);
    out.push({ key: String(entry.key || ''), chainId, symbol: String(entry.symbol || '') });
  }
  return out.sort((a, b) => a.chainId - b.chainId);
}

export function toEvmChainList(evmChainsRecord: unknown): NormalizedEvmChain[] {
  const chains: Record<string, EvmChainLike> = evmChainsRecord && typeof evmChainsRecord === 'object'
    ? evmChainsRecord as Record<string, EvmChainLike>
    : {};
  return normalizeDappEvmChains(Object.entries(chains).map(([key, cfg]) => ({
    key,
    chainId: cfg && cfg.chainId,
    symbol: cfg && cfg.symbol
  })));
}

export function resolvePageChangedState({ url = '', sanitize = sanitizeDappUrl }: {
  url?: string;
  sanitize?: (raw: unknown) => string | null;
} = {}): { currentUrl: string; currentOrigin: string } {
  const safe = sanitize(String(url || ''));
  if (!safe) return { currentUrl: '', currentOrigin: '' };
  let currentOrigin = '';
  try { currentOrigin = new URL(safe).origin; } catch (_) {}
  return { currentUrl: safe, currentOrigin };
}

export function classifyDappMethod(namespace: unknown, method: unknown): DappMethodClassification {
  const ns = String(namespace || '').trim().toLowerCase();
  const name = String(method || '').trim();
  const base = { namespace: ns, method: name, wcMethod: '' };
  if (!DAPP_ALLOWED_NAMESPACES.includes(ns) || !name) return { ...base, kind: 'unsupported' };
  const wcMap = (DAPP_WC_METHODS as Record<string, Record<string, string>>)[ns] || {};
  if (((DAPP_SIGN_METHODS as Record<string, readonly string[]>)[ns] || []).includes(name)) {
    return { ...base, kind: 'sign', wcMethod: wcMap[name] || '' };
  }
  if (((DAPP_READ_METHODS as Record<string, readonly string[]>)[ns] || []).includes(name)) return { ...base, kind: 'read' };
  return { ...base, kind: 'unsupported' };
}

export function dappChainIdForNamespace({
  namespace,
  evmChainId = 1,
  solanaChain = DAPP_DEFAULT_SOLANA_CHAIN,
  nearChain = DAPP_DEFAULT_NEAR_CHAIN
}: {
  namespace?: unknown;
  evmChainId?: unknown;
  solanaChain?: unknown;
  nearChain?: unknown;
} = {}): string {
  const ns = String(namespace || '').toLowerCase();
  if (ns === 'evm') {
    const id = Number(evmChainId);
    return `eip155:${Number.isFinite(id) && id > 0 ? id : 1}`;
  }
  if (ns === 'solana') return String(solanaChain || DAPP_DEFAULT_SOLANA_CHAIN);
  if (ns === 'near') return String(nearChain || DAPP_DEFAULT_NEAR_CHAIN);
  return '';
}

export function dappRpcError(code: unknown, message?: unknown, data?: unknown): Error & { code: number; data?: unknown } {
  const err = new Error(((message as string) || 'DApp request failed')) as Error & { code: number; data?: unknown };
  err.code = Number.isFinite(Number(code)) ? Number(code) : -32603;
  if (data !== undefined) err.data = data;
  return err;
}

export function serializeDappError(err: unknown): DappRpcErrorPayload {
  if (!err) return { code: -32603, message: 'Unknown error' };
  const info = err as { code?: unknown; message?: unknown; data?: unknown };
  const numeric = Number(info.code);
  return {
    code: Number.isFinite(numeric) && numeric !== 0 ? numeric : -32603,
    message: info.message ? String(info.message) : 'Request failed',
    ...(info.data !== undefined ? { data: info.data } : {})
  };
}
