// Chains 层 · 跨链 JSON / RPC 节点池与 FastNear 查询客户端。
// 依赖规则：传输/节点池由调用方注入或复用 Infra；不 import UI / Domain / 旧全局。
import { translateInfraRequestError } from './errors.mjs';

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
} = {}) {
  let solanaRpcPool = null;
  let nearRpcPool = null;
  const evmRpcPools = Object.create(null);

  return {
    getSolanaRpcPool() {
      if (!solanaRpcPool) {
        solanaRpcPool = getInfra().createRpcPool({
          endpoints: solanaEndpoints,
          defaultCooldownMs,
          shouldCooldown,
          cooldownStore: solanaCooldownStore
        });
      }
      return solanaRpcPool;
    },
    getNearRpcPool() {
      if (!nearRpcPool) {
        nearRpcPool = getInfra().createRpcPool({
          endpoints: nearEndpoints,
          defaultCooldownMs,
          shouldCooldown,
          cooldownStore: nearCooldownStore
        });
      }
      return nearRpcPool;
    },
    getEvmRpcPool(chainKey) {
      const key = String(chainKey || '').toLowerCase();
      const cfg = typeof getEvmChain === 'function' ? getEvmChain(key) : null;
      if (!cfg) return null;
      const allRpcs = Array.isArray(cfg.rpcs) && cfg.rpcs.length > 0 ? cfg.rpcs : (cfg.rpc ? [cfg.rpc] : []);
      if (allRpcs.length === 0) return null;
      if (!evmRpcPools[key]) {
        evmRpcPools[key] = getInfra().createRpcPool({
          endpoints: () => {
            const cur = typeof getEvmChain === 'function' ? getEvmChain(key) : cfg;
            return Array.isArray(cur && cur.rpcs) && cur.rpcs.length > 0 ? cur.rpcs : (cur && cur.rpc ? [cur.rpc] : []);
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

export async function fetchJsonWithTimeout({ url, options = {}, timeoutMs = 10000, infra, translate } = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!infra) throw new Error(t('网络连接不可用，请检查网络环境', 'Network connection unavailable'));
  let res;
  try {
    res = await infra.requestJson(url, options, timeoutMs);
  } catch (err) {
    if (err && err.code === infra.ERR_NO_FETCH) {
      throw new Error(t('网络连接不可用，请检查网络环境', 'Network connection unavailable'));
    }
    throw translateInfraRequestError(err, infra, t);
  }
  if (!res.ok) {
    const data = res.data;
    const msg = (data && (data.error || data.message)) || `HTTP ${res.status}: ${res.statusText || 'Request failed'}`;
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return res.data;
}

export function createFastNearFtFetcher({ getInfra, fetchJson } = {}) {
  let flight = null;
  let warned = false;
  return async function fetchFastNearAccountFt(acct, timeoutMs = 4000) {
    const cleanAcct = String(acct || '').trim().toLowerCase();
    if (!cleanAcct) return null;
    const url = `https://api.fastnear.com/v1/account/${encodeURIComponent(cleanAcct)}/ft`;
    const load = () => fetchJson(url, {}, timeoutMs);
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
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    return flight.run(cleanAcct, load, { scope: curFetch });
  };
}

export async function runWithConcurrency(items, limit, worker, infra) {
  if (infra && typeof infra.mapWithConcurrency === 'function') {
    return infra.mapWithConcurrency(items, limit, worker);
  }
  return Promise.all((Array.isArray(items) ? items : []).map(worker));
}

export async function discoverNearAccountsByPublicKey({ publicKeyStr, fetchJson } = {}) {
  const pk = String(publicKeyStr || '').trim();
  if (!pk || !pk.startsWith('ed25519:')) return [];
  const filterNamed = (arr) =>
    Array.isArray(arr)
      ? arr
          .map((a) => String(a || '').trim().toLowerCase())
          .filter((a) => a && !/^[0-9a-f]{64}$/.test(a) && (a.endsWith('.near') || a.endsWith('.tg') || a.includes('.')))
      : [];
  const fastResp = await fetchJson(`https://api.fastnear.com/v1/public_key/${encodeURIComponent(pk)}/all`, {}, 4000).catch(() => null);
  const hits = new Set();
  if (fastResp) {
    filterNamed(fastResp.account_ids).forEach((a) => hits.add(a));
  }
  return Array.from(hits);
}
