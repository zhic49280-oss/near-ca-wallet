// Domain 层 · Perps 核心控制器（周期偏好、自选币对、杠杆边界、输入单位切换、下单报价校验、TP/SL 预估提示）。
// 零 DOM、零私钥、零 Infra 直接依赖；所有存储/弹窗/渲染通过 runtime ports 注入。
//
// 类型口径：state 切片是 PerpCoreState.perp 的真实形状（字段名与旧 State 一致）；
// 同层 .mjs 纯函数按真实调用契约收窄（运行期实现与签名不变）。

import {
  HL_VALID_INTERVALS,
  sanitizePinnedIntervals as sanitizePinnedIntervalsRaw,
  togglePinnedPerpInterval as togglePinnedPerpIntervalRaw,
  normalizePerpFavorites as normalizePerpFavoritesRaw,
  togglePerpFavoriteCoin as togglePerpFavoriteCoinRaw,
  computePerpTpSlSideEstimate as computePerpTpSlSideEstimateRaw
} from './format.mjs';
import { PERP_FAVORITES_STORAGE_KEY, DEFAULT_PERP_FAVORITES } from './favorites.mjs';
import {
  selectPerpMarket as selectPerpMarketRaw,
  parsePerpCoinName as parsePerpCoinNameRaw,
  resolvePerpContractParams as resolvePerpContractParamsRaw
} from './markets.mjs';
import {
  resolvePerpLeverageBounds as resolvePerpLeverageBoundsRaw,
  clampPerpLeverage as clampPerpLeverageRaw
} from './positions.mjs';
import {
  computePerpOrderQuote as computePerpOrderQuoteRaw,
  validatePerpOrder as validatePerpOrderRaw
} from './orders.mjs';
import type { HlAccountState, HlPerpMarket } from './hl-market-data.ts';

/** 币对解析结果（markets.mjs#parsePerpCoinName 的真实返回）。 */
export interface PerpCoinNameParsed {
  pairLabel?: string;
  dexTag?: string;
  baseSymbol?: string;
}

/** 合约精度/杠杆参数（markets.mjs#resolvePerpContractParams 的真实返回）。 */
export interface PerpContractParams {
  szDecimals?: number;
  maxLeverage?: number | null;
  [field: string]: unknown;
}

/** 下单报价（orders.mjs#computePerpOrderQuote 的真实返回）。 */
export interface PerpOrderQuote {
  notional: number | null;
  sizeNum: number | null;
  sizeStr: string;
  estLiqPx: number | null;
  execPx: number | null;
  estFeeUsd: number | null;
  feeRate: number | null;
  isLimitLike: boolean;
  marginNeeded: number | null;
}

/** 下单校验结论（orders.mjs#validatePerpOrder 的真实返回）。 */
export interface PerpOrderVerdict {
  disabled: boolean;
  code: string;
  params: Record<string, number | string | boolean | null | undefined>;
}

/** 杠杆边界（positions.mjs#resolvePerpLeverageBounds 的真实返回）。 */
export interface PerpLeverageBounds {
  maxLev: number;
  onlyIsolated: boolean;
}

/** 常用周期切换结果（format.mjs#togglePinnedPerpInterval 的真实返回）。 */
export interface PerpPinnedIntervalToggle {
  ok: boolean;
  code: string;
  pinned: string[];
}

/** 自选切换结果（format.mjs#togglePerpFavoriteCoin 的真实返回）。 */
export interface PerpFavoriteToggle {
  list: string[];
  [field: string]: unknown;
}

/** TP/SL 单侧预估（format.mjs#computePerpTpSlSideEstimate 的真实返回）。 */
export interface PerpTpSlEstimate {
  valid?: boolean;
  pnl?: number;
  roe?: number;
  [field: string]: unknown;
}

/** State 里的 perp 切片（旧 State 形状，字段原样保留）。 */
export interface PerpStateSlice {
  pinnedIntervals: string[];
  chartInterval: string;
  editingIntervals: boolean;
  favoriteCoins: string[];
  markets?: HlPerpMarket[] | null;
  selectedCoin?: string;
  account?: HlAccountState | null;
  marginMode?: string;
  leverage?: number | null;
  inputUnit?: string;
  marginInput?: string | number | null;
  limitPriceInput?: string | number | null;
  errorMsg?: string;
  side?: string;
  orderType?: string;
  reduceOnly?: boolean;
  submitting?: boolean;
  tpInput?: string | number | null;
  slInput?: string | number | null;
  [field: string]: unknown;
}

