// Chains 层 · Pearl 挖矿遥测网络端口（prlscan / HeroMiners / Kryptex / 1Click）。
// 只做「发真实请求 + 原样返回上游 payload」，不做任何文案整形/收益计算（Domain 负责）。
// HTTP 统一走 Infra 的 requestJson（唯一超时/取消实现），禁止再手写 fetch + AbortController。

import { requestJson } from '../../infra/http.ts';

export const DEFAULT_RPC_GATEWAY = 'https://api.prlscan.com/v1';
export const HEROMINERS_API_BASE = 'https://pearl.herominers.com/api';
export const KRYPTEX_API_BASE = 'https://pool.kryptex.com';
export const ONECLICK_QUOTE_URL = 'https://1click.chaindefuser.com/v0/quote';
export const PEARL_MINING_TIMEOUT_MS = 8000;
export const KRYPTEX_TIMEOUT_MS = 6000;

/** 与旧实现同形状的 JSON 结果（非 2xx / 解析失败 / 网络异常都不抛错）。 */
export interface PearlFetchResult {
  ok: boolean;
  status: number;
  data: unknown;
  error?: unknown;
}

/** 1Click 报价结果（parsed 为无法解析/空响应时的 null）。 */
export interface PearlOneClickQuoteResult {
  ok: boolean;
  status: number;
  parsed: unknown;
  error?: unknown;
}

/** Kryptex 打款分页（只声明本模块读取的字段）。 */
export interface PearlKryptexPayouts {
  results?: unknown[];
  next?: unknown;
  count?: number | string;
}

/** Kryptex 单矿工原始资源集合。 */
export interface PearlKryptexMinerResources {
  balData: unknown;
  workersData: unknown;
  payoutsData: unknown;
  extraPayouts: unknown[];
  ssrHtml: unknown;
}

/** 链上地址余额与最近交易（两个请求并发，互不阻塞）。 */
export interface PearlOnChainResources {
  addrRes: PearlFetchResult;
  txsRes: PearlFetchResult;
}

/** Capacitor Http 插件响应（原生 App 直连用）。 */
interface CapacitorHttpResponse {
  status: number;
  data: unknown;
}

/** Capacitor Http 插件入参。 */
interface CapacitorHttpRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  data?: unknown;
  connectTimeout?: number;
  readTimeout?: number;
}

/** Capacitor 全局（只在原生 App 存在）。 */
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  Plugins?: {
    CapacitorHttp?: { request(args: CapacitorHttpRequest): Promise<CapacitorHttpResponse> };
  };
}

function readCapacitor(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return cap && typeof cap === 'object' ? cap : null;
}

/**
 * 与旧实现同形状的 JSON 结果：非 2xx / 解析失败 / 网络异常都不抛错，
 * 返回 `{ ok:false, status, data:null, error? }`，由 Domain 决定如何呈现缺值。
 */
export async function fetchJsonSafe(
  url: string,
  options: Record<string, unknown> = {},
  timeoutMs = PEARL_MINING_TIMEOUT_MS
): Promise<PearlFetchResult> {
  try {
    const res = await requestJson(url, options as RequestInit & { signal?: AbortSignal }, timeoutMs);
    return { ok: !!res.ok, status: res.status, data: res.data };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err };
  }
}

function isNativeCapacitorRuntime(): boolean {
  const cap = readCapacitor();
  return Boolean(
    typeof window !== 'undefined' &&
    cap &&
    typeof cap.isNativePlatform === 'function' &&
    cap.isNativePlatform()
  );
}

/** 浏览器 dev（localhost/127.0.0.1）下 Kryptex 走本地 /kryptex-proxy 绕 CORS；原生 App 直连。 */
export function getBrowserKryptexProxyUrls(apiPath: string): string[] {
  if (typeof window === 'undefined' || isNativeCapacitorRuntime()) return [];
  const origin = window.location && window.location.origin ? window.location.origin : '';
  const hostname = window.location && window.location.hostname ? window.location.hostname : '';
  if (/^https?:\/\//i.test(origin) && (hostname === 'localhost' || hostname === '127.0.0.1')) {
    return [`/kryptex-proxy?path=${encodeURIComponent(apiPath)}`];
  }
  return [];
}

/**
 * 读取 Kryptex 的 JSON 或 HTML 资源：
 * 原生 App 用 CapacitorHttp（无 CORS），本地 dev 用代理，其他环境直连 pool.kryptex.com。
 * 失败/404 一律返回 null（旧行为：404 视为「确实没有」而不是节点故障）。
 */
