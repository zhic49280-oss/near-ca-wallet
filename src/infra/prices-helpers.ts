// 基础设施层 · 实时价格服务：纯辅助函数与多行情源组装/解析。
//
// 类型口径：TTL 90s、软上限 4.5s、源冷却 180s、各请求超时 4200ms 与回退顺序逐字不变；
// 外部 JSON 一律 unknown + 结构守卫收窄，价格缺失保持 null（绝不写 0）。

import {
  KYBER_CHAIN_MAP,
  sanitizeHttpImageUrl,
  pickBestPairPrices,
  parsePrlscanPrice,
  parseHyperliquidMidPrice,
  parseXStockCatalog,
  parseRefIconCatalog,
  parseRefPriceCatalog,
  parseCoinGeckoMarkets,
  parseKyberCatalog,
  parseLifiArcCatalog,
  mergeArcDexPrices,
  resolveLocalBundledLogo
} from './prices-catalog.ts';
import type {
  CatalogToken,
  CoinGeckoMarkets,
  IconTables,
  KyberCatalog,
  LifiArcCatalog,
  PriceAuxResults,
  TokenRegistry,
  XStockCatalog
} from './prices-catalog.ts';
import { ARC_KYBER_PRICE_TTL_MS } from './prices-arc.ts';

export const PRICE_CACHE_TTL_MS = 90_000;
export const AUX_SOFT_CAP_MS = 4500;
export const AUX_SOURCE_COOLDOWN_MS = 180_000;
export const NEAR_FT_ICON_CACHE_TTL_MS = 6 * 3600 * 1000;
export { ARC_KYBER_PRICE_TTL_MS };

/** 价格缓存最小可读面（ts/list/fetchRef 即缓存键）。 */
export interface PriceCacheLike {
  ts?: number | null;
  list?: readonly CatalogToken[] | null;
  fetchRef?: unknown;
}

/** 缓存新鲜度查询选项。 */
export interface PriceCacheFreshOptions {
  fetchRef?: unknown;
  now?: number;
  ttlMs?: number;
}

/** 行情源冷却条目。 */
export interface AuxCooldownEntry {
  until: number;
  fetchRef: unknown;
}

/** 行情源冷却表（按源名索引）。 */
export type AuxCooldownTable = Record<string, AuxCooldownEntry>;

/** 冷却查询/写入选项。 */
export interface AuxCooldownQuery {
  fetchRef?: unknown;
  now?: number;
}

/** 缓存是否仍新鲜（TTL + 同一 fetch 实现）。 */
export function isPriceCacheFresh(cache: PriceCacheLike | null | undefined, { fetchRef = null, now = Date.now(), ttlMs = PRICE_CACHE_TTL_MS }: PriceCacheFreshOptions = {}): boolean {
  if (!cache || !Array.isArray(cache.list) || cache.list.length === 0) return false;
  if (cache.fetchRef !== fetchRef) return false;
  const age = now - Number(cache.ts || 0);
  return age >= 0 && age < ttlMs;
}

/** 某个行情源是否处于冷却期（冷却表按源名 + fetch 实现隔离）。 */
export function isAuxSourceCooling(cooldown: AuxCooldownTable | null | undefined, name: string, { fetchRef = null, now = Date.now() }: AuxCooldownQuery = {}): boolean {
  const entry = cooldown && cooldown[name];
  return Boolean(entry && entry.fetchRef === fetchRef && entry.until > now);
}

/** 标记行情源冷却（确定性 4xx 与网络错误用不同时长，由调用方给出）。 */
export function markAuxSourceCool(cooldown: AuxCooldownTable | null | undefined, name: string, ms = AUX_SOURCE_COOLDOWN_MS, { fetchRef = null, now = Date.now() }: AuxCooldownQuery = {}): AuxCooldownTable | null | undefined {
  if (!cooldown || !name) return cooldown;
  cooldown[name] = { until: now + ms, fetchRef };
  return cooldown;
}

/** 外部 HTTP JSON 响应最小可读面（其余字段原样透传）。 */
export interface AuxHttpResponse {
  ok?: boolean;
  status?: number;
  data?: unknown;
  [field: string]: unknown;
}

