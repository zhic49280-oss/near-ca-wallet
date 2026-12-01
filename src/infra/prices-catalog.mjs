// 基础设施层 · 价格来源解析（纯函数）：外部行情响应 → 目录索引 / 价格回退链 / 图标。
// 依赖规则：不得依赖 UI / Domain / Chains；不做国际化；不在本文件发起任何请求（由 prices.mjs 注入）。
// 红线：任何缺失/非正数的价格一律返回 null，绝不生成默认价格或 0 兜底。

/** 1Click 目录里可跨链直接命中的主流符号（用于按符号回退）。 */
export const CANONICAL_PRICE_SYMBOLS = new Set([
  'NEAR', 'WNEAR', 'ETH', 'WETH', 'BTC', 'WBTC', 'BTCB', 'CBBTC', 'CIRBTC',
  'SOL', 'WSOL', 'BNB', 'WBNB', 'USDC', 'USDT', 'USDBC', 'WUSDC', 'EURC',
  'DAI', 'USYC', 'PRL', 'HYPE', 'WHYPE', 'TRX', 'XRP', 'DOGE', 'SUI',
  'TON', 'APT', 'AVAX', 'POL', 'ARB', 'OP'
]);

/** KyberSwap chainId → 钱包内部链键（仅用于发现新代币，不参与价格计算）。 */
export const KYBER_CHAIN_MAP = { 5042: 'arc', 1: 'eth', 8453: 'base', 42161: 'arb', 56: 'bsc', 999: 'hype' };

/** 仅放行 http(s) 图片地址，拒绝 data:/javascript: 等可疑来源。 */
export function sanitizeHttpImageUrl(url) {
  const text = String(url === undefined || url === null ? '' : url).trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(text) ? text : '';
}

/** 丢弃下架/测试网/黑名单符号（1Click 目录与 Kyber 发现列表共用）。 */
export function shouldSkipCatalogItem(item, deadSymbolRegex) {
  if (!item || !item.assetId) return true;
  const rawSymbol = String(item.symbol || '').trim();
  if (/DEPRECATED|TESTNEBULA/i.test(`${rawSymbol} ${item.assetId || ''} ${item.name || ''}`)) return true;
  if (deadSymbolRegex && deadSymbolRegex.test(rawSymbol)) return true;
  return false;
}

function canonicalSymbolOf(token) {
  return String(token && token.symbol || '').trim().replace(/^\$/, '').toUpperCase();
}

function chainContractKey(token, sentinelLower) {
  const chain = String(token && token.blockchain || '').trim().toLowerCase();
  const contract = String(token && token.contractAddress || '').trim().toLowerCase();
  if (!chain || !contract || contract === sentinelLower) return '';
  return `${chain}:${contract}`;
}

/**
 * 把目录建立成三个查找表：assetId / 链:合约 / 主流符号。
 * 同一键只保留第一次出现（调用方传入顺序即优先级）。
 */
export function buildCatalogIndex(list, { canonicalSymbols = CANONICAL_PRICE_SYMBOLS, sentinelLower = '' } = {}) {
  const byAssetId = new Map();
  const byChainContract = new Map();
  const byCanonicalSymbol = new Map();
  for (const token of Array.isArray(list) ? list : []) {
    if (!token || !token.assetId) continue;
    byAssetId.set(String(token.assetId).toLowerCase(), token);
    const ccKey = chainContractKey(token, sentinelLower);
    if (ccKey && !byChainContract.has(ccKey)) byChainContract.set(ccKey, token);
    const symbol = canonicalSymbolOf(token);
    if (canonicalSymbols.has(symbol) && token.price !== null && token.price > 0 && !byCanonicalSymbol.has(symbol)) {
      byCanonicalSymbol.set(symbol, token);
    }
  }
  return { byAssetId, byChainContract, byCanonicalSymbol };
}

