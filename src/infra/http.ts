// 单飞去重（同键并发请求共享一次真实请求）独立成文件；从本模块转出，避免改动 infra/index.ts。
export { createInFlightDeduper } from './cache.ts';
// 依赖规则：本目录不得依赖 UI / Domain / Chains（见 .dependency-cruiser.cjs）。
// 本层不做国际化：错误通过 `error.code` 标识，由上层决定展示文案。
//
// 类型口径：超时/取消/解析时序与错误 code 逐字不变；`data` 一律 unknown，由调用方自行收窄。

/** 解析后的 JSON 响应（非 2xx 不抛错，由调用方决定如何处理）。 */
export interface HttpJsonResponse {
  /** HTTP 2xx */
  ok: boolean;
  status: number;
  statusText: string;
  /** 解析后的 JSON，无法解析时为 null（形状由调用方收窄）。 */
  data: unknown;
  rawText: string;
}

/** 请求被调用方主动取消。 */
export const ERR_ABORTED = 'ABORTED';
/** 请求超过超时时间。 */
export const ERR_TIMEOUT = 'TIMEOUT';
/** 当前环境没有 fetch。 */
export const ERR_NO_FETCH = 'NO_FETCH';

/** 带 code 的请求错误（供调用方按 code 分支）。 */
export interface RequestJsonError extends Error {
  code: string;
}

/** 注入依赖（仅测试用）。 */
export interface RequestJsonDeps {
  fetch?: typeof fetch;
}

function makeError(code: string, message: string): RequestJsonError {
  const err = new Error(message) as RequestJsonError;
  err.name = code === ERR_NO_FETCH ? 'Error' : 'AbortError';
  err.code = code;
  return err;
}

function isAbortLike(err: unknown): boolean {
  if (!err) return false;
  const source = err as { name?: unknown; message?: unknown };
  return source.name === 'AbortError' || String(source.message || '').includes('abort');
}

/**
 * 发起 JSON 请求。HTTP 非 2xx 不抛错，而是返回 `{ ok: false, status, ... }`，由调用方决定如何处理。
 * 超时、取消、网络错误会抛出；超时与取消的 `error.code` 分别为 TIMEOUT / ABORTED。
 */
export async function requestJson(
  url: string,
  options: RequestInit & { signal?: AbortSignal | null } = {},
  timeoutMs = 10000,
  deps: RequestJsonDeps = {}
): Promise<HttpJsonResponse> {
  const fetchFn = deps.fetch || (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
  if (!fetchFn) throw makeError(ERR_NO_FETCH, 'fetch API unavailable');

  const extSignal = options && options.signal ? options.signal : null;
  if (extSignal && extSignal.aborted) throw makeError(ERR_ABORTED, 'Request aborted');

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let onExtAbort: (() => void) | null = null;
  if (extSignal) {
    onExtAbort = () => controller.abort();
    extSignal.addEventListener('abort', onExtAbort, { once: true });
  }

  try {
    const { signal: _ignored, headers, ...rest } = options || {};
    const res = await fetchFn(url, {
      ...rest,
      signal: controller.signal,
      headers: { Accept: 'application/json', ...(headers || {}) }
    });
    const rawText = typeof res.text === 'function' ? await res.text() : '';
    let data: unknown = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch (_) {
        data = null;
      }
    } else if (typeof res.json === 'function') {
      data = await res.json().catch(() => null);
    }
    return {
      ok: !!res.ok,
      status: res.status || 0,
      statusText: res.statusText || '',
      data,
      rawText
    };
  } catch (err) {
    if (isAbortLike(err)) {
      throw makeError(timedOut ? ERR_TIMEOUT : ERR_ABORTED, timedOut ? 'Request timeout' : 'Request aborted');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (extSignal && onExtAbort) {
      try {
        extSignal.removeEventListener('abort', onExtAbort);
      } catch (_) {
        /* ignore */
      }
    }
  }
}
