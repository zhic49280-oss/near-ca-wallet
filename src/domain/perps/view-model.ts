// Domain 层 · Perps 视图模型（纯函数）。
//
// 旧分片 162 里「把 state 拼成 DOM 文案」的散装逻辑（票面元信息、交易页头部、资金费率倒计时、
// 盘口头部）集中在这里：输入原始 state/市场/账户 + 端口（formatPx / formatCompact / tr），
// 输出可直接写入或渲染的字符串/色调令牌。UI 层只负责写 DOM 或交给 Preact。
//
// 约定：
// - 不依赖 UI / State / Chains / Infra；文案成品的中英双语由调用方注入 tr(zh, en) 端口，
//   或返回 { zh, en } 词条让 UI 自己取（组件里用 useI18n）。
// - 缺数据一律 '--'，绝不写 0 冒充真实值（AGENTS §1）。
//
// 类型口径：视图对象是 UI 实际消费的形状；evalRes/market/perp 是「按需读取的切片」，
// 字段名与旧 State 一致，数值精度不做任何换算。

import {
  computePerpOpenInterestUsd as computePerpOpenInterestUsdRaw,
  filterAndSortPerpOverview as filterAndSortPerpOverviewRaw,
  parsePerpCoinName as parsePerpCoinNameRaw,
  selectPerpMarket as selectPerpMarketRaw
} from './markets.mjs';
import { summarizePerpPositions as summarizePerpPositionsRaw } from './positions.mjs';
import { aggregatePerpFills as aggregatePerpFillsRaw } from './fills.mjs';
import { normalizePerpOrderType as normalizePerpOrderTypeRaw } from './ui-state.mjs';
import {
  formatFundingRate as formatFundingRateRaw,
  resolveNextFundingSettlement as resolveNextFundingSettlementRaw
} from './funding.mjs';
import {
  formatCompactUsd as formatCompactUsdRaw,
  formatPerpChangePct as formatPerpChangePctRaw,
  formatPerpPx as formatPerpPxRaw,
  formatPerpVolumeUsd as formatPerpVolumeUsdRaw
} from './format.mjs';
import { buildOrderbookView as buildOrderbookViewRaw } from './orderbook.mjs';
import type { HlAccountState, HlPerpMarket } from './hl-market-data.ts';

/** 价格格式化端口（旧层 formatPerpPx）。 */
export type PerpFormatPx = (value: number) => string;
/** 紧凑金额格式化端口（旧层 formatCompactUsd）。 */
export type PerpFormatCompact = (value: number) => string;
/** 中英双语翻译端口。 */
export type PerpTranslate = (zh: string, en: string) => string;

/** 币对解析结果。 */
export interface PerpCoinParsed {
  pairLabel?: string;
  dexTag?: string;
}

/** 涨跌格式化结果（format.mjs#formatPerpChangePct 的真实返回）。 */
export interface PerpChangeView {
  text: string;
  tone: string;
}

/** 结算倒计时结果（funding.mjs#resolveNextFundingSettlement 的真实返回）。 */
export interface PerpFundingSettlement {
  nextAt: number | null;
  remainingMs: number | null;
  remainingSec: number | null;
  label: string;
}

/** 盘口聚合视图（orderbook.mjs#buildOrderbookView 的真实返回，只取本模块消费的字段）。 */
export interface PerpOrderbookBuiltView {
  bidPct: number;
  askPct: number;
  bidFrac: number;
  askFrac: number;
}

/** 盘口单档（px/sz/n）。 */
export interface PerpBookLevel {
  px: number;
  sz: number;
  n?: number;
}

/** 盘口快照（UI 传入的 orderbook）。 */
export interface PerpBookSnapshot {
  bids?: PerpBookLevel[] | null;
  asks?: PerpBookLevel[] | null;
  bidRatioPct?: number | string | null;
}