/** 行情源请求端口（Infra http.requestJson 的形状）。 */
export type AuxRequestJson = (url: string, options: RequestInit, timeoutMs: number) => Promise<AuxHttpResponse | null>;

/** 单源工厂：收到软上限 signal，返回原始响应（失败自行兜底为 null）。 */
export type AuxFactory = (signal: AbortSignal) => Promise<unknown>;

/** 软上限依赖（定时器与 AbortController 可注入）。 */
export interface SettleWithSoftCapDeps {
  AbortControllerImpl?: { new (): AbortController } | null;
  setTimeoutImpl?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutImpl?: (timer: ReturnType<typeof setTimeout>) => void;
}

/** 软上限结算结果（与 Promise.allSettled 同形状，顺序与 factories 一致）。 */
export type SettledAuxResult =
  | { status: 'fulfilled'; value: unknown; reason?: undefined }
  | { status: 'rejected'; reason: unknown; value?: undefined };

/**
 * 给一组行情请求加软性上限：超过 capMs 的源直接返回 null，绝不让慢源拖住整页价格。
 * 返回 Promise<Array<{status,value,reason?}>>，顺序与 factories 一致。
 */
export function settleWithSoftCap(factories: ReadonlyArray<AuxFactory> | null | undefined, capMs = AUX_SOFT_CAP_MS, { AbortControllerImpl = globalThis.AbortController, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout }: SettleWithSoftCapDeps = {}): Promise<SettledAuxResult[]> {
  const controller = AbortControllerImpl ? new AbortControllerImpl() : null;
  const signal = controller ? controller.signal : undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const capPromise = new Promise<string>((resolve) => {
    timer = setTimeoutImpl(() => {
      if (controller && !(signal as AbortSignal).aborted) {
        try { controller.abort(); } catch (_) { /* ignore */ }
      }
      resolve('CAP_TIMEOUT');
    }, capMs);
  });
  // 收窄别名：Array.isArray 对只读数组不收窄到元素函数类型，取一次显式类型（运行时同一数组）。
  const sources: ReadonlyArray<AuxFactory> = Array.isArray(factories) ? factories : [];
  const wrapped = sources.map((make) =>
    Promise.race([
      Promise.resolve()
        .then(() => make(signal as AbortSignal))
        .then((value): SettledAuxResult => ({ status: 'fulfilled', value }))
        .catch((reason): SettledAuxResult => ({ status: 'rejected', reason })),
      capPromise.then((): SettledAuxResult => ({ status: 'fulfilled', value: null }))
    ])
  );
  return Promise.all(wrapped).finally(() => {
    if (timer) clearTimeoutImpl(timer);
    if (controller && !(signal as AbortSignal).aborted) {
      try { controller.abort(); } catch (_) { /* ignore */ }
    }
  });
}

/** 目录基础列表选择选项。 */
export interface SelectCatalogBaseOptions {
  oneClickOk?: boolean;
  oneClickData?: unknown;
  lastCatalog?: readonly CatalogToken[] | null;
  coreTokens?: readonly CatalogToken[] | null;
}

/** 目录基础列表选择：1Click 成功用实时目录，否则用上次目录，最后退回注册表核心代币。 */
export function selectCatalogBase({ oneClickOk = false, oneClickData = null, lastCatalog = [], coreTokens = [] }: SelectCatalogBaseOptions = {}): CatalogToken[] {
  if (oneClickOk && Array.isArray(oneClickData)) return oneClickData as CatalogToken[];
  if (Array.isArray(lastCatalog) && lastCatalog.length > 0) return lastCatalog as CatalogToken[];
  return Array.isArray(coreTokens) ? (coreTokens as CatalogToken[]) : [];
}

/** 空图标表（原型为 null，避免符号键撞原型链）。 */
export function emptyIcons(): IconTables {
  return { byContract: Object.create(null) as Record<string, string>, bySymbol: Object.create(null) as Record<string, string> };
}

