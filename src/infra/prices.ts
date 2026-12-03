// 基础设施层 · 实时价格服务：外部行情源的编排、缓存/TTL、来源冷却与回退链。
// 依赖规则：不得依赖 UI / Domain / Chains；不做国际化；所有外部能力（HTTP、代币目录、格式化）由调用方注入。
// 红线：绝不内置默认价。任何来源失败或缺失时，代币价格保持 null（UI 显示 `--`），不写 0 兜底。
//
// 类型口径：缓存键（ts/list/fetchRef）、TTL、软上限与回退顺序逐字保留；类型只做编译期收窄。

import {
  CANONICAL_PRICE_SYMBOLS,
  sanitizeHttpImageUrl,
  shouldSkipCatalogItem,
  buildCatalogIndex,
  pickBestPairPrices,
  resolveLocalBundledLogo,
  resolveTokenLogo,
  priceLookupSymbol,
  hydrateRegistryPrices
} from './prices-catalog.ts';
import type {
  CatalogToken,
  IconTables,
  TokenRegistry,
  ResolveTokenLogoContext
} from './prices-catalog.ts';
import { createArcKyberPriceSource, ARC_KYBER_PRICE_TTL_MS } from './prices-arc.mjs';
import {
  AUX_SOFT_CAP_MS,
  AUX_SOURCE_COOLDOWN_MS,
  NEAR_FT_ICON_CACHE_TTL_MS,
  PRICE_CACHE_TTL_MS,
  buildAuxFactories,
  emptyIcons,
  isAuxSourceCooling,
  isPriceCacheFresh,
  markAuxSourceCool,
  parseAuxResults,
  selectCatalogBase,
  settleWithSoftCap,
  tokenCcKey
} from './prices-helpers.mjs';

export {
  PRICE_CACHE_TTL_MS,
  AUX_SOFT_CAP_MS,
  AUX_SOURCE_COOLDOWN_MS,
  NEAR_FT_ICON_CACHE_TTL_MS,
  ARC_KYBER_PRICE_TTL_MS,
  isPriceCacheFresh,
  isAuxSourceCooling,
  markAuxSourceCool,
  settleWithSoftCap,
  selectCatalogBase
};

/** 外部 HTTP JSON 响应（ok/data/status 为可读面，其余透传）。 */
export interface JsonResponse {
  ok?: boolean;
  status?: number;
  statusText?: string;
  aborted?: boolean;
  data?: unknown;
  [field: string]: unknown;
}

/** 注入的 JSON 请求端口。 */
export type RequestJsonFn = (url: string, options: RequestInit, timeoutMs: number) => Promise<JsonResponse | null>;

/** 价格服务依赖的常量（缺失字段按空串/空表处理）。 */
export interface PriceConstants {
  oneClickApiUrl?: string;
  evmNativeSentinelLower?: string;
  arcUsdcContract?: string;
  networkLabels?: Record<string, string>;
  deadSymbolRegex?: RegExp | null;
  [field: string]: unknown;
}

/** 浏览器存储最小面（读取 NEAR FT 图标缓存）。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 价格服务注入面（所有外部能力由调用方提供）。 */
export interface PriceServiceDeps {
  requestJson?: RequestJsonFn;
  getRegistry?: () => TokenRegistry | null;
  normalizeDefuseToken?: (rawItem: unknown) => CatalogToken;
  constants?: PriceConstants;
  now?: () => number;
  fetchRef?: () => unknown;
  storage?: StorageLike | null;
  fromBaseUnits?: ((raw: string, decimals: number) => string) | null;
  fetchNearFtMetadataIcons?: (tokens: CatalogToken[], sanitize: (url: unknown) => string) => Promise<IconTables> | IconTables;
}

/** 价格缓存条目。 */
export interface PriceCache {
  ts: number;
  list: CatalogToken[] | null;
  fetchRef: unknown;
}

/** 进行中的抓取。 */
interface PriceInFlight {
  fetchRef: unknown;
  promise: Promise<CatalogToken[] | null>;
}

/** 行情源冷却条目。 */
interface AuxCooldownEntry {
  until: number;
  fetchRef: unknown;
}