/** getState() 的真实形状（Domain 只读 perp 切片与 i18n/emit 端口）。 */
export interface PerpCoreState {
  perp: PerpStateSlice;
  lang?: string;
  i18nDict?: Record<string, Record<string, unknown>>;
  emitStateTopic?: (topic: string) => void;
}

/** Hyperliquid 展示/常量端口（旧层 hl 对象的最小面）。 */
export interface HlModulePort {
  HL_MIN_ORDER_USD: number;
  formatHlSize?: (value: number, decimals?: number) => string;
  formatHlPrice?: (value: number, decimals?: number) => string;
}

/** 自选持久化端口（旧层 favorites API）。 */
export interface PerpFavoritesApi {
  read?: () => string[];
  write?: (list: string[]) => unknown;
  toggle?: (coin: string) => unknown;
}

/** 同层纯函数解析端口（组合根按名取 Domain 实现）。 */
export type PerpDomainResolver = (name: string) => unknown;

/** 下单态覆盖参数（Node 单测可按需覆盖）。 */
export interface PerpOrderOverride {
  market?: HlPerpMarket | null;
  account?: HlAccountState | null;
  side?: string;
  orderType?: string;
  reduceOnly?: boolean;
  leverage?: number | null;
  inputUnit?: string;
  marginInput?: string | number | null;
  limitPriceInput?: string | number | null;
}

/** 输入单位视图（UI 直接写 DOM 的文案与占位）。 */
export interface PerpInputUnitView {
  unit: 'coin' | 'margin';
  baseCoin: string;
  btnText: string;
  placeholderI18nKey: string | null;
  placeholderText: string;
}

/** 下单评估结果（UI 票面/按钮态的唯一数据源）。 */
export interface PerpOrderEvalResult {
  disabled: boolean;
  error: string;
  text: string;
  notional: number | null;
  sizeNum: number | null;
  sizeStr: string;
  estLiqPx: number | null;
  execPx: number | null;
  estFeeUsd: number | null;
  feeRate: number | null;
  isLimitLike: boolean;
  marginNeeded: number | null;
  margin: number | null;
  inputUnit: 'coin' | 'margin';
}

/** TP/SL 提示单行。 */
export interface PerpTpSlTooltipRow {
  side: string;
  sideLabel: string;
  pnlLabel: string;
  valid: boolean;
  valueText: string;
  cls: string;
}

/** TP/SL 提示视图。 */
export interface PerpTpSlTooltipView {
  visible: boolean;
  rows: PerpTpSlTooltipRow[];
}

/** Perps 核心控制器的 runtime ports。 */
export interface PerpCoreRuntime {
  getState: () => PerpCoreState;
  getHyperliquid?: () => HlModulePort | null;
  getFavoritesApi?: () => PerpFavoritesApi | null;
  resolveDomainFn?: PerpDomainResolver | null;
  t?: (zh: string, en: string) => string;
  readStorage?: (key: string) => string | null;
  writeStorage?: (key: string, value: string) => void;
  emitTopic?: (topic: string) => void;
  openIntervalModal?: () => void;
  closeSheets?: () => void;
  setChartInterval?: (interval: string) => void;
  renderPerpView?: () => void;
  renderMarketsIfOpen?: () => void;
  syncInputUnitUi?: (view: PerpInputUnitView) => void;
  clearMarginInputUi?: () => void;
  clearPctDotsUi?: () => void;
  evaluateOrderUi?: (submit?: boolean) => void;
  readTpSlInputUi?: (kind: 'tp' | 'sl') => unknown;
  showToast?: (message: string) => void;
}

// 同层纯函数在 .mjs 里的真实调用契约（类型只做编译期收窄，运行期不变）。
const sanitizePinnedIntervals = sanitizePinnedIntervalsRaw as unknown as (list: unknown) => string[];
const togglePinnedPerpInterval = togglePinnedPerpIntervalRaw as unknown as (args: { pinned: string[]; interval: string }) => PerpPinnedIntervalToggle;
const normalizePerpFavorites = normalizePerpFavoritesRaw as unknown as (list: unknown) => string[];
const togglePerpFavoriteCoin = togglePerpFavoriteCoinRaw as unknown as (args: { favorites: string[]; coin: string }) => PerpFavoriteToggle;
const computePerpTpSlSideEstimate = computePerpTpSlSideEstimateRaw as unknown as (
  kind: 'tp' | 'sl',
  side: string,
  triggerPx: number,
  entryPx: number,
  size: number,
  margin: number
) => PerpTpSlEstimate | null;
const selectPerpMarket = selectPerpMarketRaw as unknown as (args: { markets?: HlPerpMarket[] | null; coin?: string }) => HlPerpMarket | null;
const parsePerpCoinName = parsePerpCoinNameRaw as unknown as (coin: unknown) => PerpCoinNameParsed;
const resolvePerpContractParams = resolvePerpContractParamsRaw as unknown as (market: HlPerpMarket | null) => PerpContractParams;
const resolvePerpLeverageBounds = resolvePerpLeverageBoundsRaw as unknown as (args: {
  maxLeverage: number | null;
  onlyIsolated: boolean;
  fallbackMaxLeverage: number;
}) => PerpLeverageBounds;
const clampPerpLeverage = clampPerpLeverageRaw as unknown as (value: number | null | undefined, maxLev: number) => number;
const computePerpOrderQuote = computePerpOrderQuoteRaw as unknown as (args: Record<string, unknown>) => PerpOrderQuote | null;
const validatePerpOrder = validatePerpOrderRaw as unknown as (args: Record<string, unknown>) => PerpOrderVerdict;