/** 下单评估结果切片（core-controller#evaluateOrderState 的返回）。 */
export interface PerpOrderEvalInput {
  disabled?: boolean;
  error?: string;
  text?: string;
  notional?: number | null;
  sizeNum?: number | null;
  sizeStr?: string;
  estLiqPx?: number | null;
  execPx?: number | null;
  estFeeUsd?: number | null;
  feeRate?: number | null;
  isLimitLike?: boolean;
  marginNeeded?: number | null;
  margin?: number | null;
  inputUnit?: string;
}

/** 交易页 state 切片（旧 State 的 perp 字段，按需读取）。 */
export interface PerpViewState {
  selectedCoin?: string;
  markets?: HlPerpMarket[] | null;
  leverage?: number | null;
  subView?: string;
  inputUnit?: string;
  orderType?: string;
  marginMode?: string;
  reduceOnly?: boolean;
  overviewCategory?: string;
  overviewSortKey?: string;
  overviewSortDir?: string;
  overviewSearch?: string;
  submitting?: boolean;
  actionBusyKey?: string;
}

/** 盘口头部视图。 */
export interface PerpOrderbookHeaderView {
  baseSymbol: string;
  midBadge: string;
  midSub: string;
  midTone: string;
  bidSummary: string;
  askSummary: string;
  bidFrac: number;
  askFrac: number;
  hasDepth: boolean;
}

/** 资金费率倒计时视图。 */
export interface PerpFundingCountdownView {
  rateText: string;
  countdown: string;
  text: string;
}

/** 票面元信息视图（PerpViewModel：名义 / 数量 / 强平 / 手续费）。 */
export interface PerpViewModel {
  notional: string;
  sizeLabel: { zh: string; en: string };
  size: string;
  liq: string;
  fee: string;
}

/** 交易页头部 chrome 视图。 */
export interface PerpTradeChromeView {
  texts: Record<string, string>;
  changeTone: string;
  upnlTone: string;
  hideSpotBanner: boolean;
  isTradeView: boolean;
  iconSymbol: string;
}

/** 交易页声明式 DOM patch（ops）。 */
export interface PerpTradingSurfaceOps {
  texts: Array<[string, string]>;
  tones: Array<[string, string, boolean]>;
  hidden: Array<[string, boolean]>;
  active: Array<[string, string, boolean]>;
  disabled: Array<[string, boolean]>;
  attrs: Array<[string, string, string]>;
  props: Array<[string, string, unknown]>;
  inputs: Array<[string, string]>;
  isTradeView: boolean;
  iconSymbol: string;
}

/** 首页列表 chrome 视图。 */
export interface PerpOverviewChromeView {
  texts: Array<[string, string]>;
  hidden: Array<[string, boolean]>;
  queries: Array<[string, string, boolean | string]>;
}

/** 底部 tab 与批量操作 chrome 视图。 */
export interface PerpBottomChromeView {
  texts: Array<[string, string]>;
  active: Array<[string, string, boolean]>;
  disabled: Array<[string, boolean]>;
}

/** 盘口 chrome 视图（数量列头 + 无框架兜底 ops）。 */
export interface PerpOrderbookChromeView {
  sizeHeader: string;
  fallback: {
    texts: Array<[string, string]>;
    tones: Array<[string, string, boolean]>;
    styles: Array<[string, string, string]>;
  };
}

/** 首页合约行（原市场字段原样透传 + 展示派生字段）。 */
export interface PerpOverviewRow extends HlPerpMarket {
  pair: string;
  dexTag: string;
  volText: string;
}

/** 首页合约行视图。 */
export interface PerpOverviewRowsView {
  query: string;
  rows: PerpOverviewRow[];
}

/** 成交历史行（fee 缺失时删字段，避免 null → $0）。 */
export interface PerpFillItem {
  coin?: string;
  pair?: string;
  fee?: number | null;
  [field: string]: unknown;
}

/** 票面兜底视图（Node 单测 / 无框架时）。 */
export interface PerpTicketFallbackView {
  texts: Array<[string, string]>;
  hidden: Array<[string, boolean]>;
  disabled: Array<[string, boolean]>;
}

