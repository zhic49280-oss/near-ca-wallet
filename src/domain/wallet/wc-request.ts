// Domain 层 · WalletConnect 请求生命周期（链无关）：请求队列 → 权限裁决 → 计划对象 → 交链层签名。
// 边界（安全红线）：
// - 本模块只接收「钱包视图」（walletId + 地址 + NEAR 账户名），永不接收 wallet 记录、私钥、助记词；
// - 授权不通过时直接返回错误，绝不调用任何签名端口（未授权 = 本地拒绝，0 次签名调用）；
// - 真正的签名由注入的 ports 完成，ports 实现位于 src/chains/（EVMSolanaNEAR 适配器），
//   本模块既不 import chains 具体实现，也不构造任何签名。
// 错误码按 WalletConnect 规范：4001 用户拒绝 / 4100 未授权 / 4200 不支持的方法 /
// 4902 未识别的链 / -32602 参数无效。文案翻译留在 UI 层（旧分片 230 的 code→双语映射）。
//
// 类型口径：只补类型，不改事件/计划/返回对象字段形状；金额仍以十进制字符串搬运（valueWei 为最小单位串）。
import { fromBaseUnits } from '../amounts/base-units.ts';
import {
  WC_EVM_METHODS,
  WC_SOLANA_METHODS,
  WC_NEAR_METHODS,
  sessionNamespaceAccounts,
  sessionNamespaceChains,
  sessionNamespaceMethods,
  toWalletRef
} from './wc-session.mjs';

export const WC_ERROR_CODES = Object.freeze({
  USER_REJECTED: 4001,
  UNAUTHORIZED: 4100,
  UNSUPPORTED_METHOD: 4200,
  DISCONNECTED: 4900,
  UNRECOGNIZED_CHAIN: 4902,
  INVALID_PARAMS: -32602
} as const);

export const WC_SUPPORTED_METHODS = Object.freeze([
  ...WC_EVM_METHODS,
  ...WC_SOLANA_METHODS,
  ...WC_NEAR_METHODS
]);

/** 稳定错误键（WcRequestError.codeKey 的取值域）。 */
export type WcErrorCodeKey = keyof typeof WC_ERROR_CODES;

/** 稳定错误键 → 规范错误码；UI 只按 code/codeKey 映射双语文案。 */
export class WcRequestError extends Error {
  codeKey: string;
  code: number;

  constructor(codeKey: string, message?: string, { code }: { code?: number } = {}) {
    super(message || codeKey);
    this.name = 'WcRequestError';
    this.codeKey = codeKey;
    this.code = code !== undefined ? code : ((WC_ERROR_CODES as Record<string, number>)[codeKey] || WC_ERROR_CODES.USER_REJECTED);
  }
}

/** 钱包视图（授权裁决输入；地址级，不含密钥）。 */
export interface WalletRefInput {
  walletId?: string;
  evmAddress?: string;
  solAddress?: string;
  nearAccountId?: string;
}

/** 归一后的钱包视图（四个字段均为字符串）。 */
export interface WalletRef {
  walletId: string;
  evmAddress: string;
  solAddress: string;
  nearAccountId: string;
}

/** 会话命名空间声明（只读子集）。 */
export interface WcSessionNamespace {
  accounts?: unknown[];
  chains?: unknown[];
  methods?: unknown[];
  [key: string]: unknown;
}

/** WalletConnect 会话（只读子集；不含密钥）。 */
export interface WcSessionLike {
  topic?: string;
  namespaces?: Record<string, WcSessionNamespace>;
  peer?: { metadata?: { name?: string; [key: string]: unknown } | null } | null;
  [key: string]: unknown;
}

/** 请求内部载荷（params.request）。 */
export interface WcRequestInner {
  method?: string;
  params?: unknown;
  [key: string]: unknown;
}

/** 请求外部信封（params）。 */
export interface WcEventParams {
  chainId?: string;
  request?: WcRequestInner;
  [key: string]: unknown;
}

/** 待处理 WalletConnect 事件。 */
export interface WcEvent {
  id?: unknown;
  topic?: string;
  params?: WcEventParams;
  [key: string]: unknown;
}

