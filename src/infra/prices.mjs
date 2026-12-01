// 基础设施层 · 实时价格服务：外部行情源的编排、缓存/TTL、来源冷却与回退链。
// 依赖规则：不得依赖 UI / Domain / Chains；不做国际化；所有外部能力（HTTP、代币目录、格式化）由调用方注入。
// 红线：绝不内置默认价。任何来源失败或缺失时，代币价格保持 null（UI 显示 `--`），不写 0 兜底。

import {
  CANONICAL_PRICE_SYMBOLS,
  KYBER_CHAIN_MAP,
  sanitizeHttpImageUrl,
  shouldSkipCatalogItem,
  buildCatalogIndex,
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
  resolveLocalBundledLogo,
  resolveTokenLogo,
  priceLookupSymbol,
  hydrateRegistryPrices
} from './prices-catalog.mjs';
import { createArcKyberPriceSource, ARC_KYBER_PRICE_TTL_MS } from './prices-arc.mjs';

export const PRICE_CACHE_TTL_MS = 90_000;
export const AUX_SOFT_CAP_MS = 4500;
export const AUX_SOURCE_COOLDOWN_MS = 180_000;
export const NEAR_FT_ICON_CACHE_TTL_MS = 6 * 3600 * 1000;
export { ARC_KYBER_PRICE_TTL_MS };

/** 缓存是否仍新鲜（TTL + 同一 fetch 实现）。 */
export function isPriceCacheFresh(cache, { fetchRef = null, now = Date.now(), ttlMs = PRICE_CACHE_TTL_MS } = {}) {
  if (!cache || !Array.isArray(cache.list) || cache.list.length === 0) return false;
  if (cache.fetchRef !== fetchRef) return false;
  const age = now - Number(cache.ts || 0);
  return age >= 0 && age < ttlMs;
}

/** 某个行情源是否处于冷却期（冷却表按源名 + fetch 实现隔离）。 */
export function isAuxSourceCooling(cooldown, name, { fetchRef = null, now = Date.now() } = {}) {
  const entry = cooldown && cooldown[name];
  return Boolean(entry && entry.fetchRef === fetchRef && entry.until > now);
}

/** 标记行情源冷却（确定性 4xx 与网络错误用不同时长，由调用方给出）。 */
export function markAuxSourceCool(cooldown, name, ms = AUX_SOURCE_COOLDOWN_MS, { fetchRef = null, now = Date.now() } = {}) {
  if (!cooldown || !name) return cooldown;
  cooldown[name] = { until: now + ms, fetchRef };
  return cooldown;
}

/**
 * 给一组行情请求加软性上限：超过 capMs 的源直接返回 null，绝不让慢源拖住整页价格。
 * 返回 Promise<Array<{status,value,reason?}>>，顺序与 factories 一致。
 */
export function settleWithSoftCap(factories, capMs = AUX_SOFT_CAP_MS, { AbortControllerImpl = globalThis.AbortController, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout } = {}) {
  const controller = AbortControllerImpl ? new AbortControllerImpl() : null;
  const signal = controller ? controller.signal : undefined;
  let timer = null;
  const capPromise = new Promise((resolve) => {
    timer = setTimeoutImpl(() => {
      if (controller && !signal.aborted) {
        try { controller.abort(); } catch (_) { /* ignore */ }
      }
      resolve('CAP_TIMEOUT');
    }, capMs);
  });
  const wrapped = (Array.isArray(factories) ? factories : []).map((make) =>
    Promise.race([
      Promise.resolve()
        .then(() => make(signal))
        .then((value) => ({ status: 'fulfilled', value }))
        .catch((reason) => ({ status: 'rejected', reason })),
      capPromise.then(() => ({ status: 'fulfilled', value: null }))
    ])
  );
  return Promise.all(wrapped).finally(() => {
    if (timer) clearTimeoutImpl(timer);
    if (controller && !signal.aborted) {
      try { controller.abort(); } catch (_) { /* ignore */ }
    }
  });
}

/** 目录基础列表选择：1Click 成功用实时目录，否则用上次目录，最后退回注册表核心代币。 */
export function selectCatalogBase({ oneClickOk = false, oneClickData = null, lastCatalog = [], coreTokens = [] } = {}) {
  if (oneClickOk && Array.isArray(oneClickData)) return oneClickData;
  if (Array.isArray(lastCatalog) && lastCatalog.length > 0) return lastCatalog;
  return Array.isArray(coreTokens) ? coreTokens : [];
}

function emptyIcons() {
  return { byContract: Object.create(null), bySymbol: Object.create(null) };
}

