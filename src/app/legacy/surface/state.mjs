// legacy surface module: state
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import * as STATE_SHELL_MODULE from '../../store/state-shell.mjs';
const root = globalThis;

// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/state/*.part.js. Edit the parts, then run npm run build.
/**
 * NEAR Chain Abstraction Wallet - 存储键 / 存储读写 / 状态核心桥（经典脚本宿主）。
 * 键常量与 safeStorage* 必须首帧同步求值（state.js 是 index.html 第 9 个 defer，早于 framework-ui.js），因此留在
 * 本分片；钱包整形、余额视图与主题广播的唯一实现在 src/app/store/state-core.mjs，这里只做惰性 delegate。
 */

  const WALLETS_STORAGE_KEY = 'near_ca_wallets_v1', LEGACY_WALLETS_STORAGE_KEY = 'pearl_user_wallets_v4';
  const CONTACTS_STORAGE_KEY = 'near_ca_contacts_v1', LEGACY_CONTACTS_STORAGE_KEY = 'pearl_contacts_v1';
  const LANG_STORAGE_KEY = 'near_ca_lang_v1', FAV_TOKENS_STORAGE_KEY = 'near_ca_fav_tokens_v1';
  const LIVE_TOKENS_STORAGE_KEY = 'near_ca_live_tokens_v1', STAKING_METRICS_STORAGE_KEY = 'near_ca_staking_metrics_v3';
  const PERP_SNAPSHOT_STORAGE_KEY = 'near_ca_perp_snapshot_v1', PERP_CANDLES_STORAGE_KEY = 'near_ca_perp_candles_v1';
  const SWAP_PAIR_STORAGE_KEY = 'near_ca_swap_pair_v1', ACTIVE_SWAP_ORDER_STORAGE_KEY = 'near_ca_active_swap_order_v1';
  const WC_PROJECT_ID_STORAGE_KEY = 'near_ca_wc_project_id', LEGACY_WC_PROJECT_ID_KEY = 'pearl_wc_project_id';
  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
  const DEFAULT_FAVORITE_TOKEN_IDS = ['nep141:wrap.near', '1cs_v1:near:nep141:prl.omft.near', '1cs_v1:near:nep141:qtc.omft.near',
    'nep141:sol.omft.near', 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
    'nep141:hood-0x39dbed3a2bd333467115de45665cc57f813c4571.omft.near'];
  const getGlobal = (k) => (typeof window !== 'undefined' && window[k]) || (typeof globalThis !== 'undefined' && globalThis[k]) || null;
  // 变量参数：分片被单独依赖巡航时 './app/store/state-core.mjs' 不存在，只能按拼接产物位置解析。
  function loadStateCoreModule(specifier) { try { return require(specifier); } catch (_) { return null; } }
  // 引擎解析留在旧分片（字面量相对路径随拼接产物解析），核心经注入拿到同一份实现。
  function getCryptoEngine() {
    return getGlobal('NearCACrypto') || (typeof require === 'function' ? (function () { try { return require('./crypto-engine.js'); } catch (_) { return null; } })() : null);
  }
  let _stateCore = null;
  // 惰性解析唯一实现：宿主桥（浏览器 framework-ui.js 发布）优先，Node 旧单测直接加载同一 ESM 模块；缺桥 fail-closed。
  function getStateCore() {
    if (_stateCore) return _stateCore;
    let core = getGlobal('NearCAStateCore');
    if (!core && typeof require === 'function') core = loadStateCoreModule('./app/store/state-core.mjs');
    if (!core) throw new Error('[state] NearCAStateCore bridge unavailable: 钱包整形与主题广播的唯一实现在 src/app/store/state-core.mjs（随 framework-ui.js 发布）；请先 npm run build。');
    if (typeof core.setCryptoEngineResolver === 'function') core.setCryptoEngineResolver(getCryptoEngine);
    return (_stateCore = core);
  }
  function storageTopicOf(key) { const map = getStateCore().STORAGE_TOPIC_MAP; return map ? map[key] : undefined; }
  let _coreBridgeWarned = false;
  // 广播绝不能反向打断状态写入：核心缺成员时只带主题名告警一次，而不是静默 no-op。
  function emitStateTopic(topic = '*') {
    try {
      const core = getStateCore();
      if (typeof core.emitStateTopic === 'function') return core.emitStateTopic(topic);
      throw new Error('state core bridge lacks emitStateTopic');
    } catch (err) {
      if (!_coreBridgeWarned) { _coreBridgeWarned = true; console.warn('[state] topic notify bridge unavailable (core bridge unavailable, topic=' + topic + '): ' + (err && err.message ? err.message : err)); }
    }
  }
  function safeStorageGet(key) {
    try { const ls = typeof localStorage !== 'undefined' && localStorage; return ls && typeof ls.getItem === 'function' ? ls.getItem(key) : null; } catch (_) { return null; }
  }
  function safeStorageRemove(key) {
    try {
      const ls = typeof localStorage !== 'undefined' && localStorage;
      if (!ls || typeof ls.removeItem !== 'function') return;
      ls.removeItem(key);
      const topic = storageTopicOf(key);
      if (topic) emitStateTopic(topic);
    } catch (_) {}
  }
  function safeStorageSet(key, val) {
    const ls = typeof localStorage !== 'undefined' && localStorage;
    if (!ls || typeof ls.setItem !== 'function') return false;
    const commit = () => { ls.setItem(key, val); const topic = storageTopicOf(key); if (topic) emitStateTopic(topic); return true; };
    try { return commit(); } catch (err) {
      const isQuota = err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(String(err.message || '')));
      if (!isQuota || key === LIVE_TOKENS_STORAGE_KEY || key === PERP_SNAPSHOT_STORAGE_KEY || key === PERP_CANDLES_STORAGE_KEY) return false;
      try {
        [LIVE_TOKENS_STORAGE_KEY, STAKING_METRICS_STORAGE_KEY, PERP_SNAPSHOT_STORAGE_KEY, PERP_CANDLES_STORAGE_KEY, 'near_ca_near_ft_icons_v1'].forEach(safeStorageRemove);
        return commit();
      } catch (_) { return false; }
    }
  }
  // 状态核心 delegate（唯一实现在 src/app/store/state-core.mjs，此处不得再写实现）。
  const coreFns = Object.fromEntries(['createEmptyNativeBalances', 'syncWalletCompatBalances', 'normalizeErc20Map', 'setWalletErc20Balance',
    'getWalletErc20Balance', 'normalizeWalletRecord', 'recomputeWalletMpcAddresses'].map((name) => [name, (...args) => getStateCore()[name](...args)]));
  const { createEmptyNativeBalances, syncWalletCompatBalances, setWalletErc20Balance, getWalletErc20Balance, normalizeWalletRecord,
    recomputeWalletMpcAddresses } = coreFns;
  // ======================== i18n 词典桥 + 统一 Store 单例（首帧同步） ========================
  // 词典本体唯一实现在 src/app/i18n/dict.mjs（随 framework-ui.js 打包并发布 globalThis.NearCAI18n）。state.js 先于
  // framework-ui.js 执行，所以 i18nDict.zh/en 每次读取都惰性向宿主桥取同一份冻结表；Node 旧单测加载同一个 ESM。
  // 两条路都拿不到就 fail-closed，绝不内置词条、绝不静默返回中文。
  const I18N_BRIDGE_KEY = 'NearCAI18n';
  let _i18nBridge = null;
  const i18nBridgeModule = (specifier) => { try { return require(specifier); } catch (_) { return null; } };
  function requireI18nBridge() {
    if (_i18nBridge) return _i18nBridge;
    const host = typeof globalThis !== 'undefined' ? globalThis[I18N_BRIDGE_KEY] : null;
    if (host && host.dict && typeof host.t === 'function') return (_i18nBridge = host);
    const mod = typeof require === 'function' ? i18nBridgeModule('./app/i18n/dict.mjs') : null;
    const bridge = mod && mod.I18N_BRIDGE;
    if (bridge && bridge.dict && typeof bridge.t === 'function') return (_i18nBridge = bridge);
    throw new Error('[i18n] NearCAI18n bridge unavailable: the dictionary ships in src/app/i18n/dict.mjs and is published by framework-ui.js; refusing to fall back to a built-in copy.');
  }
  const i18nDict = { get zh() { return requireI18nBridge().dict.zh; }, get en() { return requireI18nBridge().dict.en; } };
  const savedLang = String(safeStorageGet(LANG_STORAGE_KEY) || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
  const _langListeners = [];
  // 75 个发布键的名称与顺序是冻结契约（test/unit/state-publish.spec.mjs 顺序敏感比对），不要重排。
  const state = {
    wallets: [], activeWalletId: null, activeTab: 'wallet', expandedSymbol: null, showDustAssets: false, lang: savedLang, currentLang: savedLang,
    pricesUpdatedAt: null, liveTokens: [], dynamicSolTokens: [], favoriteTokenIds: [...DEFAULT_FAVORITE_TOKEN_IDS], contacts: [],
    pendingMnemonic: '', vault: null, vaultInitialized: false, walletSecrets: null, walletSecretLeaks: null, walletLoadError: null,
    swap: { panelMode: 'market', routeType: 'auto', fromAssetId: 'nep141:wrap.near', toAssetId: 'nep141:sol.omft.near',
      amountIn: '', amountOut: '', slippageBps: 100, gasReserveMode: 'auto', recipientAddress: '', quoteData: null,
      quoteSource: null, _liveGas: null, rateInverted: false, activeOrder: null, pickerSide: 'from', pickerChainFilter: 'all', pickerSearch: '' },
    limit: { chain: 'near', sellContract: 'token.rhealab.near', buyContract: 'otoken.rhealab.near', amountIn: '', targetRate: '',
      priceInverted: null, snappedPoint: null, splitTwoTicks: false, expiryDays: 7, ordersTab: 'active', pickerSide: null,
      liveMarketRate: null, poolInfo: null, dclStorageRegistered: null, evmAllowanceRaw: null, ordersActive: [], ordersHistory: [],
      ordersLoading: false, rateLimited: false, submitting: false, errorMsg: '' },
    staking: { selectedPoolId: 'rhea_rnear', filter: 'featured', search: '', lockDays: 181, amountIn: '', pools: null,
      updatedAt: null, lastTx: null, loading: false },
    perp: { subView: 'overview', markets: [], selectedCoin: 'BTC', favoriteCoins: ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:CRCL'],
      overviewCategory: 'crypto', overviewSearch: '', overviewSortKey: 'vol', overviewSortDir: 'desc', account: null,
      orderbook: null, candles: [], chartInterval: '15m', pinnedIntervals: ['5m', '15m', '1h', '4h', '1d'],
      editingIntervals: false, showChart: true, marketFilter: 'hot', side: 'long', marginMode: 'isolated', orderType: 'market',
      tif: 'Gtc', reduceOnly: false, leverage: 5, inputUnit: 'margin', marginInput: '', limitPriceInput: '', tpInput: '',
      slInput: '', editingTpslCoin: '', bottomTab: 'positions', fundingMode: 'deposit', fundingTab: 'oneclick',
      fundingOriginAssetId: '', fundingAmount: '', fundingQuote: null, fundingQuoteError: '', fundingQuoting: false,
      fundingSubmitting: false, marketSearch: '', submitting: false, loading: false, errorMsg: '', lastMarketSyncTs: 0, lastAccountSyncTs: 0 },
    mining: { minerAddress: '', poolKey: 'auto', telemetry: null, networkStats: null, sweepDestAsset: 'PRL', sweepQuote: null, loading: false },
    txModal: { listTitle: '', items: [], sourceSheetId: 'sheet-token-detail', detailBackSheetId: 'sheet-token-detail',
      currentItem: null, detailData: null, detailLoading: false },
    send: { symbol: 'NEAR', chainKey: 'near', assetId: 'nep141:wrap.near', recipient: '', amount: '', detectedNetwork: null, quote: null, _liveGas: null },
    receive: { selectedNetwork: 'near' },
    wc: { projectId: safeStorageGet(WC_PROJECT_ID_STORAGE_KEY) || safeStorageGet(LEGACY_WC_PROJECT_ID_KEY) || DEFAULT_WC_PROJECT_ID,
      client: null, initProjectId: '', pendingProposal: null, pendingRequest: null }
  };
  // ============ 持久化端口 + 首帧发布（实现见 src/app/store/state-publish.mjs 与 src/app/store/state-shell.mjs） ============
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
  // 语言/启动装配：唯一实现 src/app/store/state-shell.mjs（ESM 直接 import，不读旧全局、不 require 产物）。
  // 无 DOM 的 vm 沙箱（旧测试）里 import 行被剥掉，靠 typeof 守卫退回最小同步兜底。
  let _shell = null;
  function stateShell() {
    if (_shell) return _shell;
    const mod = typeof STATE_SHELL_MODULE === 'undefined' ? null : STATE_SHELL_MODULE;
    if (!mod || typeof mod.bindStateShellHost !== 'function') return null;
    mod.bindStateShellHost({ state, safeStorageSet, LANG_STORAGE_KEY, emitStateTopic, i18nDict, langListeners: _langListeners,
      // 迁移期端口：每次调用实时取浏览器 Domain 门面（与 domain/wallet/session.mjs 同一份实现）；缺省由模块内置 ESM 兜底。
      getWalletSession: () => {
        const g = globalOf();
        return (g && g.NearCAExecution && g.NearCAExecution.walletSession) || null;
      } });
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

export { WALLETS_STORAGE_KEY, LEGACY_WALLETS_STORAGE_KEY, CONTACTS_STORAGE_KEY, LEGACY_CONTACTS_STORAGE_KEY, LANG_STORAGE_KEY, FAV_TOKENS_STORAGE_KEY, LIVE_TOKENS_STORAGE_KEY, STAKING_METRICS_STORAGE_KEY, PERP_SNAPSHOT_STORAGE_KEY, PERP_CANDLES_STORAGE_KEY, SWAP_PAIR_STORAGE_KEY, ACTIVE_SWAP_ORDER_STORAGE_KEY, WC_PROJECT_ID_STORAGE_KEY, LEGACY_WC_PROJECT_ID_KEY, DEFAULT_WC_PROJECT_ID, DEFAULT_FAVORITE_TOKEN_IDS, getGlobal, loadStateCoreModule, getCryptoEngine, _stateCore, getStateCore, storageTopicOf, _coreBridgeWarned, emitStateTopic, safeStorageGet, safeStorageRemove, safeStorageSet, coreFns, I18N_BRIDGE_KEY, _i18nBridge, i18nBridgeModule, requireI18nBridge, i18nDict, savedLang, _langListeners, state, globalOf, requireDomainModule, _infraDown, storage, localStore, persistJsonKey, walletSessionFn, _shell, stateShell, _statePublish, statePublish, publishFn, t, getActiveWallet, applyLanguage, setLanguage, onLanguageChange, initState };