const formatPerpPx = formatPerpPxRaw as unknown as PerpFormatPx;
const formatCompactUsd = formatCompactUsdRaw as unknown as PerpFormatCompact;
const formatPerpChangePct = formatPerpChangePctRaw as unknown as (pct: unknown) => PerpChangeView;
const formatPerpVolumeUsd = formatPerpVolumeUsdRaw as unknown as (value: unknown) => string;
const parsePerpCoinName = parsePerpCoinNameRaw as unknown as (coin: unknown) => PerpCoinParsed;
const selectPerpMarket = selectPerpMarketRaw as unknown as (args: { markets?: HlPerpMarket[] | null; coin?: string }) => HlPerpMarket | null;
const computePerpOpenInterestUsd = computePerpOpenInterestUsdRaw as unknown as (market: HlPerpMarket | null) => number | null;
const filterAndSortPerpOverview = filterAndSortPerpOverviewRaw as unknown as (args: {
  markets?: HlPerpMarket[];
  query?: string;
  category?: string;
  favorites?: string[];
  sortKey?: string;
  sortDir?: string;
  limit?: number;
}) => HlPerpMarket[];
const summarizePerpPositions = summarizePerpPositionsRaw as unknown as (args: {
  positions?: unknown;
  markets?: unknown;
}) => { totals: { totalPnl: number | null } } | null;
const aggregatePerpFills = aggregatePerpFillsRaw as unknown as (args: { fills?: unknown; limit?: number }) => { items?: PerpFillItem[] };
const normalizePerpOrderType = normalizePerpOrderTypeRaw as unknown as (orderType: unknown) => string;
const formatFundingRate = formatFundingRateRaw as unknown as (rate: unknown, digits?: number) => string;
const resolveNextFundingSettlement = resolveNextFundingSettlementRaw as unknown as (args: {
  now?: number;
  intervalMs?: number;
}) => PerpFundingSettlement;
const buildOrderbookView = buildOrderbookViewRaw as unknown as (args: {
  bids?: PerpBookLevel[];
  asks?: PerpBookLevel[];
  rows?: number;
  bidRatioPct?: number;
}) => PerpOrderbookBuiltView | null;

const PERP_OB_ROWS = 8;

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pickFn<T>(fn: T | null | undefined, fallback: T): T {
  return typeof fn === 'function' ? fn : fallback;
}

/** 合约 → 展示币对 / DEX 角标（HIP-3 `dex:BASE` 语义集中一份）。 */
export function resolvePerpPairLabel(coin: unknown): string {
  return parsePerpCoinName(coin || '').pairLabel as string;
}

/**
 * 盘口头部（中间价徽标 / 24h 涨跌副标 / 数量列头基础币 / 买卖占比条）。
 * 旧 162 renderPerpOrderbookHeader 与 Preact PerpOrderbook*Panel 共用的唯一实现。
 */
export function buildOrderbookHeaderView({
  orderbook = null,
  market = null,
  coin = '',
  rows = PERP_OB_ROWS,
  formatPx = formatPerpPx
}: {
  orderbook?: PerpBookSnapshot | null;
  market?: HlPerpMarket | null;
  coin?: unknown;
  rows?: number;
  formatPx?: PerpFormatPx;
} = {}): PerpOrderbookHeaderView {
  const fmtPx = pickFn(formatPx, formatPerpPx);
  const markPx = market && num(market.markPx, 0) > 0 ? num(market.markPx, 0) : null;
  const chg = formatPerpChangePct(market ? market.change24hPct : null);
  const baseSymbol = (parsePerpCoinName(coin || (market && market.name) || 'BTC').pairLabel as string).split('-')[0] || 'BTC';
  const ob = orderbook && typeof orderbook === 'object' ? orderbook : null;
  const bids = ob && Array.isArray(ob.bids) ? ob.bids : [];
  const asks = ob && Array.isArray(ob.asks) ? ob.asks : [];
  const view: PerpOrderbookHeaderView = {
    baseSymbol,
    midBadge: markPx ? `$${fmtPx(markPx)}` : '--',
    midSub: chg.text,
    midTone: chg.tone,
    bidSummary: '--',
    askSummary: '--',
    bidFrac: 0.5,
    askFrac: 0.5,
    hasDepth: false
  };
  if (bids.length === 0 && asks.length === 0) return view;
  const rawRatio = ob && ob.bidRatioPct;
  const hasRatio = rawRatio !== null && rawRatio !== undefined && rawRatio !== '' && Number.isFinite(Number(rawRatio));
  const built = buildOrderbookView({
    bids,
    asks,
    rows,
    bidRatioPct: hasRatio ? Number(rawRatio) : 50
  });
  if (!built) return view;
  return {
    ...view,
    hasDepth: true,
    bidSummary: `B ${built.bidPct}%`,
    askSummary: `${built.askPct}% S`,
    bidFrac: built.bidFrac,
    askFrac: built.askFrac
  };
}

