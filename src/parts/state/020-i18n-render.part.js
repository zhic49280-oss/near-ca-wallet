  // 持久化实现全部下沉到 Infra（src/infra/storage/*.mjs）：键常量、JSON 容错、钱包载荷拆分、缓存 TTL/形状。
  // 钱包/联系人/自选/行情缓存与 Perp K 线缓存的装配在 UI 层 src/app/store/state-publish.mjs；
  // 本分片只保留浏览器侧桥接（Infra/Domain 端口）、i18n 接线与 state 发布，不再自带解析与整形逻辑。
  let _storageInfra = undefined;
  function storageInfra() {
    if (_storageInfra === undefined) {
      const host = typeof globalThis !== 'undefined' ? globalThis : null;
      _storageInfra = (host && host.NearCAInfra) || requireDomainModule('./infra/storage/index.mjs') || null;
      if (!_storageInfra) console.warn('[storage] infra storage unavailable; wallet/cache persistence disabled (fail-closed)');
    }
    return _storageInfra;
  }

  // 单次调用式访问：Infra 未装配时返回 null（调用点各自 fail-closed），不把异常抛进渲染流程。
  function storage(name, ...args) {
    const api = storageInfra();
    const fn = api && api[name];
    return typeof fn === 'function' ? fn(...args) : null;
  }

  // 000-store 的 safeStorage* 负责配额回收与 STORAGE_TOPIC_MAP 主题广播，这里只把它包成 Infra 的 Store 句柄。
  function localStore() {
    return { get: safeStorageGet, set: safeStorageSet, remove: safeStorageRemove };
  }

  // Infra 缺桥（只拼装旧分片、没有 src/infra.js 的宿主）时退化到“最小写盘”：不做任何形状整形，
  // 只保证 safeStorageSet 被调用，主题广播与配额回收语义不变。
  function persistJsonKey(key, value) {
    try {
      return safeStorageSet(key, JSON.stringify(value));
    } catch (_) {
      return false;
    }
  }

  function getWalletDomain() {
    return (typeof window !== 'undefined' && window.NearCAFramework) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) ||
      null;
  }

  // 钱包会话纯判定在 Domain 层（src/domain/wallet/session.mjs）：浏览器读 NearCAExecution.walletSession
  // （framework-ui.js 加载即发布），Node 旧单测直接 require。缺桥时不做任何写入/装配（fail-closed）并留痕一次。
  // Node 旧单测（require 生成后的 src/state.js）没有浏览器桥接：直接加载 Domain 模块。
  // 走变量参数，避免依赖巡航把拼接产物的相对路径当成真实分片引用。
  function requireDomainModule(specifier) {
    try { return require(specifier); } catch (_) { return null; }
  }

  let _walletSessionDomain = undefined;
  function walletSessionFn(name) {
    if (_walletSessionDomain === undefined) {
      const host = typeof globalThis !== 'undefined' ? globalThis : null;
      const fw = getWalletDomain();
      _walletSessionDomain = (host && host.NearCAExecution && host.NearCAExecution.walletSession) ||
        (fw && typeof fw.buildPublicWalletIndex === 'function' ? fw : null);
      if (!_walletSessionDomain && typeof require === 'function') {
        try { _walletSessionDomain = requireDomainModule('./domain/wallet/session.mjs'); } catch (_) { _walletSessionDomain = null; }
      }
      if (!_walletSessionDomain) {
        console.warn('[wallet] session Domain unavailable; wallet load/save disabled (fail-closed)');
      }
    }
    const fn = _walletSessionDomain && _walletSessionDomain[name];
    return typeof fn === 'function' ? fn : null;
  }

  function t(zh, en) {
    return state.lang === 'en' ? en : zh;
  }

  function getActiveWallet() {
    if (!Array.isArray(state.wallets) || state.wallets.length === 0) return null;
    return state.wallets.find((w) => w && w.id === state.activeWalletId) || state.wallets[0] || null;
  }

  function tokenRegistry() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCATokens) ||
      (typeof window !== 'undefined' && window.NearCATokens) || null;
  }

  function getContracts() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) ||
      (typeof window !== 'undefined' && window.NearCAContracts) || null;
  }

  function getIntents() {
    return (typeof globalThis !== 'undefined' && globalThis.NearCAIntents) ||
      (typeof window !== 'undefined' && window.NearCAIntents) || null;
  }

  // 持久化装配的唯一实现：src/app/store/state-publish.mjs（模块求值即发布 __NEARCA_STATE_PUBLISH__）。
  // 注入的全是端口（Infra storage / Domain 钱包会话 / 全局注册表 / t），分片本身不再持有这些逻辑。
  let _statePublish = null;
  let _statePublishWarned = false;
  function statePublish() {
    if (_statePublish) return _statePublish;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const mod = (host && host.__NEARCA_STATE_PUBLISH__) || requireDomainModule('./app/store/state-publish.mjs') || null;
    if (!mod || typeof mod.createStatePublish !== 'function') {
      if (!_statePublishWarned) {
        _statePublishWarned = true;
        console.warn('[state] publish module unavailable; wallet/cache persistence disabled (fail-closed)');
      }
      return null;
    }
    _statePublish = mod.createStatePublish({
      state,
      keys: {
        WALLETS_STORAGE_KEY,
        CONTACTS_STORAGE_KEY,
        FAV_TOKENS_STORAGE_KEY,
        PERP_SNAPSHOT_STORAGE_KEY,
        PERP_CANDLES_STORAGE_KEY,
        SWAP_PAIR_STORAGE_KEY,
        ACTIVE_SWAP_ORDER_STORAGE_KEY,
        DEFAULT_FAVORITE_TOKEN_IDS
      },
      storage,
      localStore,
      persistJsonKey,
      safeStorage: { get: safeStorageGet, set: safeStorageSet, remove: safeStorageRemove },
      emitStateTopic,
      walletSessionFn,
      getWalletDomain,
      normalizeWalletRecord,
      t,
      tokenRegistry,
      getContracts,
      getIntents,
      getActiveWallet
    });
    return _statePublish;
  }

  // 延迟代理：模块在浏览器里晚于 state.js 求值，首次调用时才取桥；缺桥时统一 fail-closed 返回 null。
  function publishFn(name) {
    return function (...args) {
      const api = statePublish();
      const fn = api && api[name];
      return typeof fn === 'function' ? fn(...args) : null;
    };
  }

  // i18n 渲染分发（归一化 / <html lang> / data-i18n* 扫描 / 动态视图清单）全部在 UI 层
  // src/app/i18n/apply.mjs；本分片只留 state 赋值、语言持久化、广播与监听器注册。
  let _i18nApply = null;
  let _i18nWarned = false;
  function i18nApply() {
    if (_i18nApply) return _i18nApply;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    _i18nApply = (host && host.__NEARCA_I18N_APPLY__) || requireDomainModule('./app/i18n/apply.mjs') || null;
    return _i18nApply;
  }

  function onLanguageChange(fn) {
    const apply = i18nApply();
    return apply ? apply.subscribeLanguageListener(_langListeners, fn) : false;
  }

  function applyLanguage(lang) {
    const apply = i18nApply();
    // 缺桥（Node vm 沙箱、只拼旧分片的宿主）：状态与广播照旧，但不复制第二套扫描实现。
    if (!apply && !_i18nWarned) {
      _i18nWarned = true;
      console.warn('[i18n] apply module unavailable; data-i18n scan skipped');
    }
    const normalized = apply
      ? apply.normalizeLang(lang || state.lang)
      : (String(lang || state.lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh');
    state.lang = normalized;
    state.currentLang = normalized;
    safeStorageSet(LANG_STORAGE_KEY, normalized);
    if (apply) {
      apply.applyI18nLanguage(typeof document === 'undefined' ? null : document, normalized, i18nDict);
      apply.dispatchLanguageRefresh(normalized, {
        emitTopic: emitStateTopic,
        publishListeners: (next) => apply.publishLanguageListeners(_langListeners, next)
      });
      return normalized;
    }
    emitStateTopic('lang');
    for (const listener of _langListeners) {
      try { listener(normalized); } catch (_) {}
    }
    return normalized;
  }

  function setLanguage(lang) {
    return applyLanguage(lang);
  }

  function initState() {
    try {
      state.loadWallets();
    } catch (err) {
      // loadWallets 对字段型秘密 fail-closed；这里按 Domain 错误分类清空内存钱包并留下稳定 code，不吞错。
      const classify = walletSessionFn('classifyWalletLoadError');
      const failure = classify ? classify(err) : null;
      Object.assign(state, failure ? failure.statePatch : {
        wallets: [],
        walletSecrets: null,
        activeWalletId: null,
        walletSecretLeaks: null,
        walletLoadError: { code: 'WALLET_LOAD_FAILED', leakPaths: [] }
      });
      console.error('[security] wallet load blocked:', state.walletLoadError.code, (state.walletSecretLeaks || []).join(', '));
    }
    state.loadContacts();
    state.loadFavoriteTokens();
    state.loadCachedLiveTokens();
    state.loadCachedStakingMetrics();
    state.loadCachedPerpSnapshot();
    state.loadSwapPair();
    state.loadActiveSwapOrder();
    applyLanguage(state.lang);
    return state;
  }

  // Attach methods cleanly onto state object so both NearCAState.xxx and state.xxx work
  state.WALLETS_STORAGE_KEY = WALLETS_STORAGE_KEY;
  state.LEGACY_WALLETS_STORAGE_KEY = LEGACY_WALLETS_STORAGE_KEY;
  state.CONTACTS_STORAGE_KEY = CONTACTS_STORAGE_KEY;
  state.FAV_TOKENS_STORAGE_KEY = FAV_TOKENS_STORAGE_KEY;
  state.LIVE_TOKENS_STORAGE_KEY = LIVE_TOKENS_STORAGE_KEY;
  state.STAKING_METRICS_STORAGE_KEY = STAKING_METRICS_STORAGE_KEY;
  state.PERP_SNAPSHOT_STORAGE_KEY = PERP_SNAPSHOT_STORAGE_KEY;
  state.DEFAULT_FAVORITE_TOKEN_IDS = DEFAULT_FAVORITE_TOKEN_IDS;
  state.i18nDict = i18nDict;
  state.t = t;
  state.setLanguage = setLanguage;
  state.applyLanguage = applyLanguage;
  state.onLanguageChange = onLanguageChange;
  state.emitStateTopic = emitStateTopic;
  state.getActiveWallet = getActiveWallet;
  state.saveWallets = publishFn('saveWallets');
  state.saveWalletsDebounced = publishFn('saveWalletsDebounced');
  state.loadWallets = publishFn('loadWallets');
  state.applyVaultSecrets = publishFn('applyVaultSecrets');
  state.stripVaultSecrets = publishFn('stripVaultSecrets');
  state.saveSwapPair = publishFn('saveSwapPair');
  state.loadSwapPair = publishFn('loadSwapPair');
  state.saveActiveSwapOrder = publishFn('saveActiveSwapOrder');
  state.loadActiveSwapOrder = publishFn('loadActiveSwapOrder');
  state.clearSavedSwapOrder = publishFn('clearSavedSwapOrder');
  state.loadContacts = publishFn('loadContacts');
  state.saveContacts = publishFn('saveContacts');
  state.loadFavoriteTokens = publishFn('loadFavoriteTokens');
  state.saveFavoriteTokens = publishFn('saveFavoriteTokens');
  state.loadCachedLiveTokens = publishFn('loadCachedLiveTokens');
  state.saveCachedLiveTokens = publishFn('saveCachedLiveTokens');
  state.loadCachedStakingMetrics = publishFn('loadCachedStakingMetrics');
  state.saveCachedStakingMetrics = publishFn('saveCachedStakingMetrics');
  state.saveCachedPerpSnapshot = publishFn('saveCachedPerpSnapshot');
  state.loadCachedPerpSnapshot = publishFn('loadCachedPerpSnapshot');
  state.getCachedPerpCandles = publishFn('getCachedPerpCandles');
  state.putCachedPerpCandles = publishFn('putCachedPerpCandles');
  state.mergePerpCandles = publishFn('mergePerpCandles');
  state.flushPerpCandleDisk = publishFn('flushPerpCandleDisk');
  state.PERP_CANDLES_STORAGE_KEY = PERP_CANDLES_STORAGE_KEY;
  state.toggleFavoriteTokenId = publishFn('toggleFavoriteTokenId');
  state.normalizeWalletRecord = normalizeWalletRecord;
  state.recomputeWalletMpcAddresses = recomputeWalletMpcAddresses;
  state.syncWalletCompatBalances = syncWalletCompatBalances;
  state.setWalletErc20Balance = setWalletErc20Balance;
  state.getWalletErc20Balance = getWalletErc20Balance;
  state.createEmptyNativeBalances = createEmptyNativeBalances;
  state.initState = initState;

  if (root) {
    root.NearCAState = state;
    root.state = state;
    root.NearCA = root.NearCA || {};
    root.NearCA.state = state;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.NearCAState = state;
    globalThis.state = state;
    globalThis.NearCA = globalThis.NearCA || {};
    globalThis.NearCA.state = state;
  }
  if (typeof window !== 'undefined') {
    window.NearCAState = state;
    window.state = state;
    window.NearCA = window.NearCA || {};
    window.NearCA.state = state;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = state;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
