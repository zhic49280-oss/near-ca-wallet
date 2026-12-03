// Infra 层 · DApp 会话用的 NEAR 公钥→账户名发现（网络 I/O：fastnear 公共索引 + 注入的 RPC 源）。
// 边界：只发 HTTP 查询并返回原始账户名数组；不判断账户是否可用（那在 Domain dapp-accounts.mjs），
// 不碰钱包、不碰密钥。任何失败都退化成空数组，绝不伪造账户名。
//
// 类型口径：3.5s 超时、15s 冷却、fastnear /all 路径与空结果退化为 [] 逐字不变。

/** 注入的 fetch 最小面（只用到 ok / json）。 */
export interface DappFetchResponse {
  ok?: boolean;
  json(): Promise<unknown>;
}

/** 注入的 fetch 端口。 */
export type DappFetchLike = (url: string, init?: RequestInit) => Promise<DappFetchResponse>;

/** 发现器构造选项。 */
export interface DappAccountDiscoveryOptions {
  fetchImpl?: DappFetchLike | null;
  timeoutMs?: number;
  cooldownMs?: number;
  now?: () => number;
}

/** 多来源发现入参（每个来源返回账户名数组）。 */
export interface DappDiscoverInput {
  sources?: ReadonlyArray<() => unknown>;
}

/** 发现器对外表面。 */
export interface DappAccountDiscovery {
  isCoolingDown(walletId: unknown): boolean;
  markEmpty(walletId: unknown): void;
  clear(walletId: unknown): void;
  fetchFastNearAccountIds(publicKey: unknown): Promise<string[]>;
  discover(opts?: DappDiscoverInput): Promise<unknown[][]>;
}

const FASTNEAR_PUBLIC_KEY_URL = 'https://api.fastnear.com/v1/public_key';
const DEFAULT_TIMEOUT_MS = 3500;
const DEFAULT_COOLDOWN_MS = 15000;

/** 宿主定时器句柄（浏览器为 number，Node 为带 unref 的 Timeout）。 */
type TimerHandle = ReturnType<typeof setTimeout>;

export function buildFastNearPublicKeyUrl(publicKey: unknown): string {
  const pk = String(publicKey || '').trim();
  if (!pk) return '';
  return `${FASTNEAR_PUBLIC_KEY_URL}/${encodeURIComponent(pk)}/all`;
}

/** 带超时的 JSON GET；失败/超时/非 2xx 一律 null。 */
export async function fetchJsonWithTimeout(fetchImpl: DappFetchLike | null | undefined, url: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown> {
  if (typeof fetchImpl !== 'function' || !url) return null;
  const hasAbort = typeof AbortController !== 'undefined';
  const controller = hasAbort ? new AbortController() : null;
  let timer: TimerHandle | null = null;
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

function withTimeout<T>(promise: PromiseLike<T> | T, timeoutMs: number): Promise<T> {
  const ms = Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  let timer: TimerHandle | null = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`DApp account discovery timeout after ${ms}ms`)), ms);
      if (timer && typeof (timer as unknown as { unref?: () => void }).unref === 'function') (timer as unknown as { unref(): void }).unref();
    })
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * 发现器：同一钱包「查不到」会进入冷却，避免每次请求都打网络。
 */
export function createDappAccountDiscovery({
  fetchImpl = (typeof fetch === 'function' ? fetch : null),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cooldownMs = DEFAULT_COOLDOWN_MS,
  now = () => Date.now()
}: DappAccountDiscoveryOptions = {}): DappAccountDiscovery {
  const emptyAt = new Map<string, number>();
  return {
    isCoolingDown(walletId: unknown) {
      const key = String(walletId || '');
      if (!key) return false;
      const last = emptyAt.get(key) || 0;
      return last > 0 && (now() - last) < cooldownMs;
    },
    markEmpty(walletId: unknown) {
      const key = String(walletId || '');
      if (key) emptyAt.set(key, now());
    },
    clear(walletId: unknown) {
      emptyAt.delete(String(walletId || ''));
    },
    /** fastnear 公共索引：返回原始 account_ids（未过滤）。 */
    async fetchFastNearAccountIds(publicKey: unknown): Promise<string[]> {
      const url = buildFastNearPublicKeyUrl(publicKey);
      const body = await fetchJsonWithTimeout(fetchImpl, url, timeoutMs);
      const payload = body as { account_ids?: unknown } | null;
      return payload && Array.isArray(payload.account_ids) ? payload.account_ids.map((x) => String(x)) : [];
    },
    /**
     * 多来源并行发现：sources 是「返回账户名数组」的函数列表（如 chains 的公钥查询）。
     * 任一来源失败只是少一路结果，不会中断其它来源。
     */
    async discover({ sources = [] }: DappDiscoverInput = {}): Promise<unknown[][]> {
      const tasks = (Array.isArray(sources) ? sources : [])
        .filter((fn) => typeof fn === 'function')
        .map((fn) => withTimeout(fn(), timeoutMs));
      const settled = await Promise.allSettled(tasks);
      const lists: unknown[][] = [];
      for (const item of settled) {
        if (item.status === 'fulfilled' && Array.isArray(item.value)) lists.push(item.value);
      }
      return lists;
    }
  };
}