/**
 * 资金费率(1h) / 结算倒计时文案：费率与结算时刻都来自 Domain，UI 只写文本。
 * now 由调用方注入（Node 单测可固定时间戳），intervalMs 默认 1h（Hyperliquid 逐小时结算）。
 */
export function buildPerpFundingCountdownView({ market = null, now = Date.now(), intervalMs }: {
  market?: HlPerpMarket | null;
  now?: number;
  intervalMs?: number;
} = {}): PerpFundingCountdownView {
  const rateText = formatFundingRate(market ? market.fundingRate : null, 4);
  const settlement = intervalMs === undefined
    ? resolveNextFundingSettlement({ now })
    : resolveNextFundingSettlement({ now, intervalMs });
  const countdown = settlement ? settlement.label : '--';
  return { rateText, countdown, text: `${rateText} / ${countdown}` };
}

/**
 * 票面元信息（名义 / 数量或所需保证金 / 预估强平 / 手续费）。
 * 输入 evaluatePerpOrderState 的结果；金额一律按既有口径格式化，缺值 '--'。
 */
export function buildPerpOrderMetaView({ evalRes = {}, perp = {}, market = null, formatPx = formatPerpPx }: {
  evalRes?: PerpOrderEvalInput | null;
  perp?: PerpViewState | null;
  market?: HlPerpMarket | null;
  formatPx?: PerpFormatPx;
} = {}): PerpViewModel {
  const res = evalRes && typeof evalRes === 'object' ? evalRes : {};
  const fmtPx = pickFn(formatPx, formatPerpPx);
  const isCoinMode = (perp && perp.inputUnit) === 'coin';
  const base = (parsePerpCoinName((market && market.name) || (perp && perp.selectedCoin) || 'BTC').pairLabel as string).split('-')[0] || 'BTC';
  const sizeText = isCoinMode
    ? (num(res.marginNeeded, 0) > 0 ? `$${num(res.marginNeeded, 0).toFixed(2)} USDC` : '--')
    : (num(res.sizeNum, 0) > 0 ? `${res.sizeStr || '--'} ${base}` : '--');
  const feeRate = num(res.feeRate, 0) || 0.00045;
  const ratePct = `${(feeRate * 100).toFixed(3).replace(/0$/, '')}%`;
  const feeSide = res.isLimitLike ? 'Maker' : 'Taker';
  const estFee = res.estFeeUsd;
  const notional = num(res.notional, 0);
  return {
    notional: notional > 0 ? `$${notional.toFixed(2)} USDC` : '--',
    sizeLabel: isCoinMode ? { zh: '所需保证金', en: 'Req. Margin' } : { zh: '委托数量', en: 'Size' },
    size: sizeText,
    liq: num(res.estLiqPx, 0) > 0 ? `$${fmtPx(num(res.estLiqPx, 0))}` : '--',
    fee: (estFee !== null && estFee !== undefined && Number.isFinite(Number(estFee)))
      ? `$${Number(estFee).toFixed(4)} (${feeSide} ${ratePct})`
      : `${feeSide} ${ratePct}`
  };
}

/**
 * 交易页头部 chrome：账户三栏 + 现货横幅 + 币对/最新价/涨跌/成交额/OI/杠杆徽标。
 * 返回 texts（id → 文本）与色调/显隐令牌；DOM 写入仍由 UI 层执行（不在这里碰 document）。
 */
