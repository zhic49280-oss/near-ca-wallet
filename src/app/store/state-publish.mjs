/**
 * 钱包 / 联系人 / 自选 / 行情缓存 与 Perp K 线缓存的持久化装配（UI 层唯一实现）。
 *
 * 分工（旧分片 `src/parts/state/020-i18n-render.part.js` 只保留端口桥接、i18n 接线与 state 发布）：
 * - Infra 端口：`storage(name, ...args)` / `localStore()` / `persistJsonKey` / `safeStorage`
 *   由旧分片注入（浏览器读 `NearCAInfra`，Node 单测 require 同一份 ESM）。
 * - Domain 端口：`walletSessionFn` / `getWalletDomain` / `normalizeWalletRecord` 由旧分片注入，
 *   本模块不做任何“宽松回退”——缺桥时行为与迁移前逐字一致（fail-closed）。
 * - 宿主端口：`tokenRegistry` / `getContracts` / `getIntents` / `getActiveWallet` / `t` 注入，
 *   模块本身不读 DOM、不读 `window`、不碰私钥。
 *
 * 浏览器侧由 framework-ui（useWalletStore 的 side-effect import）在模块求值时发布
 * `__NEARCA_STATE_PUBLISH__`；旧分片按调用惰性取用，Node 旧单测直接 require 本文件。
 */
export const STATE_PUBLISH_BRIDGE_KEY = '__NEARCA_STATE_PUBLISH__';
/**
 * 装配持久化 API。返回对象的方法直接挂到 `NearCAState` 上，键名与迁移前一一对应。
 * 所有跨层能力（存储 / Domain 判定 / 全局注册表）都必须经 `ports` 传入。
 */
