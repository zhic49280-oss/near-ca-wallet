  // ==================== Perpetual Futures (Hyperliquid) Controller ====================

  // Perps 纯计算/状态逻辑在 Domain（src/domain/perps/*.mjs），旧分片只留 DOM 渲染与中英文案：
  // 浏览器走 NearCAFramework 平铺函数 / globalThis.NearCAExecution.perps 桥接；Node 单测 safeRequire
  // 真实 Domain 模块；都缺失时显式回退旧实现并一次性 console.warn，绝不静默吞掉。
  let _perpsDomainCache;
  const _perpsDomainWarned = {};
  function getPerpsDomain() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const fw = host && host.NearCAFramework;
    if (fw && typeof fw.computePerpOrderQuote === 'function') return (_perpsDomainCache = fw);
    const bridge = host && host.NearCAExecution && host.NearCAExecution.perps;
    if (bridge && typeof bridge.computePerpOrderQuote === 'function') return (_perpsDomainCache = bridge);
    const mod = safeRequire('./domain/perps/index.mjs');
    return (_perpsDomainCache = mod && typeof mod.computePerpOrderQuote === 'function' ? mod : null);
  }
  function perpDomainFn(name) {
    const domain = getPerpsDomain();
    if (domain && typeof domain[name] === 'function') return domain[name];
    if (!_perpsDomainWarned[name]) {
      _perpsDomainWarned[name] = true;
      console.warn(`[perps] Domain ${name} unavailable; using legacy fallback`);
    }
    return null;
  }

  let _perpQuoteTimer = null;
  const PERP_FAV_STORAGE_KEY = 'near_ca_perp_favorites_v1';
  const PERP_INTERVALS_STORAGE_KEY = 'near_ca_perp_intervals_v1';
  const HL_VALID_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '8h', '12h', '1d', '3d', '1w', '1M'];
  const DEFAULT_PINNED_INTERVALS = ['5m', '15m', '1h', '4h', '1d'];
  let _perpIntervalPrefsLoaded = false;

  function sanitizePinnedIntervals(list) {
    const fn = perpDomainFn('sanitizePinnedIntervals');
    return fn ? fn(list) : [...DEFAULT_PINNED_INTERVALS];
  }

  function loadPerpIntervalPrefs() {
    const st = getState();
    _perpIntervalPrefsLoaded = true;
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
        const raw = localStorage.getItem(PERP_INTERVALS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            st.perp.pinnedIntervals = sanitizePinnedIntervals(parsed.pinned);
            const active = String(parsed.active || '');
            if (HL_VALID_INTERVALS.includes(active)) {
              st.perp.chartInterval = active;
            }
          }
        }
      }
    } catch (_) {}
    st.perp.pinnedIntervals = sanitizePinnedIntervals(st.perp.pinnedIntervals);
    if (!HL_VALID_INTERVALS.includes(String(st.perp.chartInterval || ''))) {
      st.perp.chartInterval = '15m';
    }
    return {
      pinned: st.perp.pinnedIntervals,
      active: st.perp.chartInterval
    };
  }

  function savePerpIntervalPrefs() {
    const st = getState();
    const pinned = sanitizePinnedIntervals(st.perp.pinnedIntervals);
    const active = HL_VALID_INTERVALS.includes(String(st.perp.chartInterval || ''))
      ? String(st.perp.chartInterval)
      : '15m';
    st.perp.pinnedIntervals = pinned;
    st.perp.chartInterval = active;
    try {
      if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        localStorage.setItem(PERP_INTERVALS_STORAGE_KEY, JSON.stringify({ pinned, active }));
      }
    } catch (_) {}
    return { pinned, active };
  }

  function getPerpIntervalLabel(iv) {
    const clean = String(iv || '15m');
    const zhFallback = {
      '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分',
      '1h': '1时', '2h': '2时', '4h': '4时', '8h': '8时', '12h': '12时',
      '1d': '1日', '3d': '3日', '1w': '1周', '1M': '1月'
    };
    const st = getState();
    const dict = st && st.i18nDict && st.i18nDict[st.lang === 'en' ? 'en' : 'zh'];
    const key = `perp.iv${clean}`;
    if (dict && typeof dict[key] === 'string') return dict[key];
    return st && st.lang === 'en' ? clean : (zhFallback[clean] || clean);
  }

  function openPerpIntervalSheet() {
    const st = getState();
    if (!_perpIntervalPrefsLoaded) loadPerpIntervalPrefs();
    st.perp.editingIntervals = false;
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
    openSheet('sheet-perp-intervals');
  }

  function togglePerpIntervalEditMode() {
    const st = getState();
    st.perp.editingIntervals = !st.perp.editingIntervals;
    if (!st.perp.editingIntervals) {
      savePerpIntervalPrefs();
    }
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
  }

  function handlePerpIntervalPick(interval) {
    const st = getState();
    const iv = String(interval || '');
    if (!HL_VALID_INTERVALS.includes(iv)) return;
    if (st.perp.editingIntervals) {
      const toggle = perpDomainFn('togglePinnedPerpInterval');
      const res = toggle ? toggle({ pinned: st.perp.pinnedIntervals, interval: iv }) : { ok: false, code: 'invalid', pinned: st.perp.pinnedIntervals };
      if (!res.ok) {
        if (res.code === 'min') showToast(t('至少保留 1 个常用周期', 'Keep at least 1 pinned interval'));
        else if (res.code === 'max') showToast(t('最多保留 5 个常用周期', 'Up to 5 pinned intervals'));
        return;
      }
      st.perp.pinnedIntervals = res.pinned;
      savePerpIntervalPrefs();
      if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
      if (typeof renderPerpView === 'function') renderPerpView();
      return;
    }
    if (typeof setPerpChartInterval === 'function') setPerpChartInterval(iv);
    closeAllSheets();
  }

  // 自选（Watchlist）单源：浏览器由 Preact 层（usePerpFavorites + domain/perps/favorites.mjs）接管，旧分片仅在无框架环境保留等价读写。
  function getPerpFavoritesApi() {
    const fw = typeof globalThis !== 'undefined' ? globalThis.NearCAFramework : null;
    return fw && fw.perpFavorites && typeof fw.perpFavorites.read === 'function' ? fw.perpFavorites : null;
  }

  function getPerpFavoriteCoins() {
    const api = getPerpFavoritesApi();
    if (api) return api.read();
    const st = getState();
    try {
      const parsed = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(PERP_FAV_STORAGE_KEY) || 'null') : null;
      if (Array.isArray(parsed)) st.perp.favoriteCoins = parsed.map((x) => String(x));
    } catch (_) {}
    if (!Array.isArray(st.perp.favoriteCoins)) st.perp.favoriteCoins = ['BTC', 'ETH', 'SOL', 'HYPE', 'xyz:CRCL'];
    return st.perp.favoriteCoins;
  }

  function savePerpFavoriteCoins(list) {
    const api = getPerpFavoritesApi();
    if (api) return api.write(list);
    const normalize = perpDomainFn('normalizePerpFavorites');
    const clean = normalize ? normalize(list) : Array.from(new Set((Array.isArray(list) ? list : []).map((x) => String(x)).filter(Boolean)));
    getState().perp.favoriteCoins = clean;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(PERP_FAV_STORAGE_KEY, JSON.stringify(clean));
    } catch (_) {}
    return clean;
  }

  function togglePerpFavorite(coin) {
    const c = String(coin || '').trim();
    if (!c) return;
    const api = getPerpFavoritesApi();
    if (api) {
      api.toggle(c);
    } else {
      const toggle = perpDomainFn('togglePerpFavoriteCoin');
      const res = toggle ? toggle({ favorites: getPerpFavoriteCoins(), coin: c }) : { list: Array.from(new Set([...getPerpFavoriteCoins(), c])) };
      savePerpFavoriteCoins(res.list);
    }
    renderPerpView();
    if ($('sheet-perp-markets')?.classList?.contains('open') && typeof renderPerpMarketsSheet === 'function') renderPerpMarketsSheet();
  }

  function toggleCurrentPerpFavorite() {
    const coin = (getState().perp && getState().perp.selectedCoin) || 'BTC';
    togglePerpFavorite(coin);
  }

  function formatPerpDisplayPair(coin) {
    const hl = getHyperliquid();
    if (hl && typeof hl.formatPerpPairName === 'function') return hl.formatPerpPairName(coin);
    const s = String(coin || '').trim();
    const base = s.includes(':') ? s.split(':').slice(1).join(':') : s;
    return base ? `${base}-USDC` : '--';
  }

  function extractPerpDexBadge(coin) {
    const hl = getHyperliquid();
    if (hl && typeof hl.extractPerpDexTag === 'function') return hl.extractPerpDexTag(coin);
    const s = String(coin || '').trim();
    const idx = s.indexOf(':');
    return idx > 0 ? s.slice(0, idx) : '';
  }

  function getSelectedPerpMarket() {
    const st = getState();
    const list = Array.isArray(st.perp && st.perp.markets) ? st.perp.markets : [];
    const coin = String((st.perp && st.perp.selectedCoin) || 'BTC');
    return list.find((m) => m.name === coin) || list[0] || null;
  }

  function resolvePerpMarginBounds(market) {
    const st = getState();
    const resolveBounds = perpDomainFn('resolvePerpLeverageBounds');
    const clampLev = perpDomainFn('clampPerpLeverage');
    const bounds = resolveBounds
      ? resolveBounds({ maxLeverage: market ? market.maxLeverage : null, onlyIsolated: Boolean(market && market.onlyIsolated), fallbackMaxLeverage: market ? 20 : 50 })
      : { maxLev: market ? (Number(market.maxLeverage) || 20) : 50, onlyIsolated: Boolean(market && market.onlyIsolated) };
    if (bounds.onlyIsolated) st.perp.marginMode = 'isolated';
    st.perp.leverage = clampLev ? clampLev(st.perp.leverage, bounds.maxLev) : Math.max(1, Math.min(bounds.maxLev, Number(st.perp.leverage) || 1));
    return { maxLev: bounds.maxLev, onlyIso: bounds.onlyIsolated };
  }

  function formatPerpPx(val) {
    const fn = perpDomainFn('formatPerpPx');
    return fn ? fn(val) : '--';
  }

  function getPerpBaseCoinSymbol(coin) {
    const base = formatPerpDisplayPair(coin || 'BTC').split('-')[0];
    return base || 'BTC';
  }

  function syncPerpInputUnitUI() {
    const st = getState();
    const unit = (st.perp && st.perp.inputUnit === 'coin') ? 'coin' : 'margin';
    const market = getSelectedPerpMarket();
    const baseCoin = getPerpBaseCoinSymbol(market ? market.name : (st.perp && st.perp.selectedCoin));
    const unitBtn = $('btn-perp-input-unit');
    if (unitBtn) {
      unitBtn.textContent = unit === 'coin' ? `${baseCoin} ▾` : 'USDC ▾';
    }
    const inp = $('perp-margin-input');
    if (inp) {
      if (unit === 'coin') {
        inp.removeAttribute('data-i18n-placeholder');
        inp.placeholder = t(`数量 (${baseCoin})`, `Size (${baseCoin})`);
      } else {
        inp.setAttribute('data-i18n-placeholder', 'perp.marginInputLabel');
        inp.placeholder = t('保证金 (USDC)', 'Margin (USDC)');
      }
    }
  }

  function togglePerpInputUnit() {
    const st = getState();
    const nextUnit = (st.perp && st.perp.inputUnit === 'coin') ? 'margin' : 'coin';
    st.perp.inputUnit = nextUnit;
    st.perp.marginInput = '';
    st.perp.errorMsg = '';
    const inp = $('perp-margin-input');
    if (inp) inp.value = '';
    if (typeof clearPerpPctDots === 'function') clearPerpPctDots();
    syncPerpInputUnitUI();
    if (typeof evaluatePerpOrderUI === 'function') evaluatePerpOrderUI(false);
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
  }

  function evaluatePerpOrderState(override = {}) {
    const st = getState();
    const hl = getHyperliquid();
    const market = override.market !== undefined ? override.market : getSelectedPerpMarket();
    const acct = override.account !== undefined ? override.account : st.perp.account;
    const side = override.side || st.perp.side || 'long';
    const isBuy = side === 'long';
    const orderType = override.orderType || st.perp.orderType || 'market';
    const reduceOnly = Boolean(override.reduceOnly !== undefined ? override.reduceOnly : st.perp.reduceOnly);
    const lev = Math.max(1, Number(override.leverage ?? st.perp.leverage) || 5);
    const inputUnit = ((override.inputUnit || (st.perp && st.perp.inputUnit) || 'margin') === 'coin') ? 'coin' : 'margin';
    const rawInputVal = Number(override.marginInput ?? st.perp.marginInput);
    const limitPx = Number(override.limitPriceInput ?? st.perp.limitPriceInput);
    const availMargin = acct ? Number(acct.availableMargin || 0) : null;
    const markPx = market ? Number(market.markPx || 0) : null;
    const coinLabel = market ? formatPerpDisplayPair(market.name) : formatPerpDisplayPair(st.perp.selectedCoin || 'BTC');
    const actionLabel = `${t(isBuy ? '开多' : '开空', isBuy ? 'Long' : 'Short')} ${coinLabel}`;
    const minNotional = hl ? hl.HL_MIN_ORDER_USD : 10;

    const buildQuote = perpDomainFn('computePerpOrderQuote');
    const quote = buildQuote ? buildQuote({
      side, orderType, leverage: lev, inputUnit, amount: rawInputVal, limitPrice: limitPx, markPx,
      szDecimals: market ? market.szDecimals : null, maxLeverage: market ? market.maxLeverage : 100,
      makerFeeRate: acct ? acct.makerFeeRate : null, takerFeeRate: acct ? acct.takerFeeRate : null,
      formatSize: hl && typeof hl.formatHlSize === 'function' ? (v, d) => hl.formatHlSize(v, d) : null,
      formatPrice: hl && market && typeof hl.formatHlPrice === 'function' ? (v, d) => hl.formatHlPrice(v, d) : null
    }) : null;
    const validateOrder = perpDomainFn('validatePerpOrder');
    const verdict = quote && validateOrder ? validateOrder({
      quote, submitting: Boolean(st.perp.submitting), marketReady: Boolean(market && markPx), reduceOnly,
      limitPriceReady: !(quote.isLimitLike && (!Number.isFinite(limitPx) || limitPx <= 0)),
      availableMargin: availMargin, minNotionalUsd: minNotional
    }) : { disabled: true, code: 'domain_unavailable', params: {} };
    const params = verdict.params || {};
    const avail = Number(params.availableMargin || 0);
    const floored = Number(params.flooredNotional || 0);
    const text = verdict.code === 'margin_insufficient' ? t('保证金不足', 'Insufficient Margin')
      : verdict.code === 'notional_below_min' ? t(`最低名义 $${minNotional}`, `Min $${minNotional} Notional`)
        : verdict.code === 'size_below_step' ? t('数量低于最小精度', 'Size below tick step')
          : verdict.code === 'submitting' ? t('提交签名中...', 'Submitting...')
            : verdict.code === 'loading_market' ? t('同步市场行情...', 'Loading market...')
              : verdict.code === 'limit_price_required' ? t('请输入限价价格', 'Enter limit price')
                : verdict.code === 'domain_unavailable' ? t('交易模块加载中...', 'Trading module loading...') : actionLabel;
    const error = verdict.code === 'margin_insufficient'
      ? t(`可用保证金不足 (当前: $${avail.toFixed(2)} USDC)`, `Insufficient margin (avail: $${avail.toFixed(2)} USDC)`)
      : verdict.code === 'notional_below_min'
        ? t(`名义价值需 >= $${minNotional} USDC (按精度取整后 $${floored.toFixed(2)})`, `Notional must be >= $${minNotional} USDC ($${floored.toFixed(2)} after size step)`)
        : '';
    const q = quote || {};
    return {
      disabled: Boolean(verdict.disabled), error, text,
      notional: q.notional ?? null, sizeNum: q.sizeNum ?? null, sizeStr: q.sizeStr || '--',
      estLiqPx: q.estLiqPx ?? null, execPx: q.execPx ?? null, estFeeUsd: q.estFeeUsd ?? null,
      feeRate: q.feeRate ?? null, isLimitLike: Boolean(q.isLimitLike),
      marginNeeded: q.marginNeeded ?? null, margin: q.marginNeeded ?? null, inputUnit
    };
  }

  let _activeTpSlFocusKind = null;

  function computePerpTpSlSideEstimate(kind, side, triggerPx, entryPx, size, margin) {
    const fn = perpDomainFn('computePerpTpSlSideEstimate');
    return fn ? fn(kind, side, triggerPx, entryPx, size, margin) : null;
  }

  function updatePerpTpSlEstimateTooltip(kind, visible) {
    const tipEl = $('perp-tpsl-est-tooltip');
    if (visible === false) {
      if (!kind || _activeTpSlFocusKind === kind) _activeTpSlFocusKind = null;
      if (tipEl) tipEl.classList.add('hidden');
      return;
    }
    if (kind === 'tp' || kind === 'sl') _activeTpSlFocusKind = kind;
    if (!tipEl || !_activeTpSlFocusKind) {
      if (tipEl) tipEl.classList.add('hidden');
      return;
    }
    const st = getState();
    const isTp = _activeTpSlFocusKind === 'tp';
    const inpEl = $(isTp ? 'perp-tp-input' : 'perp-sl-input');
    const triggerPx = Number(inpEl && inpEl.value !== '' ? inpEl.value : (isTp ? st.perp.tpInput : st.perp.slInput));
    const evalRes = evaluatePerpOrderState();
    const entryPx = Number(evalRes && evalRes.execPx);
    const size = Number(evalRes && evalRes.sizeNum);
    const margin = Number(evalRes && evalRes.marginNeeded);
    if (!(triggerPx > 0) || !Number.isFinite(entryPx) || entryPx <= 0 || !Number.isFinite(size) || size <= 0) {
      tipEl.classList.add('hidden');
      return;
    }
    const fmtRow = (side, est) => {
      const sideLabel = side === 'long' ? t('开多', 'Long') : t('开空', 'Short');
      const pnlLabel = t('盈亏', 'PnL');
      if (!est || !est.valid || !Number.isFinite(est.pnl)) {
        return `<div class="perp-tpsl-est-row"><span>${escapeHtml(sideLabel)} ${escapeHtml(pnlLabel)}</span><span class="mono muted">--</span></div>`;
      }
      const sign = est.pnl >= 0 ? '+' : '-';
      const roeTxt = Number.isFinite(est.roe) ? ` (${est.roe >= 0 ? '+' : '-'}${Math.abs(est.roe).toFixed(2)}%)` : '';
      const cls = est.pnl >= 0 ? 'is-profit' : 'is-loss';
      return `<div class="perp-tpsl-est-row"><span>${escapeHtml(sideLabel)} ${escapeHtml(pnlLabel)}</span><span class="mono ${cls}">${sign}$${Math.abs(est.pnl).toFixed(2)}${roeTxt}</span></div>`;
    };
    const longEst = computePerpTpSlSideEstimate(_activeTpSlFocusKind, 'long', triggerPx, entryPx, size, margin);
    const shortEst = computePerpTpSlSideEstimate(_activeTpSlFocusKind, 'short', triggerPx, entryPx, size, margin);
    tipEl.innerHTML = fmtRow('long', longEst) + fmtRow('short', shortEst);
    tipEl.classList.remove('hidden');
  }

  function formatCompactUsd(val) {
    const fn = perpDomainFn('formatCompactUsd');
    return fn ? fn(val) : '--';
  }

