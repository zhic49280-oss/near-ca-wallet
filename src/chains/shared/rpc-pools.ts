// Chains 层 · 跨链 JSON / RPC 节点池与 FastNear 查询客户端。
// 依赖规则：传输/节点池由调用方注入或复用 Infra；不 import UI / Domain / 旧全局。
import { translateInfraRequestError } from './errors.ts';
import type { RpcPool } from '../../infra/rpc-pool.ts';

/** 注入的 Infra 表面：只声明本模块真正调用的工厂。 */
export interface ChainRpcInfraLike {
  createRpcPool?: (opts: Record<string, unknown>) => RpcPool;
  createSingleFlight?: (opts: { ttlMs: number; maxEntries: number }) => { run<T>(key: string, task: () => Promise<T>, options?: { scope?: unknown }): Promise<T> };
  requestJson?: (url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<ChainJsonResponse>;
  mapWithConcurrency?: <T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>) => Promise<R[]>;
  ERR_NO_FETCH?: unknown;
  [field: string]: unknown;
}

/** requestJson 的响应形状。 */
export interface ChainJsonResponse {
  ok?: boolean;
  status?: number;
  statusText?: string;
  data?: unknown;
}

/** EVM 链配置（节点池只读 rpcs/rpc）。 */
export interface ChainRpcEvmCfg {
  rpc?: string;
  rpcs?: string[];
  [field: string]: unknown;
}

export function createChainRpcPoolRegistry({
  getInfra,
  shouldCooldown,
  solanaEndpoints,
  solanaCooldownStore,
  nearEndpoints,
  nearCooldownStore,
  getEvmChain,
  evmCooldownStore,
  defaultCooldownMs = 90_000
}: {
  getInfra?: (() => ChainRpcInfraLike) | null;
  shouldCooldown?: (err: unknown) => boolean;
  solanaEndpoints?: unknown;
  solanaCooldownStore?: Record<string, number> | null;
  nearEndpoints?: unknown;
  nearCooldownStore?: Record<string, number> | null;
  getEvmChain?: ((chainKey: string) => ChainRpcEvmCfg | null) | null;
  evmCooldownStore?: Record<string, number> | null;
  defaultCooldownMs?: number;
} = {}) {
  const infraOf = getInfra as () => ChainRpcInfraLike;
  let solanaRpcPool: RpcPool | null = null;
  let nearRpcPool: RpcPool | null = null;
  const evmRpcPools: Record<string, RpcPool> = Object.create(null);

  return {
    getSolanaRpcPool(): RpcPool {
      if (!solanaRpcPool) {
        solanaRpcPool = infraOf().createRpcPool!({
          endpoints: solanaEndpoints,
          defaultCooldownMs,
          shouldCooldown,
          cooldownStore: solanaCooldownStore
        });
      }
      return solanaRpcPool;
    },
    getNearRpcPool(): RpcPool {
      if (!nearRpcPool) {
        nearRpcPool = infraOf().createRpcPool!({
          endpoints: nearEndpoints,
          defaultCooldownMs,
          shouldCooldown,
          cooldownStore: nearCooldownStore
        });
      }
      return nearRpcPool;
    },
    getEvmRpcPool(chainKey: unknown): RpcPool | null {
      const key = String(chainKey || '').toLowerCase();
      const cfg = typeof getEvmChain === 'function' ? getEvmChain(key) : null;
      if (!cfg) return null;
      const allRpcs = Array.isArray(cfg.rpcs) && cfg.rpcs.length > 0 ? cfg.rpcs : (cfg.rpc ? [cfg.rpc] : []);
      if (allRpcs.length === 0) return null;
      if (!evmRpcPools[key]) {
        evmRpcPools[key] = infraOf().createRpcPool!({
          endpoints: () => {
            const cur = (typeof getEvmChain === 'function' ? getEvmChain(key) : cfg) || null;
            if (cur && Array.isArray(cur.rpcs) && cur.rpcs.length > 0) return cur.rpcs;
            return cur && cur.rpc ? [cur.rpc] : [];
          },
          defaultCooldownMs,
          shouldCooldown,
          cooldownStore: evmCooldownStore
        });
      }
      return evmRpcPools[key];
    }
  };
}

/** 注入的双语翻译函数。 */
export type ChainTranslate = (zh: string, en?: string) => string;