export function buildPerpTradeChromeView({
  perp = {},
  market = null,
  account = null,
  formatPx = formatPerpPx,
  formatCompact = formatCompactUsd
}: {
  perp?: PerpViewState | null;
  market?: HlPerpMarket | null;
  account?: HlAccountState | null;
  formatPx?: PerpFormatPx;
  formatCompact?: PerpFormatCompact;
} = {}): PerpTradeChromeView {
  const state = perp && typeof perp === 'object' ? perp : {};
  const fmtPx = pickFn(formatPx, formatPerpPx);
  const fmtCompact = pickFn(formatCompact, formatCompactUsd);
  const selected = state.selectedCoin || 'BTC';
  const mkt = market || selectPerpMarket({ markets: state.markets, coin: selected });
  const acct = account && typeof account === 'object' ? account : null;
  const texts: Record<string, string> = {};
  let upnlTone = 'muted';
  let hideSpotBanner = true;

  if (acct) {
    const availText = `$${num(acct.availableMargin, 0).toFixed(2)}`;
    texts['perp-equity-val'] = `$${num(acct.accountValue, 0).toFixed(2)}`;
    texts['perp-avail-val'] = availText;
    texts['perp-ticket-avail'] = availText;
    const summary = summarizePerpPositions({ positions: acct.positions, markets: state.markets });
    const totalUpnl = summary ? summary.totals.totalPnl : null;
    texts['perp-upnl-val'] = totalUpnl === null
      ? '--'
      : `${totalUpnl >= 0 ? '+' : ''}$${totalUpnl.toFixed(2)}`;
    upnlTone = totalUpnl === null ? 'muted' : (totalUpnl >= 0 ? 'up' : 'down');
    const spotUsd = num(acct.spotUsdc, 0);
    hideSpotBanner = spotUsd < 0.01;
    texts['perp-spot-pending-amt'] = `${spotUsd.toFixed(2)} USDC`;
  } else {
    texts['perp-equity-val'] = '--';
    texts['perp-avail-val'] = '--';
    texts['perp-ticket-avail'] = '--';
    texts['perp-upnl-val'] = '--';
  }

  const coinRaw = (mkt && mkt.name) || selected;
  const parsed = parsePerpCoinName(coinRaw);
  const pairLabel = (mkt && mkt.pairLabel) || parsed.pairLabel;
  const dexTag = (mkt && mkt.dex) || parsed.dexTag;
  const markPx = mkt && num(mkt.markPx, 0) > 0 ? num(mkt.markPx, 0) : null;
  const chg = formatPerpChangePct(mkt ? mkt.change24hPct : null);
  const vol = mkt && num(mkt.dayNtlVlm, 0) > 0 ? num(mkt.dayNtlVlm, 0) : null;
  const oiUsd = computePerpOpenInterestUsd(mkt);
  texts['perp-coin-name'] = dexTag ? `${pairLabel} (${dexTag})` : (pairLabel as string);
  texts['perp-mark-px'] = markPx ? `$${fmtPx(markPx)}` : '--';
  texts['perp-change-24h'] = chg.text;
  texts['perp-vol-24h'] = vol ? fmtCompact(vol) : '--';
  texts['perp-oi-val'] = oiUsd ? fmtCompact(oiUsd) : '--';
  texts['perp-lev-val'] = `${Math.max(1, num(state.leverage, 5) || 5)}x`;

  return {
    texts,
    changeTone: chg.tone,
    upnlTone,
    hideSpotBanner,
    isTradeView: state.subView === 'trade',
    iconSymbol: coinRaw
  };
}

// ---------------------------------------------------------------------------------------------
// 声明式 DOM patch（ops）：旧分片只有一个短 applier，所有「写哪个节点、写什么」都在这里。
// ---------------------------------------------------------------------------------------------

const PERP_LIMIT_PRICE_ID = 'perp-limit-price-input';

