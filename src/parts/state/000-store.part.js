// GENERATED FILE: assembled by scripts/build-parts.js from src/parts/state/*.part.js. Edit the parts, then run npm run build.
/**
 * NEAR Chain Abstraction Wallet - 存储键 / 存储读写 / 状态核心桥（经典脚本宿主）。
 * 键常量与 safeStorage* 必须首帧同步求值（state.js 是 index.html 第 9 个 defer，早于 framework-ui.js），因此留在
 * 本分片；钱包整形、余额视图与主题广播的唯一实现在 src/app/store/state-core.mjs，这里只做惰性 delegate。
 */
(function (root) {
  'use strict';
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