export async function fetchKryptexResource(
  apiPath: string,
  expectType: 'json' | 'html' = 'json'
): Promise<unknown> {
  const directUrl = `${KRYPTEX_API_BASE}${apiPath}`;
  const acceptHeader = expectType === 'html' ? 'text/html,application/xhtml+xml' : 'application/json';
  const cap = readCapacitor();
  const capacitorHttp = cap && cap.Plugins ? cap.Plugins.CapacitorHttp : undefined;

  if (isNativeCapacitorRuntime() && typeof window !== 'undefined' && capacitorHttp && capacitorHttp.request) {
    try {
      const res = await capacitorHttp.request({
        url: directUrl,
        method: 'GET',
        headers: { Accept: acceptHeader },
        connectTimeout: KRYPTEX_TIMEOUT_MS,
        readTimeout: KRYPTEX_TIMEOUT_MS
      });
      if (res && res.status >= 200 && res.status < 300) {
        if (expectType === 'html') return typeof res.data === 'string' ? res.data : String(res.data || '');
        return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  const proxyUrls = getBrowserKryptexProxyUrls(apiPath);
  const urls = proxyUrls.length > 0 ? proxyUrls : [directUrl];
  for (let i = 0; i < urls.length; i++) {
    try {
      const res = await requestJson(urls[i], { headers: { Accept: acceptHeader } }, KRYPTEX_TIMEOUT_MS);
      if (res.ok) {
        if (expectType === 'html') return res.rawText;
        return res.data;
      }
      if (res.status === 404) return null;
    } catch (_) {
      // CORS / 网络失败：与旧实现一致，继续尝试下一入口，最终返回 null。
    }
  }
  return null;
}

let heroStatsCache: { ts: number; res: PearlFetchResult | null } = { ts: 0, res: null };
let heroStatsInFlight: Promise<PearlFetchResult> | null = null;

/** HeroMiners 矿池级统计（60s 缓存 + 并发去重），供网络遥测与矿工阈值回退共用。 */
export async function getHeroMinersPoolStats(ttlMs = 60_000): Promise<PearlFetchResult> {
  const now = Date.now();
  if (heroStatsCache.res && heroStatsCache.res.ok && now - heroStatsCache.ts < ttlMs) {
    return heroStatsCache.res;
  }
  if (heroStatsInFlight) return heroStatsInFlight;
  heroStatsInFlight = fetchJsonSafe(`${HEROMINERS_API_BASE}/stats`)
    .then((res) => {
      if (res && res.ok && res.data) {
        heroStatsCache = { ts: Date.now(), res };
      }
      return res;
    })
    .finally(() => {
      heroStatsInFlight = null;
    });
  return heroStatsInFlight;
}

function settledValue<T>(res: PromiseSettledResult<T> | null | undefined): T | null {
  return res && res.status === 'fulfilled' ? res.value : null;
}

/**
 * 网络 / 矿池遥测的 5 个上游并发请求，返回与旧实现同序的 settled 值：
 * [status, blocks, pools, heroStats, kryptexPoolInfo]。
 */
export async function fetchNetworkTelemetrySources(
  rpcGatewayUrl: string = DEFAULT_RPC_GATEWAY
): Promise<unknown[]> {
  const baseUrl = String(rpcGatewayUrl || DEFAULT_RPC_GATEWAY).replace(/\/+$/, '');
  const settled: PromiseSettledResult<unknown>[] = await Promise.allSettled([
    fetchJsonSafe(`${baseUrl}/status`),
    fetchJsonSafe(`${baseUrl}/blocks?limit=20`),
    fetchJsonSafe(`${baseUrl}/pools`),
    getHeroMinersPoolStats(),
    fetchKryptexResource('/prl/api/v1/pool/info', 'json')
  ]);
  return settled.map((item) => settledValue(item));
}

/**
 * Kryptex 单矿工原始资源：余额 / worker 列表 / 打款分页 + （REST 全空时）Nuxt SSR HTML。
 * `extraPayouts` 是最多 4 页追加结果的并集（保持页序），Domain 负责解析 HTML 与整形。
 */
export async function getKryptexMinerResources(cleanAddr: string): Promise<PearlKryptexMinerResources> {
  const settled: PromiseSettledResult<unknown>[] = await Promise.allSettled([
    fetchKryptexResource(`/prl/api/v1/miner/balance/${encodeURIComponent(cleanAddr)}`, 'json'),
    fetchKryptexResource(`/prl/api/v3/miner/workers/${encodeURIComponent(cleanAddr)}`, 'json'),
    fetchKryptexResource(`/prl/api/v1/miner/payouts/${encodeURIComponent(cleanAddr)}`, 'json')
  ]);
  const balData = settledValue(settled[0]);
  const workersData = settledValue(settled[1]);
  const payoutsData = settledValue(settled[2]);

  let ssrHtml: unknown = null;
  if (!balData && !workersData && !payoutsData) {
    ssrHtml = await fetchKryptexResource(`/prl/miner/stats/${encodeURIComponent(cleanAddr)}`, 'html');
  }

  let extraPayouts: unknown[] = [];
  const payouts = payoutsData as PearlKryptexPayouts | null;
  const basePayouts = Array.isArray(payouts && payouts.results)
    ? (payouts as PearlKryptexPayouts).results as unknown[]
    : (Array.isArray(payoutsData) ? (payoutsData as unknown[]) : []);
  if (payouts && payouts.next && basePayouts.length > 0 && Number(payouts.count) > basePayouts.length) {
    const totalPages = Math.min(5, Math.ceil(Number(payouts.count) / basePayouts.length));
    const extraPromises: Array<Promise<unknown>> = [];
    for (let page = 2; page <= totalPages; page++) {
      extraPromises.push(
        fetchKryptexResource(`/prl/api/v1/miner/payouts/${encodeURIComponent(cleanAddr)}?page=${page}`, 'json')
      );
    }
    const extraSettled = await Promise.allSettled(extraPromises);
    for (let i = 0; i < extraSettled.length; i++) {
      const pg = settledValue(extraSettled[i]) as PearlKryptexPayouts | null;
      if (pg && Array.isArray(pg.results)) {
        extraPayouts = extraPayouts.concat(pg.results);
      }
    }
  }

  return { balData, workersData, payoutsData, extraPayouts, ssrHtml };
}

/** HeroMiners 单地址统计（`/stats_address`）。 */
export function getHeroMinersMiner(cleanAddr: string): Promise<PearlFetchResult> {
  return fetchJsonSafe(
    `${HEROMINERS_API_BASE}/stats_address?address=${encodeURIComponent(cleanAddr)}&recentBlocks=false`
  );
}

/** prlscan 链上地址余额与最近交易（两个请求并发，互不阻塞）。 */
export async function getOnChainMinerResources(
  cleanAddr: string,
  rpcGatewayUrl: string = DEFAULT_RPC_GATEWAY
): Promise<PearlOnChainResources> {
  const baseUrl = String(rpcGatewayUrl || DEFAULT_RPC_GATEWAY).replace(/\/+$/, '');
  const settled: PromiseSettledResult<PearlFetchResult>[] = await Promise.allSettled([
    fetchJsonSafe(`${baseUrl}/addresses/${encodeURIComponent(cleanAddr)}`),
    fetchJsonSafe(`${baseUrl}/addresses/${encodeURIComponent(cleanAddr)}/txs?limit=30`)
  ]);
  return {
    addrRes: settledValue(settled[0]) || { ok: false, status: 0, data: null },
    txsRes: settledValue(settled[1]) || { ok: false, status: 0, data: null }
  };
}

/** prlscan 单地址余额（归集前置校验用）。 */
export function getPearlAddress(
  cleanAddr: string,
  rpcGatewayUrl: string = DEFAULT_RPC_GATEWAY
): Promise<PearlFetchResult> {
  const baseUrl = String(rpcGatewayUrl || DEFAULT_RPC_GATEWAY).replace(/\/+$/, '');
  return fetchJsonSafe(`${baseUrl}/addresses/${encodeURIComponent(cleanAddr)}`);
}

/**
 * 1Click 报价 POST。返回 `{ ok, status, parsed }`，不做错误文案（Domain 决定 code/message）。
 * parsed 为无法解析/空响应时的 null，与旧 `res.json().catch(() => null)` 等价。
 */
export async function requestOneClickQuote(
  payload: unknown,
  timeoutMs = PEARL_MINING_TIMEOUT_MS
): Promise<PearlOneClickQuoteResult> {
  try {
    const res = await requestJson(
      ONECLICK_QUOTE_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(payload)
      },
      timeoutMs
    );
    return { ok: !!res.ok, status: res.status, parsed: res.data };
  } catch (err) {
    return { ok: false, status: 0, parsed: null, error: err };
  }
}