/** 交易页头部 + 票面控件（模式/类型/限价行/只减仓/杠杆）：一次生成整页 ops。 */
export function buildPerpTradingSurfaceView({
  perp = {}, market = null, account = null, maxLev = 50, onlyIso = false,
  tr = (zh) => zh, formatPx = formatPerpPx, formatCompact = formatCompactUsd
}: {
  perp?: PerpViewState | null;
  market?: HlPerpMarket | null;
  account?: HlAccountState | null;
  maxLev?: number;
  onlyIso?: boolean;
  tr?: PerpTranslate;
  formatPx?: PerpFormatPx;
  formatCompact?: PerpFormatCompact;
} = {}): PerpTradingSurfaceOps {
  const state = perp && typeof perp === 'object' ? perp : {};
  const chrome = buildPerpTradeChromeView({ perp: state, market, account, formatPx, formatCompact });
  const oType = normalizePerpOrderType(state.orderType);
  const isMarket = oType !== 'limit' && oType !== 'post_only';
  const placeholderKey = isMarket ? 'perp.marketPricePlaceholder' : 'perp.limitPriceLabel';
  const placeholder = isMarket ? tr('以最优市价成交', 'Best Market Price') : tr('委托价格', 'Limit Price');
  const ops: PerpTradingSurfaceOps = {
    texts: Object.entries(chrome.texts),
    tones: [
      ['perp-upnl-val', chrome.upnlTone, true],
      ['perp-change-24h', chrome.changeTone, false]
    ],
    hidden: [
      ['perp-spot-banner', chrome.hideSpotBanner],
      ['perp-overview-panel', chrome.isTradeView],
      ['perp-trade-panel', !chrome.isTradeView]
    ],
    active: [
      ['perp-mode-isolated', 'active', state.marginMode !== 'cross'],
      ['perp-mode-cross', 'active', state.marginMode === 'cross'],
      ['perp-type-market', 'active', oType === 'market'],
      ['perp-type-limit', 'active', oType === 'limit'],
      ['perp-type-post-only', 'active', oType === 'post_only'],
      ['perp-limit-price-row', 'hidden', false],
      ['perp-limit-price-row', 'is-market-locked', isMarket]
    ],
    disabled: [
      ['perp-mode-cross', Boolean(onlyIso)],
      ['perp-limit-price-input', isMarket]
    ],
    attrs: [['perp-limit-price-input', 'data-i18n-placeholder', placeholderKey]],
    props: [
      ['perp-limit-price-input', 'placeholder', placeholder],
      ['perp-reduce-only-chk', 'checked', Boolean(state.reduceOnly)],
      ['perp-leverage-slider', 'max', String(maxLev)]
    ],
    inputs: [['perp-leverage-slider', String(Math.max(1, num(state.leverage, 5) || 5))]],
    isTradeView: chrome.isTradeView,
    iconSymbol: chrome.iconSymbol
  };
  if (isMarket) ops.inputs.push([PERP_LIMIT_PRICE_ID, '']);
  return ops;
}

/** 首页列表 chrome：分类 pill 的 active/自选计数、排序指示、搜索清除按钮。 */
export function buildPerpOverviewChromeView({ perp = {}, favorites = [], tr = (zh) => zh }: {
  perp?: PerpViewState | null;
  favorites?: string[];
  tr?: PerpTranslate;
} = {}): PerpOverviewChromeView {
  const state = perp && typeof perp === 'object' ? perp : {};
  const activeCat = state.overviewCategory || 'crypto';
  const sortKey = state.overviewSortKey || 'vol';
  const sortDir = state.overviewSortDir || 'desc';
  const indFor = (k: string) => (sortKey === k ? (sortDir === 'asc' ? '↑' : '↓') : '⇅');
  const favCount = Array.isArray(favorites) ? favorites.length : 0;
  const queries: Array<[string, string, boolean | string]> = [];
  ['favorites', 'crypto', 'stocks', 'all'].forEach((cat) => {
    queries.push([`#perp-overview-cats [data-cat="${cat}"]`, 'active', cat === activeCat]);
  });
  queries.push(['#perp-overview-cats [data-cat="favorites"]', 'text', `${tr('⭐ 自选', '⭐ Watchlist')} (${favCount})`]);
  return {
    texts: [
      ['perp-sort-ind-vol', indFor('vol')],
      ['perp-sort-ind-px', indFor('px')],
      ['perp-sort-ind-chg', indFor('chg')]
    ],
    hidden: [['perp-overview-search-clear', String(state.overviewSearch || '').length === 0]],
    queries
  };
}