/** 价格服务内部状态。 */
interface PriceServiceState {
  cache: PriceCache;
  inFlight: PriceInFlight | null;
  cooldown: Record<string, AuxCooldownEntry>;
  ftIconStarted: boolean;
  lastCatalog: CatalogToken[];
  arcKyberPriceCache?: Map<string, unknown>;
}

/** 快速更新回调选项。 */
export interface PriceFetchOptions {
  useCache?: boolean;
  onFastUpdate?: (list: CatalogToken[]) => void;
  [field: string]: unknown;
}

/** 价格服务对外表面。 */
export interface PriceService {
  fetchLiveTokenPrices(opts?: PriceFetchOptions): Promise<CatalogToken[] | null>;
  seedCache(cachedData: unknown, maybeTs?: number | null): void;
  getCatalog(): CatalogToken[];
  getCache(): PriceCache;
  isSourceCooling(name: string): boolean;
  reset(): void;
}

/**
 * 创建价格服务。所有外部能力注入，便于单测与后续替换。
 */
export function createPriceService(deps: PriceServiceDeps = {}): PriceService {
  const requestJsonDep = deps.requestJson;
  const getRegistryDep = deps.getRegistry;
  const normalizeTokenDep = deps.normalizeDefuseToken;
  if (typeof requestJsonDep !== 'function') throw new Error('PRICES_REQUEST_JSON_REQUIRED');
  if (typeof getRegistryDep !== 'function') throw new Error('PRICES_REGISTRY_REQUIRED');
  if (typeof normalizeTokenDep !== 'function') throw new Error('PRICES_NORMALIZE_TOKEN_REQUIRED');
  const requestJsonBase: RequestJsonFn = requestJsonDep;
  const getRegistryBase: () => TokenRegistry | null = getRegistryDep;
  const normalizeToken: (rawItem: unknown) => CatalogToken = normalizeTokenDep;

  const constants = deps.constants || {};
  const deadSymbolRegex = constants.deadSymbolRegex || null;
  const sentinelLower = String(constants.evmNativeSentinelLower || '').toLowerCase();
  const arcUsdcContract = String(constants.arcUsdcContract || '').toLowerCase();
  const networkLabels = constants.networkLabels || {};
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const fetchRef = typeof deps.fetchRef === 'function' ? deps.fetchRef : () => null;
  const storage = deps.storage || null;
  const fromBaseUnits = typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : null;
  const arcSource = createArcKyberPriceSource({
    requestJson: (url: string, options: RequestInit, timeoutMs: number) => requestJsonBase(url, options, timeoutMs),
    now,
    fromBaseUnits,
    arcUsdcContract: constants.arcUsdcContract || '',
    ttlMs: ARC_KYBER_PRICE_TTL_MS
  } as unknown as Parameters<typeof createArcKyberPriceSource>[0]);

  const state: PriceServiceState = {
    cache: { ts: 0, list: null, fetchRef: null },
    inFlight: null,
    cooldown: Object.create(null) as Record<string, AuxCooldownEntry>,
    ftIconStarted: false,
    lastCatalog: []
  };

  const getRegistry = (): TokenRegistry | null => getRegistryBase() || null;
  const requestJson = (url: string, options: RequestInit, timeoutMs: number): Promise<JsonResponse | null> =>
    requestJsonBase(url, options, timeoutMs);
  const sanitizeImg = () => {
    const registry = getRegistry();
    return registry && typeof registry.sanitizeImageUrl === 'function' ? registry.sanitizeImageUrl : sanitizeHttpImageUrl;
  };

  function seedCache(cachedData: unknown, maybeTs: number | null = null): void {
    if (!cachedData) return;
    const cachedRecord = !Array.isArray(cachedData) && typeof cachedData === 'object'
      ? (cachedData as Record<string, unknown>)
      : null;
    const list = Array.isArray(cachedData)
      ? (cachedData as CatalogToken[])
      : (cachedRecord && Array.isArray(cachedRecord.list) ? (cachedRecord.list as CatalogToken[]) : null);
    if (!Array.isArray(list) || list.length === 0) return;
    const ts = (maybeTs !== null && Number(maybeTs) > 0)
      ? Number(maybeTs)
      : ((!Array.isArray(cachedData) && Number(cachedRecord && cachedRecord.ts) > 0)
        ? Number(cachedRecord && cachedRecord.ts)
        : now());
    const registry = getRegistry();
    if (registry && registry.LOCAL_TOKEN_ICON_MAP) {
      for (const item of list) {
        if (!item) continue;
        const curLogo = typeof item.logoURI === 'string' ? item.logoURI.trim() : '';
        if (!curLogo || !/^https?:\/\//i.test(curLogo)) continue;
        const localLogo = resolveLocalBundledLogo(item, registry);
        if (localLogo) item.logoURI = localLogo;
      }
    }
    state.cache = { ts, list, fetchRef: fetchRef() };
    state.lastCatalog = list;
    if (registry) publishCatalog(registry, list);
  }

  function publishCatalog(registry: TokenRegistry | null, list: CatalogToken[]): void {
    if (!registry) return;
    if (typeof registry.setLiveDefuseTokens === 'function') {
      try { registry.setLiveDefuseTokens(list); } catch (_) { /* ignore */ }
    } else {
      registry.LIVE_DEFUSE_TOKENS = list;
    }
  }

  function readFtIconCache(): IconTables | null {
    if (!storage) return null;
    try {
      const raw = storage.getItem('near_ca_near_ft_icons_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { ts?: number; data?: IconTables } | null;
      if (parsed && parsed.ts && (now() - parsed.ts < NEAR_FT_ICON_CACHE_TTL_MS) && parsed.data) return parsed.data;
      return null;
    } catch (_) {
      return null;
    }
  }

  function writeFtIconCache(icons: IconTables): void {
    if (!storage) return;
    try {
      storage.setItem('near_ca_near_ft_icons_v1', JSON.stringify({ ts: now(), data: icons }));
    } catch (_) { /* ignore */ }
  }

  function applyFastUpdate(
    resp: JsonResponse | null,
    opts: PriceFetchOptions | null | undefined,
    ctx: { registry: TokenRegistry | null; curFetch: unknown }
  ): void {
    const { registry, curFetch } = ctx;
    if (!(resp && resp.ok && Array.isArray(resp.data)) || !opts || typeof opts.onFastUpdate !== 'function') return;
    const fastList: CatalogToken[] = [];
    for (const rawItem of resp.data) {
      if (shouldSkipCatalogItem(rawItem as CatalogToken, deadSymbolRegex)) continue;
      fastList.push(normalizeToken(rawItem));
    }
    const indexes = buildCatalogIndex(fastList, { canonicalSymbols: CANONICAL_PRICE_SYMBOLS, sentinelLower });
    if (registry) {
      const coreTokens = Array.isArray(registry.UNIFIED_CORE_TOKENS) ? registry.UNIFIED_CORE_TOKENS : [];
      for (const token of coreTokens) {
        if (!token || !token.assetId) continue;
        const assetLower = String(token.assetId).toLowerCase();
        const ccKey = tokenCcKey(token, sentinelLower);
        const lookupSymbol = priceLookupSymbol(token);
        const live = indexes.byAssetId.get(assetLower)
          || (ccKey ? indexes.byChainContract.get(ccKey) : null)
          || (CANONICAL_PRICE_SYMBOLS.has(lookupSymbol) ? indexes.byCanonicalSymbol.get(lookupSymbol) : null)
          || null;
        if (live && typeof live.price === 'number' && live.price > 0) {
          token.price = live.price;
          token.priceUpdatedAt = live.priceUpdatedAt || null;
        }
      }
      publishCatalog(registry, fastList);
    }
    state.lastCatalog = fastList;
    state.cache = { ts: now(), list: fastList, fetchRef: curFetch };
    try { opts.onFastUpdate(fastList); } catch (_) { /* ignore */ }
  }

  async function runFetch(opts: PriceFetchOptions | null | undefined): Promise<CatalogToken[] | null> {
    const registry = getRegistry();
    const curFetch = fetchRef();
    const sanitize = sanitizeImg();
    const registryEarly = registry;
    const arcAddrsForDex = ((registryEarly && registryEarly.DEX_CHAIN_TOKENS && registryEarly.DEX_CHAIN_TOKENS.arc) || [])
      .map((t) => String(t && t.contractAddress || '').trim())
      .filter((a) => a && a.toLowerCase() !== arcUsdcContract && a.toLowerCase() !== sentinelLower);

    const oneClickPromise = requestJson(`${constants.oneClickApiUrl}/tokens`, {}, 5000).catch(() => null);
    const auxFactories = buildAuxFactories({
      arcAddrsForDex,
      constants,
      cooldown: state.cooldown,
      requestJson,
      fetchRef,
      now
    });
    const auxPromise = settleWithSoftCap(auxFactories, AUX_SOFT_CAP_MS);
    const resp = await oneClickPromise;
    const oneClickOk = Boolean(resp && resp.ok && Array.isArray(resp.data));

    applyFastUpdate(resp, opts, { registry: registryEarly, curFetch });

    const auxResults = await auxPromise;
    const aux = parseAuxResults(auxResults, {
      sanitize,
      registry: registryEarly,
      sentinelLower,
      deadSymbolRegex,
      networkLabels
    } as unknown as Parameters<typeof parseAuxResults>[1]);
    if (!oneClickOk && !aux.auxOk && state.lastCatalog.length === 0) return null;

    const coreTokens: CatalogToken[] = registryEarly && Array.isArray(registryEarly.UNIFIED_CORE_TOKENS)
      ? registryEarly.UNIFIED_CORE_TOKENS
      : [];
    const rawBaseList: CatalogToken[] = selectCatalogBase({
      oneClickOk,
      oneClickData: resp && resp.data,
      lastCatalog: state.lastCatalog,
      coreTokens
    } as unknown as Parameters<typeof selectCatalogBase>[0]);

    const normalizedList: CatalogToken[] = [];
    const seenKeys = new Set<string>();
    for (const rawItem of rawBaseList) {
      if (shouldSkipCatalogItem(rawItem, deadSymbolRegex)) continue;
      const norm: CatalogToken = oneClickOk ? normalizeToken(rawItem) : { ...rawItem };
      normalizedList.push(norm);
      seenKeys.add(`${norm.blockchain}:${String(norm.contractAddress || norm.assetId).toLowerCase()}`);
    }
    const indexes = buildCatalogIndex(normalizedList, { canonicalSymbols: CANONICAL_PRICE_SYMBOLS, sentinelLower });

    const nearFtIcons = await resolveNearFtIcons(registryEarly, normalizedList, sanitize);

    const iconCtx: ResolveTokenLogoContext = {
      registry: registryEarly,
      nearFtIcons,
      refIcons: aux.refIcons,
      cgImages: aux.cg,
      sanitize
    };
    const resolveLogo = (token: CatalogToken): string => resolveTokenLogo(token, iconCtx);

    // Arc 发现代币：先用 1Click 目录已知价格补，再用 Li.Fi/DexScreener/Kyber 现货价补（缺失保持 null）。
    const extraTokens: CatalogToken[] = [...aux.kyber.discoveryTokens, ...aux.lifi.discoveryTokens];
    const extraList: CatalogToken[] = [];
    for (const extra of extraTokens) {
      const key = `${extra.blockchain}:${String(extra.contractAddress || extra.assetId).toLowerCase()}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const ccKey = tokenCcKey(extra, sentinelLower);
      const liveRef = (ccKey ? indexes.byChainContract.get(ccKey) : null)
        || (CANONICAL_PRICE_SYMBOLS.has(String(extra.symbol).replace(/^\$/, '').toUpperCase())
          ? indexes.byCanonicalSymbol.get(String(extra.symbol).replace(/^\$/, '').toUpperCase())
          : null);
      if (extra.price === null && liveRef && typeof liveRef.price === 'number' && liveRef.price > 0) {
        extra.price = liveRef.price;
        extra.priceUpdatedAt = liveRef.priceUpdatedAt || null;
      }
      if (extra.blockchain === 'arc' && !((extra.price || 0) > 0)) {
        const arcPrice = aux.arcPrices[String(extra.contractAddress || '').toLowerCase()];
        if (arcPrice > 0) extra.price = arcPrice;
      }
      if (!extra.logoURI && extra.blockchain === 'arc') {
        const arcLogo = aux.arcLogos[String(extra.contractAddress || '').toLowerCase()];
        if (arcLogo) extra.logoURI = arcLogo;
      }
      extraList.push(extra);
    }
    normalizedList.push(...extraList);

    for (const token of normalizedList) {
      const logo = resolveLogo(token);
      if (logo) token.logoURI = logo;
    }

    state.lastCatalog = normalizedList;
    if (registryEarly) {
      if (typeof registryEarly.registerDynamicTokenIcons === 'function') {
        registryEarly.registerDynamicTokenIcons(
          { ...aux.cg.imageBySymbol, ...aux.refIcons.bySymbol, ...aux.kyber.iconBySymbol, ...nearFtIcons.bySymbol, ...aux.jup.icons },
          { ...aux.refIcons.byContract, ...aux.kyber.iconByContract, ...nearFtIcons.byContract }
        );
      }
      const dexGroups = registryEarly.DEX_CHAIN_TOKENS && typeof registryEarly.DEX_CHAIN_TOKENS === 'object'
        ? Object.values(registryEarly.DEX_CHAIN_TOKENS)
        : [];
      const allTargetTokens: CatalogToken[] = [...coreTokens];
      for (const group of dexGroups) if (Array.isArray(group)) allTargetTokens.push(...group);

      const { updated } = hydrateRegistryPrices(allTargetTokens, {
        indexes,
        aux,
        sentinelLower,
        canonicalSymbols: CANONICAL_PRICE_SYMBOLS,
        resolveLogo
      });

      if (registryEarly.PEARL_DEFUSE_TOKEN && registryEarly.PEARL_DEFUSE_TOKEN.assetId) {
        const livePrl = indexes.byAssetId.get(String(registryEarly.PEARL_DEFUSE_TOKEN.assetId).toLowerCase())
          || indexes.byCanonicalSymbol.get('PRL');
        if (livePrl && typeof livePrl.price === 'number' && livePrl.price > 0) {
          registryEarly.PEARL_DEFUSE_TOKEN.price = livePrl.price;
          registryEarly.PEARL_DEFUSE_TOKEN.priceUpdatedAt = livePrl.priceUpdatedAt;
        } else if ((aux.prlPrice || 0) > 0) {
          registryEarly.PEARL_DEFUSE_TOKEN.price = aux.prlPrice;
        }
      }

      publishCatalog(registryEarly, normalizedList);

      const fallbackFactories: Array<(sig: AbortSignal) => Promise<unknown>> = [];
      const remainingDexTokens = allTargetTokens.filter(
        (t) => t && t.blockchain !== 'arc' && t.contractAddress
          && t.contractAddress.toLowerCase() !== sentinelLower
          && !updated.has(t)
      );
      if (remainingDexTokens.length > 0) {
        const uniqueAddrs = Array.from(new Set(remainingDexTokens.map((t) => String(t.contractAddress).trim())));
        for (let i = 0; i < uniqueAddrs.length; i += 25) {
          const chunk = uniqueAddrs.slice(i, i + 25);
          fallbackFactories.push((sig) =>
            requestJson(`https://api.dexscreener.com/latest/dex/tokens/${chunk.join(',')}`, { signal: sig }, 3200)
              .then((dsResp) => {
                const prices = pickBestPairPrices(dsResp && dsResp.ok && dsResp.data && (dsResp.data as { pairs?: unknown }).pairs);
                for (const token of remainingDexTokens) {
                  const addrLower = String(token.contractAddress || '').trim().toLowerCase();
                  const found = prices.get(addrLower);
                  if (found !== undefined && found > 0 && !updated.has(token)) {
                    token.price = found;
                    updated.add(token);
                  }
                }
                return dsResp;
              })
              .catch(() => null)
          );
        }
      }

      const remainingArcTokens = allTargetTokens.filter(
        (t) => t && t.blockchain === 'arc' && t.contractAddress
          && t.contractAddress.toLowerCase() !== arcUsdcContract
          && t.contractAddress.toLowerCase() !== sentinelLower
          && !updated.has(t)
      );
      const arcFactory = arcSource.buildFactory({ tokens: remainingArcTokens, updated, fetchRef: curFetch });
      if (arcFactory) fallbackFactories.push(arcFactory);
      if (fallbackFactories.length > 0) await settleWithSoftCap(fallbackFactories, 3500);
    }

    state.cache = { ts: now(), list: normalizedList, fetchRef: curFetch };
    return normalizedList;
  }

  async function resolveNearFtIcons(
    registry: TokenRegistry | null,
    normalizedList: CatalogToken[],
    sanitize: (url: unknown) => string
  ): Promise<IconTables> {
    const cached = readFtIconCache();
    if (cached) return cached;
    const fetchIcons = deps.fetchNearFtMetadataIcons;
    if (state.ftIconStarted || typeof fetchIcons !== 'function') return emptyIcons();
    state.ftIconStarted = true;
    const curated = (registry && registry.DEX_CHAIN_TOKENS && Array.isArray(registry.DEX_CHAIN_TOKENS.near))
      ? registry.DEX_CHAIN_TOKENS.near
      : [];
    const nearTokens: CatalogToken[] = [
      ...curated.filter((item) => item && item.blockchain === 'near' && item.contractAddress),
      ...normalizedList.filter((item) => item && item.blockchain === 'near' && item.contractAddress)
    ];
    const promise = Promise.resolve(fetchIcons(nearTokens, sanitize))
      .then((icons) => {
        const hasAny = icons && (Object.keys(icons.byContract || {}).length > 0 || Object.keys(icons.bySymbol || {}).length > 0);
        if (hasAny) {
          if (registry && typeof registry.registerDynamicTokenIcons === 'function') {
            registry.registerDynamicTokenIcons(icons.bySymbol || {}, icons.byContract || {});
          }
          for (const token of normalizedList) {
            if (!token || token.logoURI) continue;
            const chain = String(token.blockchain || '').toLowerCase();
            const contract = String(token.contractAddress || '').toLowerCase();
            const symbol = String(token.symbol || '').trim().replace(/^\$/, '').toUpperCase();
            const hit = (chain === 'near' && contract && icons.byContract && icons.byContract[contract])
              || (symbol && icons.bySymbol && icons.bySymbol[symbol]);
            if (hit) token.logoURI = hit;
          }
          writeFtIconCache(icons);
        }
        return icons;
      })
      .catch(() => null)
      .finally(() => { state.ftIconStarted = false; });

    let timer: ReturnType<typeof setTimeout> | null = null;
    const fast = await Promise.race([
      promise,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 500); })
    ]).finally(() => { if (timer) clearTimeout(timer); });
    return fast || emptyIcons();
  }

  async function fetchLiveTokenPrices(opts: PriceFetchOptions = {}): Promise<CatalogToken[] | null> {
    const curFetch = fetchRef();
    if (opts && opts.useCache === true && isPriceCacheFresh(state.cache, { fetchRef: curFetch, now: now() } as unknown as Parameters<typeof isPriceCacheFresh>[1])) {
      return state.cache.list;
    }
    if (state.inFlight && state.inFlight.fetchRef === curFetch) return state.inFlight.promise;
    const promise: Promise<CatalogToken[] | null> = runFetch(opts).catch(() => null).finally(() => {
      if (state.inFlight && state.inFlight.promise === promise) state.inFlight = null;
    });
    state.inFlight = { fetchRef: curFetch, promise };
    return promise;
  }

  return {
    fetchLiveTokenPrices,
    seedCache,
    getCatalog: () => state.lastCatalog.slice(),
    getCache: () => state.cache,
    isSourceCooling: (name: string) => isAuxSourceCooling(state.cooldown, name, { fetchRef: fetchRef(), now: now() } as unknown as Parameters<typeof isAuxSourceCooling>[2]),
    reset: () => {
      state.cache = { ts: 0, list: null, fetchRef: null };
      state.inFlight = null;
      state.cooldown = Object.create(null) as Record<string, AuxCooldownEntry>;
      state.arcKyberPriceCache = new Map();
      state.ftIconStarted = false;
      state.lastCatalog = [];
    }
  };
}
