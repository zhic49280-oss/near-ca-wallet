import { render } from 'preact';
import { isRealDomNode } from '../components/realDom.js';
import { clearPanelProps, isPanelSlotRegistered } from './useWalletStore.js';
import { mountPanel } from './mount-panel.mjs';
import { PerpBottomListPanel, PerpOrderbookSidePanel, PerpOverviewPositionsPanel } from '../components/PerpOrderbookAndPositions.jsx';
import { PerpFundingCountdownPanel, PerpOrderbookMidPanel, PerpOrderbookPowerPanel, PerpOrderbookSizeLabelPanel } from '../components/PerpOrderbookPanels.jsx';
import { PerpOverviewPanel } from '../components/PerpOverviewPanel.jsx';
import { legacyHostPort } from './host-ports.mjs';

let _perpLegacyOrderbookWarned = false;

export function setInputValIfIdle(el, val) {
  if (!el || (typeof document !== 'undefined' && document.activeElement === el)) return;
  if (el.value !== val) el.value = val;
}

function mountPerpOverviewPositions(containerEl, props = {}) {
  if (!containerEl) return false;
  const positions = props && Array.isArray(props.positions) ? props.positions : [];
  if (!positions.length) {
    if (containerEl.id && isPanelSlotRegistered(containerEl.id)) {
      clearPanelProps(containerEl.id);
    } else if (isRealDomNode(containerEl)) {
      render(null, containerEl);
    }
    return true;
  }
  return mountPanel(containerEl, PerpOverviewPositionsPanel, props);
}

const __defaultPerpFramework = {
  mountPerpOrderbookSide: (el, props = {}) => mountPanel(el, PerpOrderbookSidePanel, props),
  mountPerpOrderbookSizeLabel: (el, props = {}) => mountPanel(el, PerpOrderbookSizeLabelPanel, props),
  mountPerpOrderbookMid: (el, props = {}) => mountPanel(el, PerpOrderbookMidPanel, props),
  mountPerpOrderbookPower: (el, props = {}) => mountPanel(el, PerpOrderbookPowerPanel, props),
  mountPerpFundingCountdown: (el, props = {}) => mountPanel(el, PerpFundingCountdownPanel, props),
  mountPerpBottomList: (el, props = {}) => mountPanel(el, PerpBottomListPanel, props),
  mountPerpOverviewPositionsPanel: mountPerpOverviewPositions,
  mountPerpOverview: (el, props = {}) => mountPanel(el, PerpOverviewPanel, props)
};

function framework() {
  return legacyHostPort('testHooks.perpFramework')
    || legacyHostPort('testHooks.framework')
    || __defaultPerpFramework;
}

export function applyPerpDomOps(h, ops) {
  if (!ops || typeof ops !== 'object') return;
  const each = (list, fn) => { if (list) for (let i = 0; i < list.length; i += 1) { const el = h.$(list[i][0]); if (el) fn(el, list[i]); } };
  each(ops.texts, (el, [, v]) => { el.textContent = v; });
  each(ops.hidden, (el, [, v]) => el.classList && el.classList.toggle('hidden', Boolean(v)));
  each(ops.active, (el, [, cls, v]) => el.classList && el.classList.toggle(cls, Boolean(v)));
  each(ops.disabled, (el, [, v]) => { el.disabled = Boolean(v); });
  each(ops.tones, (el, [id, tone, useCls]) => {
    if (useCls && el.classList) { el.classList.toggle('text-emerald', tone === 'up'); el.classList.toggle('text-rose', tone === 'down'); }
    else if (!useCls && el.style) el.style.color = tone === 'up' ? '#34d399' : (tone === 'down' ? '#fb7185' : (id === 'perp-ob-mid-sub' ? 'var(--text-muted)' : ''));
  });
  each(ops.attrs, (el, [, a, v]) => typeof el.setAttribute === 'function' && el.setAttribute(a, v));
  each(ops.props, (el, [, p, v]) => { el[p] = v; });
  each(ops.inputs, (el, [, v]) => setInputValIfIdle(el, v));
  each(ops.styles, (el, [, p, v]) => { if (el.style) el.style[p] = v; });
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function' && ops.queries) {
    ops.queries.forEach(([sel, kind, val]) => document.querySelectorAll(sel).forEach((el) => {
      if (kind === 'active' && el.classList) el.classList.toggle('active', Boolean(val));
      else if (kind === 'text') el.textContent = val;
    }));
  }
}

