// 价格分片（薄 delegate）：获取/缓存/TTL/来源冷却/回退链全部在 src/infra/prices*.mjs。
  // 依赖方向：旧分片 → Infra。缺 Infra 时显式告警并返回 null（UI 显示 `--`），绝不返回假价格。

  let _priceServiceCache = null;
  let _priceInfraWarned = false;

  function warnPriceInfraFallback() {
    if (_priceInfraWarned) return;
    _priceInfraWarned = true;
    console.warn('[prices] Infra price service unavailable; returning no prices (UI shows --)');
  }

  function getPriceService() {
    if (_priceServiceCache) return _priceServiceCache;
    const infra = getInfra();
    if (!infra || typeof infra.createPriceService !== 'function') return null;
    _priceServiceCache = infra.createPriceService({
      requestJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options, timeoutMs),
      getRegistry: () => getTokenRegistry(),
      normalizeDefuseToken: (item) => normalizeDefuseToken(item),
      fetchNearFtMetadataIcons: (tokens, sanitize) => fetchNearFtMetadataIcons(tokens, sanitize),
      fromBaseUnits: (raw, decimals) => fromBaseUnits(raw, decimals),
      constants: {
        oneClickApiUrl: ONECLICK_API_URL,
        jupiterBaseUrl: JUPITER_BASE_URL,
        solDexscreenMints: SOL_DEXSCREENER_MINTS,
        arcUsdcContract: ARC_USDC_CONTRACT,
        evmNativeSentinelLower: EVM_NATIVE_SENTINEL_LOWER,
        deadSymbolRegex: DEAD_ONECLICK_SYMBOL_REGEX,
        networkLabels: NETWORK_LABELS
      },
      storage: typeof localStorage !== 'undefined' ? localStorage : null,
      fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
      now: () => Date.now()
    });
    return _priceServiceCache;
  }

  function seedLivePricesCache(cachedData, maybeTs = null) {
    const service = getPriceService();
    if (!service) {
      warnPriceInfraFallback();
      return;
    }
    service.seedCache(cachedData, maybeTs);
    const catalog = service.getCatalog();
    if (Array.isArray(catalog)) _cachedDefuseTokens = catalog;
  }

  /**
   * 拉取 1Click 目录 + 各辅助行情源的实时价格。
   * 返回 token 列表（价格缺失为 null）；所有来源失败且无历史目录时返回 null。
   */
  async function fetchLiveDefuseTokenPrices(opts = {}) {
    const service = getPriceService();
    if (!service) {
      warnPriceInfraFallback();
      return null;
    }
    const list = await service.fetchLiveTokenPrices(opts);
    if (Array.isArray(list) && list.length > 0) _cachedDefuseTokens = list;
    return list;
  }
