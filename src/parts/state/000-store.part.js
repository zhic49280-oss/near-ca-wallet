// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/state/*.part.js. Edit the parts, then run npm run build.
/**
 * NEAR Chain Abstraction Wallet - 存储键 / 存储读写 / 状态核心桥（经典脚本宿主）
 * Persists multi-chain wallets under 'near_ca_wallets_v1' (auto-migrating 'pearl_user_wallets_v4'),
 * contacts under 'near_ca_contacts_v1', and language under 'near_ca_lang_v1'.
 *
 * 钱包记录整形、余额兼容视图与主题广播的唯一实现已下沉到 `src/app/store/state-core.mjs`
 * （随 framework-ui.js 打包，求值时发布到 globalThis.NearCAStateCore）。本分片只保留三件事：
 *
 * 1) 存储键常量与 `safeStorageGet/Set/Remove`：state.js 是 index.html 第 9 个 defer 脚本，
 *    求值早于 framework-ui.js（第 11 个），首帧同步读语言必须不依赖 ESM → 只能留在旧分片；
 * 2) 加密引擎解析 `getCryptoEngine`：依赖拼接产物相对路径 `./crypto-engine.js`，
 *    以 getter 形态注入核心（核心只在宿主缺 `NearCACrypto` 时用它），不保留第二份解析；
 * 3) 惰性 delegate：首次调用才解析核心（宿主全局 → Node `safeRequire`），
 *    缺桥 fail-closed 抛可读错误，绝不回退到内置实现副本。
 *
 * Attaches to globalThis.NearCAState, window.NearCAState, globalThis.state, window.state, and module.exports.
 */