/** 归一后的请求上下文。 */
export interface RequestContext {
  id: unknown;
  topic: string;
  chainId: string;
  namespace: string;
  method: string;
  params: unknown[];
}

/** 授权失败载荷。 */
export interface WcErrorPayload {
  code: number;
  codeKey: string;
  reason?: string;
  message: string;
}

/** 授权裁决结果。 */
export type AuthorizeResult =
  | { ok: true; context: RequestContext }
  | { ok: false; error: WcErrorPayload };

/** 链配置条目（EVM）。 */
export interface EvmChainEntry {
  chainId?: number | string;
  key?: string;
  symbol?: string;
  [key: string]: unknown;
}

export type EvmChainsInput = readonly EvmChainEntry[] | Record<string, EvmChainEntry> | null | undefined;

/** 计划对象 kind（与链层签名端口一一对应）。 */
export type WcPlanKind =
  | 'evm_digest_sign'
  | 'evm_message_sign'
  | 'evm_typed_data'
  | 'evm_transaction'
  | 'chain_switch'
  | 'solana_message'
  | 'solana_transaction_sign'
  | 'solana_transaction_send'
  | 'solana_transactions_sign'
  | 'near_message'
  | 'near_transactions';

interface WcPlanBase {
  kind: WcPlanKind;
  method: string;
  chainId: string;
  requiresConfirmation?: boolean;
}

export interface WcEvmMessageSignPlan extends WcPlanBase {
  kind: 'evm_digest_sign' | 'evm_message_sign';
  message: string;
  isHex: boolean;
  requiresConfirmation: boolean;
}

export interface WcEvmTypedDataPlan extends WcPlanBase {
  kind: 'evm_typed_data';
  domain: unknown;
  types: Record<string, unknown>;
  value: unknown;
  primaryType: string;
}

export interface WcEvmTransactionPlan extends WcPlanBase {
  kind: 'evm_transaction';
  chainKey: string;
  symbol: string;
  from: string;
  to: string | null;
  data: string;
  valueWei: string;
  valueNative: string;
  gasLimit: string | null;
}

export interface WcChainSwitchPlan extends WcPlanBase {
  kind: 'chain_switch';
  targetChainId: string;
  targetChainIdNum: number | null;
  supported: boolean;
}

export interface WcSolanaMessagePlan extends WcPlanBase {
  kind: 'solana_message';
  message: string;
}

export interface WcSolanaTransactionPlan extends WcPlanBase {
  kind: 'solana_transaction_sign' | 'solana_transaction_send';
  base64Tx: string;
}

export interface WcSolanaTransactionsPlan extends WcPlanBase {
  kind: 'solana_transactions_sign';
  base64Txs: string[];
}

export interface WcNearMessagePlan extends WcPlanBase {
  kind: 'near_message';
  message: string;
  recipient: string;
  callbackUrl: string;
  nonce: unknown;
}

export interface WcNearTransactionsPlan extends WcPlanBase {
  kind: 'near_transactions';
  txs: unknown[];
  single: boolean;
}

/** 交给链层的计划对象（判别联合）。 */
export type WcRequestPlan =
  | WcEvmMessageSignPlan
  | WcEvmTypedDataPlan
  | WcEvmTransactionPlan
  | WcChainSwitchPlan
  | WcSolanaMessagePlan
  | WcSolanaTransactionPlan
  | WcSolanaTransactionsPlan
  | WcNearMessagePlan
  | WcNearTransactionsPlan;

export type WcSignerPort = (plan: WcRequestPlan) => Promise<unknown> | unknown;

/** 注入的链层签名端口 + 前置校验/确认/记账钩子。 */
export interface WcRequestPorts {
  signEvmMessage?: WcSignerPort;
  signEvmTypedData?: WcSignerPort;
  sendEvmTransaction?: WcSignerPort;
  switchEvmChain?: WcSignerPort;
  signSolanaMessage?: WcSignerPort;
  signSolanaTransaction?: WcSignerPort;
  sendSolanaTransaction?: WcSignerPort;
  signSolanaTransactions?: WcSignerPort;
  signNearMessage?: WcSignerPort;
  sendNearTransactions?: WcSignerPort;
  validateBalance?: (plan: WcEvmTransactionPlan) => Promise<unknown> | unknown;
  confirmRequest?: (plan: WcRequestPlan) => Promise<boolean> | boolean;
  confirm?: (plan: WcRequestPlan) => Promise<boolean> | boolean;
  recordActivity?: (plan: WcEvmTransactionPlan, result: unknown) => Promise<unknown> | unknown;
  [key: string]: unknown;
}