export const PERP_INTERVALS_STORAGE_KEY = 'near_ca_perp_intervals_v1';

const ZH_INTERVAL_LABELS: Record<string, string> = Object.freeze({
  '1m': '1分', '3m': '3分', '5m': '5分', '15m': '15分', '30m': '30分',
  '1h': '1时', '2h': '2时', '4h': '4时', '8h': '8时', '12h': '12时',
  '1d': '1日', '3d': '3日', '1w': '1周', '1M': '1月'
});

/** 创建 Perps 核心编排控制器（无全局单例状态，可在 Node 单测独立实例化）。 */
export function createPerpCoreController(runtime: PerpCoreRuntime) {
  const {
    getState,
    getHyperliquid = () => null,
    getFavoritesApi = () => null,
    resolveDomainFn = null,
    t = (zh) => zh,
    readStorage = () => null,
    writeStorage = () => {},
    emitTopic = (topic: string) => { const st = getState(); if (st && typeof st.emitStateTopic === 'function') st.emitStateTopic(topic); },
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
  let _activeTpSlFocusKind: 'tp' | 'sl' | null = null;
  const domainFn = <T,>(name: string, fallback: T): T =>
    (typeof resolveDomainFn === 'function' ? (resolveDomainFn(name) as T) : fallback);

  function loadIntervalPrefs() {
    const st = getState();
    _intervalPrefsLoaded = true;
    try {
      const raw = readStorage(PERP_INTERVALS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { pinned?: unknown; active?: unknown } | null;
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

  function getIntervalLabel(iv: unknown) {
    const clean = String(iv || '15m');
    const st = getState();
    const dict = st && st.i18nDict && st.i18nDict[st.lang === 'en' ? 'en' : 'zh'];
    const key = `perp.iv${clean}`;
    if (dict && typeof dict[key] === 'string') return dict[key] as string;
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

  function handleIntervalPick(interval: unknown) {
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

  function getFavoriteCoins(): string[] {
    const api = getFavoritesApi();
    if (api && typeof api.read === 'function') return api.read();
    const st = getState();
    try {
      const raw = readStorage(PERP_FAVORITES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) as unknown : null;
      if (Array.isArray(parsed)) st.perp.favoriteCoins = parsed.map((x) => String(x));
    } catch (_) {}
    if (!Array.isArray(st.perp.favoriteCoins)) st.perp.favoriteCoins = [...DEFAULT_PERP_FAVORITES];
    return st.perp.favoriteCoins;
  }

  function saveFavoriteCoins(list: unknown) {
    const api = getFavoritesApi();
    if (api && typeof api.write === 'function') return api.write(list as string[]);
    const clean = normalizePerpFavorites(list);
    getState().perp.favoriteCoins = clean;
    try { writeStorage(PERP_FAVORITES_STORAGE_KEY, JSON.stringify(clean)); } catch (_) {}
    return clean;
  }

  function toggleFavorite(coin: unknown) {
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

  function formatDisplayPair(coin: unknown): string {
    const parse = domainFn('parsePerpCoinName', parsePerpCoinName) || parsePerpCoinName;
    return parse(coin).pairLabel || '--';
  }

  function extractDexBadge(coin: unknown): string {
    const parse = domainFn('parsePerpCoinName', parsePerpCoinName) || parsePerpCoinName;
    return parse(coin).dexTag || '';
  }

  function getSelectedMarket(): HlPerpMarket | null {
    const st = getState();
    return selectPerpMarket({ markets: st.perp && st.perp.markets, coin: st.perp && st.perp.selectedCoin });
  }

  function resolveMarginBounds(market: HlPerpMarket | null) {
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

  function getBaseCoinSymbol(coin: unknown): string {
    return formatDisplayPair(coin || 'BTC').split('-')[0] || 'BTC';
  }

  function getInputUnitView(): PerpInputUnitView {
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

  function evaluateOrderState(override: PerpOrderOverride = {}): PerpOrderEvalResult {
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
    const hlFormatSize = hl && typeof hl.formatHlSize === 'function' ? hl.formatHlSize : null;
    const hlFormatPrice = hl && market && typeof hl.formatHlPrice === 'function' ? hl.formatHlPrice : null;
    const quote = typeof computeQuote === 'function' ? computeQuote({
      side, orderType, leverage: lev, inputUnit, amount: rawInputVal, limitPrice: limitPx, markPx,
      szDecimals: contract.szDecimals, maxLeverage: contract.maxLeverage || 100,
      makerFeeRate: acct ? acct.makerFeeRate : null, takerFeeRate: acct ? acct.takerFeeRate : null,
      formatSize: hlFormatSize ? (v: number, d: number) => hlFormatSize(v, d) : null,
      formatPrice: hlFormatPrice ? (v: number, d: number) => hlFormatPrice(v, d) : null
    }) : null;
    const verdict: PerpOrderVerdict = (quote && typeof validateOrder === 'function') ? validateOrder({
      quote, submitting: Boolean(st.perp.submitting), marketReady: Boolean(market && markPx), reduceOnly,
      limitPriceReady: !(quote.isLimitLike && (!Number.isFinite(limitPx) || limitPx <= 0)),
      availableMargin: availMargin, minNotionalUsd: minNotional
    }) : { disabled: true, code: 'domain_unavailable', params: {} };
    const params = verdict.params || {};
    const avail = Number(params.availableMargin || 0);
    const floored = Number(params.flooredNotional || 0);
    const textMap: Record<string, string> = {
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
    const q: Partial<PerpOrderQuote> = quote || {};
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

  function buildTpSlTooltipView(kind: 'tp' | 'sl' | null, visible?: boolean): PerpTpSlTooltipView {
    if (visible === false) {
      if (!kind || _activeTpSlFocusKind === kind) _activeTpSlFocusKind = null;
      return { visible: false, rows: [] };
    }
    if (kind === 'tp' || kind === 'sl') _activeTpSlFocusKind = kind;
    if (!_activeTpSlFocusKind) return { visible: false, rows: [] };
    const st = getState();
    const focusKind: 'tp' | 'sl' = _activeTpSlFocusKind;
    const isTp = focusKind === 'tp';
    const rawDom = readTpSlInputUi(isTp ? 'tp' : 'sl');
    const triggerPx = Number(rawDom !== '' && rawDom !== null && rawDom !== undefined ? rawDom : (isTp ? st.perp.tpInput : st.perp.slInput));
    const evalRes = evaluateOrderState();
    const entryPx = Number(evalRes && evalRes.execPx);
    const size = Number(evalRes && evalRes.sizeNum);
    const margin = Number(evalRes && evalRes.marginNeeded);
    if (!(triggerPx > 0) || !Number.isFinite(entryPx) || entryPx <= 0 || !Number.isFinite(size) || size <= 0) {
      return { visible: false, rows: [] };
    }
    const buildRow = (side: string): PerpTpSlTooltipRow => {
      const calcTpSl = domainFn('computePerpTpSlSideEstimate', computePerpTpSlSideEstimate);
      const est = typeof calcTpSl === 'function' ? calcTpSl(focusKind, side, triggerPx, entryPx, size, margin) : null;
      const sideLabel = side === 'long' ? t('开多', 'Long') : t('开空', 'Short');
      const pnlLabel = t('盈亏', 'PnL');
      if (!est || !est.valid || !Number.isFinite(est.pnl)) {
        return { side, sideLabel, pnlLabel, valid: false, valueText: '--', cls: 'muted' };
      }
      const pnl = Number(est.pnl);
      const sign = pnl >= 0 ? '+' : '-';
      const roeTxt = Number.isFinite(est.roe) ? ` (${(est.roe as number) >= 0 ? '+' : '-'}${Math.abs(est.roe as number).toFixed(2)}%)` : '';
      return {
        side,
        sideLabel,
        pnlLabel,
        valid: true,
        valueText: `${sign}$${Math.abs(pnl).toFixed(2)}${roeTxt}`,
        cls: pnl >= 0 ? 'is-profit' : 'is-loss'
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
