// Infra · 行情 / 质押指标 / 闪兑偏好缓存载荷（在途订单见 swap-orders.mjs）。
// 只做“TTL 过期、形状校验、去重排序、字段裁剪、旧键迁移”，不含任何 DOM / i18n / 网络动作；
// 所有状态赋值与主题广播仍由旧分片完成，保证行为与渲染时序不变。

import { STORAGE_KEYS } from './keys.mjs';
import { toStore, readJson, writeJson, isPlainObject } from './local-store.mjs';

/** 缓存 TTL（旧实现内联的 24h，逐字保留）。 */
export const LIVE_TOKENS_TTL_MS = 24 * 3600_000;
export const STAKING_METRICS_TTL_MS = 24 * 3600_000;

/** live tokens 落盘上限（条数 / logo 长度），旧实现内联值。 */
export const LIVE_TOKENS_MAX_TOKENS = 500;
export const LIVE_TOKENS_LOGO_MAX_CHARS = 2048;

/** 已知的过期本地 SVG logo 标记（旧构建把占位图写进了 logoURI）。 */
export const STALE_LOGO_MARKERS = Object.freeze(['dmlld0JveD0iMCAwIDMyIDMyIg', 'viewBox="0 0 32 32"']);

function normalizeKeyPart(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase().replace(/^\$/, '');
}

/** 静态目录里的全部代币（UNIFIED_CORE_TOKENS + DEX_CHAIN_TOKENS）。 */
export function collectCatalogTokens(registry) {
  const out = [];
  if (!registry) return out;
  if (Array.isArray(registry.UNIFIED_CORE_TOKENS)) out.push(...registry.UNIFIED_CORE_TOKENS);
  if (registry.DEX_CHAIN_TOKENS && typeof registry.DEX_CHAIN_TOKENS === 'object') {
    for (const list of Object.values(registry.DEX_CHAIN_TOKENS)) {
      if (Array.isArray(list)) out.push(...list);
    }
  }
  return out;
}

/** 是否是被新构建淘汰的本地 SVG 占位 logo（有远端图标的符号直接判定过期）。 */
export function isStaleLocalSvgLogo(token, iconMap = null) {
  if (!token || typeof token.logoURI !== 'string' || !token.logoURI.startsWith('data:image/svg+xml')) return false;
  const symbol = normalizeSymbol(token.symbol);
  const mapped = iconMap && (iconMap[symbol] || '');
  if (mapped && /^https?:\/\//i.test(mapped)) return true;
  return STALE_LOGO_MARKERS.some((marker) => token.logoURI.includes(marker));
}

/**
 * 把缓存里的 DEX 价格回填到静态目录代币上（原地修改，旧实现同样直接写 tok.price）。
 * 只回填“还没有有效价格”的代币；优先 contractAddress，再 assetId，最后按符号兜底。
 */
export function applyCatalogPrices(tokens, cache) {
  const list = Array.isArray(tokens) ? tokens : [];
  const dexPrices = cache && isPlainObject(cache.dexPrices) ? cache.dexPrices : null;
  const dexSymPrices = cache && isPlainObject(cache.dexSymPrices) ? cache.dexSymPrices : null;
  if (!dexPrices && !dexSymPrices) return list;
  for (const token of list) {
    if (!token) continue;
    if (typeof token.price === 'number' && Number.isFinite(token.price) && token.price > 0) continue;
    const chain = normalizeKeyPart(token.blockchain);
    const contract = normalizeKeyPart(token.contractAddress);
    const assetId = normalizeKeyPart(token.assetId);
    const symbol = normalizeSymbol(token.symbol);
    const price = (dexPrices && contract && dexPrices[`${chain}|${contract}`])
      || (dexPrices && assetId && dexPrices[`${chain}|${assetId}`])
      || (dexSymPrices && symbol && dexSymPrices[symbol])
      || 0;
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) token.price = price;
  }
  return list;
}

/**
 * 读取 live tokens 缓存。返回 null 表示“没有可用缓存”；
 * 返回 list=null 表示“缓存块存在且未过期，但没有可展示的代币”（调用方仍需回填目录价格）。
 */