/** 请求编排结果（stage 标明失败阶段；cancelled 表示用户取消，请求保持待处理）。 */
export interface WcRunResult {
  ok: boolean;
  stage: 'authorize' | 'plan' | 'confirm' | 'execute';
  plan: WcRequestPlan | null;
  error: WcErrorPayload | null;
  result?: unknown;
  cancelled?: boolean;
}

/** 请求审批卡视图模型（只整形，不渲染、不做 i18n、不碰私钥）。 */
export interface WcRequestVm {
  empty: boolean;
  id?: unknown;
  topic?: string;
  method?: string;
  params?: unknown;
  chainId?: string;
  dappName?: string;
  approving?: boolean;
  valueText?: string;
  symbol?: string;
  highRisk?: boolean;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function isEvmAddressHex(value: unknown): boolean {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

export function parseHexBigInt(value: unknown): bigint {
  const s = String(value === undefined || value === null ? '' : value).trim();
  if (!s || s === '0x' || s === '0X') return 0n;
  try {
    return BigInt(s);
  } catch (_) {
    return 0n;
  }
}

/** 把 WC 事件归一成 { id, topic, chainId, namespace, method, params }。 */
export function resolveRequestContext(event: WcEvent | null | undefined): RequestContext {
  const params: WcEventParams = (event && event.params) || {};
  const inner: WcRequestInner = params.request || {};
  const method = String(inner.method || '');
  const chainId = String(params.chainId || 'eip155:1');
  return {
    id: event && event.id,
    topic: event && event.topic ? String(event.topic) : '',
    chainId,
    namespace: chainId.split(':')[0].toLowerCase(),
    method,
    params: Array.isArray(inner.params) ? inner.params : (inner.params === undefined || inner.params === null ? [] : [inner.params])
  };
}

/** 请求队列（纯状态机）接口。 */
export interface WcRequestQueue {
  readonly size: number;
  readonly pending: WcEvent | null;
  push(event: WcEvent): 'pending' | 'queued';
  shift(): WcEvent | null;
  drainTopic(topic?: string): WcEvent | null;
  clear(): null;
  toArray(): WcEvent[];
}

/**
 * 请求队列（纯状态机）：`pending` 永远是队首。
 * 旧行为等价：已有 pending 时新请求排队；drainTopic 清掉该会话排队项并前移；
 * shift 前移一条；clear 全清。
 */
export function createRequestQueue(): WcRequestQueue {
  const items: WcEvent[] = [];
  return {
    get size(): number { return items.length; },
    get pending(): WcEvent | null { return items[0] || null; },
    /** 入队；返回 'pending'（成为队首）或 'queued'。 */
    push(event: WcEvent): 'pending' | 'queued' {
      items.push(event);
      return items.length === 1 ? 'pending' : 'queued';
    },
    /** 弹掉队首，返回新的队首（没有则 null）。 */
    shift(): WcEvent | null {
      items.shift();
      return items[0] || null;
    },
    /** 清掉某会话的全部排队请求，返回新的队首。 */
    drainTopic(topic?: string): WcEvent | null {
      if (!topic) return items[0] || null;
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i] && items[i].topic === topic) items.splice(i, 1);
      }
      return items[0] || null;
    },
    clear(): null { items.length = 0; return null; },
    toArray(): WcEvent[] { return items.slice(); }
  };
}

/**
 * 本地权限裁决：未授权会话 / 未批准链 / 未批准账户 / 不支持的方法一律本地拒绝。
 * 返回 { ok: true } 或 { ok: false, error: { code, codeKey, message, reason } }。
 * 注意：这里不产生任何签名调用。
 */