export function createStatePublish(ports = {}) {
  const state = ports.state;
  if (!state || typeof state !== 'object') throw new Error('STATE_PUBLISH_STATE_REQUIRED');
  const keys = ports.keys || {};
  const storage = typeof ports.storage === 'function' ? ports.storage : () => null;
  const localStore = typeof ports.localStore === 'function' ? ports.localStore : () => null;
  const persistJsonKey = typeof ports.persistJsonKey === 'function' ? ports.persistJsonKey : () => false;
  const safe = ports.safeStorage || {};
  const safeGet = typeof safe.get === 'function' ? safe.get : () => null;
  const safeSet = typeof safe.set === 'function' ? safe.set : () => false;
  const emitStateTopic = typeof ports.emitStateTopic === 'function' ? ports.emitStateTopic : () => {};
  const walletFn = typeof ports.walletSessionFn === 'function' ? ports.walletSessionFn : () => null;
  const getWalletDomain = typeof ports.getWalletDomain === 'function' ? ports.getWalletDomain : () => null;
  const normalizeWalletRecord = typeof ports.normalizeWalletRecord === 'function' ? ports.normalizeWalletRecord : () => null;
  const t = typeof ports.t === 'function' ? ports.t : (zh) => zh;
  const tokenRegistry = typeof ports.tokenRegistry === 'function' ? ports.tokenRegistry : () => null;
  const getContracts = typeof ports.getContracts === 'function' ? ports.getContracts : () => null;
  const getIntents = typeof ports.getIntents === 'function' ? ports.getIntents : () => null;
  const getActiveWallet = typeof ports.getActiveWallet === 'function' ? ports.getActiveWallet : () => null;

  // secret 错误只带稳定 code，绝不携带记录内容。
  function walletCodeError(code, detail) {
    const err = new Error(`${detail || 'wallet rejected'} (${code})`);
    err.code = code;
    err.leakPaths = [];
    return err;
  }
  let _saveWalletsTimer = null;
  function saveWallets() {
    if (_saveWalletsTimer && typeof clearTimeout === 'function') {
      clearTimeout(_saveWalletsTimer);
      _saveWalletsTimer = null;
    }
    // 载荷整形与“能否写盘/写哪些部分”全部由 Domain 判定；缺桥或载荷非法一律不写（fail-closed）。
    const buildPayload = walletFn('buildWalletStoragePayload');
    const decideSave = walletFn('decideWalletSave');
    const checkGuard = walletFn('checkWalletSecretGuard');
    const fw = getWalletDomain();
    const payload = buildPayload ? buildPayload({ wallets: state.wallets, activeWalletId: state.activeWalletId }) : null;
    const plan = payload && decideSave ? decideSave({
      vaultInitialized: Boolean(state.vaultInitialized),
      vaultAvailable: Boolean(state.vault),
      guardAvailable: Boolean(checkGuard && checkGuard(fw).available),
      vaultUnlocked: Boolean(state.vault && typeof state.vault.isUnlocked === 'function' && state.vault.isUnlocked()),
      secretWriteAvailable: Boolean(state.vault && typeof state.vault.writeSecretPayload === 'function')
    }) : null;
    if (!plan) {
      // Domain 缺桥：vault 模式一律拒绝（不能再有明文兜底）；旧明文模式保留既有纯文本写入路径。
      if (state.vaultInitialized) {
        console.error('[security] wallet save blocked: WALLET_SESSION_DOMAIN_UNAVAILABLE');
        return false;
      }
      return storage('writePlaintextWalletPayload', localStore(), { wallets: state.wallets || [], activeWalletId: state.activeWalletId })
        ?? persistJsonKey(keys.WALLETS_STORAGE_KEY, { wallets: state.wallets || [], activeWalletId: state.activeWalletId });
    }
    if (plan.allowed !== true) {
      console.error('[security] wallet save blocked:', plan.code || 'WALLET_SAVE_BLOCKED');
      return false;
    }
    if (plan.mode === 'vault') {
      try {
        const split = fw.splitWalletState(payload);
        return storage('writeVaultWalletSplit', localStore(), {
          publicState: split.publicState,
          secretPayload: split.secretPayload,
          writeSecret: plan.writeSecret === true,
          writeSecretPayload: (secret) => state.vault.writeSecretPayload(secret)
        });
      } catch (err) {
        // vault 模式下任何拆分/序列化失败都不回退明文存储：payload 可能仍含 secret（fail-closed）。
        console.error('[security] wallet split rejected, plaintext fallback skipped:', (err && err.code) || err);
        return false;
      }
    }
    return storage('writePlaintextWalletPayload', localStore(), payload) ?? persistJsonKey(keys.WALLETS_STORAGE_KEY, payload);
  }
  function saveWalletsDebounced(delayMs = 250) {
    if (typeof setTimeout !== 'function') { saveWallets(); return; }
    if (_saveWalletsTimer) clearTimeout(_saveWalletsTimer);
    _saveWalletsTimer = setTimeout(() => { _saveWalletsTimer = null; saveWallets(); }, delayMs);
  }
  function loadWallets() {
    state.walletLoadError = null;
    // 每次读取都以存储为准：先复位内存 wallet，任何拒绝/不完整/不可用路径都不能保留旧 secret。
    state.wallets = [];
    state.walletSecrets = null;
    const snap = storage('readWalletSnapshot', localStore()) || {};
    const fw = getWalletDomain();
    const planLoad = walletFn('planWalletLoad');
    const plan = planLoad ? planLoad({
      vaultInitialized: Boolean(state.vaultInitialized),
      hasVaultBlob: Boolean(snap.hasVaultBlob),
      hasPublicBlob: Boolean(snap.hasPublicBlob),
      splitAvailable: Boolean(fw && typeof fw.splitWalletState === 'function'),
      hasPrimaryBlob: snap.hasPrimaryBlob === true,
      hasLegacyBlob: snap.hasLegacyBlob === true
    }) : { source: 'rejected', code: 'WALLET_SESSION_DOMAIN_UNAVAILABLE' };
    // 来源不明或 public 状态无法安全拆分 → 直接拒绝；不回退原始 JSON，也不装配（fail-closed）。
    if (plan.source === 'rejected') throw walletCodeError(plan.code, 'wallet load plan rejected');
    if (plan.source === 'vault_public') {
      const publicState = storage('splitPublicWalletState', (raw) => fw.splitWalletState(raw), snap.publicRaw);
      state.wallets = publicState ? publicState.wallets : [];
      state.activeWalletId = publicState ? publicState.activeWalletId : null;
      state.walletSecrets = null;
      return state.wallets;
    }
    const migratedFromLegacy = plan.migratedFromLegacy === true;
    const rawJson = storage('selectWalletRaw', snap, plan.source);
    let parsed = storage('parseWalletPayload', rawJson, plan.parseLegacy === true);
    // 字段型秘密 fail-closed：旧明文里的 mnemonic / 各链私钥无法在同步读取里安全拆进 vault，
    // 绝不允许经 normalizeWalletRecord 装配进 NearCAState；旧明文保持原样，供下次 vault 迁移重试。
    if (parsed) {
      const requireGuard = walletFn('requireWalletSecretGuard');
      if (!requireGuard) throw walletCodeError('WALLET_SESSION_DOMAIN_UNAVAILABLE', 'wallet secret guard unavailable');
      requireGuard(fw);
      fw.assertNoSecretFieldLeaks(parsed, { code: 'WALLET_LEGACY_SECRETS_BLOCKED', label: 'legacy wallet state' });
    }
    // 值级残留扫描同样 fail-closed：预算耗尽时 Domain 抛 WALLET_SECRET_SCAN_INCOMPLETE，读取整体失败。
    const leakPaths = parsed ? fw.findSecretLeaks(parsed, { keys: false }) : [];
    if (leakPaths.length > 0) {
      state.walletSecretLeaks = leakPaths;
      console.error('[security] wallet state embeds secret values at:', leakPaths.join(', '));
      parsed = fw.scrubSecretLeaks(parsed, leakPaths);
    } else {
      state.walletSecretLeaks = null;
    }
    // 渲染前的状态归一化（public 投影 / 去重 / activeWalletId 修正）在 Domain 层；
    // 缺桥或投影能力缺失时拒绝装配，绝不把原始记录塞进 NearCAState。
    const buildIndex = walletFn('buildPublicWalletIndex');
    const shouldPersist = walletFn('shouldPersistAfterLoad');
    const rawList = storage('walletRecordsOf', parsed) || [];
    const index = buildIndex ? buildIndex({
      records: rawList,
      requestedActiveId: storage('requestedWalletIdOf', parsed),
      normalizeRecord: normalizeWalletRecord,
      toPublicRecord: fw.splitWalletRecord
    }) : null;
    if (!index || typeof shouldPersist !== 'function') throw walletCodeError('WALLET_SESSION_DOMAIN_UNAVAILABLE', 'wallet public index unavailable');
    state.wallets = index.wallets;
    state.activeWalletId = index.activeWalletId;
    const persist = shouldPersist({ migratedFromLegacy, selfHealed: index.selfHealed, walletCount: state.wallets.length });
    if (persist && saveWallets() && migratedFromLegacy) storage('pruneLegacyWalletBlob', localStore());
    return state.wallets;
  }
  function applyVaultSecrets(secretPayload) {
    const fw = getWalletDomain();
    if (!fw || typeof fw.mergeWalletState !== 'function' || !secretPayload) return false;
    try {
      const merged = fw.mergeWalletState({ wallets: state.wallets, activeWalletId: state.activeWalletId }, secretPayload);
      state.wallets = merged.wallets;
      state.activeWalletId = merged.activeWalletId || state.activeWalletId;
      state.walletSecrets = secretPayload;
      return true;
    } catch (_) { return false; }
  }
  function stripVaultSecrets() {
    const fw = getWalletDomain();
    if (!fw || typeof fw.splitWalletState !== 'function') return false;
    try {
      const split = fw.splitWalletState({ wallets: state.wallets, activeWalletId: state.activeWalletId });
      state.wallets = split.publicState.wallets;
      state.activeWalletId = split.publicState.activeWalletId || null;
      state.walletSecrets = null;
      return true;
    } catch (_) { return false; }
  }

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
    // 冷启动 SWR：先把缓存里的 DEX 价格回填到静态目录，再决定有没有可展示的列表。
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
      const pools = (contracts && Array.isArray(contracts.STAKING_POOLS)) ? contracts.STAKING_POOLS : null;
      if (pools) {
        storage('applyStakingMetricsToPools', pools, cache.byId);
        if (!state.staking.pools) state.staking.pools = pools;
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
  // 分键读写/迁移全在 Infra（caches.mjs）；这里只做 state 赋值与 'swap' 主题广播，保持旧渲染时序。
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

  // ===== Perp K-line history cache: L1 in-memory LRU + L2 dedicated compact storage key =====
  const PERP_CANDLE_MEM_MAX_KEYS = 24;
  const PERP_CANDLE_MEM_MAX_BARS = 1000;
  const PERP_CANDLE_DISK_MAX_KEYS = 15;
  const PERP_CANDLE_DISK_MAX_BARS = 240;
  const PERP_CANDLE_TTL_MS = 24 * 3600_000;
  const _perpCandleMem = new Map();
  const _perpCandleDirty = new Set();
  let _perpCandleDiskTimer = null;
  let _perpCandleDiskDueAt = 0;
  let _perpCandleFlushHookBound = false;
  function perpCandleKey(coin, interval) {
    return `${String(coin || '')}|${String(interval || '15m')}`;
  }
  function mergePerpCandles(base, incoming, maxBars = PERP_CANDLE_MEM_MAX_BARS) {
    const byT = new Map();
    const push = (list) => {
      if (!Array.isArray(list)) return;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c) continue;
        const tNum = Number(c.t);
        const close = Number(c.c);
        if (!Number.isFinite(tNum) || !Number.isFinite(close) || close <= 0) continue;
        byT.set(tNum, c);
      }
    };
    push(base);
    push(incoming);
    const out = Array.from(byT.values()).sort((a, b) => Number(a.t) - Number(b.t));
    const cap = Math.max(2, Number(maxBars) || PERP_CANDLE_MEM_MAX_BARS);
    return out.length > cap ? out.slice(out.length - cap) : out;
  }
  function readPerpCandleDisk() {
    try {
      const raw = safeGet(keys.PERP_CANDLES_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) { return {}; }
  }
  function flushPerpCandleDisk() {
    if (_perpCandleDiskTimer) { clearTimeout(_perpCandleDiskTimer); _perpCandleDiskTimer = null; }
    _perpCandleDiskDueAt = 0;
    if (_perpCandleDirty.size === 0) return true;
    try {
      const disk = readPerpCandleDisk();
      _perpCandleDirty.forEach((key) => {
        const entry = _perpCandleMem.get(key);
        if (!entry || !Array.isArray(entry.candles) || entry.candles.length === 0) return;
        disk[key] = {
          u: entry.updatedAt,
          d: entry.candles.slice(-PERP_CANDLE_DISK_MAX_BARS).map((c) => [
            Number(c.t), Number(c.o), Number(c.h), Number(c.l), Number(c.c), Number.isFinite(Number(c.v)) ? Number(c.v) : 0
          ])
        };
      });
      _perpCandleDirty.clear();
      const trimmed = Object.entries(disk)
        .filter(([, v]) => v && Array.isArray(v.d))
        .sort((a, b) => Number(b[1].u || 0) - Number(a[1].u || 0))
        .slice(0, PERP_CANDLE_DISK_MAX_KEYS);
      return safeSet(keys.PERP_CANDLES_STORAGE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
    } catch (_) {
      return false;
    }
  }
  function schedulePerpCandleDiskFlush(delayMs = 400) {
    const hasWindow = typeof window !== 'undefined' && window && typeof setTimeout === 'function';
    if (!hasWindow) { flushPerpCandleDisk(); return; }
    if (!_perpCandleFlushHookBound && typeof window.addEventListener === 'function') {
      _perpCandleFlushHookBound = true;
      try { window.addEventListener('pagehide', () => { flushPerpCandleDisk(); }); } catch (_) {}
    }
    const dueAt = Date.now() + delayMs;
    if (_perpCandleDiskTimer && _perpCandleDiskDueAt && _perpCandleDiskDueAt <= dueAt) return;
    if (_perpCandleDiskTimer) clearTimeout(_perpCandleDiskTimer);
    _perpCandleDiskDueAt = dueAt;
    _perpCandleDiskTimer = setTimeout(() => { _perpCandleDiskTimer = null; flushPerpCandleDisk(); }, delayMs);
    if (_perpCandleDiskTimer && typeof _perpCandleDiskTimer.unref === 'function') _perpCandleDiskTimer.unref();
  }
  // opts.merge: merge with cached history (incremental tail / backfill); opts.lazy: realtime tick (slow disk flush)
  function putCachedPerpCandles(coin, interval, candles, opts = {}) {
    if (!coin || !Array.isArray(candles) || candles.length === 0) return null;
    const key = perpCandleKey(coin, interval);
    const prev = opts.merge ? getCachedPerpCandles(coin, interval) : null;
    const list = mergePerpCandles(prev || [], candles);
    if (list.length === 0) return null;
    _perpCandleMem.delete(key);
    _perpCandleMem.set(key, { updatedAt: Date.now(), candles: list });
    while (_perpCandleMem.size > PERP_CANDLE_MEM_MAX_KEYS) {
      const oldestKey = _perpCandleMem.keys().next().value;
      _perpCandleMem.delete(oldestKey);
    }
    _perpCandleDirty.add(key);
    schedulePerpCandleDiskFlush(opts.lazy ? 10_000 : 400);
    return list;
  }

  let _perpSnapshotObSavedAt = 0;
  function saveCachedPerpSnapshot({
    markets, account, accountAddr, candles, candleCoin, candleInterval, orderbook, orderbookCoin
  } = {}) {
    try {
      if (Array.isArray(candles) && candles.length > 0 && candleCoin) {
        putCachedPerpCandles(candleCoin, String(candleInterval || state.perp.chartInterval || '15m'), candles);
      }
      const hasMarkets = Array.isArray(markets) && markets.length > 0;
      const addrKey = String(accountAddr || (account && account.user) || '').trim().toLowerCase();
      const hasAccount = Boolean(account && typeof account === 'object' && addrKey);
      // Orderbook-only snapshots are throttled: they are a cold-start hint, not live data.
      const hasOrderbook = Boolean(orderbook && typeof orderbook === 'object' && orderbookCoin)
        && (hasMarkets || hasAccount || (Date.now() - _perpSnapshotObSavedAt) >= 15_000);
      if (!hasMarkets && !hasAccount && !hasOrderbook) return true;
      let existing = {};
      const raw = safeGet(keys.PERP_SNAPSHOT_STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') existing = parsed;
        } catch (_) {}
      }
      // Legacy candle slots now live in PERP_CANDLES_STORAGE_KEY
      if (existing.candlesCache) delete existing.candlesCache;
      if (hasMarkets) {
        existing.marketsUpdatedAt = Date.now();
        const numOrNull = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
        existing.markets = markets.slice(0, 350).map((m) => ({
          index: Number(m.index), name: String(m.name || ''), baseSymbol: String(m.baseSymbol || ''),
          pairLabel: String(m.pairLabel || ''), dex: String(m.dex || ''), category: String(m.category || 'crypto'),
          szDecimals: Number(m.szDecimals) || 0, maxLeverage: Number(m.maxLeverage) || 20,
          onlyIsolated: Boolean(m.onlyIsolated), markPx: numOrNull(m.markPx), midPx: numOrNull(m.midPx),
          prevDayPx: numOrNull(m.prevDayPx), priceChange24h: numOrNull(m.priceChange24h),
          change24hPct: numOrNull(m.change24hPct), fundingRate: numOrNull(m.fundingRate),
          openInterest: numOrNull(m.openInterest),
          dayNtlVlm: Number.isFinite(Number(m.dayNtlVlm)) ? Number(m.dayNtlVlm) : 0
        }));
      }
      if (hasAccount) {
        const byAddr = (existing.accountsByAddr && typeof existing.accountsByAddr === 'object') ? { ...existing.accountsByAddr } : {};
        byAddr[addrKey] = {
          updatedAt: Date.now(),
          account: { ...account, fills: Array.isArray(account.fills) ? account.fills.slice(0, 20) : [] }
        };
        const sortedAddrs = Object.entries(byAddr)
          .sort((a, b) => Number(b[1] && b[1].updatedAt || 0) - Number(a[1] && a[1].updatedAt || 0))
          .slice(0, 3);
        existing.accountsByAddr = Object.fromEntries(sortedAddrs);
      }
      if (hasOrderbook) {
        _perpSnapshotObSavedAt = Date.now();
        existing.orderbook = { updatedAt: Date.now(), coin: String(orderbookCoin), ob: orderbook };
      }
      return safeSet(keys.PERP_SNAPSHOT_STORAGE_KEY, JSON.stringify(existing));
    } catch (_) {
      return false;
    }
  }
  function loadCachedPerpSnapshot(walletAddr = '') {
    try {
      const raw = safeGet(keys.PERP_SNAPSHOT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const now = Date.now();
      if (
        (!Array.isArray(state.perp.markets) || state.perp.markets.length === 0) &&
        Array.isArray(parsed.markets) &&
        parsed.markets.length > 0 &&
        (!parsed.marketsUpdatedAt || (now - Number(parsed.marketsUpdatedAt) <= 7 * 86400_000))
      ) {
        state.perp.markets = parsed.markets;
      }
      const activeW = getActiveWallet();
      const contractsRef = getContracts();
      const activeEvmAddr = activeW
        ? (contractsRef && typeof contractsRef.resolveWalletEvmSender === 'function'
            ? contractsRef.resolveWalletEvmSender(activeW)
            : (activeW.evmPrivateKey ? (activeW.evmAddress || activeW.mpcEvmAddress) : (activeW.mpcEvmAddress || activeW.evmAddress)))
        : '';
      const targetAddr = String(walletAddr || activeEvmAddr || '').trim().toLowerCase();
      if (!state.perp.account && targetAddr && parsed.accountsByAddr && typeof parsed.accountsByAddr === 'object') {
        const entry = parsed.accountsByAddr[targetAddr];
        if (entry && entry.account && (!entry.updatedAt || (now - Number(entry.updatedAt) <= 24 * 3600_000))) {
          state.perp.account = entry.account;
        }
      }
      const curCoin = String(state.perp.selectedCoin || 'BTC');
      const curIv = String(state.perp.chartInterval || '15m');
      if ((!Array.isArray(state.perp.candles) || state.perp.candles.length === 0)) {
        const cachedCandles = getCachedPerpCandles(curCoin, curIv);
        if (cachedCandles) state.perp.candles = cachedCandles;
      }
      if (!state.perp.orderbook && parsed.orderbook && parsed.orderbook.coin === curCoin && parsed.orderbook.ob) {
        if (!parsed.orderbook.updatedAt || (now - Number(parsed.orderbook.updatedAt) <= 24 * 3600_000)) {
          state.perp.orderbook = parsed.orderbook.ob;
        }
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }
  function getCachedPerpCandles(coin, interval = '15m') {
    if (!coin) return null;
    const key = perpCandleKey(coin, interval || '15m');
    const now = Date.now();
    const mem = _perpCandleMem.get(key);
    if (mem && Array.isArray(mem.candles) && mem.candles.length > 0) {
      if (now - Number(mem.updatedAt || 0) <= PERP_CANDLE_TTL_MS) return mem.candles;
      _perpCandleMem.delete(key);
    }
    try {
      const disk = readPerpCandleDisk();
      const entry = disk[key];
      if (entry && Array.isArray(entry.d) && entry.d.length > 0 && (now - Number(entry.u || 0) <= PERP_CANDLE_TTL_MS)) {
        const list = mergePerpCandles([], entry.d.map((r) => ({
          t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5])
        })));
        if (list.length > 0) {
          _perpCandleMem.set(key, { updatedAt: Number(entry.u) || now, candles: list });
          return list;
        }
      }
    } catch (_) {}
    try {
      // Legacy fallback: older builds kept 64-bar slots inside the perp snapshot
      const raw = safeGet(keys.PERP_SNAPSHOT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const entry = parsed && parsed.candlesCache && parsed.candlesCache[key];
      if (!entry || !Array.isArray(entry.candles) || entry.candles.length === 0) return null;
      if (entry.updatedAt && (now - Number(entry.updatedAt) > PERP_CANDLE_TTL_MS)) return null;
      return entry.candles;
    } catch (_) {
      return null;
    }
  }
  return {
    saveWallets, saveWalletsDebounced, loadWallets, applyVaultSecrets, stripVaultSecrets,
    loadContacts, saveContacts, loadFavoriteTokens, saveFavoriteTokens,
    loadCachedLiveTokens, saveCachedLiveTokens, loadCachedStakingMetrics, saveCachedStakingMetrics,
    toggleFavoriteTokenId, saveSwapPair, loadSwapPair, getActiveSwapOrderStorageKey,
    saveActiveSwapOrder, loadActiveSwapOrder, clearSavedSwapOrder,
    saveCachedPerpSnapshot, loadCachedPerpSnapshot, getCachedPerpCandles,
    putCachedPerpCandles, mergePerpCandles, flushPerpCandleDisk
  };
}
const statePublish = Object.freeze({ createStatePublish });
// 旧分片（src/parts，经典脚本）没有 import，只能同步取全局桥；
// 键名不用 NearCA* 前缀，避免和框架命名空间（bundle 顶层会覆盖 NearCAFramework）打架。
if (typeof globalThis !== 'undefined') {
  globalThis[STATE_PUBLISH_BRIDGE_KEY] = statePublish;
}
export default statePublish;