/** 底部 tab 与批量操作按钮（持仓/委托计数 + busy 态文案）。 */
export function buildPerpBottomChromeView({ perp = {}, tab = 'positions', account = null, tr = (zh) => zh }: {
  perp?: PerpViewState | null;
  tab?: string;
  account?: HlAccountState | null;
  tr?: PerpTranslate;
} = {}): PerpBottomChromeView {
  const state = perp && typeof perp === 'object' ? perp : {};
  const acct = account && typeof account === 'object' ? account : null;
  const posCount = acct && Array.isArray(acct.positions) ? acct.positions.length : 0;
  const ordCount = acct && Array.isArray(acct.openOrders) ? acct.openOrders.length : 0;
  const busy = state.actionBusyKey === 'batch';
  const mode = (tab === 'positions' && posCount > 0) ? 'close' : ((tab === 'orders' && ordCount > 0) ? 'cancel' : '');
  const countSuffix = (n: number) => (n > 0 ? ` (${n})` : '');
  const label = mode === 'close'
    ? (busy ? tr('平仓中...', 'Closing...') : tr('一键全平', 'Close All'))
    : (busy ? tr('撤单中...', 'Cancelling...') : tr('全部撤单', 'Cancel All'));
  return {
    texts: [
      ['perp-tab-positions', `${tr('当前持仓', 'Positions')}${countSuffix(posCount)}`],
      ['perp-tab-orders', `${tr('当前委托', 'Open Orders')}${countSuffix(ordCount)}`],
      ['btn-perp-batch-action', label]
    ],
    active: [
      ['perp-tab-positions', 'active', tab === 'positions'],
      ['perp-tab-orders', 'active', tab === 'orders'],
      ['perp-tab-fills', 'active', tab === 'fills'],
      ['btn-perp-batch-action', 'hidden', !mode]
    ],
    disabled: [['btn-perp-batch-action', mode ? busy : false]]
  };
}

/** 盘口：数量列头文案 + 无框架兜底时的中间价/占比文案与深度条。 */
export function buildPerpOrderbookChromeView({
  orderbook = null, market = null, coin = '', tr = (zh) => zh, formatPx = formatPerpPx
}: {
  orderbook?: PerpBookSnapshot | null;
  market?: HlPerpMarket | null;
  coin?: unknown;
  tr?: PerpTranslate;
  formatPx?: PerpFormatPx;
} = {}): PerpOrderbookChromeView {
  const view = buildOrderbookHeaderView({ orderbook, market, coin, formatPx });
  return {
    sizeHeader: `${tr('数量', 'Size')} (${view.baseSymbol})`,
    fallback: {
      texts: [
        ['perp-ob-mid-badge', view.midBadge],
        ['perp-ob-mid-sub', view.midSub],
        ['perp-ob-bid-summary', view.bidSummary],
        ['perp-ob-ask-summary', view.askSummary]
      ],
      tones: [['perp-ob-mid-sub', view.midTone, false]],
      styles: [
        ['perp-ob-bid-bar', 'transform', `scaleX(${view.bidFrac.toFixed(3)})`],
        ['perp-ob-ask-bar', 'transform', `scaleX(${view.askFrac.toFixed(3)})`]
      ]
    }
  };
}