/** 链:合约 复合键（链或合约缺失、或命中原生哨兵时返回空串）。 */
export function tokenCcKey(token: CatalogToken | null | undefined, sentinel: string): string {
  const chain = String(token && token.blockchain || '').trim().toLowerCase();
  const contract = String(token && token.contractAddress || '').trim().toLowerCase();
  if (!chain || !contract || contract === sentinel) return '';
  return `${chain}:${contract}`;
}

/** 从结算信封里取 2xx 响应体（否则 null）。 */
export function okPayload(res: SettledAuxResult | null | undefined): unknown {
  return res && res.status === 'fulfilled' && res.value && (res.value as { ok?: boolean }).ok ? (res.value as { data?: unknown }).data : null;
}

/** 行情源依赖常量（缺失字段按空表/空串处理）。 */
export interface AuxConstants {
  solDexscreenMints?: readonly string[] | null;
  jupiterBaseUrl?: string;
  [field: string]: unknown;
}

/** buildAuxFactories 入参。 */
export interface BuildAuxFactoriesOptions {
  arcAddrsForDex: readonly string[];
  constants: AuxConstants;
  cooldown: AuxCooldownTable;
  requestJson: AuxRequestJson;
  fetchRef: () => unknown;
  now: () => number;
}

export function buildAuxFactories({
  arcAddrsForDex,
  constants,
  cooldown,
  requestJson,
  fetchRef,
  now
}: BuildAuxFactoriesOptions): AuxFactory[] {
  const ref = fetchRef();
  const cool = (name: string) => isAuxSourceCooling(cooldown, name, { fetchRef: ref, now: now() });
  const auxFetcher = (name: string, url: string | null, reqOpts: RequestInit, sig: AbortSignal | undefined, timeoutMs: number, coolFailMs: number, coolErrMs: number): Promise<unknown> => {
    const curRef = fetchRef();
    if (!url || isAuxSourceCooling(cooldown, name, { fetchRef: curRef, now: now() })) return Promise.resolve(null);
    return requestJson(url, { ...reqOpts, signal: sig }, timeoutMs)
      .then((res) => {
        if ((!res || !res.ok) && !(sig && sig.aborted)) markAuxSourceCool(cooldown, name, coolFailMs, { fetchRef: curRef, now: now() });
        return res;
      })
      .catch(() => {
        if (!(sig && sig.aborted)) markAuxSourceCool(cooldown, name, coolErrMs, { fetchRef: curRef, now: now() });
        return null;
      });
  };
  const arcDexUrl = arcAddrsForDex.length > 0
    ? `https://api.dexscreener.com/latest/dex/tokens/${arcAddrsForDex.join(',')}`
    : null;
  return [
    (s) => auxFetcher('dex_sol', `https://api.dexscreener.com/latest/dex/tokens/${(constants.solDexscreenMints || []).join(',')}`, {}, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('prlscan', 'https://api.prlscan.com/v1/market/prl', {}, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('hyperliquid', 'https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'allMids' }) }, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('ref_list', 'https://indexer.ref.finance/list-token', {}, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('coingecko', 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&per_page=250&page=1', {}, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('jup_xstock', `${constants.jupiterBaseUrl}/tokens/v2/search?query=xStock`, {}, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('kyber_tokens', 'https://ks-setting.kyberswap.com/api/v1/tokens?chainIds=5042,1,8453,42161,56,999&page=1&pageSize=100&isWhitelisted=true', {}, s, 4200, 45_000, 60_000),
    (s) => auxFetcher('lifi_arc', 'https://li.quest/v1/tokens?chains=5042', {}, s, 4200, 45_000, 60_000),
    async (s) => {
      if (!cool('ref_price_idx')) {
        const a = await requestJson('https://indexer.ref.finance/list-token-price', { signal: s }, 4200).catch(() => null);
        if (a && a.ok && a.data) return a;
        if (!(s && s.aborted)) markAuxSourceCool(cooldown, 'ref_price_idx', 20_000, { fetchRef: ref, now: now() });
      }
      if (s && s.aborted) return null;
      if (!cool('ref_price_api')) {
        const b = await requestJson('https://api.ref.finance/list-token-price', { signal: s }, 4200).catch(() => null);
        if (b && b.ok && b.data) return b;
        if (!(s && s.aborted)) markAuxSourceCool(cooldown, 'ref_price_api', 20_000, { fetchRef: ref, now: now() });
      }
      return null;
    },
    arcDexUrl ? (s) => auxFetcher('dex_arc', arcDexUrl, {}, s, 4200, 45_000, 60_000) : () => Promise.resolve(null)
  ];
}

/** parseAuxResults 选项。 */
export interface ParseAuxResultsOptions {
  sanitize?: (url: unknown) => string;
  registry?: TokenRegistry | null;
  sentinelLower?: string;
  deadSymbolRegex?: RegExp | null;
  networkLabels?: Record<string, string>;
}

/** 行情辅助结果（hydrateRegistryPrices 读取的回退源 + 本次是否有任一源成功）。 */
export interface AuxParseResult extends PriceAuxResults {
  dexPriceByMint: Map<string, number>;
  prlPrice: number | null;
  hypePrice: number | null;
  refIcons: IconTables;
  cg: CoinGeckoMarkets;
  jup: XStockCatalog;
  refPriceByContract: Record<string, number>;
  kyber: KyberCatalog;
  lifi: LifiArcCatalog;
  arcPrices: Record<string, number>;
  arcLogos: Record<string, string>;
  auxOk: boolean;
}

export function parseAuxResults(auxResults: readonly SettledAuxResult[] | null | undefined, {
  sanitize = sanitizeHttpImageUrl,
  registry = null,
  sentinelLower = '',
  deadSymbolRegex = null,
  networkLabels = {}
}: ParseAuxResultsOptions = {}): AuxParseResult {
  const [dexRes, prlRes, hlRes, refListRes, cgRes, xStockRes, kyberTokRes, arcscanTokRes, refPriceRes, arcDexRes] = auxResults || [];
  const dexPriceByMint = pickBestPairPrices(okPayload(dexRes) && (okPayload(dexRes) as { pairs?: unknown }).pairs);
  const prlPrice = parsePrlscanPrice(okPayload(prlRes));
  const hypePrice = parseHyperliquidMidPrice(okPayload(hlRes));
  const refIcons = parseRefIconCatalog(okPayload(refListRes), sanitize);
  const cg = parseCoinGeckoMarkets(okPayload(cgRes), sanitize);
  const jup = parseXStockCatalog(okPayload(xStockRes));
  const refPriceByContract = parseRefPriceCatalog(okPayload(refPriceRes));

  const kyberData = okPayload(kyberTokRes) as { data?: { tokens?: unknown } } | null;
  const kyberRaw = kyberData && kyberData.data ? kyberData.data.tokens : null;
  const kyber = parseKyberCatalog(kyberRaw, {
    chainMap: KYBER_CHAIN_MAP,
    sanitize,
    sentinelLower,
    deadSymbolRegex,
    networkLabels,
    resolveLocalLogo: resolveLocalBundledLogo,
    registry
  });
  const lifiData = okPayload(arcscanTokRes) as { tokens?: Record<string, unknown> } | null;
  const lifiRaw = lifiData && lifiData.tokens ? lifiData.tokens['5042'] : null;
  const lifi = parseLifiArcCatalog(lifiRaw, { sanitize, sentinelLower, resolveLocalLogo: resolveLocalBundledLogo, registry });
  const arcPrices = lifi.priceByContract;
  const arcDexData = okPayload(arcDexRes) as { pairs?: unknown } | null;
  mergeArcDexPrices(arcPrices, arcDexData && arcDexData.pairs);

  return {
    dexPriceByMint,
    prlPrice,
    hypePrice,
    refIcons,
    cg,
    jup,
    refPriceByContract,
    kyber,
    lifi,
    arcPrices,
    arcLogos: kyber.arcLogoByContract,
    auxOk: (auxResults || []).some((r) => r && r.status === 'fulfilled' && r.value && (r.value as { ok?: boolean }).ok)
  };
}