export function authorizeRequest({ session = null, event = null, walletRef = {}, mappedWalletId = '' }: {
  session?: WcSessionLike | null;
  event?: WcEvent | null;
  walletRef?: WalletRefInput;
  mappedWalletId?: string;
} = {}): AuthorizeResult {
  const ref = toWalletRef(walletRef) as WalletRef;
  const ctx = resolveRequestContext(event);
  const deny = (codeKey: string, reason: string, code?: number): { ok: false; error: WcErrorPayload } => ({
    ok: false,
    error: {
      code: code !== undefined ? code : ((WC_ERROR_CODES as Record<string, number>)[codeKey] || WC_ERROR_CODES.UNAUTHORIZED),
      codeKey,
      reason,
      message: reason
    }
  });

  if (!session) return deny('UNAUTHORIZED', 'Unknown or disconnected WalletConnect session');
  if (mappedWalletId && String(mappedWalletId) !== ref.walletId) {
    return deny('UNAUTHORIZED', 'Active wallet account mismatch');
  }
  if (!ctx.method) return deny('INVALID_PARAMS', 'Request method missing', WC_ERROR_CODES.INVALID_PARAMS);
  if (!WC_SUPPORTED_METHODS.includes(ctx.method)) {
    return deny('UNSUPPORTED_METHOD', `Unsupported method: ${ctx.method}`);
  }

  const nsChains = sessionNamespaceChains(session, ctx.namespace) as string[];
  const nsMethods = sessionNamespaceMethods(session, ctx.namespace) as string[];
  const nsAccounts = sessionNamespaceAccounts(session, ctx.namespace, { lower: ctx.namespace !== 'solana' }) as string[];

  if (nsChains.length === 0) {
    return deny('UNAUTHORIZED', `Session did not approve ${ctx.namespace} namespace`);
  }
  if (!nsChains.includes(ctx.chainId)) {
    return deny('UNAUTHORIZED', `Chain ${ctx.chainId} is not approved for this session`);
  }
  if (nsMethods.length > 0 && !nsMethods.includes(ctx.method)) {
    return deny('UNAUTHORIZED', `Method ${ctx.method} is not approved for this session`);
  }

  const expectedAccount = ctx.namespace === 'eip155'
    ? ref.evmAddress
    : (ctx.namespace === 'solana' ? ref.solAddress : ref.nearAccountId.toLowerCase());
  if (nsAccounts.length > 0 && expectedAccount && !nsAccounts.includes(expectedAccount)) {
    return deny('UNAUTHORIZED', 'Active wallet account mismatch');
  }
  return { ok: true, context: ctx };
}

function pickMessageParam(method: string, list: readonly unknown[]): unknown {
  const p0 = list[0] === undefined || list[0] === null ? '' : list[0];
  const p1 = list[1] === undefined || list[1] === null ? '' : list[1];
  if (method === 'eth_sign') {
    if (isEvmAddressHex(p1) && p0 !== '' && !isEvmAddressHex(p0)) return p0;
    return p1 !== '' ? p1 : p0;
  }
  if (isEvmAddressHex(p0) && p1 !== '' && !isEvmAddressHex(p1)) return p1;
  return p0;
}

function pickTypedDataArg(list: readonly unknown[]): unknown {
  return (list[1] !== undefined && !isEvmAddressHex(list[1])) ? list[1] : list[0];
}

function resolveEvmChain(evmChains: EvmChainsInput, chainId: unknown): EvmChainEntry | null {
  const list: readonly EvmChainEntry[] = Array.isArray(evmChains) ? evmChains : (evmChains ? Object.values(evmChains) : []);
  return list.find((c) => c && Number(c.chainId) === Number(chainId)) || null;
}

/**
 * 组装交给链层的「计划对象」。除了结构归一，不做任何网络/签名动作。
 * 不支持的链（不在调用方提供的链表里）→ 4902；缺参数 → -32602。
 */