/** 首页合约行（pair / DEX 角标 / 24h 量文案）与归一化后的搜索词。 */
export function buildPerpOverviewRowsView({
  markets = [], query = '', category = 'crypto', favorites = [], sortKey = 'vol', sortDir = 'desc',
  limit = 120, tr = (zh) => zh
}: {
  markets?: HlPerpMarket[];
  query?: unknown;
  category?: string;
  favorites?: string[];
  sortKey?: string;
  sortDir?: string;
  limit?: number;
  tr?: PerpTranslate;
} = {}): PerpOverviewRowsView {
  const q = String(query == null ? '' : query).trim().toUpperCase();
  const filtered = filterAndSortPerpOverview({
    markets, query: q, category, favorites, sortKey, sortDir, limit
  });
  const rows = (Array.isArray(filtered) ? filtered : []).slice(0, limit).map((m) => ({
    ...m,
    pair: resolvePerpPairLabel(m.name),
    dexTag: m.dex ? String(m.dex).toUpperCase() : (parsePerpCoinName(m.name).dexTag as string),
    volText: `${tr('24h量', '24h Vol')} ${formatPerpVolumeUsd(m.dayNtlVlm)}`
  }));
  return { query: q, rows };
}

/** 成交历史行：聚合后补 pair；fee 缺失删字段（null 会被 Number(null)=0 误显示 $0）。 */
export function buildPerpFillItemsView({ fills = [], limit = 20, formatPair = null }: {
  fills?: unknown;
  limit?: number;
  formatPair?: ((coin: string) => string) | null;
} = {}): PerpFillItem[] {
  const aggregate = aggregatePerpFills({ fills, limit });
  return (aggregate.items || []).map((f) => {
    const pair = typeof formatPair === 'function' ? formatPair(f.coin as string) : resolvePerpPairLabel(f.coin);
    const item: PerpFillItem = { ...f, pair };
    if (item.fee === null) delete item.fee;
    return item;
  });
}

/** 票面元信息（名义 / 数量或所需保证金 / 预估强平 / 手续费）：浏览器里也由旧层写这 5 个节点。 */
export function buildPerpTicketMetaView({ evalRes = {}, perp = {}, market = null, tr = (zh) => zh, formatPx = formatPerpPx }: {
  evalRes?: PerpOrderEvalInput | null;
  perp?: PerpViewState | null;
  market?: HlPerpMarket | null;
  tr?: PerpTranslate;
  formatPx?: PerpFormatPx;
} = {}): { texts: Array<[string, string]> } {
  const meta = buildPerpOrderMetaView({ evalRes, perp, market, formatPx });
  const sizeLabel = meta.sizeLabel ? tr(meta.sizeLabel.zh, meta.sizeLabel.en) : '--';
  return {
    texts: [
      ['perp-meta-notional', meta.notional], ['perp-meta-size-label', sizeLabel], ['perp-meta-size', meta.size],
      ['perp-meta-liq', meta.liq], ['perp-meta-fee', meta.fee]
    ].map(([id, value]): [string, string] => [id, value || '--'])
  };
}

/** 无框架（Node 单测）时的票面兜底：错误横幅 + 下单按钮文案/禁用态。浏览器里整体不调用。 */
export function buildPerpTicketFallbackView({ evalRes = {}, perp = {}, errText = '', tr = (zh) => zh }: {
  evalRes?: PerpOrderEvalInput | null;
  perp?: PerpViewState | null;
  errText?: string;
  tr?: PerpTranslate;
} = {}): PerpTicketFallbackView {
  const state = perp && typeof perp === 'object' ? perp : {};
  const lev = Math.max(1, num(state.leverage, 5) || 5);
  const busyText = state.submitting ? tr('提交签名中...', 'Submitting...') : '';
  const res = evalRes && typeof evalRes === 'object' ? evalRes : {};
  return {
    texts: [
      ['perp-error-banner', errText],
      ['btn-perp-submit', res.text || ''],
      ['btn-perp-submit-long', busyText || tr(`买入 (做多) ${lev}x`, `Buy Long ${lev}x`)],
      ['btn-perp-submit-short', busyText || tr(`卖出 (做空) ${lev}x`, `Sell Short ${lev}x`)]
    ],
    hidden: [['perp-error-banner', !errText]],
    disabled: [
      ['btn-perp-submit', Boolean(res.disabled)],
      ['btn-perp-submit-long', Boolean(res.disabled)],
      ['btn-perp-submit-short', Boolean(res.disabled)]
    ]
  };
}