(function (root) {
  'use strict';

  const WALLETS_STORAGE_KEY = 'near_ca_wallets_v1';
  const LEGACY_WALLETS_STORAGE_KEY = 'pearl_user_wallets_v4';
  const CONTACTS_STORAGE_KEY = 'near_ca_contacts_v1';
  const LEGACY_CONTACTS_STORAGE_KEY = 'pearl_contacts_v1';
  const LANG_STORAGE_KEY = 'near_ca_lang_v1';
  const FAV_TOKENS_STORAGE_KEY = 'near_ca_fav_tokens_v1';
  const LIVE_TOKENS_STORAGE_KEY = 'near_ca_live_tokens_v1';
  const STAKING_METRICS_STORAGE_KEY = 'near_ca_staking_metrics_v3';
  const PERP_SNAPSHOT_STORAGE_KEY = 'near_ca_perp_snapshot_v1';
  // Dedicated K-line history cache (compact rows, not in STORAGE_TOPIC_MAP so writes never re-render PerpView)
  const PERP_CANDLES_STORAGE_KEY = 'near_ca_perp_candles_v1';
  const SWAP_PAIR_STORAGE_KEY = 'near_ca_swap_pair_v1';
  const ACTIVE_SWAP_ORDER_STORAGE_KEY = 'near_ca_active_swap_order_v1';
  const WC_PROJECT_ID_STORAGE_KEY = 'near_ca_wc_project_id';
  const LEGACY_WC_PROJECT_ID_KEY = 'pearl_wc_project_id';
  const DEFAULT_WC_PROJECT_ID = 'a1e691683a26f67375ef31ee654a1f49';

  const DEFAULT_FAVORITE_TOKEN_IDS = [
    'nep141:wrap.near',
    '1cs_v1:near:nep141:prl.omft.near',
    '1cs_v1:near:nep141:qtc.omft.near',
    'nep141:sol.omft.near',
    'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
    'nep141:hood-0x39dbed3a2bd333467115de45665cc57f813c4571.omft.near'
  ];

  const getGlobal = (k) => (typeof window !== 'undefined' && window[k]) || (typeof globalThis !== 'undefined' && globalThis[k]) || null;

  // 变量参数：分片单独被依赖巡航时 './app/store/state-core.mjs' 不存在，只能在拼接产物里按运行位置解析。
  function loadStateCoreModule(specifier) {
    try { return require(specifier); } catch (_) { return null; }
  }

  // 引擎解析留在旧分片（字面量相对路径随拼接产物解析），核心经注入拿到同一份实现。
  function getCryptoEngine() {
    return getGlobal('NearCACrypto') ||
      (typeof require === 'function' ? (function () { try { return require('./crypto-engine.js'); } catch (_) { return null; } })() : null);
  }

  let _stateCore = null;
  /**
   * 惰性解析唯一实现：宿主桥（浏览器，framework-ui.js 发布）优先，Node 旧单测直接加载同一 ESM 模块。
   * 两路都没有就抛可读错误——不允许旧分片再内置一份整形/广播实现。
   */
  function getStateCore() {
    if (_stateCore) return _stateCore;
    let core = getGlobal('NearCAStateCore');
    if (!core && typeof require === 'function') core = loadStateCoreModule('./app/store/state-core.mjs');
    if (!core) {
      throw new Error(
        '[state] NearCAStateCore bridge unavailable: 钱包记录整形与主题广播的唯一实现在 src/app/store/state-core.mjs（随 framework-ui.js 发布），旧分片不再保留副本；请先 npm run build。'
      );
    }
    if (typeof core.setCryptoEngineResolver === 'function') core.setCryptoEngineResolver(getCryptoEngine);
    _stateCore = core;
    return _stateCore;
  }

  function storageTopicOf(key) {
    const map = getStateCore().STORAGE_TOPIC_MAP;
    return map ? map[key] : undefined;
  }

  let _coreBridgeWarned = false;
  /**
   * 主题广播的治理在核心（三路降级 + 只 warn 一次）。这里只保证「广播绝不反向打断状态写入/语言切换」：
   * 核心未就位或形状不完整时仍然带主题名告警一次，而不是静默 no-op。
   */
  function emitStateTopic(topic = '*') {
    try {
      const core = getStateCore();
      if (typeof core.emitStateTopic === 'function') return core.emitStateTopic(topic);
      throw new Error('state core bridge lacks emitStateTopic');
    } catch (err) {
      if (!_coreBridgeWarned) {
        _coreBridgeWarned = true;
        console.warn('[state] topic notify bridge unavailable (core bridge unavailable, topic=' + topic + '): ' + (err && err.message ? err.message : err));
      }
    }
    return undefined;
  }

  function safeStorageGet(key) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        return localStorage.getItem(key);
      }
    } catch (_) {}
    return null;
  }

  function safeStorageRemove(key) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.removeItem === 'function') {
        localStorage.removeItem(key);
        const topic = storageTopicOf(key);
        if (topic) emitStateTopic(topic);
      }
    } catch (_) {}
  }

  function safeStorageSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.setItem === 'function') {
        localStorage.setItem(key, val);
        const topic = storageTopicOf(key);
        if (topic) emitStateTopic(topic);
        return true;
      }
    } catch (err) {
      const isQuota = err && (err.name === 'QuotaExceededError' || err.code === 22 || /quota/i.test(String(err.message || '')));
      if (isQuota && key !== LIVE_TOKENS_STORAGE_KEY && key !== PERP_SNAPSHOT_STORAGE_KEY && key !== PERP_CANDLES_STORAGE_KEY) {
        try {
          safeStorageRemove(LIVE_TOKENS_STORAGE_KEY);
          safeStorageRemove(STAKING_METRICS_STORAGE_KEY);
          safeStorageRemove(PERP_SNAPSHOT_STORAGE_KEY);
          safeStorageRemove(PERP_CANDLES_STORAGE_KEY);
          safeStorageRemove('near_ca_near_ft_icons_v1');
          localStorage.setItem(key, val);
          const topic = storageTopicOf(key);
          if (topic) emitStateTopic(topic);
          return true;
        } catch (_) {}
      }
    }
    return false;
  }

  // ============ 状态核心 delegate（唯一实现在 src/app/store/state-core.mjs，此处不得再写实现） ============

  function createEmptyNativeBalances() {
    return getStateCore().createEmptyNativeBalances();
  }

  function syncWalletCompatBalances(wallet) {
    return getStateCore().syncWalletCompatBalances(wallet);
  }

  function normalizeErc20Map(rawMap) {
    return getStateCore().normalizeErc20Map(rawMap);
  }

  function setWalletErc20Balance(wallet, chainKey, contractAddress, amount) {
    return getStateCore().setWalletErc20Balance(wallet, chainKey, contractAddress, amount);
  }

  function getWalletErc20Balance(wallet, chainKey, contractAddress) {
    return getStateCore().getWalletErc20Balance(wallet, chainKey, contractAddress);
  }

  function normalizeWalletRecord(raw) {
    return getStateCore().normalizeWalletRecord(raw);
  }

  function recomputeWalletMpcAddresses(wallet) {
    return getStateCore().recomputeWalletMpcAddresses(wallet);
  }