export function planRequest({ event = null, evmChains = [] }: {
  event?: WcEvent | null;
  evmChains?: EvmChainsInput;
} = {}): WcRequestPlan {
  const ctx = resolveRequestContext(event);
  const list = ctx.params;
  switch (ctx.method) {
    case 'personal_sign':
    case 'eth_sign': {
      const message = pickMessageParam(ctx.method, list);
      if (message === '' || message === undefined || message === null) {
        throw new WcRequestError('INVALID_PARAMS', 'Signing request has no message payload');
      }
      const raw = typeof message === 'string' ? message : String(message);
      return {
        kind: ctx.method === 'eth_sign' ? 'evm_digest_sign' : 'evm_message_sign',
        method: ctx.method,
        chainId: ctx.chainId,
        message: raw,
        isHex: /^0x[0-9a-fA-F]*$/.test(raw),
        requiresConfirmation: ctx.method === 'eth_sign'
      };
    }
    case 'eth_signTypedData':
    case 'eth_signTypedData_v3':
    case 'eth_signTypedData_v4': {
      const arg = pickTypedDataArg(list);
      let parsed: Record<string, unknown>;
      try {
        parsed = (typeof arg === 'string' ? JSON.parse(arg) : arg) as Record<string, unknown>;
      } catch (_) {
        throw new WcRequestError('INVALID_PARAMS', 'Typed data payload is not valid JSON');
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new WcRequestError('INVALID_PARAMS', 'Typed data payload is missing');
      }
      const types: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(asRecord(parsed.types))) {
        if (key !== 'EIP712Domain') types[key] = value;
      }
      return {
        kind: 'evm_typed_data',
        method: ctx.method,
        chainId: ctx.chainId,
        domain: parsed.domain || {},
        types,
        value: parsed.message || parsed.value || {},
        primaryType: String(parsed.primaryType || '')
      };
    }
    case 'eth_sendTransaction': {
      const tx = list[0];
      if (!tx || typeof tx !== 'object') throw new WcRequestError('INVALID_PARAMS', 'Transaction payload is missing');
      const txObj = tx as Record<string, unknown>;
      const chain = resolveEvmChain(evmChains, ctx.chainId.split(':')[1] || '1');
      if (!chain) {
        throw new WcRequestError('UNRECOGNIZED_CHAIN', `Unsupported chainId: ${ctx.chainId}`, {
          code: WC_ERROR_CODES.UNRECOGNIZED_CHAIN
        });
      }
      const valueWei = parseHexBigInt(txObj.value);
      const gasRaw = txObj.gasLimit !== undefined && txObj.gasLimit !== null ? txObj.gasLimit : txObj.gas;
      const gasBig = gasRaw ? parseHexBigInt(gasRaw) : 0n;
      return {
        kind: 'evm_transaction',
        method: ctx.method,
        chainId: ctx.chainId,
        chainKey: String(chain.key || ''),
        symbol: String(chain.symbol || ''),
        from: String(txObj.from || ''),
        to: txObj.to ? String(txObj.to) : null,
        data: txObj.data ? String(txObj.data) : '0x',
        valueWei: valueWei.toString(),
        valueNative: fromBaseUnits(valueWei.toString(), 18),
        gasLimit: gasBig > 0n ? gasBig.toString() : null
      };
    }
    case 'wallet_switchEthereumChain':
    case 'wallet_addEthereumChain': {
      const arg = asRecord(list[0]);
      const chainIdHex = String(arg.chainId || '');
      const chainIdNum = Number(chainIdHex);
      const chain = Number.isFinite(chainIdNum) ? resolveEvmChain(evmChains, chainIdNum) : null;
      return {
        kind: 'chain_switch',
        method: ctx.method,
        chainId: ctx.chainId,
        targetChainId: chainIdHex,
        targetChainIdNum: Number.isFinite(chainIdNum) ? chainIdNum : null,
        supported: Boolean(chain)
      };
    }
    case 'solana_signMessage': {
      const arg = list[0] && typeof list[0] === 'object' ? list[0] as Record<string, unknown> : { message: list[0] };
      const message = String((arg && arg.message) || '');
      if (!message) throw new WcRequestError('INVALID_PARAMS', 'Solana message payload is missing');
      return { kind: 'solana_message', method: ctx.method, chainId: ctx.chainId, message };
    }
    case 'solana_signTransaction':
    case 'solana_signAndSendTransaction': {
      const arg = list[0] && typeof list[0] === 'object' ? list[0] as Record<string, unknown> : {};
      const base64Tx = String(arg.transaction || arg.transactionBase64 || '');
      if (!base64Tx) throw new WcRequestError('INVALID_PARAMS', 'Missing Solana transaction');
      return {
        kind: ctx.method === 'solana_signAndSendTransaction' ? 'solana_transaction_send' : 'solana_transaction_sign',
        method: ctx.method,
        chainId: ctx.chainId,
        base64Tx
      };
    }
    case 'solana_signAllTransactions': {
      const arg = list[0] && typeof list[0] === 'object' ? list[0] as Record<string, unknown> : {};
      const txs = Array.isArray(arg.transactions) ? arg.transactions : list;
      const base64Txs = txs.map((tx) => String(tx || '')).filter(Boolean);
      if (base64Txs.length === 0) throw new WcRequestError('INVALID_PARAMS', 'Missing Solana transactions');
      return { kind: 'solana_transactions_sign', method: ctx.method, chainId: ctx.chainId, base64Txs };
    }
    case 'near_signMessage': {
      const arg = list[0] && typeof list[0] === 'object' ? list[0] as Record<string, unknown> : {};
      return {
        kind: 'near_message',
        method: ctx.method,
        chainId: ctx.chainId,
        message: String(arg.message || ''),
        recipient: String(arg.recipient || ''),
        callbackUrl: arg.callbackUrl ? String(arg.callbackUrl) : '',
        nonce: arg.nonce === undefined || arg.nonce === null ? null : arg.nonce
      };
    }
    case 'near_signAndSendTransaction':
    case 'near_signAndSendTransactions': {
      const arg = list[0] && typeof list[0] === 'object' ? list[0] as Record<string, unknown> : {};
      const txs: unknown[] = ctx.method === 'near_signAndSendTransaction'
        ? [arg]
        : (Array.isArray(arg.transactions) ? arg.transactions : list);
      if (!Array.isArray(txs) || txs.length === 0) throw new WcRequestError('INVALID_PARAMS', 'Missing NEAR transactions');
      return { kind: 'near_transactions', method: ctx.method, chainId: ctx.chainId, txs, single: ctx.method === 'near_signAndSendTransaction' };
    }
    default:
      throw new WcRequestError('UNSUPPORTED_METHOD', `Unsupported method: ${ctx.method}`);
  }
}

