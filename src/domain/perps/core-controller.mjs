// Domain 层 · Perps 核心控制器（周期偏好、自选币对、杠杆边界、输入单位切换、下单报价校验、TP/SL 预估提示）。
// 零 DOM、零私钥、零 Infra 直接依赖；所有存储/弹窗/渲染通过 runtime ports 注入。

import {
  HL_VALID_INTERVALS,
  sanitizePinnedIntervals,
  togglePinnedPerpInterval,
  normalizePerpFavorites,
  togglePerpFavoriteCoin,
  computePerpTpSlSideEstimate
} from './format.mjs';
import { PERP_FAVORITES_STORAGE_KEY, DEFAULT_PERP_FAVORITES } from './favorites.mjs';
import { selectPerpMarket, parsePerpCoinName, resolvePerpContractParams } from './markets.mjs';
import { resolvePerpLeverageBounds, clampPerpLeverage } from './positions.mjs';
import { computePerpOrderQuote, validatePerpOrder } from './orders.mjs';

export const PERP_INTERVALS_STORAGE_KEY = 'near_ca_perp_intervals_v1';

const ZH_INTERVAL_LABELS = Object.freeze({
  '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分',
  '1h': '1时', '2h': '2时', '4h': '4时', '8h': '8时', '12h': '12时',
  '1d': '1日', '3d': '3日', '1w': '1周', '1M': '1月'
});

