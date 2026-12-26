// Chains 层 · NEAR 错误与 RPC 响应分类（leaf module：不依赖本目录其他模块，供 account/actions/named-account 共用）。
// 设计要点：错误一律带 `code`；用户文案由调用方注入 translate(zh, en)，本层不维护 i18n 词典；
// RPC 分类是**确定性契约**：账户/方法不存在、合约执行失败 = 确定性错误（不重试），只有限流/超时才换节点。

/** NEAR 链层错误：带稳定 `code`，`details` 的字段同时平铺到错误对象（旧层语义）。 */
export class NearAccountError extends Error {
  declare code: string;
  declare details: Record<string, unknown>;
  [key: string]: unknown;

  constructor(code: string, message?: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'NearAccountError';
    this.code = code;
    this.details = details;
    for (const [key, value] of Object.entries(details)) this[key] = value;
  }
}

const defaultTranslate = (zh: string, en: string): string => String(en || zh || '');

export function say(translate: unknown, zh: string, en: string): string {
  const fn = typeof translate === 'function' ? translate : defaultTranslate;
  return fn(zh, en);
}

export function assertRpcPost(rpcPost: unknown, translate?: unknown): void {
  if (typeof rpcPost !== 'function') {
    throw new NearAccountError('NEAR_RPC_REQUIRED', say(translate, 'NEAR 节点请求不可用', 'NEAR RPC is required'));
  }
}

/**
 * 确定性 RPC 错误：账户/方法不存在、合约执行失败。请求重发也不会变好，
 * 所以**必须立即返回给调用方**（不换节点、不重试）。
 */
export const NEAR_RPC_DETERMINISTIC_ERROR_RE =
  /UNKNOWN_ACCOUNT|AccountDoesNotExist|MethodNotFound|ExecutionError|ContractExecutionError|HostError/i;

/** 可重试 RPC 错误：限流/超时/节点暂时不可用，换节点重试是安全的。 */
export const NEAR_RPC_RETRYABLE_ERROR_RE = /rate|limit|429|timeout|unavailable/i;

/** 重试冷却（毫秒）：与旧层 RPC 池的既有策略逐值一致。 */
export const NEAR_RPC_RETRY_AFTER_MS = Object.freeze({ retryable: 90_000, malformed: 30_000 });

/** RPC 错误对象无法 JSON 化时兜底为空串，避免分类函数抛错。 */
export function stringifyNearRpcError(error: unknown): string {
  if (error === undefined || error === null) return '';
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch (_) {
    return String(((error as { message?: unknown }) && (error as { message?: unknown }).message) || '');
  }
}

/**
 * 把一次 JSON-RPC 响应归类（纯函数、零网络、确定性）：
 * - result       → 成功，直接接受；
 * - deterministic→ 确定性错误，接受并把错误交给调用方（**不重试**）；
 * - retryable    → 限流/超时类，冷却 retryAfterMs 后换节点；
 * - unknown      → 其它错误，与旧层一致按“接受”处理（错误文案由调用方展示）；
 * - malformed    → 既无 result 也无 error，按短暂冷却重试。
 * 返回 { kind, accept, retryAfterMs, text }。
 */
/** JSON-RPC 响应分类结果（确定性契约，调用方据此决定是否换节点）。 */
export interface NearRpcClassification {
  kind: 'result' | 'deterministic' | 'retryable' | 'unknown' | 'malformed';
  accept: boolean;
  retryAfterMs: number | null;
  text: string;
}

export function classifyNearRpcResponseDetail(response: unknown): NearRpcClassification {
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    return { kind: 'malformed', accept: false, retryAfterMs: NEAR_RPC_RETRY_AFTER_MS.malformed, text: '' };
  }
  if ((response as { result?: unknown }).result !== undefined) {
    return { kind: 'result', accept: true, retryAfterMs: null, text: '' };
  }
  if ((response as { error?: unknown }).error !== undefined) {
    const text = stringifyNearRpcError((response as { error?: unknown }).error);
    if (NEAR_RPC_DETERMINISTIC_ERROR_RE.test(text)) {
      return { kind: 'deterministic', accept: true, retryAfterMs: null, text };
    }
    if (NEAR_RPC_RETRYABLE_ERROR_RE.test(text)) {
      return { kind: 'retryable', accept: false, retryAfterMs: NEAR_RPC_RETRY_AFTER_MS.retryable, text };
    }
    return { kind: 'unknown', accept: true, retryAfterMs: null, text };
  }
  return { kind: 'malformed', accept: false, retryAfterMs: NEAR_RPC_RETRY_AFTER_MS.malformed, text: '' };
}

/** 把 JSON-RPC error 整形为一句可展示文案（保留旧层 data/message 优先级）。 */
export function formatNearRpcError(errObj: unknown, fallbackMsg = ''): string {
  if (!errObj) return fallbackMsg;
  const raw = (errObj as { data?: unknown }).data !== undefined ? (errObj as { data?: unknown }).data : ((errObj as { message?: unknown }).message !== undefined ? (errObj as { message?: unknown }).message : errObj);
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    if (typeof (raw as { Failure?: unknown }).Failure === 'string') return (raw as { Failure?: unknown }).Failure as string;
    if ((raw as { TxExecutionError?: unknown }).TxExecutionError) return stringifyNearRpcError((raw as { TxExecutionError?: unknown }).TxExecutionError);
    try {
      return JSON.stringify(raw);
    } catch (_) {
      return fallbackMsg;
    }
  }
  return fallbackMsg;
}

/** 兼容别名：classifyNearRpcResponse（语义名 classifyNearRpcResponseDetail，与 Infra 重试分类区分）。 */
export { classifyNearRpcResponseDetail as classifyNearRpcResponse };
