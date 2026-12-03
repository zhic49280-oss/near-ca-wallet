// Chains 层 · DApp 请求公共运行时（跨链共用，纯函数 + 注入端口）。
// 迁移自 src/dapp-browser.js（已删除）：错误契约、来源标签、授权/设备验证端口调用、
// 桥接 Uint8Array 标记还原、签名密钥自愈。本模块不含任何链特定逻辑，也不持有私钥；
// wallet/contracts/crypto 一律由调用方通过 ctx 注入，默认值仅回退到宿主公开全局。

// 依赖规则：不 import UI/Domain，链/加密能力由调用方经 ctx 注入（crypto 默认回退 Infra），浏览器 ethers 走宿主全局或 ctx.ethers。
import { crypto as infraCrypto } from '../../infra/crypto/index.mjs';

/** 带 code（可选 data）的 JSON-RPC 风格错误。 */
export interface DappRpcError extends Error {
  code?: number | string;
  data?: unknown;
}

/** DApp 注入的请求上下文（字段按能力取用，缺哪个就走对应兜底）。 */
export interface DappRequestCtx {
  crypto?: unknown;
  contracts?: Record<string, unknown> | null;
  ethers?: unknown;
  wallet?: Record<string, unknown> | null;
  requestApprovalAsync?: (detail: Record<string, unknown>) => Promise<boolean>;
  verifyAuthAsync?: (wallet: unknown, reason: string) => Promise<boolean>;
  hydrateNearNamedAccountAsync?: (wallet: unknown) => Promise<unknown>;
  nativeOrigin?: string;
  origin?: string;
  nativeUrl?: string;
  url?: string;
  title?: string;
  activeEvmChainKey?: string;
  setEvmChain?: (chainKey: string, chainIdHex: string) => void;
  onSessionChainChanged?: (chainIdHex: string, chainKey: string) => void;
  isOriginConnected?: (origin: string, namespace: string) => boolean;
  isOriginDisconnected?: (origin: string, namespace: string) => boolean;
  autoConnectOrigin?: boolean;
  markOriginConnected?: (origin: string, namespace: string) => void;
  recordActivity?: (wallet: unknown, record: Record<string, unknown>) => void;
  recordWalletActivity?: (wallet: unknown, record: Record<string, unknown>) => void;
  [field: string]: unknown;
}

/** DApp 请求报文。 */
export interface DappRequest {
  namespace?: string;
  method?: string;
  params?: unknown[];
  nativeOrigin?: string;
  origin?: string;
  url?: string;
  title?: string;
  evmChainId?: number | string | null;
  chainKey?: string;
  [field: string]: unknown;
}

/** DApp JSON-RPC 命名空间。 */
export type DappNamespace = 'evm' | 'near' | 'solana';

export function getCryptoLib(ctx: DappRequestCtx | null | undefined): unknown {
  return (ctx && ctx.crypto) || infraCrypto;
}

export function getContractsLib(ctx: DappRequestCtx | null | undefined): Record<string, unknown> | null {
  return (ctx && ctx.contracts) || null;
}

export function getEthersLib(ctx: DappRequestCtx | null | undefined): unknown {
  return (ctx && ctx.ethers) ||
    (typeof globalThis !== 'undefined' && (globalThis as { ethers?: unknown }).ethers) ||
    (typeof window !== 'undefined' && (window as { ethers?: unknown }).ethers) ||
    null;
}

export function buildRpcError(code: number | string, message?: string, data?: unknown): DappRpcError {
  const err: DappRpcError = new Error(message || 'RPC Error');
  err.code = typeof code === 'number' ? code : -32603;
  if (data !== undefined) err.data = data;
  return err;
}

export function serializeRpcError(err: unknown): { code: number; message: string; data?: unknown } {
  const e = err as { code?: unknown; message?: unknown; data?: unknown } | null;
  if (!e) return { code: -32603, message: 'Unknown error' };
  return {
    code: typeof e.code === 'number' ? e.code : -32603,
    message: e.message ? String(e.message) : 'Request failed',
    ...(e.data !== undefined ? { data: e.data } : {})
  };
}

/** 单链配置的最小可读面。 */
export interface DappChainCfg {
  chainId?: number | string;
  name?: string;
  symbol?: string;
  rpc?: string;
  [field: string]: unknown;
}

export interface DappResolvedChain {
  key: string;
  cfg: DappChainCfg;
}

export function resolveEvmChainByIdOrKey(
  contracts: Record<string, unknown> | null | undefined,
  chainIdOrKey: unknown,
  fallbackKey = 'eth'
): DappResolvedChain | null {
  const chains = ((contracts && contracts.EVM_CHAINS) || {}) as Record<string, DappChainCfg>;
  if (typeof chainIdOrKey === 'number' || (typeof chainIdOrKey === 'string' && /^(0x[0-9a-f]+|\d+)$/i.test(chainIdOrKey.trim()))) {
    const targetNum = typeof chainIdOrKey === 'number'
      ? chainIdOrKey
      : (chainIdOrKey.trim().toLowerCase().startsWith('0x')
        ? parseInt(chainIdOrKey.trim(), 16)
        : Number(chainIdOrKey.trim()));
    if (Number.isFinite(targetNum) && targetNum > 0) {
      const hit = Object.entries(chains).find(([, cfg]) => Number(cfg && cfg.chainId) === targetNum);
      if (hit) return { key: hit[0], cfg: hit[1] };
      return null;
    }
  }
  const cleanKey = String(chainIdOrKey || fallbackKey || 'eth').trim().toLowerCase();
  if (chains[cleanKey]) return { key: cleanKey, cfg: chains[cleanKey] };
  return chains[fallbackKey] ? { key: fallbackKey, cfg: chains[fallbackKey] } : null;
}

