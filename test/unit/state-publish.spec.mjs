/**
 * state/020 下沉后的真实行为测试（钱包/缓存持久化 → src/app/store/state-publish.mjs + state-shell.mjs）。
 *
 * 覆盖卡片四项验收：
 * ① `state-surface.mjs` 导出 `state` 键名 + 类型逐项与迁移前快照完全一致（顺序敏感，75 项）；
 * ② 切语言逐项触发 `I18N_DYNAMIC_VIEWS` 的每个通道（topic + listener），并真实扫描 `data-i18n*` DOM；
 * ③ 钱包持久化往返：saveWallets → 清空内存 → loadWallets 读回同一条 public 记录；
 * ④ Perp K 线缓存仍可用（合并去重/排序 + 落盘形状）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as i18n from '../../src/app/i18n/apply.mjs';
import { I18N_DICT } from '../../src/app/i18n/dict.mjs';
import * as walletRecord from '../../src/domain/wallet/wallet-record.mjs';
import * as secretScan from '../../src/domain/wallet/secret-scan.mjs';
import * as walletSession from '../../src/domain/wallet/session.mjs';
import * as infraStorage from '../../src/infra/storage/index.mjs';
import * as stateCore from '../../src/app/store/state-core.mjs';
import * as stateShell from '../../src/app/store/state-shell.mjs';
import * as stateSurface from '../../src/app/store/state-surface.mjs';
import { createStatePublish } from '../../src/app/store/state-publish.mjs';
import { createTestHooks } from '../../src/app/composition/test-hooks.mjs';

// 迁移前（HEAD 6d9dd73 构建产物）的 `Object.keys(state).map(k => [k, typeof state[k]])` 快照。
const STATE_SHAPE = [
  ['wallets', 'object'], ['activeWalletId', 'object'], ['activeTab', 'string'], ['expandedSymbol', 'object'],
  ['showDustAssets', 'boolean'], ['lang', 'string'], ['currentLang', 'string'], ['pricesUpdatedAt', 'object'],
  ['liveTokens', 'object'], ['dynamicSolTokens', 'object'], ['favoriteTokenIds', 'object'], ['contacts', 'object'],
  ['pendingMnemonic', 'string'], ['vault', 'object'], ['vaultInitialized', 'boolean'], ['walletSecrets', 'object'],
  ['walletSecretLeaks', 'object'], ['walletLoadError', 'object'], ['swap', 'object'], ['limit', 'object'],
  ['staking', 'object'], ['perp', 'object'], ['mining', 'object'], ['txModal', 'object'], ['send', 'object'],
  ['receive', 'object'], ['wc', 'object'],
  ['WALLETS_STORAGE_KEY', 'string'], ['LEGACY_WALLETS_STORAGE_KEY', 'string'], ['CONTACTS_STORAGE_KEY', 'string'],
  ['FAV_TOKENS_STORAGE_KEY', 'string'], ['LIVE_TOKENS_STORAGE_KEY', 'string'], ['STAKING_METRICS_STORAGE_KEY', 'string'],
  ['PERP_SNAPSHOT_STORAGE_KEY', 'string'], ['DEFAULT_FAVORITE_TOKEN_IDS', 'object'], ['i18nDict', 'object'],
  ['t', 'function'], ['setLanguage', 'function'], ['applyLanguage', 'function'], ['onLanguageChange', 'function'],
  ['emitStateTopic', 'function'], ['getActiveWallet', 'function'], ['saveWallets', 'function'],
  ['saveWalletsDebounced', 'function'], ['loadWallets', 'function'], ['applyVaultSecrets', 'function'],
  ['stripVaultSecrets', 'function'], ['saveSwapPair', 'function'], ['loadSwapPair', 'function'],
  ['saveActiveSwapOrder', 'function'], ['loadActiveSwapOrder', 'function'], ['clearSavedSwapOrder', 'function'],
  ['loadContacts', 'function'], ['saveContacts', 'function'], ['loadFavoriteTokens', 'function'],
  ['saveFavoriteTokens', 'function'], ['loadCachedLiveTokens', 'function'], ['saveCachedLiveTokens', 'function'],
  ['loadCachedStakingMetrics', 'function'], ['saveCachedStakingMetrics', 'function'],
  ['saveCachedPerpSnapshot', 'function'], ['loadCachedPerpSnapshot', 'function'], ['getCachedPerpCandles', 'function'],
  ['putCachedPerpCandles', 'function'], ['mergePerpCandles', 'function'], ['flushPerpCandleDisk', 'function'],
  ['PERP_CANDLES_STORAGE_KEY', 'string'], ['toggleFavoriteTokenId', 'function'], ['normalizeWalletRecord', 'function'],
  ['recomputeWalletMpcAddresses', 'function'], ['syncWalletCompatBalances', 'function'],
  ['setWalletErc20Balance', 'function'], ['getWalletErc20Balance', 'function'],
  ['createEmptyNativeBalances', 'function'], ['initState', 'function']
];

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(String(key), String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

function fakeI18nDoc() {
  const node = (attrs, text = '') => {
    const map = { ...attrs };
    return {
      textContent: text,
      childElementCount: 0,
      getAttribute: (name) => (Object.prototype.hasOwnProperty.call(map, name) ? map[name] : null),
      hasAttribute: (name) => Object.prototype.hasOwnProperty.call(map, name),
      setAttribute: (name, value) => { map[name] = String(value); }
    };
  };
  const textEl = node({ 'data-i18n': 'nav.wallet' }, '资产');
  const titleEl = node({ 'data-i18n-title': 'onboard.cancelBtn' }, '');
  const doc = {
    documentElement: { lang: '' },
    querySelectorAll(selector) {
      if (selector === '[data-i18n]') return [textEl];
      if (selector === '[data-i18n-title]') return [titleEl];
      return [];
    }
  };
  return { doc, textEl, titleEl };
}

const notifySpy = vi.fn();
const walletDomain = Object.assign({}, walletRecord, secretScan);

function makeStateHarness() {
  const safeGet = (key) => {
    try { return globalThis.localStorage ? globalThis.localStorage.getItem(key) : null; } catch (_) { return null; }
  };
  const safeRemove = (key) => {
    try { if (globalThis.localStorage) globalThis.localStorage.removeItem(key); } catch (_) {}
  };
  const safeSet = (key, val) => {
    if (!globalThis.localStorage) return false;
    try { globalThis.localStorage.setItem(key, val); return true; } catch (_) { return false; }
  };
  const localStore = () => ({ get: safeGet, set: safeSet, remove: safeRemove });
  const persistJsonKey = (key, value) => { try { return safeSet(key, JSON.stringify(value)); } catch (_) { return false; } };
  const langListeners = [];
  const state = {
    wallets: [],
    activeWalletId: null,
    activeTab: 'wallet',
    lang: 'zh',
    currentLang: 'zh',
    liveTokens: [],
    favoriteTokenIds: [...stateSurface.DEFAULT_FAVORITE_TOKEN_IDS],
    contacts: [],
    walletSecrets: null,
    walletSecretLeaks: null,
    walletLoadError: null,
    vault: null,
    vaultInitialized: false,
    swap: { fromAssetId: 'nep141:wrap.near', toAssetId: 'nep141:sol.omft.near' },
    staking: {},
    perp: { markets: [], account: null, candles: [], orderbook: null },
    getActiveWallet() {
      return Array.isArray(this.wallets) && this.wallets.length
        ? (this.wallets.find((w) => w && w.id === this.activeWalletId) || this.wallets[0] || null)
        : null;
    }
  };
  const emitTopic = (topic) => notifySpy(topic);
  stateShell.bindStateShellHost({
    state,
    safeStorageSet: safeSet,
    LANG_STORAGE_KEY: 'near_ca_lang_v1',
    emitStateTopic: emitTopic,
    i18nDict: I18N_DICT,
    langListeners,
    getWalletSession: () => walletSession
  });
  const published = createStatePublish({
    state,
    keys: {
      WALLETS_STORAGE_KEY: 'near_ca_wallets_v1',
      CONTACTS_STORAGE_KEY: 'near_ca_contacts_v1',
      FAV_TOKENS_STORAGE_KEY: 'near_ca_fav_tokens_v1',
      PERP_SNAPSHOT_STORAGE_KEY: 'near_ca_perp_snapshot_v1',
      PERP_CANDLES_STORAGE_KEY: 'near_ca_perp_candles_v1',
      SWAP_PAIR_STORAGE_KEY: 'near_ca_swap_pair_v1',
      ACTIVE_SWAP_ORDER_STORAGE_KEY: 'near_ca_active_swap_order_v1',
      DEFAULT_FAVORITE_TOKEN_IDS: stateSurface.DEFAULT_FAVORITE_TOKEN_IDS
    },
    storage: (name, ...args) => (typeof infraStorage[name] === 'function' ? infraStorage[name](...args) : null),
    localStore,
    persistJsonKey,
    safeStorage: { get: safeGet, set: safeSet, remove: safeRemove },
    getWalletDomain: () => walletDomain,
    emitStateTopic: emitTopic,
    walletSessionFn: (name) => (typeof walletSession[name] === 'function' ? walletSession[name] : null),
    normalizeWalletRecord: stateCore.normalizeWalletRecord,
    t: (zh, en) => (state.lang === 'en' ? en : zh),
    getActiveWallet: () => state.getActiveWallet()
  });
  Object.assign(state, published, {
    applyLanguage: stateShell.applyLanguage,
    setLanguage: stateShell.setLanguage,
    onLanguageChange: stateShell.onLanguageChange,
    initState: stateShell.initState
  });
  return { state, langListeners };
}

globalThis.localStorage = createMemoryStorage();
const { state, langListeners } = makeStateHarness();

beforeEach(() => {
  globalThis.localStorage = createMemoryStorage();
  notifySpy.mockClear();
  langListeners.length = 0;
  state.lang = 'zh';
  state.currentLang = 'zh';
  state.wallets = [];
  state.activeWalletId = null;
  state.walletSecrets = null;
  state.walletSecretLeaks = null;
  state.walletLoadError = null;
  state.vault = null;
  state.vaultInitialized = false;
  state.contacts = [];
  state.liveTokens = [];
  state.favoriteTokenIds = [...stateSurface.DEFAULT_FAVORITE_TOKEN_IDS];
  state.perp.markets = [];
  state.perp.account = null;
  state.perp.candles = [];
  state.perp.orderbook = null;
});

describe('① state 发布面（键名 + 类型 + ESM 导出）', () => {
  it('75 个键与迁移前逐项一致，顺序不变', () => {
    const DYNAMIC_KEYS = ['toUserFriendlyError'];
    const actual = Object.keys(stateSurface.state).filter((key) => !DYNAMIC_KEYS.includes(key)).map((key) => [key, typeof stateSurface.state[key]]);
    expect(actual).toEqual(STATE_SHAPE);
    expect(actual).toHaveLength(75);
  });

  it('ESM 命名导出与 stateSurface.state 指向同一 state 对象', async () => {
    const reimported = await import('../../src/app/store/state-surface.mjs');
    const hooks = createTestHooks();
    expect(reimported.state).toBe(stateSurface.state);
    expect(hooks.state).toBe(stateSurface.state);
    expect(stateSurface.t).toBe(stateSurface.state.t);
    expect(stateSurface.getActiveWallet).toBe(stateSurface.state.getActiveWallet);
    expect(stateSurface.emitStateTopic).toBe(stateSurface.state.emitStateTopic);
    expect(stateSurface.applyLanguage).toBe(stateSurface.state.applyLanguage);
    expect(stateSurface.setLanguage).toBe(stateSurface.state.setLanguage);
    expect(stateSurface.initState).toBe(stateSurface.state.initState);
  });

  it('持久化方法确实由 state-publish 模块提供', () => {
    expect(typeof state.saveWallets).toBe('function');
    expect(typeof state.getCachedPerpCandles).toBe('function');
    expect(state.mergePerpCandles([{ t: 2, c: 2 }], [])).toHaveLength(1);
  });
});

describe('② 语言切换：逐项触发 I18N_DYNAMIC_VIEWS 并扫描 DOM', () => {
  it('两个通道各执行一次，data-i18n / data-i18n-title 真实写回', () => {
    const { doc, textEl, titleEl } = fakeI18nDoc();
    globalThis.document = doc;
    const listener = vi.fn();
    expect(state.onLanguageChange(listener)).toBe(true);

    expect(state.applyLanguage('en-US')).toBe('en');

    const channelCalls = {
      topic: notifySpy.mock.calls.filter((call) => call[0] === 'lang'),
      listener: listener.mock.calls
    };
    // 逐项（不是只数总数）：清单里每个视图的通道都必须恰好触发一次。
    for (const view of i18n.I18N_DYNAMIC_VIEWS) {
      expect(channelCalls[view.channel], view.id).toHaveLength(1);
    }
    expect(i18n.I18N_DYNAMIC_VIEWS.map((view) => view.channel)).toEqual(['topic', 'listener']);
    expect(listener).toHaveBeenCalledWith('en');
    expect(textEl.textContent).toBe('Assets');
    expect(titleEl.getAttribute('title')).toBe('Back');
    expect(doc.documentElement.lang).toBe('en');
    expect(state.lang).toBe('en');
    expect(state.currentLang).toBe('en');
    expect(globalThis.localStorage.getItem('near_ca_lang_v1')).toBe('en');
    delete globalThis.document;
  });

  it('切回中文同样逐项分发，且不新增监听器', () => {
    const { doc, textEl } = fakeI18nDoc();
    globalThis.document = doc;
    const listener = vi.fn();
    state.onLanguageChange(listener);
    notifySpy.mockClear();

    expect(state.setLanguage('zh-CN')).toBe('zh');

    for (const view of i18n.I18N_DYNAMIC_VIEWS) {
      const calls = view.channel === 'topic'
        ? notifySpy.mock.calls.filter((call) => call[0] === 'lang')
        : listener.mock.calls;
      expect(calls, view.id).toHaveLength(1);
    }
    expect(textEl.textContent).toBe('资产');
    expect(doc.documentElement.lang).toBe('zh-CN');
    delete globalThis.document;
  });
});

describe('③ 钱包持久化往返（写入 → 清内存 → 重读）', () => {
  it('saveWallets 写 near_ca_wallets_v1，loadWallets 读回同一条 public 记录', () => {
    state.wallets = [{
      id: 'w1',
      accountType: 'standard',
      name: 'Main',
      nearAddress: 'alice.near',
      evmAddress: '0x1111111111111111111111111111111111111111',
      solAddress: 'So11111111111111111111111111111111111111112'
    }];
    state.activeWalletId = 'w1';

    expect(state.saveWallets()).toBe(true);
    const raw = globalThis.localStorage.getItem('near_ca_wallets_v1');
    expect(raw).toBeTruthy();
    const written = JSON.parse(raw);
    expect(written.activeWalletId).toBe('w1');
    expect(written.wallets).toHaveLength(1);
    expect(written.wallets[0].mnemonic).toBeUndefined();

    state.wallets = [];
    state.activeWalletId = null;
    const loaded = state.loadWallets();
    expect(loaded.map((wallet) => wallet.id)).toEqual(['w1']);
    expect(state.activeWalletId).toBe('w1');
    expect(loaded[0].nearAddress).toBe('alice.near');
    expect(loaded[0].name).toBe('Main');
    expect(loaded[0].nearPrivateKey).toBeUndefined();
  });

  it('联系人 + 自选币往返（同一模块的其余持久化入口）', () => {
    state.contacts = [{ id: 'c1', name: 'Bob', address: 'bob.near', network: 'near', createdAt: '2026-01-01T00:00:00.000Z' }];
    expect(state.saveContacts()).toBe(true);
    state.contacts = [];
    expect(state.loadContacts().map((contact) => contact.address)).toEqual(['bob.near']);

    const first = state.toggleFavoriteTokenId('nep141:wrap.near');
    expect(first).toBe(false); // 默认自选里已有 wrap.near → 取消
    expect(state.toggleFavoriteTokenId('nep141:new-token.near')).toBe(true);
    const stored = JSON.parse(globalThis.localStorage.getItem('near_ca_fav_tokens_v1'));
    expect(stored[0]).toBe('nep141:new-token.near');
  });
});

describe('④ Perp K 线缓存（下沉后仍按同一形状工作）', () => {
  it('mergePerpCandles 去重、按时间升序、后者覆盖同时间戳', () => {
    const merged = state.mergePerpCandles(
      [{ t: 3, o: 1, h: 2, l: 1, c: 2, v: 1 }, { t: 1, o: 1, h: 2, l: 1, c: 2, v: 1 }],
      [{ t: 3, o: 1, h: 2, l: 1, c: 9, v: 2 }, { t: 2, o: 1, h: 2, l: 1, c: 5, v: 3 }],
      10
    );
    expect(merged.map((candle) => candle.t)).toEqual([1, 2, 3]);
    expect(merged[2].c).toBe(9);
  });

  it('putCachedPerpCandles 落盘为紧凑行 [t,o,h,l,c,v]', () => {
    state.putCachedPerpCandles('BTC', '15m', [{ t: 1000, o: 1, h: 2, l: 0.5, c: 1.5, v: 42 }]);
    expect(state.flushPerpCandleDisk()).toBe(true);
    const disk = JSON.parse(globalThis.localStorage.getItem('near_ca_perp_candles_v1'));
    expect(disk['BTC|15m'].d).toEqual([[1000, 1, 2, 0.5, 1.5, 42]]);
    expect(state.getCachedPerpCandles('BTC', '15m')[0].c).toBe(1.5);
  });
});

describe('createStatePublish 端口校验', () => {
  it('缺 state 直接抛错（不静默装配）', () => {
    expect(() => createStatePublish({})).toThrow('STATE_PUBLISH_STATE_REQUIRED');
  });
});
