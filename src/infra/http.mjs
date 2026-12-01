// 单飞去重（同键并发请求共享一次真实请求）独立成文件；从本模块转出，避免改动 infra/index.mjs。
export { createInFlightDeduper } from './cache.mjs';
// 依赖规则：本目录不得依赖 UI / Domain / Chains（见 .dependency-cruiser.cjs）。
// 本层不做国际化：错误通过 `error.code` 标识，由上层决定展示文案。

/**
 * @typedef {Object} JsonResponse
 * @property {boolean} ok            HTTP 2xx
 * @property {number}  status
 * @property {string}  statusText
 * @property {any}     data          解析后的 JSON，无法解析时为 null
 * @property {string}  rawText
 */

/** 请求被调用方主动取消。 */
export const ERR_ABORTED = 'ABORTED';
/** 请求超过超时时间。 */
export const ERR_TIMEOUT = 'TIMEOUT';
/** 当前环境没有 fetch。 */
export const ERR_NO_FETCH = 'NO_FETCH';

function makeError(code, message) {
  const err = new Error(message);
  err.name = code === ERR_NO_FETCH ? 'Error' : 'AbortError';
  err.code = code;
  return err;
}

function isAbortLike(err) {
  return !!err && (err.name === 'AbortError' || String(err.message || '').includes('abort'));
}

/**
 * 发起 JSON 请求。HTTP 非 2xx 不抛错，而是返回 `{ ok: false, status, ... }`，由调用方决定如何处理。
 * 超时、取消、网络错误会抛出；超时与取消的 `error.code` 分别为 TIMEOUT / ABORTED。
 *
 * @param {string} url
 * @param {RequestInit & { signal?: AbortSignal }} [options]
 * @param {number} [timeoutMs]
 * @param {{ fetch?: typeof fetch }} [deps] 仅用于测试注入
 * @returns {Promise<JsonResponse>}
 */
export async function requestJson(url, options = {}, timeoutMs = 10000, deps = {}) {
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

  let onExtAbort = null;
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
    let data = null;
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