const PLAN_PORT: Record<WcPlanKind, string> = {
  evm_digest_sign: 'signEvmMessage',
  evm_message_sign: 'signEvmMessage',
  evm_typed_data: 'signEvmTypedData',
  evm_transaction: 'sendEvmTransaction',
  chain_switch: 'switchEvmChain',
  solana_message: 'signSolanaMessage',
  solana_transaction_sign: 'signSolanaTransaction',
  solana_transaction_send: 'sendSolanaTransaction',
  solana_transactions_sign: 'signSolanaTransactions',
  near_message: 'signNearMessage',
  near_transactions: 'sendNearTransactions'
};

function toErrorPayload(err: unknown): WcErrorPayload {
  const e = (err || {}) as { code?: unknown; codeKey?: unknown; message?: unknown };
  const numeric = Number(e.code);
  return {
    code: Number.isFinite(numeric) && numeric !== 0 ? numeric : WC_ERROR_CODES.USER_REJECTED,
    codeKey: String(e.codeKey || ''),
    message: String(e.message || 'WalletConnect request failed')
  };
}

/**
 * 请求 → 计划 → 交链层签名的唯一编排入口。
 * - 授权失败：直接返回 { ok:false, stage:'authorize', error }，保证 0 次签名调用；
 * - 计划失败：{ ok:false, stage:'plan', error }；
 * - 签名/广播失败：{ ok:false, stage:'execute', error }；
 * - 成功：{ ok:true, plan, result }，result 即 DApp 应收到的 JSON-RPC result。
 */