/** Build Preact + DOM rendering helpers for Perps orderbook, bottom list, ticket eval, overview, and surface. */
export function createPerpOrderbookRenderers(h) {
  function renderPerpOrderbookLegacySide(el, ob, side, szDec) {
    if (!_perpLegacyOrderbookWarned) {
      _perpLegacyOrderbookWarned = true;
      console.warn('[perps] mountPerpOrderbookSide 不可用，盘口回退旧 innerHTML 渲染（仅 Node/无框架环境）');
    }
    el.innerHTML = h.perpDomainFn('buildOrderbookSideMarkup')?.({ orderbook: ob, side, rows: 8, szDecimals: szDec, formatPx: h.formatPerpPx, escapeText: h.escapeHtml })
      || '<div class="perp-ob-row"><span>--</span><span>--</span></div>';
  }

  function renderPerpOrderbook() {
    const st = h.getState();
    const ob = st.perp ? st.perp.orderbook : null;
    const market = h.getSelectedPerpMarket();
    const coin = (st.perp && st.perp.selectedCoin) || 'BTC';
    const szDec = market ? market.szDecimals : undefined;
    const fw = framework() || {};
    const can = (name) => typeof fw[name] === 'function';
    const sides = [['perp-ob-bids', 'bid'], ['perp-ob-asks', 'ask']];
    if (!sides.every(([id]) => h.$(id))) return;
    sides.map(([id, side]) => {
      const el = h.$(id);
      if (can('mountPerpOrderbookSide') && fw.mountPerpOrderbookSide(el, { side, orderbook: ob, szDecimals: szDec, formatPerpPx: h.formatPerpPx })) return true;
      renderPerpOrderbookLegacySide(el, ob, side, szDec);
      return false;
    });

    const szHdrEl = h.$('perp-ob-bid-sz-hdr');
    const midWrapEl = h.$('perp-ob-mid-wrap');
    const powerWrapEl = h.$('perp-ob-power-wrap');
    const mountedSize = Boolean(can('mountPerpOrderbookSizeLabel') && szHdrEl && fw.mountPerpOrderbookSizeLabel(szHdrEl, { coin, market }));
    const mountedMid = midWrapEl && can('mountPerpOrderbookMid')
      && fw.mountPerpOrderbookMid(midWrapEl, { orderbook: ob, market, coin, formatPerpPx: h.formatPerpPx });
    const mountedPower = powerWrapEl && can('mountPerpOrderbookPower')
      && fw.mountPerpOrderbookPower(powerWrapEl, { orderbook: ob, market, coin, formatPerpPx: h.formatPerpPx });
    if (mountedMid && mountedPower) return;
    const chrome = h.perpDomainFn('buildPerpOrderbookChromeView')?.({ orderbook: ob, market, coin, tr: h.t, formatPx: h.formatPerpPx }) || null;
    if (!chrome) return;
    if (szHdrEl && !mountedSize) szHdrEl.textContent = chrome.sizeHeader;
    applyPerpDomOps(h, chrome.fallback);
  }

  function renderPerpBottomList() {
    const st = h.getState();
    const listEl = h.$('perp-bottom-list');
    if (!listEl) return;
    const tab = st.perp.bottomTab || 'positions';
    const acct = st.perp.account;
    const busyKey = (st.perp && st.perp.actionBusyKey) || '';
    const bottomChromeFn = h.perpDomainFn('buildPerpBottomChromeView');
    if (bottomChromeFn) applyPerpDomOps(h, bottomChromeFn({ perp: st.perp, tab, account: acct, tr: h.t }));
    const fw = framework();
    if (!fw || typeof fw.mountPerpBottomList !== 'function') return;
    const buildFills = tab === 'fills' && acct ? h.perpDomainFn('buildPerpFillItemsView') : null;
    const items = buildFills ? buildFills({ fills: acct.fills, limit: 20, formatPair: h.formatPerpDisplayPair }) : undefined;
    fw.mountPerpBottomList(listEl, { account: acct, markets: st.perp.markets, tab, busyKey, items, formatPair: h.formatPerpDisplayPair, formatPerpPx: h.formatPerpPx });
  }

  function preactOwnsPerpTicket() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis['__NEARCA_PREACT_PERP_TICKET__']) return true;
      const fw = framework();
      return Boolean(fw && fw.__preactOwnsPerpTicket);
    } catch (_) { return false; }
  }

  function evaluatePerpOrderUI(syncFromDom = true) {
    const st = h.getState();
    const market = h.getSelectedPerpMarket();
    if (syncFromDom) {
      const marginEl = h.$('perp-margin-input');
      const limitEl = h.$('perp-limit-price-input');
      if (marginEl && marginEl.value !== undefined) st.perp.marginInput = marginEl.value;
      if (limitEl && limitEl.value !== undefined) st.perp.limitPriceInput = limitEl.value;
      st.perp.tpInput = (h.$('perp-tp-input')?.value || '').trim();
      st.perp.slInput = (h.$('perp-sl-input')?.value || '').trim();
    }
    const evalRes = h.evaluatePerpOrderState({ market });
    const metaFn = h.perpDomainFn('buildPerpTicketMetaView');
    if (metaFn) applyPerpDomOps(h, metaFn({ evalRes, perp: st.perp, market, tr: h.t, formatPx: h.formatPerpPx }));
    const tpslCodeFn = h.perpDomainFn('resolvePerpTpslErrorCode');
    const tpslCode = tpslCodeFn ? tpslCodeFn({ perp: st.perp, market }) : '';
    const toastText = tpslCode ? h.peer('tpslToastText') : null;
    const tpslError = tpslCode
      ? (toastText ? toastText(tpslCode) : h.t('止盈止损校验暂不可用，请刷新页面重试', 'TP/SL validation unavailable; please reload'))
      : '';
    if (!preactOwnsPerpTicket()) {
      const fbFn = h.perpDomainFn('buildPerpTicketFallbackView');
      if (fbFn) applyPerpDomOps(h, fbFn({ evalRes, perp: st.perp, errText: st.perp.errorMsg || tpslError || evalRes.error || '', tr: h.t }));
    }
    if (typeof h.updatePerpTpSlEstimateTooltip === 'function') h.updatePerpTpSlEstimateTooltip(null, true);
    return { ...evalRes, error: tpslError || evalRes.error };
  }

  function renderPerpOverviewPanel() {
    const st = h.getState();
    const acct = st.perp.account;
    const fw = framework();
    const posWrap = h.$('perp-overview-positions-wrap');
    if (posWrap) {
      const positions = acct && Array.isArray(acct.positions) ? acct.positions : [];
      const { hidden } = h.perpDomainFn('resolvePerpPositionsPanelVisibility')?.(positions) || { hidden: positions.length === 0 };
      posWrap.classList.toggle('hidden', hidden);
      if (fw && typeof fw.mountPerpOverviewPositionsPanel === 'function') {
        fw.mountPerpOverviewPositionsPanel(posWrap, {
          positions, formatPair: h.formatPerpDisplayPair, formatPerpPx: h.formatPerpPx,
          onSelectCoin: (coin) => { const openTrade = h.openPerpTrade; if (typeof openTrade === 'function') openTrade(coin); }
        });
      }
    }
    const favCoins = h.getPerpFavoriteCoins();
    const q = String(h.$('perp-overview-search')?.value || st.perp.overviewSearch || '').trim().toUpperCase();
    st.perp.overviewSearch = q;
    const ovChromeFn = h.perpDomainFn('buildPerpOverviewChromeView');
    if (ovChromeFn) applyPerpDomOps(h, ovChromeFn({ perp: st.perp, favorites: favCoins, tr: h.t }));
    const listEl = h.$('perp-overview-list');
    if (!listEl || !fw || typeof fw.mountPerpOverview !== 'function') return;
    const mkts = Array.isArray(st.perp.markets) ? st.perp.markets : [];
    if (mkts.length === 0) {
      fw.mountPerpOverview(listEl, { rows: [], emptyText: h.t('正在加载 Hyperliquid 实时合约...', 'Loading Hyperliquid markets...'), formatPerpPx: h.formatPerpPx });
      return;
    }
    const rowsFn = h.perpDomainFn('buildPerpOverviewRowsView');
    const built = rowsFn
      ? rowsFn({ markets: mkts, query: q, category: st.perp.overviewCategory || 'crypto', favorites: favCoins, sortKey: st.perp.overviewSortKey || 'vol', sortDir: st.perp.overviewSortDir || 'desc', limit: 120, tr: h.t })
      : { rows: mkts.slice(0, 120) };
    fw.mountPerpOverview(listEl, { rows: built.rows, emptyText: h.t('暂无匹配合约', 'No matching contracts'), formatPerpPx: h.formatPerpPx });
  }

  function renderSurface() {
    const st = h.getState();
    const tokens = h.getTokens();
    const market = h.getSelectedPerpMarket();
    const { maxLev, onlyIso } = h.resolvePerpMarginBounds(market);
    const surfaceFn = h.perpDomainFn('buildPerpTradingSurfaceView');
    const surface = surfaceFn ? surfaceFn({ perp: st.perp, market, account: st.perp.account, maxLev, onlyIso, tr: h.t, formatPx: h.formatPerpPx, formatCompact: h.formatCompactUsd }) : null;
    if (surface) applyPerpDomOps(h, surface);
    if (st.perp.subView !== 'trade') renderPerpOverviewPanel();

    const coinRaw = (surface && surface.iconSymbol) || (market ? market.name : (st.perp.selectedCoin || 'BTC'));
    const coinIconEl = h.$('perp-coin-icon');
    if (coinIconEl && tokens && typeof tokens.renderTokenIconWithBadge === 'function') coinIconEl.innerHTML = tokens.renderTokenIconWithBadge({ symbol: coinRaw, blockchain: 'hype' }, 20, false);
    const favBtn = h.$('btn-perp-fav-current');
    if (favBtn) { const isFav = h.getPerpFavoriteCoins().includes(coinRaw); favBtn.textContent = isFav ? '★' : '☆'; favBtn.style.color = isFav ? '#fbbf24' : 'var(--text-secondary)'; }
    updatePerpFundingCountdown();

    const curIv = st.perp.chartInterval || '15m';
    const pinnedIvs = Array.isArray(st.perp.pinnedIntervals) && st.perp.pinnedIntervals.length ? st.perp.pinnedIntervals : ['5m', '15m', '1h', '4h', '1d'];
    if (typeof document !== 'undefined') document.querySelectorAll('#perp-interval-pills [data-iv]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-iv') === curIv));
    const moreIvBtn = h.$('btn-perp-iv-more');
    if (moreIvBtn) {
      const isCustom = !pinnedIvs.includes(curIv);
      if (moreIvBtn.classList) moreIvBtn.classList.toggle('active', isCustom);
      moreIvBtn.textContent = `${isCustom ? (typeof h.getPerpIntervalLabel === 'function' ? h.getPerpIntervalLabel(curIv) : curIv) : h.t('更多', 'More')} ▾`;
    }
    const chartWrap = h.$('perp-chart-wrap');
    const chartSvgEl = h.$('perp-chart-svg');
    if (chartWrap) chartWrap.classList.remove('hidden');
    if (chartSvgEl && !(chartSvgEl.dataset && chartSvgEl.dataset.interacting === '1')) {
      const selIdx = Number.isInteger(st.perp.inspectedCandleIdx) ? st.perp.inspectedCandleIdx : null;
      const renderHost = h.peer('renderPerpChartHost');
      if (renderHost) renderHost(chartSvgEl, st.perp.candles, market, selIdx);
      else chartSvgEl.innerHTML = h.peer('renderPerpCandleSvg')?.(st.perp.candles, market, selIdx) || '';
      h.peer('bindPerpChartGestures')?.();
      h.peer('renderPerpCandleDetailBar')?.(st.perp.candles, selIdx);
      if (h.$('perp-chart-hl')) h.$('perp-chart-hl').textContent = '';
    }
  }

  function updatePerpFundingCountdown() {
    const el = h.$('perp-ob-funding-countdown');
    if (!el) return;
    const market = h.getSelectedPerpMarket();
    const fw = framework();
    if (fw && typeof fw.mountPerpFundingCountdown === 'function'
      && fw.mountPerpFundingCountdown(el, { market }) !== false) return;
    const formatRate = h.perpDomainFn('formatFundingRate');
    const nextSettle = h.perpDomainFn('resolveNextFundingSettlement');
    const frText = formatRate ? formatRate(market && market.fundingRate, 4) : '--';
    const settlement = nextSettle ? nextSettle({ now: Date.now() }) : null;
    el.textContent = `${frText} / ${settlement ? settlement.label : '--'}`;
  }

  return {
    renderPerpOrderbook,
    renderPerpBottomList,
    evaluatePerpOrderUI,
    renderPerpOverviewPanel,
    renderSurface,
    updatePerpFundingCountdown
  };
}