/** DexScreener pairs → 地址(小写) → 最高流动性交易对的价格。 */
export function pickBestPairPrices(pairs) {
  const priceByAddress = new Map();
  if (!Array.isArray(pairs)) return priceByAddress;
  const bestLiquidity = new Map();
  for (const pair of pairs) {
    const address = String(pair && pair.baseToken && pair.baseToken.address || '').trim().toLowerCase();
    const priceUsd = Number(pair && pair.priceUsd);
    const liquidityUsd = Number(pair && pair.liquidity && pair.liquidity.usd || 0);
    if (!address || !Number.isFinite(priceUsd) || priceUsd <= 0) continue;
    if (liquidityUsd >= (bestLiquidity.get(address) ?? -1)) {
      bestLiquidity.set(address, liquidityUsd);
      priceByAddress.set(address, priceUsd);
    }
  }
  return priceByAddress;
}

/** Prlscan 行情 → PRL 现价（缺失即 null）。 */
export function parsePrlscanPrice(data) {
  if (!data || data.price_usd === undefined) return null;
  const price = Number(data.price_usd);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** Hyperliquid allMids → HYPE 现价（缺失即 null）。 */
export function parseHyperliquidMidPrice(data, symbol = 'HYPE') {
  if (!data || data[symbol] === undefined) return null;
  const price = Number(data[symbol]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** Jupiter V2 xStock → mint/符号价格表与图标表。 */
export function parseXStockCatalog(list) {
  const byMint = Object.create(null);
  const bySymbol = Object.create(null);
  const icons = Object.create(null);
  if (!Array.isArray(list)) return { byMint, bySymbol, icons };
  for (const item of list) {
    if (!item || !item.id) continue;
    const mint = String(item.id).trim().toLowerCase();
    const symbol = String(item.symbol || '').trim().toUpperCase();
    const price = Number(item.usdPrice);
    if (Number.isFinite(price) && price > 0) {
      byMint[mint] = price;
      if (symbol) bySymbol[symbol] = price;
    }
    if (item.icon && symbol) icons[symbol] = String(item.icon).trim();
  }
  return { byMint, bySymbol, icons };
}

/** Ref Finance token 列表 → 合约/符号图标表（跳过其自有 CDN 的失效图）。 */
export function parseRefIconCatalog(data, sanitize = sanitizeHttpImageUrl) {
  const byContract = Object.create(null);
  const bySymbol = Object.create(null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { byContract, bySymbol };
  for (const [contractId, info] of Object.entries(data)) {
    if (!info || typeof info !== 'object') continue;
    const icon = sanitize(info.icon);
    if (!icon || /ref-new-1\.s3\.amazonaws\.com/i.test(icon)) continue;
    const id = String(contractId).trim().toLowerCase();
    if (id && !byContract[id]) byContract[id] = icon;
    const symbol = canonicalSymbolOf(info);
    if (symbol && !bySymbol[symbol]) bySymbol[symbol] = icon;
  }
  return { byContract, bySymbol };
}

/** Ref Finance list-token-price → 合约价格表。 */
export function parseRefPriceCatalog(data) {
  const byContract = Object.create(null);
  if (!data || typeof data !== 'object') return byContract;
  for (const [contractId, info] of Object.entries(data)) {
    const price = Number(info && info.price);
    if (contractId && Number.isFinite(price) && price > 0) {
      byContract[String(contractId).trim().toLowerCase()] = price;
    }
  }
  return byContract;
}

/** CoinGecko markets → 图标表与符号价格表（仅保留正数价格）。 */
export function parseCoinGeckoMarkets(list, sanitize = sanitizeHttpImageUrl) {
  const imageById = Object.create(null);
  const imageBySymbol = Object.create(null);
  const priceBySymbol = Object.create(null);
  if (!Array.isArray(list)) return { imageById, imageBySymbol, priceBySymbol };
  for (const coin of list) {
    if (!coin || typeof coin !== 'object') continue;
    const symbol = canonicalSymbolOf(coin);
    const price = Number(coin.current_price);
    if (symbol && Number.isFinite(price) && price > 0 && !priceBySymbol[symbol]) priceBySymbol[symbol] = price;
    const image = sanitize(coin.image);
    if (!image) continue;
    const coinId = String(coin.id || '').trim().toLowerCase();
    if (coinId && !imageById[coinId]) imageById[coinId] = image;
    if (symbol && !imageBySymbol[symbol]) imageBySymbol[symbol] = image;
  }
  return { imageById, imageBySymbol, priceBySymbol };
}

/**
 * KyberSwap 代币列表 → 图标表 + Arc 图标表 + 发现代币（仅元数据，价格留空由回退链补）。
 * 只做整形，不臆造价格：`price` 一律 null，由 hydrate 阶段用真实行情填充。
 */
export function parseKyberCatalog(rawTokens, {
  chainMap = KYBER_CHAIN_MAP,
  sanitize = sanitizeHttpImageUrl,
  sentinelLower = '',
  deadSymbolRegex = null,
  networkLabels = {},
  resolveLocalLogo = null,
  registry = null
} = {}) {
  const iconBySymbol = Object.create(null);
  const iconByContract = Object.create(null);
  const arcLogoByContract = Object.create(null);
  const discoveryTokens = [];
  if (!Array.isArray(rawTokens)) return { iconBySymbol, iconByContract, arcLogoByContract, discoveryTokens };
  for (const raw of rawTokens) {
    if (!raw || !raw.address || !raw.symbol) continue;
    const chain = chainMap[Number(raw.chainId)];
    if (!chain) continue;
    const symbol = String(raw.symbol).trim();
    if (!symbol || (chain === 'arc' && /^ARC$/i.test(symbol))) continue;
    if (/DEPRECATED|TESTNEBULA/i.test(`${symbol} ${raw.name || ''}`)) continue;
    if (deadSymbolRegex && deadSymbolRegex.test(symbol)) continue;
    const addressLower = String(raw.address).trim().toLowerCase();
    const symbolUpper = symbol.replace(/^\$/, '').toUpperCase();
    const logo = sanitize(raw.logoURI);
    if (logo) {
      if (!iconByContract[addressLower] && addressLower !== sentinelLower) iconByContract[addressLower] = logo;
      if (symbolUpper && !iconBySymbol[symbolUpper]) iconBySymbol[symbolUpper] = logo;
      if (chain === 'arc' && !arcLogoByContract[addressLower]) arcLogoByContract[addressLower] = logo;
    }
    discoveryTokens.push({
      symbol,
      name: String(raw.name || symbol).trim(),
      blockchain: chain,
      assetId: `${chain}:${addressLower}`,
      decimals: typeof raw.decimals === 'number' ? raw.decimals : 18,
      contractAddress: String(raw.address).trim(),
      coingeckoId: null,
      price: null,
      priceUpdatedAt: null,
      networkName: chain === 'arc' ? 'Arc Network' : (networkLabels[chain] || chain.toUpperCase()),
      logoURI: (resolveLocalLogo ? resolveLocalLogo({ symbol }, registry) : '') || logo || ''
    });
  }
  return { iconBySymbol, iconByContract, arcLogoByContract, discoveryTokens };
}

/** Li.Fi Arc 代币列表 → 合约价格表 / 图标表 / 发现代币。 */
export function parseLifiArcCatalog(list, {
  sanitize = sanitizeHttpImageUrl,
  sentinelLower = '',
  resolveLocalLogo = null,
  registry = null
} = {}) {
  const priceByContract = Object.create(null);
  const logoByContract = Object.create(null);
  const discoveryTokens = [];
  if (!Array.isArray(list)) return { priceByContract, logoByContract, discoveryTokens };
  for (const raw of list) {
    if (!raw || !raw.address || !raw.symbol) continue;
    const address = String(raw.address).trim();
    const addressLower = address.toLowerCase();
    const symbol = String(raw.symbol).trim();
    const name = String(raw.name || symbol).trim();
    if (/^ARC$/i.test(symbol) || addressLower === sentinelLower) continue;
    const priceUsd = Number(raw.priceUSD);
    const hasPrice = Number.isFinite(priceUsd) && priceUsd > 0;
    if (hasPrice) priceByContract[addressLower] = priceUsd;
    const logo = sanitize(raw.logoURI);
    if (logo && !logoByContract[addressLower]) logoByContract[addressLower] = logo;
    const decimals = Number(raw.decimals);
    discoveryTokens.push({
      symbol,
      name,
      blockchain: 'arc',
      assetId: `arc:${addressLower}`,
      decimals: Number.isFinite(decimals) && decimals >= 0 ? decimals : 18,
      contractAddress: address,
      coingeckoId: null,
      price: hasPrice ? priceUsd : null,
      priceUpdatedAt: null,
      networkName: 'Arc Network',
      logoURI: (resolveLocalLogo ? resolveLocalLogo({ symbol }, registry) : '') || logo || ''
    });
  }
  return { priceByContract, logoByContract, discoveryTokens };
}

/** Arc 主网 DexScreener 交易对 → 合约价格表（按流动性最高者覆盖）。 */
export function mergeArcDexPrices(priceByContract, pairs) {
  if (!Array.isArray(pairs)) return priceByContract;
  const bestLiquidity = Object.create(null);
  for (const pair of pairs) {
    const address = String(pair && pair.baseToken && pair.baseToken.address || '').trim().toLowerCase();
    const priceUsd = Number(pair && pair.priceUsd);
    const liquidityUsd = Number(pair && pair.liquidity && pair.liquidity.usd || 0);
    if (!address || !Number.isFinite(priceUsd) || priceUsd <= 0) continue;
    if (liquidityUsd >= (bestLiquidity[address] ?? -1)) {
      bestLiquidity[address] = liquidityUsd;
      priceByContract[address] = priceUsd;
    }
  }
  return priceByContract;
}

/** 本地打包图标（优先级：符号精确内联图 → 前缀:符号 → 基符号 → 基符号X）。 */
export function resolveLocalBundledLogo(token, registry) {
  const localMap = registry && registry.LOCAL_TOKEN_ICON_MAP;
  if (!token || !localMap) return '';
  const rawTrim = String(token.symbol || '').trim().replace(/^\$/, '');
  const symbolUpper = rawTrim.toUpperCase();
  if (!symbolUpper) return '';
  const colonIndex = rawTrim.indexOf(':');
  const dexPrefix = colonIndex > 0 ? rawTrim.slice(0, colonIndex).toUpperCase() : '';
  let base = colonIndex >= 0 ? rawTrim.slice(colonIndex + 1).toUpperCase() : symbolUpper;
  base = base.replace(/-(USDC|PERP|USD)$/, '');
  if (base === 'PEARL') base = 'PRL';
  else if (/^1000000[A-Z0-9]{2,}$/.test(base)) base = base.slice(7);
  else if (/^1000[A-Z0-9]{2,}$/.test(base)) base = base.slice(4);
  else if (/^K[A-Z0-9]{3,}$/.test(base)) base = base.slice(1);
  const exactMap = registry.TOKEN_ICON_MAP && registry.TOKEN_ICON_MAP[symbolUpper];
  if (Boolean(typeof exactMap === 'string' && exactMap.startsWith('data:image/'))) return exactMap;
  const dexKey = dexPrefix && base ? `${dexPrefix}:${base}` : '';
  return (
    localMap[symbolUpper]
    || (dexKey ? localMap[dexKey] : '')
    || (base ? (localMap[base] || localMap[`${base}X`]) : '')
    || localMap[`${symbolUpper}X`]
    || ''
  );
}

/** 代币图标回退链：内置图 → 本地打包图 → 目录自带图 → NEAR FT 元数据 → Ref → CoinGecko。 */
export function resolveTokenLogo(token, {
  registry = null,
  nearFtIcons = { byContract: {}, bySymbol: {} },
  refIcons = { byContract: {}, bySymbol: {} },
  cgImages = { imageById: {}, imageBySymbol: {} },
  sanitize = sanitizeHttpImageUrl
} = {}) {
  if (!token) return '';
  const symbolRaw = String(token.symbol || '').trim().toUpperCase();
  const symbol = symbolRaw.replace(/^\$/, '');
  const iconMapUrl = registry && registry.TOKEN_ICON_MAP
    ? sanitize(registry.TOKEN_ICON_MAP[symbol] || registry.TOKEN_ICON_MAP[symbolRaw])
    : '';
  if (iconMapUrl && iconMapUrl.startsWith('data:image/')) return iconMapUrl;
  const localBundled = resolveLocalBundledLogo(token, registry);
  if (localBundled) return localBundled;
  const existing = sanitize(token.logoURI);
  if (existing) return existing;
  const contractLower = String(token.contractAddress || '').trim().toLowerCase();
  const coingeckoId = String(token.coingeckoId || '').trim().toLowerCase();
  return (
    iconMapUrl
    || (contractLower ? nearFtIcons.byContract[contractLower] : '')
    || nearFtIcons.bySymbol[symbol]
    || (contractLower ? refIcons.byContract[contractLower] : '')
    || refIcons.bySymbol[symbol]
    || (coingeckoId ? cgImages.imageById[coingeckoId] : '')
    || cgImages.imageBySymbol[symbol]
    || ''
  );
}

/** Arc 原生币/包装币的别名符号（价格按基础资产比较）。 */
export function priceLookupSymbol(token) {
  const chain = String(token && token.blockchain || '').trim().toLowerCase();
  const symbol = canonicalSymbolOf(token);
  if (chain === 'arc' && symbol === 'WUSDC') return 'USDC';
  if (chain === 'arc' && symbol === 'CIRBTC') return 'BTC';
  if (symbol === 'WBNB') return 'BNB';
  if (symbol === 'BTCB' || symbol === 'CBBTC' || symbol === 'CIRBTC') return 'BTC';
  if (symbol === 'USDBC' || symbol === 'WUSDC') return 'USDC';
  if (symbol === 'WETH') return 'ETH';
  return symbol;
}

/**
 * 把真实行情填进注册表代币（回退链顺序固定，缺失保持 null）：
 * 1Click(assetId→链合约→主流符号) → NEAR Ref 合约价 → Solana DexScreener → Jupiter xStock
 * → Prlscan(PRL) → Hyperliquid(HYPE) → 1Click 别名/CoinGecko → Arc Li.Fi/DexScreener/Kyber。
 */
export function hydrateRegistryPrices(tokens, { indexes, aux, sentinelLower = '', canonicalSymbols = CANONICAL_PRICE_SYMBOLS, resolveLogo = null } = {}) {
  const updated = new Set();
  const auxSafe = aux || {};
  for (const token of Array.isArray(tokens) ? tokens : []) {
    if (!token || !token.assetId) continue;
    const assetLower = String(token.assetId).toLowerCase();
    const chain = String(token.blockchain || '').trim().toLowerCase();
    const contractLower = String(token.contractAddress || '').trim().toLowerCase();
    const ccKey = chain && contractLower && contractLower !== sentinelLower ? `${chain}:${contractLower}` : '';
    const symbolUpper = String(token.symbol || '').trim().replace(/^\$/, '').toUpperCase();
    const lookupSymbol = priceLookupSymbol(token);

    let live = indexes.byAssetId.get(assetLower)
      || (ccKey ? indexes.byChainContract.get(ccKey) : null)
      || (canonicalSymbols.has(lookupSymbol) ? indexes.byCanonicalSymbol.get(lookupSymbol) : null)
      || null;
    if (live && (live.price === null || !(live.price > 0)) && canonicalSymbols.has(lookupSymbol)) {
      const symbolFallback = indexes.byCanonicalSymbol.get(lookupSymbol);
      if (symbolFallback && symbolFallback.price > 0) live = symbolFallback;
    }

    if (live) {
      if (live.price !== null && live.price > 0) {
        token.price = live.price;
        token.priceUpdatedAt = live.priceUpdatedAt || null;
        updated.add(token);
      }
      if (live.contractAddress && !token.contractAddress) token.contractAddress = live.contractAddress;
      if (live.coingeckoId && !token.coingeckoId) token.coingeckoId = live.coingeckoId;
      if (typeof live.decimals === 'number' && typeof token.decimals !== 'number') token.decimals = live.decimals;
      if (live.logoURI && !token.logoURI) token.logoURI = live.logoURI;
    }

    const refPriceByContract = (auxSafe.refPriceByContract || {});
    if (chain === 'near' && !updated.has(token) && contractLower && refPriceByContract[contractLower] > 0) {
      token.price = refPriceByContract[contractLower];
      updated.add(token);
    }

    if (resolveLogo) {
      const logo = resolveLogo(token);
      if (logo) token.logoURI = logo;
    }

    const dexPriceByMint = auxSafe.dexPriceByMint;
    if (chain === 'sol' && dexPriceByMint) {
      const dsPrice = dexPriceByMint.get(contractLower) || dexPriceByMint.get(assetLower);
      if (dsPrice > 0 && !updated.has(token)) {
        token.price = dsPrice;
        updated.add(token);
      }
    }

    const jup = auxSafe.jup || { byMint: {}, bySymbol: {}, icons: {} };
    if (chain === 'sol') {
      const xStockPrice = jup.byMint[contractLower] || jup.byMint[assetLower] || jup.bySymbol[symbolUpper];
      if (xStockPrice > 0 && !updated.has(token)) {
        token.price = xStockPrice;
        updated.add(token);
      }
    }
    if (!token.logoURI && jup.icons[symbolUpper]) token.logoURI = sanitizeHttpImageUrl(jup.icons[symbolUpper]);

    if (symbolUpper === 'PRL' && auxSafe.prlPrice > 0 && !updated.has(token)) {
      token.price = auxSafe.prlPrice;
      updated.add(token);
    }
    if ((symbolUpper === 'HYPE' || symbolUpper === 'WHYPE') && auxSafe.hypePrice > 0 && !updated.has(token)) {
      token.price = auxSafe.hypePrice;
      updated.add(token);
    }

    if (!updated.has(token) && canonicalSymbols.has(lookupSymbol)) {
      const aliasLive = indexes.byCanonicalSymbol.get(lookupSymbol);
      const cgHit = (auxSafe.cg && (auxSafe.cg.priceBySymbol[symbolUpper] || auxSafe.cg.priceBySymbol[lookupSymbol])) || null;
      if (aliasLive && aliasLive.price > 0) {
        token.price = aliasLive.price;
        updated.add(token);
      } else if (cgHit > 0) {
        token.price = cgHit;
        updated.add(token);
      }
    }

    if (chain === 'arc') {
      const arcPrice = (auxSafe.arcPrices || {})[contractLower];
      if (arcPrice > 0 && !updated.has(token)) {
        token.price = arcPrice;
        updated.add(token);
      }
      if (!token.logoURI && (auxSafe.arcLogos || {})[contractLower]) token.logoURI = auxSafe.arcLogos[contractLower];
    }

    // 缺失就是 null：绝不写 0 或任何默认价。
    if (token.price === undefined) token.price = null;
  }
  return { updated };
}
