/** Perp K-line L1/L2 cache & Perps snapshot persistence handlers for state-publish. */
export function createPerpsPublishHandlers({
  state,
  keys,
  safeGet,
  safeSet,
  getActiveWallet,
  getContracts
}) {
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
    saveCachedPerpSnapshot,
    loadCachedPerpSnapshot,
    getCachedPerpCandles,
    putCachedPerpCandles,
    mergePerpCandles,
    flushPerpCandleDisk
  };
}