export const EVM_READ_ONLY_METHODS: ReadonlySet<string> = new Set([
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
  'eth_getBlockByHash',
  'web3_clientVersion'
]);

export function normalizeOriginLabel(req: DappRequest | null | undefined, ctx: DappRequestCtx | null | undefined): string {
  const rawUrl = (ctx && (ctx.nativeOrigin || ctx.origin || ctx.nativeUrl || ctx.url))
    || (req && (req.nativeOrigin || req.origin || req.url))
    || '';
  try {
    const u = new URL(rawUrl);
    return u.origin || u.hostname || rawUrl;
  } catch (_) {
    return String(rawUrl || 'DApp');
  }
}

export function inferNamespace(req: DappRequest | null | undefined): DappNamespace {
  const explicit = String((req && req.namespace) || '').trim().toLowerCase();
  if (explicit === 'evm' || explicit === 'solana' || explicit === 'near') return explicit;
  const method = String((req && req.method) || '').trim();
  if (/^(eth_|net_|web3_|wallet_)/i.test(method)) return 'evm';
  if (/^(near_|requestSignIn|signAndSendTransaction)/i.test(method)) return 'near';
  return 'evm';
}

export async function ensureApproval(
  req: DappRequest,
  ctx: DappRequestCtx,
  detail: Record<string, unknown>
): Promise<true> {
  const fn = ctx && ctx.requestApprovalAsync;
  if (typeof fn !== 'function') {
    throw buildRpcError(4100, 'Approval handler unavailable');
  }
  const approved = await fn({
    namespace: inferNamespace(req),
    method: req.method,
    origin: normalizeOriginLabel(req, ctx),
    url: (ctx && (ctx.nativeUrl || ctx.url)) || req.url || '',
    title: req.title || (ctx && ctx.title) || '',
    ...detail
  });
  if (!approved) {
    throw buildRpcError(4001, 'User rejected the request.');
  }
  return true;
}

function decodeBase64ToUint8Array(b64: unknown, crypto: unknown): Uint8Array {
  const lib = crypto as { base64ToBytes?: (value: unknown) => Uint8Array } | null;
  if (lib && typeof lib.base64ToBytes === 'function') {
    return lib.base64ToBytes(b64);
  }
  if (typeof atob === 'function') {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // 浏览器/Node 都可能没有全局 Buffer：按全局存在性探测（不引入 @types/node）。
  const bufferCtor = (globalThis as { Buffer?: { from(input: string, encoding: string): Uint8Array } }).Buffer;
  if (typeof bufferCtor !== 'undefined') {
    return new Uint8Array(bufferCtor.from(String(b64 || ''), 'base64'));
  }
  return new Uint8Array(0);
}

/** 桥接标记对象（`{ __nexusType: 'Uint8Array', base64 | data }`）。 */
interface BridgeMarkerLike {
  __nexusType?: string;
  base64?: unknown;
  data?: unknown;
}

export function restoreBridgeMarkers(val: unknown, crypto: unknown): unknown {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Uint8Array) return val;
  if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(val)) return val;
  if (Array.isArray(val)) return val.map((item) => restoreBridgeMarkers(item, crypto));
  const marker = val as BridgeMarkerLike;
  if (marker.__nexusType === 'Uint8Array') {
    if (typeof marker.base64 === 'string') {
      return decodeBase64ToUint8Array(marker.base64, crypto);
    }
    if (Array.isArray(marker.data)) {
      return Uint8Array.from(marker.data as number[], (b) => Number(b) & 0xff);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = restoreBridgeMarkers(v, crypto);
  }
  return out;
}

export async function ensureDAppWalletReadyAsync<T extends Record<string, unknown> | null | undefined>(
  wallet: T,
  contracts: Record<string, unknown> | null | undefined,
  ctx: DappRequestCtx | null | undefined
): Promise<T> {
  if (!wallet) return wallet;
  if (!wallet.nearNamedAccount && ctx && typeof ctx.hydrateNearNamedAccountAsync === 'function') {
    await ctx.hydrateNearNamedAccountAsync(wallet).catch(() => {});
  }
  if (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function') {
    await (contracts.ensureWalletSigningKeysAsync as (wallet: T) => Promise<unknown>)(wallet).catch(() => {});
  }
  return wallet;
}

export async function ensureBiometricAuth(
  req: DappRequest,
  ctx: DappRequestCtx,
  reasonText?: string
): Promise<boolean> {
  const fn = ctx && ctx.verifyAuthAsync;
  if (typeof fn !== 'function') return true;
  const ok = await fn(ctx.wallet, reasonText || `${normalizeOriginLabel(req, ctx)}: ${req.method}`);
  if (!ok) {
    throw buildRpcError(4001, 'User cancelled security verification.');
  }
  return true;
}

export function parseHexBigInt(val: unknown): bigint {
  const s = String(val ?? '').trim();
  if (!s || s === '0x' || s === '0X') return 0n;
  try {
    return BigInt(s);
  } catch (_) {
    return 0n;
  }
}
