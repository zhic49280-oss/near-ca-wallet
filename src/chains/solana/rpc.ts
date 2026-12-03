// Chains 层 · Solana JSON-RPC：节点池接线、读写方法的对冲策略，以及「哪些响应算失败/该不该换节点」的链特有规则。
// 依赖规则：Chains 可以依赖 Infra（rpc-pool）；不依赖 UI / Domain；不做国际化（错误只带 code/消息，由旧层映射文案）。
// 不产生假数据：RPC 没返回 result 一律按失败处理，绝不用默认值兜底成 "成功"。

import { createJsonRpcCaller } from '../../infra/rpc-pool.ts';
import type { JsonRpcCallOptions, RpcPool, RpcSend } from '../../infra/rpc-pool.ts';

/** 读方法默认 90s 冷却（与旧 020 节点池一致）。 */
export const SOLANA_RPC_COOLDOWN_MS = 90_000;
/** 读方法延迟对冲：主节点 800ms 未回即并发第二个节点（写方法与 simulate 不做对冲，避免重复广播）。 */
export const SOLANA_RPC_HEDGE_MS = 800;

/** 注入的 RPC 执行端口（method + params + timeoutMs）。 */
export type SolanaRunRpc = (method: string, params: unknown, timeoutMs?: number) => Promise<unknown>;

/** getSignatureStatuses 单条状态（只声明本模块读取的字段）。 */
export interface SolanaSignatureStatus {
  err?: unknown;
  confirmationStatus?: unknown;
  meta?: { err?: unknown } | null;
  [field: string]: unknown;
}

/** 确认状态判定结果。 */
export interface SolanaSignatureVerdict {
  state: 'pending' | 'confirmed' | 'failed';
  status: SolanaSignatureStatus | null;
  error: unknown;
}

/** `createSolanaRpcCaller` 配置。 */
export interface SolanaRpcCallerOptions {
  endpoints?: readonly string[] | (() => string[]);
  /** 传输函数（旧层注入带超时/文案的 fetch）。 */
  send?: RpcSend;
  /** 共享冷却表。 */
  cooldownStore?: Record<string, number> | null;
  /** 可注入时钟（测试）。 */
  now?: () => number;
}

/** RPC 执行器端口。 */
export interface SolanaRpcCaller {
  pool: RpcPool;
  call(method: string, params: unknown, timeoutMs: number, options?: JsonRpcCallOptions): Promise<unknown>;
}

