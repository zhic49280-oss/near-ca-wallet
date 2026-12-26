import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
import { HOOD_USDC_ASSET_ID, NEAR_USDC_ASSET_ID, NEAR_WRAP_ASSET_ID, PRL_NEAR_ASSET_ID, QTC_NEAR_ASSET_ID, SOL_1CLICK_ASSET_ID } from '../../shared/assets.ts';
// UI 层 · 旧 NearCAState 出口面（原 src/app/legacy/surface/state.mjs，构造已上提到 store）。
// 存储键 / 存储读写 / 状态核心桥（经典脚本宿主）。
/**
 * NEAR Chain Abstraction Wallet - 存储键 / 存储读写 / 状态核心桥（经典脚本宿主）。
 * 键常量与 safeStorage* 必须首帧同步求值；钱包整形、余额视图与主题广播的唯一实现在
 * src/app/store/state-core.mjs，这里只做惰性 delegate。
 */

import * as STATE_SHELL_MODULE from './state-shell.mjs';
import * as STATE_CORE_MODULE from './state-core.mjs';
import { createStatePublish } from './state-publish.mjs';
import { I18N_BRIDGE } from '../i18n/dict.mjs';
import * as walletRecordDomain from '../../domain/wallet/wallet-record.ts';
import * as secretScanDomain from '../../domain/wallet/secret-scan.ts';
import * as walletSessionDomain from '../../domain/wallet/session.ts';
const walletDomain = { ...walletRecordDomain, ...secretScanDomain };
import { legacyHostPort } from './host-ports.mjs';
const root = globalThis;

  const WALLETS_STORAGE_KEY = 'near_ca_wallets_v1', LEGACY_WALLETS_STORAGE_KEY = 'pearl_user_wallets_v4';
  const CONTACTS_STORAGE_KEY = 'near_ca_contacts_v1', LEGACY_CONTACTS_STORAGE_KEY = 'pearl_contacts_v1';
  const LANG_STORAGE_KEY = 'near_ca_lang_v1', FAV_TOKENS_STORAGE_KEY = 'near_ca_fav_tokens_v1';
  const LIVE_TOKENS_STORAGE_KEY = 'near_ca_live_tokens_v1', STAKING_METRICS_STORAGE_KEY = 'near_ca_staking_metrics_v3';
  const PERP_SNAPSHOT_STORAGE_KEY = 'near_ca_perp_snapshot_v1', PERP_CANDLES_STORAGE_KEY = 'near_ca_perp_candles_v1';
  const SWAP_PAIR_STORAGE_KEY = 'near_ca_swap_pair_v1', ACTIVE_SWAP_ORDER_STORAGE_KEY = 'near_ca_active_swap_order_v1';
  const WC_PROJECT_ID_STORAGE_KEY = 'near_ca_wc_project_id', LEGACY_WC_PROJECT_ID_KEY = 'pearl_wc_project_id';
  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';
  const DEFAULT_FAVORITE_TOKEN_IDS = [NEAR_WRAP_ASSET_ID, PRL_NEAR_ASSET_ID, QTC_NEAR_ASSET_ID,
    SOL_1CLICK_ASSET_ID, NEAR_USDC_ASSET_ID,
    HOOD_USDC_ASSET_ID];
  function getCryptoEngine() {
    return legacyHostPort('platform.crypto') || null;
  }
  let _stateCore = null;
  // 直接读取 ESM 状态核心（src/app/store/state-core.mjs），不再经全局桥兜底。
  function getStateCore() {
    if (_stateCore) return _stateCore;
    const core = STATE_CORE_MODULE;
    if (!core || typeof core.createEmptyNativeBalances !== 'function') {
      throw new Error('[state] state-core unavailable: src/app/store/state-core.mjs');
    }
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
  // 词典本体唯一实现在 src/app/i18n/dict.mjs（ESM 直接 import）。
  function requireI18nBridge() {
    if (I18N_BRIDGE && I18N_BRIDGE.dict && typeof I18N_BRIDGE.t === 'function') return I18N_BRIDGE;
    throw new Error('[i18n] dictionary unavailable: src/app/i18n/dict.mjs');
  }
  const i18nDict = { get zh() { return requireI18nBridge().dict.zh; }, get en() { return requireI18nBridge().dict.en; } };
  const savedLang = String(safeStorageGet(LANG_STORAGE_KEY) || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
  const _langListeners = [];
  // 75 个发布键的名称与顺序是冻结契约（test/unit/state-publish.spec.mjs 顺序敏感比对），不要重排。
  const state = {
    wallets: [], activeWalletId: null, activeTab: 'wallet', expandedSymbol: null, showDustAssets: false, lang: savedLang, currentLang: savedLang,
    pricesUpdatedAt: null, liveTokens: [], dynamicSolTokens: [], favoriteTokenIds: [...DEFAULT_FAVORITE_TOKEN_IDS], contacts: [],
    pendingMnemonic: '', vault: null, vaultInitialized: false, walletSecrets: null, walletSecretLeaks: null, walletLoadError: null,
    swap: { panelMode: 'market', routeType: 'auto', fromAssetId: NEAR_WRAP_ASSET_ID, toAssetId: SOL_1CLICK_ASSET_ID,
      amountIn: '', amountOut: '', slippageBps: DEFAULT_SLIPPAGE_BPS, gasReserveMode: 'auto', recipientAddress: '', quoteData: null,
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
    send: { symbol: 'NEAR', chainKey: 'near', assetId: NEAR_WRAP_ASSET_ID, recipient: '', amount: '', detectedNetwork: null, quote: null, _liveGas: null },
    receive: { selectedNetwork: 'near' },
    wc: { projectId: safeStorageGet(WC_PROJECT_ID_STORAGE_KEY) || safeStorageGet(LEGACY_WC_PROJECT_ID_KEY) || DEFAULT_WC_PROJECT_ID,
      client: null, initProjectId: '', pendingProposal: null, pendingRequest: null }
  };
  // ============ 持久化端口 + 首帧发布（实现见 src/app/store/state-publish.mjs 与 src/app/store/state-shell.mjs） ============
  const globalOf = () => (typeof globalThis !== 'undefined' ? globalThis : null);
  let _infraDown = false;
  const storage = (name, ...args) => {
    const infra = legacyHostPort('platform.storage') || legacyHostPort('platform.infra');
    if (!infra && !_infraDown) { _infraDown = true; console.warn('[storage] infra storage unavailable; wallet/cache persistence disabled (fail-closed)'); }
    const fn = infra && infra[name];
    return typeof fn === 'function' ? fn(...args) : null;
  };
  const localStore = () => ({ get: safeStorageGet, set: safeStorageSet, remove: safeStorageRemove }); const persistJsonKey = (key, value) => { try { return safeStorageSet(key, JSON.stringify(value)); } catch (_) { return false; } };
  const walletSessionFn = (name) => { const api = stateShell(); return api ? api.walletSessionFn(name) : null; };
  // 语言/启动装配：唯一实现 src/app/store/state-shell.mjs（ESM 直接 import）。
  let _shell = null;
  function stateShell() {
    if (_shell) return _shell;
    const mod = typeof STATE_SHELL_MODULE === 'undefined' ? null : STATE_SHELL_MODULE;
    if (!mod || typeof mod.bindStateShellHost !== 'function') return null;
    mod.bindStateShellHost({ state, safeStorageSet, LANG_STORAGE_KEY, emitStateTopic, i18nDict, langListeners: _langListeners,
      getWalletSession: () => walletSessionDomain });
    return (_shell = mod);
  }
  let _statePublish = null;
  function statePublish() {
    if (_statePublish) return _statePublish;
    return (_statePublish = createStatePublish({ state,
      keys: { WALLETS_STORAGE_KEY, CONTACTS_STORAGE_KEY, FAV_TOKENS_STORAGE_KEY, PERP_SNAPSHOT_STORAGE_KEY,
        PERP_CANDLES_STORAGE_KEY, SWAP_PAIR_STORAGE_KEY, ACTIVE_SWAP_ORDER_STORAGE_KEY, DEFAULT_FAVORITE_TOKEN_IDS },
      storage, localStore, persistJsonKey, safeStorage: { get: safeStorageGet, set: safeStorageSet, remove: safeStorageRemove },
      getWalletDomain: () => walletDomain,
      emitStateTopic, walletSessionFn, normalizeWalletRecord, t, getActiveWallet,
      tokenRegistry: () => legacyHostPort('platform.tokens'),
      getContracts: () => legacyHostPort('platform.contracts'),
      getIntents: () => legacyHostPort('platform.intents') }));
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
    host.state = state;
  }

export { WALLETS_STORAGE_KEY, LEGACY_WALLETS_STORAGE_KEY, CONTACTS_STORAGE_KEY, LEGACY_CONTACTS_STORAGE_KEY, LANG_STORAGE_KEY, FAV_TOKENS_STORAGE_KEY, LIVE_TOKENS_STORAGE_KEY, STAKING_METRICS_STORAGE_KEY, PERP_SNAPSHOT_STORAGE_KEY, PERP_CANDLES_STORAGE_KEY, SWAP_PAIR_STORAGE_KEY, ACTIVE_SWAP_ORDER_STORAGE_KEY, WC_PROJECT_ID_STORAGE_KEY, LEGACY_WC_PROJECT_ID_KEY, DEFAULT_WC_PROJECT_ID, DEFAULT_FAVORITE_TOKEN_IDS, getCryptoEngine, _stateCore, getStateCore, storageTopicOf, _coreBridgeWarned, emitStateTopic, safeStorageGet, safeStorageRemove, safeStorageSet, coreFns, requireI18nBridge, i18nDict, savedLang, _langListeners, state, globalOf, _infraDown, storage, localStore, persistJsonKey, walletSessionFn, _shell, stateShell, _statePublish, statePublish, publishFn, t, getActiveWallet, applyLanguage, setLanguage, onLanguageChange, initState };
