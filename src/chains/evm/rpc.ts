// Chains 层 · EVM JSON-RPC 执行器：请求整形、只读判定、确定性错误分类。
// 依赖规则：节点池（infra.createRpcPool / createJsonRpcCaller）与传输函数由调用方注入；
// 本模块不写 `for (const url of endpoints)` 循环，也不 import UI / Domain / 旧全局。
//
// 失败语义（与旧层一致，测试锁定）：
// - 传输层错误（超时/CORS/5xx/429）→ retry：冷却当前节点并换下一个节点；
// - 确定性业务错误（revert / 参数错 / 余额不足 / nonce）→ 不冷却节点、不再换节点，返回 null；
// - 空响应 → retry(0)，交给节点池继续尝试。
import { fatal, retry, success, type RpcAttemptResult, type RpcFatal, type RpcRunOptions } from '../../infra/rpc-pool.ts';

/** 旧层把单次 RPC 超时封顶在 5s（节点再慢也没意义），这里保持同一上限。 */
export const EVM_RPC_TIMEOUT_CAP_MS = 5000;
export const EVM_RPC_COOLDOWN_MS = 90_000;
/** 只读请求用延迟对冲，写交易（sendRawTransaction）不对冲，避免重复广播。 */
export const EVM_RPC_READ_HEDGE_MS = 1500;

/** 注入的节点池：本模块只用到 run（与 infra RpcPool 结构兼容，含冷却/对冲语义）。 */
export interface EvmRpcPoolLike {
  run<T>(attempt: (url: string, signal?: AbortSignal) => Promise<RpcAttemptResult<T>>, opts?: RpcRunOptions): Promise<T>;
}

/** 注入的传输函数：返回解析后的 JSON-RPC 响应（{result}/{error} 或批量数组）。 */
export type EvmRpcSend = (url: string, init: Record<string, unknown>, timeoutMs: number) => Promise<unknown>;

/** JSON-RPC 错误形状（各节点字段不一，统一在这里收口读取）。 */
interface EvmRpcErrorLike {
  code?: unknown;
  message?: unknown;
  data?: unknown;
}

/** 批量/单条响应条目。 */
interface EvmRpcResponseItem {
  id?: unknown;
  result?: unknown;
  error?: EvmRpcErrorLike;
}

const NON_RETRYABLE_MESSAGE_RE =
  /rate|limit|429|403|timeout|unavailable|too many|header not found|missing trie/i;
const DETERMINISTIC_MESSAGE_RE =
  /revert|invalid|insufficient|out of gas|unknown_account|methodnotfound|contractexecutionerror|already known|nonce too low|underpriced/i;

/**
 * JSON-RPC 错误是否属于「确定性业务失败」：是则既不该冷却节点，也不该换节点重试。
 * 与旧层 isDeterministicJsonRpcError 行为一致（-32000/-32602/3 + 关键字）。
 */
export function isDeterministicEvmRpcError(rpcError: unknown): boolean {
  if (!rpcError) return false;
  const e = rpcError as EvmRpcErrorLike;
  const code = Number(e.code);
  const msg = String(e.message || e.data || '').toLowerCase();
  if (NON_RETRYABLE_MESSAGE_RE.test(msg)) return false;
  return code === -32000 || code === -32602 || code === 3 || DETERMINISTIC_MESSAGE_RE.test(msg);
}

/** 批量响应的所有条目都是错误且无结果 → 用第一条错误判定确定性。 */
export function isDeterministicEvmBatchError(items: unknown): boolean {
  if (!Array.isArray(items) || items.length === 0) return false;
  const list = items as EvmRpcResponseItem[];
  const allErrors = list.every((item) => item && item.error && item.result === undefined);
  return allErrors && isDeterministicEvmRpcError(list[0].error);
}

/** 只读请求：批量请求与除 sendRawTransaction/sendTransaction 外的方法。 */
export function isReadOnlyEvmPayload(payload: unknown): boolean {
  if (Array.isArray(payload)) return true;
  const method = payload && (payload as { method?: unknown }).method ? String((payload as { method?: unknown }).method) : '';
  return !/sendRawTransaction|sendTransaction/i.test(method);
}

/**
 * 把一次传输结果映射成节点池的三种出口。
 */
export function classifyEvmRpcResult(res: unknown): RpcAttemptResult<unknown> {
  if (Array.isArray(res)) {
    const list = res as EvmRpcResponseItem[];
    if (list.length > 0 && list.every((item) => item && item.error && item.result === undefined)) {
      const err = list[0].error;
      return isDeterministicEvmRpcError(err)
        ? success(null)
        : retry(EVM_RPC_COOLDOWN_MS, new Error(String((err && err.message) || 'RPC batch error')));
    }
    return success(res);
  }
  const single = (res || null) as EvmRpcResponseItem | null;
  if (single && single.result !== undefined && !single.error) return success(single);
  if (single && single.error) {
    const err: Error & { rpcError?: unknown } = new Error(String(single.error.message || 'EVM RPC error'));
    err.rpcError = single.error;
    return isDeterministicEvmRpcError(single.error) ? success(null) : retry(EVM_RPC_COOLDOWN_MS, err);
  }
  return retry(0);
}

/**
 * 执行一次（或一批）JSON-RPC 调用。
 * pool 为 infra 节点池；payload 为单个请求对象或批量数组；
 * 返回解析后的响应（{result} 或批量数组）；确定性错误/全部失败为 null。
 */
export async function callEvmJsonRpc({
  pool,
  payload,
  send,
  timeoutMs = 6000
}: {
  pool?: EvmRpcPoolLike | null;
  payload?: unknown;
  send?: EvmRpcSend | null;
  timeoutMs?: number;
} = {}): Promise<unknown> {
  if (!pool || typeof pool.run !== 'function' || typeof send !== 'function') return null;
  const bodyStr = JSON.stringify(payload);
  const isReadOnly = isReadOnlyEvmPayload(payload);
  const effectiveTimeout = Math.min(Number(timeoutMs) || EVM_RPC_TIMEOUT_CAP_MS, EVM_RPC_TIMEOUT_CAP_MS);
  return pool
    .run(
      async (rpcUrl: string, signal?: AbortSignal) => {
        const res = await send(
          rpcUrl,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr, signal },
          effectiveTimeout
        );
        return classifyEvmRpcResult(res);
      },
      { hedgeDelayMs: isReadOnly ? EVM_RPC_READ_HEDGE_MS : 0 }
    )
    .catch(() => null);
}

/**
 * 单方法调用：成功返回 result 值；确定性错误或全部节点失败返回 null。
 * 用于 receipt 轮询、代币元数据等「失败即可降级」的读路径。
 */
export async function callEvmRpcMethod({
  pool,
  send,
  method,
  params = [],
  timeoutMs = 6000,
  id = 1
}: {
  pool?: EvmRpcPoolLike | null;
  send?: EvmRpcSend | null;
  method: string;
  params?: unknown[];
  timeoutMs?: number;
  id?: number | string;
}): Promise<unknown> {
  const res = await callEvmJsonRpc({ pool, send, payload: { jsonrpc: '2.0', id, method, params }, timeoutMs });
  return res && (res as EvmRpcResponseItem).result !== undefined ? (res as EvmRpcResponseItem).result : null;
}

/** 显式返回 fatal 的包装：写路径上确需把业务错误抛给调用方时使用（不冷却、不换节点）。 */
export function fatalEvmRpc(error: unknown): RpcFatal {
  return fatal(error instanceof Error ? error : new Error(String(error || 'EVM RPC fatal error')));
}
