// Infra 层 · DApp 会话用的 NEAR 公钥→账户名发现（网络 I/O：fastnear 公共索引 + 注入的 RPC 源）。
// 边界：只发 HTTP 查询并返回原始账户名数组；不判断账户是否可用（那在 Domain dapp-accounts.mjs），
// 不碰钱包、不碰密钥。任何失败都退化成空数组，绝不伪造账户名。

const FASTNEAR_PUBLIC_KEY_URL = 'https://api.fastnear.com/v1/public_key';
const DEFAULT_TIMEOUT_MS = 3500;
const DEFAULT_COOLDOWN_MS = 15000;

export function buildFastNearPublicKeyUrl(publicKey) {
  const pk = String(publicKey || '').trim();
  if (!pk) return '';
  return `${FASTNEAR_PUBLIC_KEY_URL}/${encodeURIComponent(pk)}/all`;
}

/** 带超时的 JSON GET；失败/超时/非 2xx 一律 null。 */
export async function fetchJsonWithTimeout(fetchImpl, url, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (typeof fetchImpl !== 'function' || !url) return null;
  const hasAbort = typeof AbortController !== 'undefined';
  const controller = hasAbort ? new AbortController() : null;
  let timer = null;
  try {
    timer = setTimeout(() => {
      try { if (controller) controller.abort(); } catch (_) {}
    }, Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
    const res = await fetchImpl(url, controller ? { signal: controller.signal } : {});
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function withTimeout(promise, timeoutMs) {
  const ms = Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`DApp account discovery timeout after ${ms}ms`)), ms);
      if (timer && typeof timer.unref === 'function') timer.unref();
    })
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * 发现器：同一钱包「查不到」会进入冷却，避免每次请求都打网络。
 * @param {{ fetchImpl?: Function, timeoutMs?: number, cooldownMs?: number, now?: Function }} options
 */
export function createDappAccountDiscovery({
  fetchImpl = (typeof fetch === 'function' ? fetch : null),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cooldownMs = DEFAULT_COOLDOWN_MS,
  now = () => Date.now()
} = {}) {
  const emptyAt = new Map();
  return {
    isCoolingDown(walletId) {
      const key = String(walletId || '');
      if (!key) return false;
      const last = emptyAt.get(key) || 0;
      return last > 0 && (now() - last) < cooldownMs;
    },
    markEmpty(walletId) {
      const key = String(walletId || '');
      if (key) emptyAt.set(key, now());
    },
    clear(walletId) {
      emptyAt.delete(String(walletId || ''));
    },
    /** fastnear 公共索引：返回原始 account_ids（未过滤）。 */
    async fetchFastNearAccountIds(publicKey) {
      const url = buildFastNearPublicKeyUrl(publicKey);
      const body = await fetchJsonWithTimeout(fetchImpl, url, timeoutMs);
      return body && Array.isArray(body.account_ids) ? body.account_ids.map((x) => String(x)) : [];
    },
    /**
     * 多来源并行发现：sources 是「返回账户名数组」的函数列表（如 chains 的公钥查询）。
     * 任一来源失败只是少一路结果，不会中断其它来源。
     */
    async discover({ sources = [] } = {}) {
      const tasks = (Array.isArray(sources) ? sources : [])
        .filter((fn) => typeof fn === 'function')
        .map((fn) => withTimeout(fn(), timeoutMs));
      const settled = await Promise.allSettled(tasks);
      const lists = [];
      for (const item of settled) {
        if (item.status === 'fulfilled' && Array.isArray(item.value)) lists.push(item.value);
      }
      return lists;
    }
  };
}
