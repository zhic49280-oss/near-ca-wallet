// Chains 层 · EVM JSON-RPC 执行器：请求整形、只读判定、确定性错误分类。
// 依赖规则：节点池（infra.createRpcPool / createJsonRpcCaller）与传输函数由调用方注入；
// 本模块不写 `for (const url of endpoints)` 循环，也不 import UI / Domain / 旧全局。
//
// 失败语义（与旧层一致，测试锁定）：
// - 传输层错误（超时/CORS/5xx/429）→ retry：冷却当前节点并换下一个节点；
// - 确定性业务错误（revert / 参数错 / 余额不足 / nonce）→ 不冷却节点、不再换节点，返回 null；
// - 空响应 → retry(0)，交给节点池继续尝试。
import { fatal, retry, success } from '../../infra/rpc-pool.mjs';

/** 旧层把单次 RPC 超时封顶在 5s（节点再慢也没意义），这里保持同一上限。 */
export const EVM_RPC_TIMEOUT_CAP_MS = 5000;
export const EVM_RPC_COOLDOWN_MS = 90_000;
/** 只读请求用延迟对冲，写交易（sendRawTransaction）不对冲，避免重复广播。 */
export const EVM_RPC_READ_HEDGE_MS = 1500;

const NON_RETRYABLE_MESSAGE_RE =
  /rate|limit|429|403|timeout|unavailable|too many|header not found|missing trie/i;
const DETERMINISTIC_MESSAGE_RE =
  /revert|invalid|insufficient|out of gas|unknown_account|methodnotfound|contractexecutionerror|already known|nonce too low|underpriced/i;

/**
 * JSON-RPC 错误是否属于「确定性业务失败」：是则既不该冷却节点，也不该换节点重试。
 * 与旧层 isDeterministicJsonRpcError 行为一致（-32000/-32602/3 + 关键字）。
 */
export function isDeterministicEvmRpcError(rpcError) {
  if (!rpcError) return false;
  const code = Number(rpcError.code);
  const msg = String(rpcError.message || rpcError.data || '').toLowerCase();
  if (NON_RETRYABLE_MESSAGE_RE.test(msg)) return false;
  return code === -32000 || code === -32602 || code === 3 || DETERMINISTIC_MESSAGE_RE.test(msg);
}

/** 批量响应的所有条目都是错误且无结果 → 用第一条错误判定确定性。 */
export function isDeterministicEvmBatchError(items) {
  if (!Array.isArray(items) || items.length === 0) return false;
  const allErrors = items.every((item) => item && item.error && item.result === undefined);
  return allErrors && isDeterministicEvmRpcError(items[0].error);
}

/** 只读请求：批量请求与除 sendRawTransaction/sendTransaction 外的方法。 */
export function isReadOnlyEvmPayload(payload) {
  if (Array.isArray(payload)) return true;
  const method = payload && payload.method ? String(payload.method) : '';
  return !/sendRawTransaction|sendTransaction/i.test(method);
}

/**
 * 把一次传输结果映射成节点池的三种出口。
 * @returns {{type:'success', value:any} | {type:'retry', cooldownMs:number} | {type:'fatal', error:Error}}
 */
export function classifyEvmRpcResult(res) {
  if (Array.isArray(res)) {
    if (res.length > 0 && res.every((item) => item && item.error && item.result === undefined)) {
      const err = res[0].error;
      return isDeterministicEvmRpcError(err)
        ? success(null)
        : retry(EVM_RPC_COOLDOWN_MS, new Error(String((err && err.message) || 'RPC batch error')));
    }
    return success(res);
  }
  if (res && res.result !== undefined && !res.error) return success(res);
  if (res && res.error) {
    const err = new Error(String(res.error.message || 'EVM RPC error'));
    err.rpcError = res.error;
    return isDeterministicEvmRpcError(res.error) ? success(null) : retry(EVM_RPC_COOLDOWN_MS, err);
  }
  return retry(0);
}

/**
 * 执行一次（或一批）JSON-RPC 调用。
 * @param {Object} params
 * @param {{ run: Function }} params.pool  infra 节点池
 * @param {any} params.payload            单个请求对象或批量数组
 * @param {(url:string, init:Object, timeoutMs:number)=>Promise<any>} params.send 传输函数
 * @param {number} [params.timeoutMs]
 * @returns {Promise<any|null>} 解析后的响应（{result} 或批量数组）；确定性错误/全部失败为 null
 */
export async function callEvmJsonRpc({ pool, payload, send, timeoutMs = 6000 } = {}) {
  if (!pool || typeof pool.run !== 'function' || typeof send !== 'function') return null;
  const bodyStr = JSON.stringify(payload);
  const isReadOnly = isReadOnlyEvmPayload(payload);
  const effectiveTimeout = Math.min(Number(timeoutMs) || EVM_RPC_TIMEOUT_CAP_MS, EVM_RPC_TIMEOUT_CAP_MS);
  return pool
    .run(
      async (rpcUrl, signal) => {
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
export async function callEvmRpcMethod({ pool, send, method, params = [], timeoutMs = 6000, id = 1 } = {}) {
  const res = await callEvmJsonRpc({ pool, send, payload: { jsonrpc: '2.0', id, method, params }, timeoutMs });
  return res && res.result !== undefined ? res.result : null;
}

/** 显式返回 fatal 的包装：写路径上确需把业务错误抛给调用方时使用（不冷却、不换节点）。 */
export function fatalEvmRpc(error) {
  return fatal(error instanceof Error ? error : new Error(String(error || 'EVM RPC fatal error')));
}
