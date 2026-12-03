/** Contacts, favorites, live tokens/staking caches, and swap order persistence handlers for state-publish. */
export function createCachePublishHandlers({
  state,
  keys,
  storage,
  localStore,
  persistJsonKey,
  emitStateTopic,
  t,
  tokenRegistry,
  getContracts,
  getIntents
}) {
  function loadContacts() {
    const snap = storage('readContactsSnapshot', localStore()) || { raw: null, migrated: false };
    try {
      const parsed = storage('parseJson', snap.raw, []);
      state.contacts = Array.isArray(parsed)
        ? parsed.filter((c) => c && typeof c.address === 'string' && c.address.trim()).map((c) => ({
            id: String(c.id || `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
            name: String(c.name || '').trim() || t('联系人', 'Contact'),
            address: String(c.address).trim(),
            network: String(c.network || '').toLowerCase() || null,
            createdAt: c.createdAt || new Date().toISOString()
          }))
        : [];
      if (snap.migrated && state.contacts.length > 0 && saveContacts()) storage('pruneLegacyContactsBlob', localStore());
    } catch (_) {
      state.contacts = [];
    }
    return state.contacts;
  }

  function saveContacts() {
    return storage('writeContactsPayload', localStore(), state.contacts) ?? persistJsonKey(keys.CONTACTS_STORAGE_KEY, state.contacts || []);
  }

  function loadFavoriteTokens() {
    state.favoriteTokenIds = storage('readFavoriteTokenIds', localStore(), keys.DEFAULT_FAVORITE_TOKEN_IDS) || [...(keys.DEFAULT_FAVORITE_TOKEN_IDS || [])];
    return state.favoriteTokenIds;
  }

  function saveFavoriteTokens() {
    storage('writeFavoriteTokenIds', localStore(), state.favoriteTokenIds) ?? persistJsonKey(keys.FAV_TOKENS_STORAGE_KEY, state.favoriteTokenIds || []);
  }

  function loadCachedLiveTokens() {
    const cache = storage('readLiveTokensCache', localStore());
    if (!cache) return null;
    const reg = tokenRegistry();
    storage('applyCatalogPrices', storage('collectCatalogTokens', reg), cache);
    const list = cache.list;
    if (!Array.isArray(list) || list.length === 0) return null;
    const iconMap = (reg && reg.TOKEN_ICON_MAP) || null;
    for (const item of list) {
      if (storage('isStaleLocalSvgLogo', item, iconMap)) item.logoURI = '';
    }
    if (!Array.isArray(state.liveTokens) || state.liveTokens.length === 0) state.liveTokens = list;
    if (cache.updatedAt && !state.pricesUpdatedAt) state.pricesUpdatedAt = cache.updatedAt;
    if (reg && typeof reg.setLiveDefuseTokens === 'function') reg.setLiveDefuseTokens(list);
    const intents = getIntents();
    if (intents && typeof intents.seedLivePricesCache === 'function') intents.seedLivePricesCache(list, cache.updatedAt || Date.now());
    return list;
  }

  function saveCachedLiveTokens(tokensList) {
    try {
      const reg = tokenRegistry();
      const payload = storage('buildLiveTokensPayload', tokensList, {
        catalogTokens: storage('collectCatalogTokens', reg),
        iconMap: (reg && reg.TOKEN_ICON_MAP) || null
      });
      if (payload) storage('writeLiveTokensCache', localStore(), payload);
    } catch (_) {}
  }

  function loadCachedStakingMetrics() {
    const cache = storage('readStakingMetricsCache', localStore());
    if (!cache) return null;
    try {
      const contracts = getContracts();
      const pools = (contracts && Array.isArray(contracts.STAKING_POOLS) && contracts.STAKING_POOLS.length > 0)
        ? contracts.STAKING_POOLS
        : null;
      if (pools) {
        storage('applyStakingMetricsToPools', pools, cache.byId);
        if (!Array.isArray(state.staking.pools) || state.staking.pools.length === 0) state.staking.pools = pools;
      }
      if (cache.updatedAt && !state.staking.updatedAt) state.staking.updatedAt = cache.updatedAt;
      return cache.byId;
    } catch (_) {}
    return null;
  }

  function saveCachedStakingMetrics(pools) {
    try {
      const payload = storage('buildStakingMetricsPayload', pools);
      if (!payload) return;
      state.staking.updatedAt = payload.updatedAt;
      storage('writeStakingMetricsCache', localStore(), payload);
    } catch (_) {}
  }

  function toggleFavoriteTokenId(assetId) {
    const id = String(assetId || '').trim();
    if (!id) return false;
    const list = Array.isArray(state.favoriteTokenIds) ? [...state.favoriteTokenIds] : [];
    const lower = id.toLowerCase();
    const idx = list.findIndex((x) => String(x || '').toLowerCase() === lower);
    let nowFav = false;
    if (idx >= 0) { list.splice(idx, 1); nowFav = false; }
    else { list.unshift(id); nowFav = true; }
    state.favoriteTokenIds = list.slice(0, 32);
    saveFavoriteTokens();
    return nowFav;
  }

  function saveSwapPair() {
    storage('writeSwapPair', localStore(), state.swap) ?? persistJsonKey(keys.SWAP_PAIR_STORAGE_KEY, {
      fromAssetId: (state.swap && state.swap.fromAssetId) || '',
      toAssetId: (state.swap && state.swap.toAssetId) || ''
    });
  }

  function loadSwapPair() {
    const pair = storage('readSwapPair', localStore());
    if (!pair) return;
    if (pair.fromAssetId) state.swap.fromAssetId = pair.fromAssetId;
    if (pair.toAssetId) state.swap.toAssetId = pair.toAssetId;
  }

  function getActiveSwapOrderStorageKey(walletId = state.activeWalletId) {
    return storage('activeSwapOrderKey', walletId) || keys.ACTIVE_SWAP_ORDER_STORAGE_KEY;
  }

  function saveActiveSwapOrder(order, walletIdOverride = '') {
    try {
      const store = localStore();
      const plan = storage('saveActiveSwapOrderRecord', { store, order, walletId: walletIdOverride || state.activeWalletId });
      if (!plan) {
        store.set(getActiveSwapOrderStorageKey(walletIdOverride || state.activeWalletId),
          order && typeof order === 'object' ? JSON.stringify(order) : '');
        return;
      }
      if (plan.emit) emitStateTopic('swap');
    } catch (_) {}
  }

  function loadActiveSwapOrder(walletIdOverride = null) {
    try {
      const current = state.swap && state.swap.activeOrder;
      const plan = storage('loadActiveSwapOrderRecord', {
        store: localStore(),
        walletId: walletIdOverride !== null && walletIdOverride !== undefined ? walletIdOverride : (state.activeWalletId || ''),
        currentWalletId: current ? current.walletId : ''
      });
      if (!plan) return null;
      if (plan.clear) state.swap.activeOrder = null;
      if (plan.assign) state.swap.activeOrder = plan.order;
      if (plan.emit) emitStateTopic('swap');
      return plan.order;
    } catch (_) {}
    return null;
  }

  function clearSavedSwapOrder(walletIdOverride = null) {
    try {
      const store = localStore();
      const plan = storage('clearSavedSwapOrderRecord', {
        store,
        walletId: walletIdOverride !== null && walletIdOverride !== undefined ? walletIdOverride : (state.activeWalletId || '')
      });
      if (!plan) { store.set(keys.ACTIVE_SWAP_ORDER_STORAGE_KEY, ''); return; }
      if (plan.emit) emitStateTopic('swap');
    } catch (_) {}
  }

  return {
    loadContacts,
    saveContacts,
    loadFavoriteTokens,
    saveFavoriteTokens,
    loadCachedLiveTokens,
    saveCachedLiveTokens,
    loadCachedStakingMetrics,
    saveCachedStakingMetrics,
    toggleFavoriteTokenId,
    saveSwapPair,
    loadSwapPair,
    getActiveSwapOrderStorageKey,
    saveActiveSwapOrder,
    loadActiveSwapOrder,
    clearSavedSwapOrder
  };
}