export async function runWcRequest({
  event = null,
  session = null,
  walletRef = {},
  mappedWalletId = '',
  evmChains = [],
  ports = {}
}: {
  event?: WcEvent | null;
  session?: WcSessionLike | null;
  walletRef?: WalletRefInput;
  mappedWalletId?: string;
  evmChains?: EvmChainsInput;
  ports?: WcRequestPorts;
} = {}): Promise<WcRunResult> {
  const authorized = authorizeRequest({ session, event, walletRef, mappedWalletId });
  if (!authorized.ok) return { ok: false, stage: 'authorize', plan: null, error: authorized.error, result: null };

  let plan: WcRequestPlan;
  try {
    plan = planRequest({ event, evmChains });
  } catch (err) {
    return { ok: false, stage: 'plan', plan: null, error: toErrorPayload(err), result: null };
  }

  const portName: string = PLAN_PORT[plan.kind];
  const port: unknown = portName ? ports[portName] : null;
  if (typeof port !== 'function') {
    return {
      ok: false,
      stage: 'execute',
      plan,
      error: { code: WC_ERROR_CODES.UNSUPPORTED_METHOD, codeKey: 'UNSUPPORTED_METHOD', message: `No signer port for ${plan.kind}` },
      result: null
    };
  }

  try {
    if (plan.kind === 'evm_transaction' && typeof ports.validateBalance === 'function') {
      await ports.validateBalance(plan);
    }
    // 设备原生生物识别/系统锁屏门 + 派生私钥自愈：返回 false 表示用户取消，请求保持待处理。
    if (typeof ports.confirmRequest === 'function') {
      const confirmed = await ports.confirmRequest(plan);
      if (confirmed === false) {
        return { ok: false, stage: 'confirm', plan, error: null, result: null, cancelled: true };
      }
    }
    if (plan.requiresConfirmation && typeof ports.confirm === 'function') {
      const confirmed = await ports.confirm(plan);
      if (!confirmed) throw new WcRequestError('USER_REJECTED', 'User rejected blind signing request');
    }
    const result = await (port as WcSignerPort)(plan);
    if (plan.kind === 'evm_transaction' && typeof ports.recordActivity === 'function') {
      await ports.recordActivity(plan, result);
    }
    return { ok: true, stage: 'execute', plan, error: null, result };
  } catch (err) {
    return { ok: false, stage: 'execute', plan, error: toErrorPayload(err), result: null };
  }
}

/**
 * 请求审批卡视图模型（只整形，不渲染、不做 i18n、不碰私钥）。
 * 高危判定仍由 UI（WalletConnectPanelText）基于本视图模型给出；calldata 解码不在 Domain。
 * @param opts.event 待处理 WC 请求（{ id, topic, params }）
 * @param opts.session DApp 会话（取 peer.metadata.name）
 * @param opts.approving 审批是否在途
 * @param opts.evmChains 链配置表（chainId/symbol），用于原生币符号
 */
export function buildWcRequestVm({ event = null, session = null, approving = false, evmChains = null }: {
  event?: WcEvent | null;
  session?: WcSessionLike | null;
  approving?: boolean;
  evmChains?: EvmChainsInput;
} = {}): WcRequestVm {
  if (!event) return { empty: true };
  const req: WcRequestInner = (event.params && event.params.request) || {};
  const chainId = (event.params && event.params.chainId) || 'eip155:1';
  const peerMeta = session && session.peer && session.peer.metadata ? session.peer.metadata : null;
  const vm: WcRequestVm = {
    empty: false,
    id: event.id,
    topic: event.topic,
    method: req.method || '',
    params: req.params,
    chainId,
    dappName: (peerMeta && peerMeta.name) || '',
    approving: Boolean(approving),
    valueText: '',
    symbol: '',
    highRisk: false
  };
  if (req.method === 'eth_sendTransaction' && Array.isArray(req.params) && req.params[0]) {
    const tx = req.params[0] as Record<string, unknown>;
    vm.valueText = fromBaseUnits(parseHexBigInt(tx.value).toString(), 18);
    const cidNum = Number(String(chainId).split(':')[1] || 1);
    const evmList: readonly EvmChainEntry[] = evmChains ? (Array.isArray(evmChains) ? evmChains : Object.values(evmChains)) : [];
    const entry = evmList.find((c) => c && Number(c.chainId) === cidNum) || null;
    vm.symbol = (entry && entry.symbol) || 'ETH';
  }
  return vm;
}