export async function fetchRpcJsonWithTimeout({
  url,
  options = {},
  timeoutMs = 10000,
  infra,
  translate
}: {
  url: string;
  options?: Record<string, unknown>;
  timeoutMs?: number;
  infra?: ChainRpcInfraLike | null;
  translate?: ChainTranslate;
}): Promise<unknown> {
  const t: ChainTranslate = typeof translate === 'function' ? translate : (zh: string) => zh;
  if (!infra) throw new Error(t('网络连接不可用，请检查网络环境', 'Network connection unavailable'));
  let res: ChainJsonResponse;
  try {
    res = await (infra.requestJson as (url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<ChainJsonResponse>)(url, options, timeoutMs);
  } catch (err) {
    if (err && (err as { code?: unknown }).code === infra.ERR_NO_FETCH) {
      throw new Error(t('网络连接不可用，请检查网络环境', 'Network connection unavailable'));
    }
    throw translateInfraRequestError(err, infra, t);
  }
  if (!res.ok) {
    const data = res.data as { error?: unknown; message?: unknown } | null | undefined;
    const msg = (data && (data.error || data.message)) || `HTTP ${res.status}: ${res.statusText || 'Request failed'}`;
    const err: Error & { status?: number; data?: unknown } = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return res.data;
}

export function createFastNearFtFetcher({
  getInfra,
  fetchJson
}: {
  getInfra?: (() => ChainRpcInfraLike | null) | null;
  fetchJson?: ((url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<unknown>) | null;
} = {}) {
  let flight: { run<T>(key: string, task: () => Promise<T>, options?: { scope?: unknown }): Promise<T> } | null = null;
  let warned = false;
  return async function fetchFastNearAccountFt(acct: unknown, timeoutMs = 4000): Promise<unknown> {
    const cleanAcct = String(acct || '').trim().toLowerCase();
    if (!cleanAcct) return null;
    const url = `https://api.fastnear.com/v1/account/${encodeURIComponent(cleanAcct)}/ft`;
    const caller = fetchJson as (url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<unknown>;
    const load = () => caller(url, {}, timeoutMs);
    if (!flight) {
      const infra = typeof getInfra === 'function' ? getInfra() : null;
      if (infra && typeof infra.createSingleFlight === 'function') {
        flight = infra.createSingleFlight({ ttlMs: 10000, maxEntries: 40 });
      }
    }
    if (!flight) {
      if (!warned) {
        warned = true;
        console.warn('[legacy] Infra single-flight unavailable; FastNear FT requests will not be deduped');
      }
      return load();
    }
    const curFetch = (typeof globalThis !== 'undefined' && (globalThis as { fetch?: unknown }).fetch) || null;
    return flight.run(cleanAcct, load, { scope: curFetch });
  };
}

export async function runWithConcurrency<T, R>(
  items: T[] | null | undefined,
  limit: number,
  worker: (item: T) => Promise<R>,
  infra?: ChainRpcInfraLike | null
): Promise<R[]> {
  if (infra && typeof infra.mapWithConcurrency === 'function') {
    return infra.mapWithConcurrency(items as T[], limit, worker);
  }
  return Promise.all((Array.isArray(items) ? items : []).map(worker));
}

export async function discoverNearAccountsByPublicKey({
  publicKeyStr,
  fetchJson
}: {
  publicKeyStr?: string | null;
  fetchJson?: ((url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<unknown>) | null;
} = {}): Promise<string[]> {
  const pk = String(publicKeyStr || '').trim();
  if (!pk || !pk.startsWith('ed25519:')) return [];
  const filterNamed = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? (arr as unknown[])
          .map((a) => String(a || '').trim().toLowerCase())
          .filter((a) => a && !/^[0-9a-f]{64}$/.test(a) && (a.endsWith('.near') || a.endsWith('.tg') || a.includes('.')))
      : [];
  const caller = fetchJson as (url: string, options: Record<string, unknown>, timeoutMs: number) => Promise<unknown>;
  const fastResp = await caller(`https://api.fastnear.com/v1/public_key/${encodeURIComponent(pk)}/all`, {}, 4000).catch(() => null);
  const hits = new Set<string>();
  if (fastResp) {
    filterNamed((fastResp as { account_ids?: unknown }).account_ids).forEach((a) => hits.add(a));
  }
  return Array.from(hits);
}

/** 兼容别名：fetchJsonWithTimeout（语义名 fetchRpcJsonWithTimeout）。 */
export { fetchRpcJsonWithTimeout as fetchJsonWithTimeout };