/** `awaitSolanaSignatureStatus` 入参。 */
export interface SolanaAwaitStatusArgs {
  runRpc?: SolanaRunRpc | null;
  signature?: unknown;
  timeoutMs?: number;
  intervalMs?: number;
  pollTimeoutMs?: number;
  interpret?: (result: unknown) => SolanaSignatureVerdict;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/** `broadcastAndConfirmSolanaTransaction` 入参。 */
export interface SolanaBroadcastArgs {
  runRpc?: SolanaRunRpc | null;
  signedBase64?: unknown;
  explorerBase?: string;
  sendTimeoutMs?: number;
  confirmTimeoutMs?: number;
  intervalMs?: number;
  interpret?: (result: unknown) => SolanaSignatureVerdict;
  sleep?: (ms: number) => Promise<unknown>;
}

/** 只有只读方法允许对冲；sendTransaction / simulateTransaction 必须单节点顺序执行。 */
export function isSolanaReadOnlyMethod(method: string): boolean {
  return method !== 'sendTransaction' && method !== 'simulateTransaction';
}

/** 本地代理节点（Nexus 自建 /solana-rpc）优先单独尝试，失败再并发公共节点。 */
export function isLocalSolanaProxy(url: unknown): boolean {
  return Boolean(url && String(url).endsWith('/solana-rpc'));
}

const TRANSIENT_PATTERN = /rate|limit|429|403|timeout|unavailable|too many|header not found|missing trie/i;
const DETERMINISTIC_PATTERNS = /revert|invalid|insufficient|out of gas|unknown_account|methodnotfound|contractexecutionerror|simulation|blockhash|account not found/i;

/**
 * Solana 链特有规则：这个 JSON-RPC error 是「确定性业务失败」还是「节点/网络抖动」。
 * 确定性（true）：交易模拟失败、blockhash 过期、余额不足、参数/方法错误、合约执行错误
 *   → 立即抛给调用方，且不冷却节点（冷却会误伤健康节点）。
 * 抖动（false）：限流、超时、节点不可用、5xx → 交给节点池冷却并换下一个节点。
 */
export function isSolanaDeterministicRpcError(rpcError: unknown, messageOverride: unknown = ''): boolean {
  const record = rpcError as { message?: unknown; data?: unknown; code?: unknown } | null;
  const message = String(
    (record && (record.message || record.data)) || messageOverride || ''
  ).toLowerCase();
  if (TRANSIENT_PATTERN.test(message)) return false;
  const code = Number(record && record.code);
  if (code === -32000 || code === -32602 || code === 3) return true;
  return DETERMINISTIC_PATTERNS.test(message);
}

/**
 * 把 JSON-RPC 响应分类为节点池能理解的三种结果（纯函数）。
 * result 存在且没有 error 才算成功；否则按确定性规则区分 fatal / retry。
 */
export function classifySolanaRpcResponse(response: unknown): 'ok' | 'fatal' | 'retry' {
  const res = (response || {}) as { error?: unknown; result?: unknown };
  if (!res.error && res.result !== undefined) return 'ok';
  const errRecord = res.error as { message?: unknown } | null;
  return isSolanaDeterministicRpcError(res.error, errRecord && errRecord.message) ? 'fatal' : 'retry';
}

/**
 * 创建 Solana RPC 执行器（旧层 callSolanaRpc 的唯一实现）。
 * @param config.endpoints 节点列表
 * @param config.send 传输函数（旧层注入带超时/文案的 fetch）
 * @param config.cooldownStore 共享冷却表
 * @param config.now 可注入时钟（测试）
 */
export function createSolanaRpcCaller({
  endpoints,
  send,
  cooldownStore = null,
  now = () => Date.now()
}: SolanaRpcCallerOptions = {}): SolanaRpcCaller {
  const caller = createJsonRpcCaller({
    endpoints: endpoints as string[],
    send: send as RpcSend,
    defaultCooldownMs: SOLANA_RPC_COOLDOWN_MS,
    cooldownStore,
    now,
    hedgeDelayMs: (method: string) => (isSolanaReadOnlyMethod(method) ? SOLANA_RPC_HEDGE_MS : 0),
    preferFirstAlone: isLocalSolanaProxy,
    classifyError: ({ error, message }) => (isSolanaDeterministicRpcError(error, message) ? 'fatal' : 'retry')
  });
  return {
    pool: caller.pool,
    call: (method: string, params: unknown, timeoutMs: number, options?: JsonRpcCallOptions) =>
      caller.call(method, params, timeoutMs, options)
  };
}

/**
 * getSignatureStatuses 响应 → 确认状态（纯函数）。
 * 链上 err 非空即失败；confirmed/finalized 才算确认；其余（含查不到）都是 pending。
 */
export function interpretSignatureStatuses(result: unknown): SolanaSignatureVerdict {
  const value = (result as { value?: unknown } | null)?.value;
  const status = Array.isArray(value) ? (value[0] as SolanaSignatureStatus | null) : null;
  if (!status) return { state: 'pending', status: null, error: null };
  const txErr = status.err ?? (status.meta && status.meta.err) ?? null;
  if (txErr !== null && txErr !== undefined) return { state: 'failed', status, error: txErr };
  if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') {
    return { state: 'confirmed', status, error: null };
  }
  return { state: 'pending', status, error: null };
}