export function readLiveTokensCache(store, now = Date.now()) {
  const parsed = readJson(toStore(store), STORAGE_KEYS.liveTokens, null);
  if (!parsed) return null;
  const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
  if (updatedAt && now - updatedAt > LIVE_TOKENS_TTL_MS) return null;
  const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.tokens) ? parsed.tokens : null);
  return {
    list: Array.isArray(rawList) && rawList.length > 0 ? rawList : null,
    updatedAt,
    dexPrices: isPlainObject(parsed.dexPrices) ? parsed.dexPrices : null,
    dexSymPrices: isPlainObject(parsed.dexSymPrices) ? parsed.dexSymPrices : null
  };
}

/**
 * 组装 live tokens 落盘载荷：按 assetId 去重、有价格的排前面、上限 500 条、
 * 过期 logo 与超长 data URI 置空，并顺带记录 DEX 价格索引供冷启动回填。
 */
export function buildLiveTokensPayload(tokensList, { catalogTokens = [], iconMap = null, now = Date.now() } = {}) {
  if (!Array.isArray(tokensList) || tokensList.length === 0) return null;
  const dexPrices = {};
  const dexSymPrices = {};
  const recordDexPrice = (token) => {
    if (!token || typeof token.price !== 'number' || !Number.isFinite(token.price) || token.price <= 0) return;
    const chain = normalizeKeyPart(token.blockchain);
    const contract = normalizeKeyPart(token.contractAddress);
    const assetId = normalizeKeyPart(token.assetId);
    const symbol = normalizeSymbol(token.symbol);
    if (chain && contract) dexPrices[`${chain}|${contract}`] = token.price;
    if (chain && assetId) dexPrices[`${chain}|${assetId}`] = token.price;
    if (symbol && !dexSymPrices[symbol]) dexSymPrices[symbol] = token.price;
  };
  for (const token of Array.isArray(catalogTokens) ? catalogTokens : []) recordDexPrice(token);

  const deduped = [];
  const seen = new Set();
  for (const item of tokensList) {
    if (!item || !item.assetId) continue;
    recordDexPrice(item);
    const dedupeKey = String(item.assetId).toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    deduped.push(item);
  }
  deduped.sort((a, b) => {
    const aPriced = typeof a.price === 'number' && Number.isFinite(a.price) && a.price > 0 ? 1 : 0;
    const bPriced = typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0 ? 1 : 0;
    return bPriced - aPriced;
  });
  const tokens = deduped.slice(0, LIVE_TOKENS_MAX_TOKENS).map((token) => {
    const logo = String(token.logoURI || '');
    return {
      assetId: token.assetId,
      symbol: token.symbol,
      name: token.name,
      blockchain: token.blockchain,
      contractAddress: token.contractAddress || null,
      decimals: token.decimals,
      networkName: token.networkName || undefined,
      category: token.category || undefined,
      coingeckoId: token.coingeckoId || undefined,
      price: typeof token.price === 'number' ? token.price : null,
      priceUpdatedAt: token.priceUpdatedAt || null,
      logoURI: isStaleLocalSvgLogo(token, iconMap) ? '' : (logo.length <= LIVE_TOKENS_LOGO_MAX_CHARS ? logo : '')
    };
  });
  return { updatedAt: now, tokens, dexPrices, dexSymPrices };
}

export function writeLiveTokensCache(store, payload) {
  if (!isPlainObject(payload)) return false;
  return writeJson(toStore(store), STORAGE_KEYS.liveTokens, payload);
}

/** 质押指标缓存：{ updatedAt, pools: { [poolId]: metrics } }，24h 过期或形状不对即视为无缓存。 */
export function readStakingMetricsCache(store, now = Date.now()) {
  const parsed = readJson(toStore(store), STORAGE_KEYS.stakingMetrics, null);
  if (!parsed) return null;
  const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
  if (updatedAt && now - updatedAt > STAKING_METRICS_TTL_MS) return null;
  const byId = parsed.pools && isPlainObject(parsed.pools) ? parsed.pools : null;
  if (!byId) return null;
  return { byId, updatedAt };
}