/** 创建 Perps 核心编排控制器（无全局单例状态，可在 Node 单测独立实例化）。 */
export function createPerpCoreController(runtime = {}) {
  const {
    getState,
    getHyperliquid = () => null,
    getFavoritesApi = () => null,
    resolveDomainFn = null,
    t = (zh) => zh,
    readStorage = () => null,
    writeStorage = () => {},
    emitTopic = (topic) => { const st = getState(); if (st && typeof st.emitStateTopic === 'function') st.emitStateTopic(topic); },
    openIntervalModal = () => {},
    closeSheets = () => {},
    setChartInterval = () => {},
    renderPerpView = () => {},
    renderMarketsIfOpen = () => {},
    syncInputUnitUi = () => {},
    clearMarginInputUi = () => {},
    clearPctDotsUi = () => {},
    evaluateOrderUi = () => {},
    readTpSlInputUi = () => '',
    showToast = () => {}
  } = runtime;

  let _intervalPrefsLoaded = false;
  let _activeTpSlFocusKind = null;
  const domainFn = (name, fallback) => (typeof resolveDomainFn === 'function' ? resolveDomainFn(name) : fallback);

  function loadIntervalPrefs() {
    const st = getState();
    _intervalPrefsLoaded = true;
    try {
      const raw = readStorage(PERP_INTERVALS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          st.perp.pinnedIntervals = sanitizePinnedIntervals(parsed.pinned);
          const active = String(parsed.active || '');
          if (HL_VALID_INTERVALS.includes(active)) st.perp.chartInterval = active;
        }
      }
    } catch (_) {}
    st.perp.pinnedIntervals = sanitizePinnedIntervals(st.perp.pinnedIntervals);
    if (!HL_VALID_INTERVALS.includes(String(st.perp.chartInterval || ''))) {
      st.perp.chartInterval = '15m';
    }
    return { pinned: st.perp.pinnedIntervals, active: st.perp.chartInterval };
  }

  function saveIntervalPrefs() {
    const st = getState();
    const pinned = sanitizePinnedIntervals(st.perp.pinnedIntervals);
    const active = HL_VALID_INTERVALS.includes(String(st.perp.chartInterval || ''))
      ? String(st.perp.chartInterval)
      : '15m';
    st.perp.pinnedIntervals = pinned;
    st.perp.chartInterval = active;
    try { writeStorage(PERP_INTERVALS_STORAGE_KEY, JSON.stringify({ pinned, active })); } catch (_) {}
    return { pinned, active };
  }

  function getIntervalLabel(iv) {
    const clean = String(iv || '15m');
    const st = getState();
    const dict = st && st.i18nDict && st.i18nDict[st.lang === 'en' ? 'en' : 'zh'];
    const key = `perp.iv${clean}`;
    if (dict && typeof dict[key] === 'string') return dict[key];
    return st && st.lang === 'en' ? clean : (ZH_INTERVAL_LABELS[clean] || clean);
  }

  function openIntervalSheet() {
    const st = getState();
    if (!_intervalPrefsLoaded) loadIntervalPrefs();
    st.perp.editingIntervals = false;
    emitTopic('perp');
    openIntervalModal();
  }

  function toggleIntervalEditMode() {
    const st = getState();
    st.perp.editingIntervals = !st.perp.editingIntervals;
    if (!st.perp.editingIntervals) saveIntervalPrefs();
    emitTopic('perp');
  }

  function handleIntervalPick(interval) {
    const st = getState();
    const iv = String(interval || '');
    if (!HL_VALID_INTERVALS.includes(iv)) return;
    if (st.perp.editingIntervals) {
      const res = togglePinnedPerpInterval({ pinned: st.perp.pinnedIntervals, interval: iv });
      if (!res.ok) {
        if (res.code === 'min') showToast(t('至少保留 1 个常用周期', 'Keep at least 1 pinned interval'));
        else if (res.code === 'max') showToast(t('最多保留 5 个常用周期', 'Up to 5 pinned intervals'));
        return;
      }
      st.perp.pinnedIntervals = res.pinned;
      saveIntervalPrefs();
      emitTopic('perp');
      renderPerpView();
      return;
    }
    setChartInterval(iv);
    closeSheets();
  }

  function getFavoriteCoins() {
    const api = getFavoritesApi();
    if (api && typeof api.read === 'function') return api.read();
    const st = getState();
    try {
      const raw = readStorage(PERP_FAVORITES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) st.perp.favoriteCoins = parsed.map((x) => String(x));
    } catch (_) {}
    if (!Array.isArray(st.perp.favoriteCoins)) st.perp.favoriteCoins = [...DEFAULT_PERP_FAVORITES];
    return st.perp.favoriteCoins;
  }

  function saveFavoriteCoins(list) {
    const api = getFavoritesApi();
    if (api && typeof api.write === 'function') return api.write(list);
    const clean = normalizePerpFavorites(list);
    getState().perp.favoriteCoins = clean;
    try { writeStorage(PERP_FAVORITES_STORAGE_KEY, JSON.stringify(clean)); } catch (_) {}
    return clean;
  }

  function toggleFavorite(coin) {
    const c = String(coin || '').trim();
    if (!c) return;
    const api = getFavoritesApi();
    if (api && typeof api.toggle === 'function') {
      api.toggle(c);
    } else {
      const res = togglePerpFavoriteCoin({ favorites: getFavoriteCoins(), coin: c });
      saveFavoriteCoins(res.list);
    }
    renderPerpView();
    renderMarketsIfOpen();
  }

  function toggleCurrentFavorite() {
    const coin = (getState().perp && getState().perp.selectedCoin) || 'BTC';
    toggleFavorite(coin);
  }

  function formatDisplayPair(coin) {
    const parse = domainFn('parsePerpCoinName', parsePerpCoinName) || parsePerpCoinName;
    return parse(coin).pairLabel || '--';
  }

  function extractDexBadge(coin) {
    const parse = domainFn('parsePerpCoinName', parsePerpCoinName) || parsePerpCoinName;
    return parse(coin).dexTag || '';
  }

  function getSelectedMarket() {
    const st = getState();
    return selectPerpMarket({ markets: st.perp && st.perp.markets, coin: st.perp && st.perp.selectedCoin });
  }

  function resolveMarginBounds(market) {
    const st = getState();
    const bounds = resolvePerpLeverageBounds({
      maxLeverage: market ? market.maxLeverage : null,
      onlyIsolated: Boolean(market && market.onlyIsolated),
      fallbackMaxLeverage: market ? 20 : 50
    });
    if (bounds.onlyIsolated) st.perp.marginMode = 'isolated';
    st.perp.leverage = clampPerpLeverage(st.perp.leverage, bounds.maxLev);
    return { maxLev: bounds.maxLev, onlyIso: bounds.onlyIsolated };
  }

  function getBaseCoinSymbol(coin) {
    return formatDisplayPair(coin || 'BTC').split('-')[0] || 'BTC';
  }

  function getInputUnitView() {
    const st = getState();
    const unit = (st.perp && st.perp.inputUnit === 'coin') ? 'coin' : 'margin';
    const market = getSelectedMarket();
    const baseCoin = getBaseCoinSymbol(market ? market.name : (st.perp && st.perp.selectedCoin));
    return {
      unit,
      baseCoin,
      btnText: unit === 'coin' ? `${baseCoin} ▾` : 'USDC ▾',
      placeholderI18nKey: unit === 'coin' ? null : 'perp.marginInputLabel',
      placeholderText: unit === 'coin'
        ? t(`数量 (${baseCoin})`, `Size (${baseCoin})`)
        : t('保证金 (USDC)', 'Margin (USDC)')
    };
  }

  function toggleInputUnit() {
    const st = getState();
    st.perp.inputUnit = (st.perp && st.perp.inputUnit === 'coin') ? 'margin' : 'coin';
    st.perp.marginInput = '';
    st.perp.errorMsg = '';
    clearMarginInputUi();
    clearPctDotsUi();
    syncInputUnitUi(getInputUnitView());
    evaluateOrderUi(false);
    emitTopic('perp');
  }

  function evaluateOrderState(override = {}) {
    const st = getState();
    const hl = getHyperliquid();
    const market = override.market !== undefined ? override.market : getSelectedMarket();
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
    const coinLabel = market ? formatDisplayPair(market.name) : formatDisplayPair(st.perp.selectedCoin || 'BTC');
    const actionLabel = `${t(isBuy ? '开多' : '开空', isBuy ? 'Long' : 'Short')} ${coinLabel}`;
    const minNotional = hl ? hl.HL_MIN_ORDER_USD : 10;
    const contract = resolvePerpContractParams(market);

    const computeQuote = domainFn('computePerpOrderQuote', computePerpOrderQuote);
    const validateOrder = domainFn('validatePerpOrder', validatePerpOrder);
    const quote = typeof computeQuote === 'function' ? computeQuote({
      side, orderType, leverage: lev, inputUnit, amount: rawInputVal, limitPrice: limitPx, markPx,
      szDecimals: contract.szDecimals, maxLeverage: contract.maxLeverage || 100,
      makerFeeRate: acct ? acct.makerFeeRate : null, takerFeeRate: acct ? acct.takerFeeRate : null,
      formatSize: hl && typeof hl.formatHlSize === 'function' ? (v, d) => hl.formatHlSize(v, d) : null,
      formatPrice: hl && market && typeof hl.formatHlPrice === 'function' ? (v, d) => hl.formatHlPrice(v, d) : null
    }) : null;
    const verdict = (quote && typeof validateOrder === 'function') ? validateOrder({
      quote, submitting: Boolean(st.perp.submitting), marketReady: Boolean(market && markPx), reduceOnly,
      limitPriceReady: !(quote.isLimitLike && (!Number.isFinite(limitPx) || limitPx <= 0)),
      availableMargin: availMargin, minNotionalUsd: minNotional
    }) : { disabled: true, code: 'domain_unavailable', params: {} };
    const params = verdict.params || {};
    const avail = Number(params.availableMargin || 0);
    const floored = Number(params.flooredNotional || 0);
    const textMap = {
      margin_insufficient: t('保证金不足', 'Insufficient Margin'),
      notional_below_min: t(`最低名义 $${minNotional}`, `Min $${minNotional} Notional`),
      size_below_step: t('数量低于最小精度', 'Size below tick step'),
      submitting: t('提交签名中...', 'Submitting...'),
      loading_market: t('同步市场行情...', 'Loading market...'),
      limit_price_required: t('请输入限价价格', 'Enter limit price'),
      domain_unavailable: t('交易模块加载中...', 'Trading module loading...')
    };
    const error = verdict.code === 'margin_insufficient'
      ? t(`可用保证金不足 (当前: $${avail.toFixed(2)} USDC)`, `Insufficient margin (avail: $${avail.toFixed(2)} USDC)`)
      : verdict.code === 'notional_below_min'
        ? t(`名义价值需 >= $${minNotional} USDC (按精度取整后 $${floored.toFixed(2)})`, `Notional must be >= $${minNotional} USDC ($${floored.toFixed(2)} after size step)`)
        : '';
    const q = quote || {};
    return {
      disabled: Boolean(verdict.disabled),
      error,
      text: textMap[verdict.code] || actionLabel,
      notional: q.notional ?? null,
      sizeNum: q.sizeNum ?? null,
      sizeStr: q.sizeStr || '--',
      estLiqPx: q.estLiqPx ?? null,
      execPx: q.execPx ?? null,
      estFeeUsd: q.estFeeUsd ?? null,
      feeRate: q.feeRate ?? null,
      isLimitLike: Boolean(q.isLimitLike),
      marginNeeded: q.marginNeeded ?? null,
      margin: q.marginNeeded ?? null,
      inputUnit
    };
  }

  function buildTpSlTooltipView(kind, visible) {
    if (visible === false) {
      if (!kind || _activeTpSlFocusKind === kind) _activeTpSlFocusKind = null;
      return { visible: false, rows: [] };
    }
    if (kind === 'tp' || kind === 'sl') _activeTpSlFocusKind = kind;
    if (!_activeTpSlFocusKind) return { visible: false, rows: [] };
    const st = getState();
    const isTp = _activeTpSlFocusKind === 'tp';
    const rawDom = readTpSlInputUi(isTp ? 'tp' : 'sl');
    const triggerPx = Number(rawDom !== '' && rawDom !== null && rawDom !== undefined ? rawDom : (isTp ? st.perp.tpInput : st.perp.slInput));
    const evalRes = evaluateOrderState();
    const entryPx = Number(evalRes && evalRes.execPx);
    const size = Number(evalRes && evalRes.sizeNum);
    const margin = Number(evalRes && evalRes.marginNeeded);
    if (!(triggerPx > 0) || !Number.isFinite(entryPx) || entryPx <= 0 || !Number.isFinite(size) || size <= 0) {
      return { visible: false, rows: [] };
    }
    const buildRow = (side) => {
      const calcTpSl = domainFn('computePerpTpSlSideEstimate', computePerpTpSlSideEstimate);
      const est = typeof calcTpSl === 'function' ? calcTpSl(_activeTpSlFocusKind, side, triggerPx, entryPx, size, margin) : null;
      const sideLabel = side === 'long' ? t('开多', 'Long') : t('开空', 'Short');
      const pnlLabel = t('盈亏', 'PnL');
      if (!est || !est.valid || !Number.isFinite(est.pnl)) {
        return { side, sideLabel, pnlLabel, valid: false, valueText: '--', cls: 'muted' };
      }
      const sign = est.pnl >= 0 ? '+' : '-';
      const roeTxt = Number.isFinite(est.roe) ? ` (${est.roe >= 0 ? '+' : '-'}${Math.abs(est.roe).toFixed(2)}%)` : '';
      return {
        side,
        sideLabel,
        pnlLabel,
        valid: true,
        valueText: `${sign}$${Math.abs(est.pnl).toFixed(2)}${roeTxt}`,
        cls: est.pnl >= 0 ? 'is-profit' : 'is-loss'
      };
    };
    return { visible: true, rows: [buildRow('long'), buildRow('short')] };
  }

  return {
    loadIntervalPrefs,
    saveIntervalPrefs,
    getIntervalLabel,
    openIntervalSheet,
    toggleIntervalEditMode,
    handleIntervalPick,
    getFavoriteCoins,
    saveFavoriteCoins,
    toggleFavorite,
    toggleCurrentFavorite,
    formatDisplayPair,
    extractDexBadge,
    getSelectedMarket,
    resolveMarginBounds,
    getBaseCoinSymbol,
    getInputUnitView,
    toggleInputUnit,
    evaluateOrderState,
    buildTpSlTooltipView
  };
}