export class SolanaRpcTxError extends Error {
  code: string;
  details: Record<string, unknown>;
  [field: string]: unknown;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'SolanaRpcTxError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

/** 确认轮询参数：1.5s 间隔、默认 45s 总超时、单次查询 5s。 */
export const SOLANA_CONFIRM_POLL = Object.freeze({ intervalMs: 1500, timeoutMs: 45_000, pollTimeoutMs: 5000 });

/**
 * 轮询签名状态直到确认/链上失败/超时。
 * - confirmed → 返回 `{ state:'confirmed', status }`
 * - 链上 err → 抛 `SOLANA_TX_FAILED`（带 txHash；确定性失败不重试）
 * - 超时 → 返回 null（由调用方决定文案；绝不把超时当成成功）
 */
export async function awaitSolanaSignatureStatus({
  runRpc,
  signature,
  timeoutMs = SOLANA_CONFIRM_POLL.timeoutMs,
  intervalMs = SOLANA_CONFIRM_POLL.intervalMs,
  pollTimeoutMs = SOLANA_CONFIRM_POLL.pollTimeoutMs,
  interpret = interpretSignatureStatuses,
  sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now()
}: SolanaAwaitStatusArgs = {}): Promise<SolanaSignatureVerdict | null> {
  if (typeof runRpc !== 'function') throw new SolanaRpcTxError('SOLANA_RPC_REQUIRED', 'runRpc is required');
  const callRpc: SolanaRunRpc = runRpc;
  const sig = String(signature || '');
  if (!sig) return null;
  const budget = Number(timeoutMs) > 0 ? Number(timeoutMs) : SOLANA_CONFIRM_POLL.timeoutMs;
  const deadline = now() + budget;
  const pause = Number(intervalMs) > 0 ? Number(intervalMs) : SOLANA_CONFIRM_POLL.intervalMs;
  while (now() < deadline) {
    const res = await callRpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }], pollTimeoutMs).catch(() => null);
    const verdict = interpret(res);
    if (verdict.state === 'failed') {
      throw new SolanaRpcTxError('SOLANA_TX_FAILED', `Solana transaction failed on-chain (tx: ${sig})`, { txHash: sig });
    }
    if (verdict.state === 'confirmed') return verdict;
    await sleep(pause);
  }
  return null;
}

/**
 * 广播已签名交易并等待确认（唯一实现）。
 * 广播失败 → `SOLANA_BROADCAST_FAILED`；未确认 → `SOLANA_CONFIRM_TIMEOUT`（带 txHash，不重发）；
 * 链上失败 → `SOLANA_TX_FAILED`。成功返回 `{ txHash, explorerUrl, status }`。
 */
export async function broadcastAndConfirmSolanaTransaction({
  runRpc,
  signedBase64,
  explorerBase = '',
  sendTimeoutMs = 15_000,
  confirmTimeoutMs = SOLANA_CONFIRM_POLL.timeoutMs,
  intervalMs = SOLANA_CONFIRM_POLL.intervalMs,
  interpret = interpretSignatureStatuses,
  sleep
}: SolanaBroadcastArgs = {}) {
  if (typeof runRpc !== 'function') throw new SolanaRpcTxError('SOLANA_RPC_REQUIRED', 'runRpc is required');
  const callRpc: SolanaRunRpc = runRpc;
  if (!signedBase64) {
    throw new SolanaRpcTxError('SOLANA_TX_FORMAT_INVALID', 'signedBase64 transaction is required');
  }
  let txHash: unknown;
  try {
    txHash = await callRpc(
      'sendTransaction',
      [signedBase64, { encoding: 'base64', skipPreflight: false, maxRetries: 3 }],
      sendTimeoutMs
    );
  } catch (err) {
    throw new SolanaRpcTxError('SOLANA_BROADCAST_FAILED', ((err as { message?: string } | null)?.message) || 'Solana broadcast failed', {
      cause: err
    });
  }
  if (typeof txHash !== 'string' || !txHash.trim()) {
    throw new SolanaRpcTxError('SOLANA_TX_HASH_MISSING', 'Solana node returned no transaction signature');
  }
  const verdict = await awaitSolanaSignatureStatus({ runRpc: callRpc, signature: txHash, timeoutMs: confirmTimeoutMs, intervalMs, interpret, sleep });
  if (!verdict) {
    throw new SolanaRpcTxError('SOLANA_CONFIRM_TIMEOUT', `Solana transaction not confirmed yet (tx: ${txHash})`, { txHash });
  }
  return {
    txHash,
    explorerUrl: explorerBase ? `${explorerBase}${txHash}` : '',
    status: verdict.status
  };
}
