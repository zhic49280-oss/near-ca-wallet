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

import {
  computePerpOpenInterestUsd, filterAndSortPerpOverview, parsePerpCoinName, selectPerpMarket
} from './markets.mjs';
import { summarizePerpPositions } from './positions.mjs';
import { aggregatePerpFills } from './fills.mjs';
import { normalizePerpOrderType } from './ui-state.mjs';
import { formatFundingRate, resolveNextFundingSettlement } from './funding.mjs';
import { formatCompactUsd, formatPerpChangePct, formatPerpPx, formatPerpVolumeUsd } from './format.mjs';
import { buildOrderbookView } from './orderbook.mjs';

const PERP_OB_ROWS = 8;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pickFn(fn, fallback) {
  return typeof fn === 'function' ? fn : fallback;
}

/** 合约 → 展示币对 / DEX 角标（HIP-3 `dex:BASE` 语义集中一份）。 */
export function resolvePerpPairLabel(coin) {
  return parsePerpCoinName(coin || '').pairLabel;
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
} = {}) {
  const fmtPx = pickFn(formatPx, formatPerpPx);
  const markPx = market && num(market.markPx, 0) > 0 ? num(market.markPx, 0) : null;
  const chg = formatPerpChangePct(market ? market.change24hPct : null);
  const baseSymbol = (parsePerpCoinName(coin || (market && market.name) || 'BTC').pairLabel.split('-')[0]) || 'BTC';
  const ob = orderbook && typeof orderbook === 'object' ? orderbook : null;
  const bids = ob && Array.isArray(ob.bids) ? ob.bids : [];
  const asks = ob && Array.isArray(ob.asks) ? ob.asks : [];
  const view = {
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
 * now 由调用方注入（Node 单测可固定时间戳），intervalMs 默认 1h（Hyperliquid 逐时结算）。
 */
export function buildPerpFundingCountdownView({ market = null, now = Date.now(), intervalMs } = {}) {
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
export function buildPerpOrderMetaView({ evalRes = {}, perp = {}, market = null, formatPx = formatPerpPx } = {}) {
  const res = evalRes && typeof evalRes === 'object' ? evalRes : {};
  const fmtPx = pickFn(formatPx, formatPerpPx);
  const isCoinMode = (perp && perp.inputUnit) === 'coin';
  const base = (parsePerpCoinName((market && market.name) || (perp && perp.selectedCoin) || 'BTC').pairLabel.split('-')[0]) || 'BTC';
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
    liq: num(res.estLiqPx, 0) > 0 ? `$${fmtPx(res.estLiqPx)}` : '--',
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
} = {}) {
  const state = perp && typeof perp === 'object' ? perp : {};
  const fmtPx = pickFn(formatPx, formatPerpPx);
  const fmtCompact = pickFn(formatCompact, formatCompactUsd);
  const selected = state.selectedCoin || 'BTC';
  const mkt = market || selectPerpMarket({ markets: state.markets, coin: selected });
  const acct = account && typeof account === 'object' ? account : null;
  const texts = {};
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
  texts['perp-coin-name'] = dexTag ? `${pairLabel} (${dexTag})` : pairLabel;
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
} = {}) {
  const state = perp && typeof perp === 'object' ? perp : {};
  const chrome = buildPerpTradeChromeView({ perp: state, market, account, formatPx, formatCompact });
  const oType = normalizePerpOrderType(state.orderType);
  const isMarket = oType !== 'limit' && oType !== 'post_only';
  const placeholderKey = isMarket ? 'perp.marketPricePlaceholder' : 'perp.limitPriceLabel';
  const placeholder = isMarket ? tr('以最优市价成交', 'Best Market Price') : tr('委托价格', 'Limit Price');
  const ops = {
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
export function buildPerpOverviewChromeView({ perp = {}, favorites = [], tr = (zh) => zh } = {}) {
  const state = perp && typeof perp === 'object' ? perp : {};
  const activeCat = state.overviewCategory || 'crypto';
  const sortKey = state.overviewSortKey || 'vol';
  const sortDir = state.overviewSortDir || 'desc';
  const indFor = (k) => (sortKey === k ? (sortDir === 'asc' ? '↑' : '↓') : '⇅');
  const favCount = Array.isArray(favorites) ? favorites.length : 0;
  const queries = [];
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
export function buildPerpBottomChromeView({ perp = {}, tab = 'positions', account = null, tr = (zh) => zh } = {}) {
  const state = perp && typeof perp === 'object' ? perp : {};
  const acct = account && typeof account === 'object' ? account : null;
  const posCount = acct && Array.isArray(acct.positions) ? acct.positions.length : 0;
  const ordCount = acct && Array.isArray(acct.openOrders) ? acct.openOrders.length : 0;
  const busy = state.actionBusyKey === 'batch';
  const mode = (tab === 'positions' && posCount > 0) ? 'close' : ((tab === 'orders' && ordCount > 0) ? 'cancel' : '');
  const countSuffix = (n) => (n > 0 ? ` (${n})` : '');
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
} = {}) {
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
} = {}) {
  const q = String(query == null ? '' : query).trim().toUpperCase();
  const filtered = filterAndSortPerpOverview({
    markets, query: q, category, favorites, sortKey, sortDir, limit
  });
  const rows = (Array.isArray(filtered) ? filtered : []).slice(0, limit).map((m) => ({
    ...m,
    pair: resolvePerpPairLabel(m.name),
    dexTag: m.dex ? String(m.dex).toUpperCase() : parsePerpCoinName(m.name).dexTag,
    volText: `${tr('24h量', '24h Vol')} ${formatPerpVolumeUsd(m.dayNtlVlm)}`
  }));
  return { query: q, rows };
}

/** 成交历史行：聚合后补 pair；fee 缺失删字段（null 会被 Number(null)=0 误显示 $0）。 */
export function buildPerpFillItemsView({ fills = [], limit = 20, formatPair = null } = {}) {
  const aggregate = aggregatePerpFills({ fills, limit });
  return (aggregate.items || []).map((f) => {
    const pair = typeof formatPair === 'function' ? formatPair(f.coin) : resolvePerpPairLabel(f.coin);
    const item = { ...f, pair };
    if (item.fee === null) delete item.fee;
    return item;
  });
}

/** 票面元信息（名义 / 数量或所需保证金 / 预估强平 / 手续费）：浏览器里也由旧层写这 5 个节点。 */
export function buildPerpTicketMetaView({ evalRes = {}, perp = {}, market = null, tr = (zh) => zh, formatPx = formatPerpPx } = {}) {
  const meta = buildPerpOrderMetaView({ evalRes, perp, market, formatPx });
  const sizeLabel = meta.sizeLabel ? tr(meta.sizeLabel.zh, meta.sizeLabel.en) : '--';
  return {
    texts: [
      ['perp-meta-notional', meta.notional], ['perp-meta-size-label', sizeLabel], ['perp-meta-size', meta.size],
      ['perp-meta-liq', meta.liq], ['perp-meta-fee', meta.fee]
    ].map(([id, value]) => [id, value || '--'])
  };
}

/** 无框架（Node 单测）时的票面兜底：错误横幅 + 下单按钮文案/禁用态。浏览器里整体不调用。 */
export function buildPerpTicketFallbackView({ evalRes = {}, perp = {}, errText = '', tr = (zh) => zh } = {}) {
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
