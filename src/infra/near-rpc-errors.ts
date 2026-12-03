// 基础设施层 · NEAR JSON-RPC 响应归类：哪些错误是确定性的（不换节点、不重试），哪些是传输层可恢复。
// 依赖规则：本目录不得依赖 UI / Domain / Chains；纯函数，不发请求。
// 红线：确定性错误不冷却节点、不重试；只有传输层错误才换节点。
//
// 类型口径：入参是外部抛错/响应体（形状不可控），统一按 `unknown` 收窄；分类原因与冷却时长逐字不变。

const RETRYABLE_HTTP_STATUSES: readonly number[] = Object.freeze([401, 403, 408, 410, 429]);

/** 错误对象的最小可读面（cause.name 缺失视为无）。 */
export interface NearRpcErrorLike {
  cause?: { name?: unknown } | null;
  [field: string]: unknown;
}

/** RPC 响应最小可读面（status / ok / data 缺失按未知处理）。 */
export interface NearRpcResponseLike {
  status?: number;
  ok?: boolean;
  data?: unknown;
}

/** 分类原因（写入调用方分支与日志）。 */
export type NearRpcReason =
  | 'http_retryable'
  | 'transport_or_empty'
  | 'rpc_error_retryable'
  | 'deterministic_error'
  | 'ok';

/** 分类决策：retry 换节点/重试，success 交还调用方。 */
export interface NearRpcClassification {
  action: 'retry' | 'success';
  cooldownMs: number;
  reason: NearRpcReason;
}

/** 账户不存在（view_account 新账户）：确定性错误，余额按 0 处理。 */
export function isUnknownNearAccountError(rpcError: unknown): boolean {
  if (!rpcError) return false;
  const record = rpcError as NearRpcErrorLike;
  const causeName = record.cause && record.cause.name ? String(record.cause.name) : '';
  if (causeName === 'UNKNOWN_ACCOUNT') return true;
  let serialized = '';
  try { serialized = JSON.stringify(rpcError); } catch (_) { serialized = String(rpcError); }
  return serialized.includes('UNKNOWN_ACCOUNT') || serialized.includes('does not exist while viewing');
}

/** 换节点也不会变好的确定性 RPC 错误（方法不存在/执行失败/账户缺失/宿主错误）。 */
export function isDeterministicNearRpcError(rpcError: unknown): boolean {
  if (!rpcError) return false;
  if (isUnknownNearAccountError(rpcError)) return true;
  let serialized = '';
  try { serialized = JSON.stringify(rpcError); } catch (_) { serialized = String(rpcError); }
  return /MethodNotFound|ExecutionError|ContractExecutionError|AccountDoesNotExist|HostError/i.test(serialized);
}

/**
 * RPC 响应 → 重试决策（已知答案表）：
 * - HTTP 401/403/408/410/429 或 >=500 → retry 90s（换节点）；
 * - 无响应/非 2xx → retry 30s；无 data 的 2xx → retry 0ms（同节点再试一次）；
 * - data.error 确定性 → success（把错误交还调用方，不冷却节点）；否则 retry 30s；
 * - 其他 → success。
 */
export function classifyNearRpcResponse(resp: NearRpcResponseLike | null | undefined): NearRpcClassification {
  if (resp && (RETRYABLE_HTTP_STATUSES.includes(resp.status as number) || (resp.status as number) >= 500)) {
    return { action: 'retry', cooldownMs: 90_000, reason: 'http_retryable' };
  }
  if (!resp || !resp.ok || !resp.data) {
    return { action: 'retry', cooldownMs: resp && !resp.ok ? 30_000 : 0, reason: 'transport_or_empty' };
  }
  if ((resp.data as NearRpcErrorLike).error) {
    if (isDeterministicNearRpcError((resp.data as NearRpcErrorLike).error)) {
      return { action: 'success', cooldownMs: 0, reason: 'deterministic_error' };
    }
    return { action: 'retry', cooldownMs: 30_000, reason: 'rpc_error_retryable' };
  }
  return { action: 'success', cooldownMs: 0, reason: 'ok' };
}
