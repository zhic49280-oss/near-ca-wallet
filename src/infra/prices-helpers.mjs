// 基础设施层 · 实时价格服务：纯辅助函数与多行情源组装/解析。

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
} from './prices-catalog.mjs';
import { ARC_KYBER_PRICE_TTL_MS } from './prices-arc.mjs';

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

export function emptyIcons() {
  return { byContract: Object.create(null), bySymbol: Object.create(null) };
}

export function tokenCcKey(token, sentinel) {
  const chain = String(token && token.blockchain || '').trim().toLowerCase();
  const contract = String(token && token.contractAddress || '').trim().toLowerCase();
  if (!chain || !contract || contract === sentinel) return '';
  return `${chain}:${contract}`;
}

export function okPayload(res) {
  return res && res.status === 'fulfilled' && res.value && res.value.ok ? res.value.data : null;
}

export function buildAuxFactories({
  arcAddrsForDex,
  constants,
  cooldown,
  requestJson,
  fetchRef,
  now
}) {
  const ref = fetchRef();
  const cool = (name) => isAuxSourceCooling(cooldown, name, { fetchRef: ref, now: now() });
  const auxFetcher = (name, url, reqOpts, sig, timeoutMs, coolFailMs, coolErrMs) => {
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

export function parseAuxResults(auxResults, {
  sanitize = sanitizeHttpImageUrl,
  registry = null,
  sentinelLower = '',
  deadSymbolRegex = null,
  networkLabels = {}
} = {}) {
  const [dexRes, prlRes, hlRes, refListRes, cgRes, xStockRes, kyberTokRes, arcscanTokRes, refPriceRes, arcDexRes] = auxResults || [];
  const dexPriceByMint = pickBestPairPrices(okPayload(dexRes) && okPayload(dexRes).pairs);
  const prlPrice = parsePrlscanPrice(okPayload(prlRes));
  const hypePrice = parseHyperliquidMidPrice(okPayload(hlRes));
  const refIcons = parseRefIconCatalog(okPayload(refListRes), sanitize);
  const cg = parseCoinGeckoMarkets(okPayload(cgRes), sanitize);
  const jup = parseXStockCatalog(okPayload(xStockRes));
  const refPriceByContract = parseRefPriceCatalog(okPayload(refPriceRes));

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
  const lifiData = okPayload(arcscanTokRes);
  const lifiRaw = lifiData && lifiData.tokens ? lifiData.tokens['5042'] : null;
  const lifi = parseLifiArcCatalog(lifiRaw, { sanitize, sentinelLower, resolveLocalLogo: resolveLocalBundledLogo, registry });
  const arcPrices = lifi.priceByContract;
  const arcDexData = okPayload(arcDexRes);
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