/**
 * 把缓存指标回填到静态质押池（保持旧实现的字段级判定：只填“当前为空”的字段）。
 * 原地修改入参数组。
 */
export function applyStakingMetricsToPools(pools, byId) {
  const list = Array.isArray(pools) ? pools : [];
  const source = isPlainObject(byId) ? byId : null;
  if (!source) return list;
  for (const pool of list) {
    const cached = pool && source[pool.id];
    if (!cached || typeof cached !== 'object') continue;
    if (pool.apy === null && typeof cached.apy === 'number' && Number.isFinite(cached.apy)) pool.apy = cached.apy;
    if (pool.rate === null && typeof cached.rate === 'number' && Number.isFinite(cached.rate)) pool.rate = cached.rate;
    if (!pool.tvlText && typeof cached.tvlText === 'string' && cached.tvlText) pool.tvlText = cached.tvlText;
    if ((pool.tvlTokenAmount === undefined || pool.tvlTokenAmount === null) && typeof cached.tvlTokenAmount === 'number' && Number.isFinite(cached.tvlTokenAmount)) pool.tvlTokenAmount = cached.tvlTokenAmount;
    if ((pool.tvlUsd === undefined || pool.tvlUsd === null) && typeof cached.tvlUsd === 'number' && Number.isFinite(cached.tvlUsd)) pool.tvlUsd = cached.tvlUsd;
    if (pool.stakersCount === null && typeof cached.stakersCount === 'number' && Number.isFinite(cached.stakersCount)) pool.stakersCount = cached.stakersCount;
    if (!pool.lockTiers && Array.isArray(cached.lockTiers)) pool.lockTiers = cached.lockTiers;
    if (!pool.rateRangeText && typeof cached.rateRangeText === 'string') pool.rateRangeText = cached.rateRangeText;
  }
  return list;
}

/** 质押指标落盘载荷；空数组 / 非数组返回 null（绝不写空表覆盖已有缓存）。 */
export function buildStakingMetricsPayload(pools, now = Date.now()) {
  if (!Array.isArray(pools) || pools.length === 0) return null;
  const map = {};
  for (const pool of pools) {
    if (!pool || !pool.id) continue;
    map[pool.id] = {
      apy: typeof pool.apy === 'number' && Number.isFinite(pool.apy) ? pool.apy : null,
      rate: typeof pool.rate === 'number' && Number.isFinite(pool.rate) ? pool.rate : null,
      tvlText: pool.tvlText || null,
      tvlTokenAmount: typeof pool.tvlTokenAmount === 'number' && Number.isFinite(pool.tvlTokenAmount) ? pool.tvlTokenAmount : null,
      tvlUsd: typeof pool.tvlUsd === 'number' && Number.isFinite(pool.tvlUsd) ? pool.tvlUsd : null,
      stakersCount: typeof pool.stakersCount === 'number' && Number.isFinite(pool.stakersCount) ? pool.stakersCount : null,
      lockTiers: Array.isArray(pool.lockTiers) ? pool.lockTiers : null,
      rateRangeText: pool.rateRangeText || null
    };
  }
  return { updatedAt: now, pools: map };
}

export function writeStakingMetricsCache(store, payload) {
  if (!isPlainObject(payload)) return false;
  return writeJson(toStore(store), STORAGE_KEYS.stakingMetrics, payload);
}

/** 闪兑币对偏好（只持久化币对，不持久化金额）。 */
export function readSwapPair(store) {
  const parsed = readJson(toStore(store), STORAGE_KEYS.swapPair, null);
  if (!isPlainObject(parsed)) return null;
  return {
    fromAssetId: parsed.fromAssetId ? String(parsed.fromAssetId) : '',
    toAssetId: parsed.toAssetId ? String(parsed.toAssetId) : ''
  };
}

export function buildSwapPairPayload(swap) {
  return {
    fromAssetId: (swap && swap.fromAssetId) || '',
    toAssetId: (swap && swap.toAssetId) || ''
  };
}

export function writeSwapPair(store, swap) {
  return writeJson(toStore(store), STORAGE_KEYS.swapPair, buildSwapPairPayload(swap));
}