/**
 * 创建价格服务。所有外部能力注入，便于单测与后续替换。
 *
 * deps:
 *  - requestJson(url, options, timeoutMs) -> Promise<{ok,status,data}>   （必需，来自 src/infra/http.mjs）
 *  - getRegistry() -> NearCATokens                                       （必需）
 *  - normalizeDefuseToken(item) -> token                                （必需）
 *  - fetchNearFtMetadataIcons(nearTokens, sanitize) -> {byContract,bySymbol}
 *  - fromBaseUnits(raw, decimals) -> string
 *  - constants: { oneClickApiUrl, jupiterBaseUrl, solDexscreenMints, arcUsdcContract,
 *                 evmNativeSentinelLower, deadSymbolRegex, networkLabels }
 *  - storage: { getItem, setItem } | null（NEAR FT 图标缓存；缺省则不缓存）
 *  - fetchRef() -> any（缓存隔离键，通常是 globalThis.fetch）
 *  - now() -> ms
 */
export function createPriceService(deps = {}) {
  if (typeof deps.requestJson !== 'function') throw new Error('PRICES_REQUEST_JSON_REQUIRED');
  if (typeof deps.getRegistry !== 'function') throw new Error('PRICES_REGISTRY_REQUIRED');
  if (typeof deps.normalizeDefuseToken !== 'function') throw new Error('PRICES_NORMALIZE_TOKEN_REQUIRED');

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
    requestJson: (url, options, timeoutMs) => deps.requestJson(url, options, timeoutMs),
    now,
    fromBaseUnits,
    arcUsdcContract: constants.arcUsdcContract || '',
    ttlMs: ARC_KYBER_PRICE_TTL_MS
  });

  const state = {
    cache: { ts: 0, list: null, fetchRef: null },
    inFlight: null,
    cooldown: Object.create(null),
    ftIconStarted: false,
    lastCatalog: []
  };

  const getRegistry = () => deps.getRegistry() || null;
  const requestJson = (url, options, timeoutMs) => deps.requestJson(url, options, timeoutMs);
  const sanitizeImg = () => {
    const registry = getRegistry();
    return registry && typeof registry.sanitizeImageUrl === 'function' ? registry.sanitizeImageUrl : sanitizeHttpImageUrl;
  };

  function seedCache(cachedData, maybeTs = null) {
    if (!cachedData) return;
    const list = Array.isArray(cachedData) ? cachedData : (Array.isArray(cachedData.list) ? cachedData.list : null);
    if (!Array.isArray(list) || list.length === 0) return;
    const ts = (maybeTs !== null && Number(maybeTs) > 0)
      ? Number(maybeTs)
      : ((!Array.isArray(cachedData) && Number(cachedData.ts) > 0) ? Number(cachedData.ts) : now());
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

  function publishCatalog(registry, list) {
    if (!registry) return;
    if (typeof registry.setLiveDefuseTokens === 'function') {
      try { registry.setLiveDefuseTokens(list); } catch (_) { /* ignore */ }
    } else {
      registry.LIVE_DEFUSE_TOKENS = list;
    }
  }

  function readFtIconCache() {
    if (!storage) return null;
    try {
      const raw = storage.getItem('near_ca_near_ft_icons_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.ts && (now() - parsed.ts < NEAR_FT_ICON_CACHE_TTL_MS) && parsed.data) return parsed.data;
      return null;
    } catch (_) {
      return null;
    }
  }

  function writeFtIconCache(icons) {
    if (!storage) return;
    try {
      storage.setItem('near_ca_near_ft_icons_v1', JSON.stringify({ ts: now(), data: icons }));
    } catch (_) { /* ignore */ }
  }

  function auxFetcher(name, url, reqOpts, sig, timeoutMs, coolFailMs, coolErrMs) {
    const ref = fetchRef();
    if (!url || isAuxSourceCooling(state.cooldown, name, { fetchRef: ref, now: now() })) return Promise.resolve(null);
    return requestJson(url, { ...reqOpts, signal: sig }, timeoutMs)
      .then((res) => {
        if ((!res || !res.ok) && !(sig && sig.aborted)) markAuxSourceCool(state.cooldown, name, coolFailMs, { fetchRef: ref, now: now() });
        return res;
      })
      .catch(() => {
        if (!(sig && sig.aborted)) markAuxSourceCool(state.cooldown, name, coolErrMs, { fetchRef: ref, now: now() });
        return null;
      });
  }

  function buildAuxFactories(ctx) {
    const { sig, arcAddrsForDex } = ctx;
    const ref = fetchRef();
    const cool = (name) => isAuxSourceCooling(state.cooldown, name, { fetchRef: ref, now: now() });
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
          if (!(s && s.aborted)) markAuxSourceCool(state.cooldown, 'ref_price_idx', 20_000, { fetchRef: ref, now: now() });
        }
        if (s && s.aborted) return null;
        if (!cool('ref_price_api')) {
          const b = await requestJson('https://api.ref.finance/list-token-price', { signal: s }, 4200).catch(() => null);
          if (b && b.ok && b.data) return b;
          if (!(s && s.aborted)) markAuxSourceCool(state.cooldown, 'ref_price_api', 20_000, { fetchRef: ref, now: now() });
        }
        return null;
      },
      arcDexUrl ? (s) => auxFetcher('dex_arc', arcDexUrl, {}, s, 4200, 45_000, 60_000) : () => Promise.resolve(null)
    ];
  }

  function applyFastUpdate(resp, opts, ctx) {
    const { registry, curFetch } = ctx;
    if (!(resp && resp.ok && Array.isArray(resp.data)) || !opts || typeof opts.onFastUpdate !== 'function') return;
    const fastList = [];
    for (const rawItem of resp.data) {
      if (shouldSkipCatalogItem(rawItem, deadSymbolRegex)) continue;
      fastList.push(deps.normalizeDefuseToken(rawItem));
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
        if (live && live.price !== null && live.price > 0) {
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

  function tokenCcKey(token, sentinel) {
    const chain = String(token && token.blockchain || '').trim().toLowerCase();
    const contract = String(token && token.contractAddress || '').trim().toLowerCase();
    if (!chain || !contract || contract === sentinel) return '';
    return `${chain}:${contract}`;
  }

  function parseAuxResults(auxResults, sanitize, registry) {
    const [dexRes, prlRes, hlRes, refListRes, cgRes, xStockRes, kyberTokRes, arcscanTokRes, refPriceRes, arcDexRes] = auxResults || [];
    const fulfilled = (r) => (r && r.status === 'fulfilled' && r.value && r.value.ok ? r.value.data : null);

    const dexPriceByMint = pickBestPairPrices(fulfilled(dexRes) && fulfilled(dexRes).pairs);
    const prlPrice = parsePrlscanPrice(fulfilled(prlRes));
    const hypePrice = parseHyperliquidMidPrice(fulfilled(hlRes));
    const refIcons = parseRefIconCatalog(fulfilled(refListRes), sanitize);
    const cg = parseCoinGeckoMarkets(fulfilled(cgRes), sanitize);
    const jup = parseXStockCatalog(fulfilled(xStockRes));
    const refPriceByContract = parseRefPriceCatalog(fulfilled(refPriceRes));

    const kyberData = okPayload(kyberTokRes);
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
    const lifiData = fulfilled(arcscanTokRes);
    const lifiRaw = lifiData && lifiData.tokens ? lifiData.tokens['5042'] : null;
    const lifi = parseLifiArcCatalog(lifiRaw, { sanitize, sentinelLower, resolveLocalLogo: resolveLocalBundledLogo, registry });
    const arcPrices = lifi.priceByContract;
    const arcDexData = fulfilled(arcDexRes);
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
      auxOk: (auxResults || []).some((r) => r && r.status === 'fulfilled' && r.value && r.value.ok)
    };
  }

  function okPayload(res) {
    return res && res.status === 'fulfilled' && res.value && res.value.ok ? res.value.data : null;
  }

  async function runFetch(opts) {
    const registry = getRegistry();
    const curFetch = fetchRef();
    const sanitize = sanitizeImg();
    const registryEarly = registry;
    const arcAddrsForDex = ((registryEarly && registryEarly.DEX_CHAIN_TOKENS && registryEarly.DEX_CHAIN_TOKENS.arc) || [])
      .map((t) => String(t && t.contractAddress || '').trim())
      .filter((a) => a && a.toLowerCase() !== arcUsdcContract && a.toLowerCase() !== sentinelLower);

    const oneClickPromise = requestJson(`${constants.oneClickApiUrl}/tokens`, {}, 5000).catch(() => null);
    const auxFactories = buildAuxFactories({ sig: undefined, arcAddrsForDex });
    const auxPromise = settleWithSoftCap(auxFactories, AUX_SOFT_CAP_MS);
    const resp = await oneClickPromise;
    const oneClickOk = Boolean(resp && resp.ok && Array.isArray(resp.data));

    applyFastUpdate(resp, opts, { registry: registryEarly, curFetch });

    const auxResults = await auxPromise;
    const aux = parseAuxResults(auxResults, sanitize, registryEarly);
    if (!oneClickOk && !aux.auxOk && state.lastCatalog.length === 0) return null;

    const coreTokens = registryEarly && Array.isArray(registryEarly.UNIFIED_CORE_TOKENS) ? registryEarly.UNIFIED_CORE_TOKENS : [];
    const rawBaseList = selectCatalogBase({
      oneClickOk,
      oneClickData: resp && resp.data,
      lastCatalog: state.lastCatalog,
      coreTokens
    });

    const normalizedList = [];
    const seenKeys = new Set();
    for (const rawItem of rawBaseList) {
      if (shouldSkipCatalogItem(rawItem, deadSymbolRegex)) continue;
      const norm = oneClickOk ? deps.normalizeDefuseToken(rawItem) : { ...rawItem };
      normalizedList.push(norm);
      seenKeys.add(`${norm.blockchain}:${String(norm.contractAddress || norm.assetId).toLowerCase()}`);
    }
    const indexes = buildCatalogIndex(normalizedList, { canonicalSymbols: CANONICAL_PRICE_SYMBOLS, sentinelLower });

    const nearFtIcons = await resolveNearFtIcons(registryEarly, normalizedList, sanitize);

    const iconCtx = {
      registry: registryEarly,
      nearFtIcons,
      refIcons: aux.refIcons,
      cgImages: aux.cg,
      sanitize
    };
    const resolveLogo = (token) => resolveTokenLogo(token, iconCtx);

    // Arc 发现代币：先用 1Click 目录已知价格补，再用 Li.Fi/DexScreener/Kyber 现货价补（缺失保持 null）。
    const extraTokens = [...aux.kyber.discoveryTokens, ...aux.lifi.discoveryTokens];
    const extraList = [];
    for (const extra of extraTokens) {
      const key = `${extra.blockchain}:${String(extra.contractAddress || extra.assetId).toLowerCase()}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const ccKey = tokenCcKey(extra, sentinelLower);
      const liveRef = (ccKey ? indexes.byChainContract.get(ccKey) : null)
        || (CANONICAL_PRICE_SYMBOLS.has(String(extra.symbol).replace(/^\$/, '').toUpperCase())
          ? indexes.byCanonicalSymbol.get(String(extra.symbol).replace(/^\$/, '').toUpperCase())
          : null);
      if (extra.price === null && liveRef && liveRef.price > 0) {
        extra.price = liveRef.price;
        extra.priceUpdatedAt = liveRef.priceUpdatedAt || null;
      }
      if (extra.blockchain === 'arc' && !(extra.price > 0)) {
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
      const allTargetTokens = [...coreTokens];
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
        if (livePrl && livePrl.price > 0) {
          registryEarly.PEARL_DEFUSE_TOKEN.price = livePrl.price;
          registryEarly.PEARL_DEFUSE_TOKEN.priceUpdatedAt = livePrl.priceUpdatedAt;
        } else if (aux.prlPrice > 0) {
          registryEarly.PEARL_DEFUSE_TOKEN.price = aux.prlPrice;
        }
      }

      publishCatalog(registryEarly, normalizedList);

      const fallbackFactories = [];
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
                const prices = pickBestPairPrices(dsResp && dsResp.ok && dsResp.data && dsResp.data.pairs);
                for (const token of remainingDexTokens) {
                  const addrLower = String(token.contractAddress || '').trim().toLowerCase();
                  const found = prices.get(addrLower);
                  if (found > 0 && !updated.has(token)) {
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


  async function resolveNearFtIcons(registry, normalizedList, sanitize) {
    const cached = readFtIconCache();
    if (cached) return cached;
    if (state.ftIconStarted || typeof deps.fetchNearFtMetadataIcons !== 'function') return emptyIcons();
    state.ftIconStarted = true;
    const curated = (registry && registry.DEX_CHAIN_TOKENS && Array.isArray(registry.DEX_CHAIN_TOKENS.near))
      ? registry.DEX_CHAIN_TOKENS.near
      : [];
    const nearTokens = [
      ...curated.filter((item) => item && item.blockchain === 'near' && item.contractAddress),
      ...normalizedList.filter((item) => item && item.blockchain === 'near' && item.contractAddress)
    ];
    const promise = deps.fetchNearFtMetadataIcons(nearTokens, sanitize)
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

    let timer = null;
    const fast = await Promise.race([
      promise,
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), 500); })
    ]).finally(() => { if (timer) clearTimeout(timer); });
    return fast || emptyIcons();
  }

  async function fetchLiveTokenPrices(opts = {}) {
    const curFetch = fetchRef();
    if (opts && opts.useCache === true && isPriceCacheFresh(state.cache, { fetchRef: curFetch, now: now() })) {
      return state.cache.list;
    }
    if (state.inFlight && state.inFlight.fetchRef === curFetch) return state.inFlight.promise;
    const promise = runFetch(opts).catch(() => null).finally(() => {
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
    isSourceCooling: (name) => isAuxSourceCooling(state.cooldown, name, { fetchRef: fetchRef(), now: now() }),
    reset: () => {
      state.cache = { ts: 0, list: null, fetchRef: null };
      state.inFlight = null;
      state.cooldown = Object.create(null);
      state.arcKyberPriceCache = new Map();
      state.ftIconStarted = false;
      state.lastCatalog = [];
    }
  };
}
