  // ============ 持久化端口 + 首帧发布（实现见 src/app/store/state-publish.mjs 与 legacy/modules/state-shell.mjs） ============
  const globalOf = () => (typeof globalThis !== 'undefined' ? globalThis : null);
  const requireDomainModule = (specifier) => { try { return require(specifier); } catch (_) { return null; } }; let _infraDown = false;
  const storage = (name, ...args) => {
    const infra = (globalOf() && globalOf().NearCAInfra) || requireDomainModule('./infra/storage/index.mjs');
    if (!infra && !_infraDown) { _infraDown = true; console.warn('[storage] infra storage unavailable; wallet/cache persistence disabled (fail-closed)'); }
    const fn = infra && infra[name];
    return typeof fn === 'function' ? fn(...args) : null;
  };
  const localStore = () => ({ get: safeStorageGet, set: safeStorageSet, remove: safeStorageRemove }); const persistJsonKey = (key, value) => { try { return safeStorageSet(key, JSON.stringify(value)); } catch (_) { return false; } };
  const walletSessionFn = (name) => { const api = stateShell(); return api ? api.walletSessionFn(name) : null; };
  // 语言/启动装配：宿主桥优先，Node 单测 require 同一 ESM；缺桥保留最小同步兜底（无 DOM 的 vm 沙箱）。
  let _shell = null;
  function stateShell() {
    if (_shell) return _shell;
    const api = (globalOf() && globalOf().NearCAStateShell) || requireDomainModule('./app/legacy/modules/state-shell.mjs');
    const mod = api && (api.STATE_SHELL_API || api);
    if (!mod || typeof mod.bindStateShellHost !== 'function') return null;
    mod.bindStateShellHost({ state, safeStorageSet, LANG_STORAGE_KEY, emitStateTopic, i18nDict, langListeners: _langListeners });
    return (_shell = mod);
  }
  let _statePublish = null;
  function statePublish() {
    if (_statePublish) return _statePublish;
    const mod = (globalOf() && globalOf().__NEARCA_STATE_PUBLISH__) || requireDomainModule('./app/store/state-publish.mjs') || null;
    if (!mod || typeof mod.createStatePublish !== 'function') return null;
    return (_statePublish = mod.createStatePublish({ state,
      keys: { WALLETS_STORAGE_KEY, CONTACTS_STORAGE_KEY, FAV_TOKENS_STORAGE_KEY, PERP_SNAPSHOT_STORAGE_KEY,
        PERP_CANDLES_STORAGE_KEY, SWAP_PAIR_STORAGE_KEY, ACTIVE_SWAP_ORDER_STORAGE_KEY, DEFAULT_FAVORITE_TOKEN_IDS },
      storage, localStore, persistJsonKey, safeStorage: { get: safeStorageGet, set: safeStorageSet, remove: safeStorageRemove },
      getWalletDomain: () => (globalOf() && globalOf().NearCAFramework) || null,
      emitStateTopic, walletSessionFn, normalizeWalletRecord, t, getActiveWallet,
      tokenRegistry: () => globalOf() && globalOf().NearCATokens, getContracts: () => globalOf() && globalOf().NearCAContracts,
      getIntents: () => globalOf() && globalOf().NearCAIntents }));
  }
  const publishFn = (name) => (...args) => { const api = statePublish(); const fn = api && api[name]; return typeof fn === 'function' ? fn(...args) : null; };
  function t(zh, en) { return state.lang === 'en' ? en : zh; }
  function getActiveWallet() {
    const list = state.wallets;
    return Array.isArray(list) && list.length ? (list.find((w) => w && w.id === state.activeWalletId) || list[0] || null) : null;
  }
  function applyLanguage(lang) {
    const api = stateShell();
    if (api) return api.applyLanguage(lang);
    const normalized = String(lang || state.lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh'; state.lang = state.currentLang = normalized;
    safeStorageSet(LANG_STORAGE_KEY, normalized);
    emitStateTopic('lang');
    _langListeners.forEach((fn) => { try { fn(normalized); } catch (_) {} });
    return normalized;
  }
  const setLanguage = (lang) => applyLanguage(lang);
  const onLanguageChange = (fn) => { const api = stateShell(); return api ? api.onLanguageChange(fn) : (_langListeners.push(fn), true); };
  const initState = () => { const api = stateShell(); return api ? api.initState() : state; };
  // 发布顺序即 Object.keys 顺序（75 项冻结）：常量 → 方法 → 代理 → 核心 delegate → 启动入口。
  Object.assign(state, { WALLETS_STORAGE_KEY, LEGACY_WALLETS_STORAGE_KEY, CONTACTS_STORAGE_KEY, FAV_TOKENS_STORAGE_KEY,
    LIVE_TOKENS_STORAGE_KEY, STAKING_METRICS_STORAGE_KEY, PERP_SNAPSHOT_STORAGE_KEY, DEFAULT_FAVORITE_TOKEN_IDS,
    i18nDict, t, setLanguage, applyLanguage, onLanguageChange, emitStateTopic, getActiveWallet });
  ['saveWallets', 'saveWalletsDebounced', 'loadWallets', 'applyVaultSecrets', 'stripVaultSecrets', 'saveSwapPair', 'loadSwapPair',
    'saveActiveSwapOrder', 'loadActiveSwapOrder', 'clearSavedSwapOrder', 'loadContacts', 'saveContacts', 'loadFavoriteTokens',
    'saveFavoriteTokens', 'loadCachedLiveTokens', 'saveCachedLiveTokens', 'loadCachedStakingMetrics', 'saveCachedStakingMetrics',
    'saveCachedPerpSnapshot', 'loadCachedPerpSnapshot', 'getCachedPerpCandles', 'putCachedPerpCandles', 'mergePerpCandles', 'flushPerpCandleDisk'
  ].forEach((name) => { state[name] = publishFn(name); });
  Object.assign(state, { PERP_CANDLES_STORAGE_KEY, toggleFavoriteTokenId: publishFn('toggleFavoriteTokenId'),
    normalizeWalletRecord, recomputeWalletMpcAddresses, syncWalletCompatBalances, setWalletErc20Balance,
    getWalletErc20Balance, createEmptyNativeBalances, initState });
  for (const host of [root, typeof globalThis !== 'undefined' ? globalThis : null, typeof window !== 'undefined' ? window : null].filter(Boolean)) {
    host.NearCAState = host.state = state;
    host.NearCA = host.NearCA || {}; host.NearCA.state = state;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = state;
})(typeof globalThis !== 'undefined' ? globalThis : this);
