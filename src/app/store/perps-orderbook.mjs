// UI 层 · Perps 盘口 / 概览 / 票面适配（原 src/app/legacy/modules/perps-orderbook.mjs 的最终落点）。
//
// 分层归属：
// - 盘口聚合、视图模型与 UI 状态归约在 ../../domain/perps/{orderbook,view-model,ui-state}.mjs；
// - 本模块只做「state → Domain 视图 → Preact 插槽/DOM 属性」的落笔与刷新编排；
// - 宿主能力（DOM 查询、状态、网络、Preact 挂载桥）全部由调用方注入，模块自身不读旧全局桥。

import { render } from 'preact';
import { isRealDomNode } from '../components/realDom.js';
import { clearPanelProps, isPanelSlotRegistered } from './useWalletStore.js';
import { mountPanel } from './mount-panel.mjs';
import { PerpBottomListPanel, PerpOrderbookSidePanel, PerpOverviewPositionsPanel } from '../components/PerpOrderbookAndPositions.jsx';
import { PerpFundingCountdownPanel, PerpOrderbookMidPanel, PerpOrderbookPowerPanel, PerpOrderbookSizeLabelPanel } from '../components/PerpOrderbookPanels.jsx';
import { PerpOverviewPanel } from '../components/PerpOverviewPanel.jsx';
import { legacyHostPort } from './host-ports.mjs';
import * as perpsDomain from '../../domain/perps/index.mjs';

let _perpLegacyOrderbookWarned = false;

function setInputValIfIdle(el, val) {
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

function applyPerpDomOps(h, ops) {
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

/** 同一份 Domain 命名空间（宿主可用 resolveDomainFn 注入过渡期覆盖门面）。 */
function createDomainReader(resolveDomainFn) {
  const warned = {};
  return (name) => {
    if (typeof resolveDomainFn === 'function') return resolveDomainFn(name);
    const fn = perpsDomain[name];
    if (typeof fn === 'function') return fn;
    if (!warned[name]) {
      warned[name] = true;
      console.warn(`[perps] Domain ${name} unavailable`);
    }
    return null;
  };
}

/**
 * 装配 Perps 盘口/概览/票面适配层。
 * @param {object} ports $ / getState / t / showToast / formatPerpPx / formatCompactUsd / escapeHtml /
 *   resetFormFields / getTokens / getHyperliquid / getContracts / getInfra / getSelectedPerpMarket /
 *   resolvePerpMarginBounds / getPerpFavoriteCoins / getPerpIntervalLabel / evaluatePerpOrderState /
 *   updatePerpTpSlEstimateTooltip / clearPerpPctDots / resolveDomainFn(name) / peer(name)
 * @returns {object} 与迁移前 PERPS_ORDERBOOK_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createPerpsOrderbookFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  let _perpRefreshRunner = null;
  let _perpForceRefreshSeq = 0;
  let _lastHip3SyncAt = 0;

  const h = {
    $: typeof p.$ === 'function' ? p.$ : () => null,
    getState: typeof p.getState === 'function' ? p.getState : () => ({ perp: {} }),
    t: typeof p.t === 'function' ? p.t : (zh) => zh,
    showToast: typeof p.showToast === 'function' ? p.showToast : () => {},
    formatPerpPx: typeof p.formatPerpPx === 'function' ? p.formatPerpPx : (v) => String(v),
    formatCompactUsd: typeof p.formatCompactUsd === 'function' ? p.formatCompactUsd : (v) => String(v),
    escapeHtml: typeof p.escapeHtml === 'function' ? p.escapeHtml : (s) => String(s),
    resetFormFields: typeof p.resetFormFields === 'function' ? p.resetFormFields : () => {},
    getTokens: typeof p.getTokens === 'function' ? p.getTokens : () => null,
    getHyperliquid: typeof p.getHyperliquid === 'function' ? p.getHyperliquid : () => null,
    getContracts: typeof p.getContracts === 'function' ? p.getContracts : () => null,
    getInfra: typeof p.getInfra === 'function' ? p.getInfra : () => null,
    getSelectedPerpMarket: typeof p.getSelectedPerpMarket === 'function' ? p.getSelectedPerpMarket : () => null,
    resolvePerpMarginBounds: typeof p.resolvePerpMarginBounds === 'function' ? p.resolvePerpMarginBounds : () => ({ maxLev: 1, onlyIso: false }),
    getPerpFavoriteCoins: typeof p.getPerpFavoriteCoins === 'function' ? p.getPerpFavoriteCoins : () => [],
    formatPerpDisplayPair: typeof p.formatPerpDisplayPair === 'function' ? p.formatPerpDisplayPair : (c) => String(c),
    getPerpIntervalLabel: typeof p.getPerpIntervalLabel === 'function' ? p.getPerpIntervalLabel : (iv) => iv,
    evaluatePerpOrderState: typeof p.evaluatePerpOrderState === 'function' ? p.evaluatePerpOrderState : () => ({ ok: false }),
    updatePerpTpSlEstimateTooltip: typeof p.updatePerpTpSlEstimateTooltip === 'function' ? p.updatePerpTpSlEstimateTooltip : () => {},
    syncPerpInputUnitUI: typeof p.syncPerpInputUnitUI === 'function' ? p.syncPerpInputUnitUI : null,
    clearPerpPctDots: typeof p.clearPerpPctDots === 'function' ? p.clearPerpPctDots : () => {},
    perpDomainFn: createDomainReader(p.resolveDomainFn),
    peer: (name) => (typeof p.peer === 'function' ? p.peer(name) : null)
  };

  function renderPerpOrderbookLegacySide(el, ob, side, szDec) {
    if (!_perpLegacyOrderbookWarned) {
      _perpLegacyOrderbookWarned = true;
      console.warn('[perps] mountPerpOrderbookSide 不可用，盘口回退旧 innerHTML 渲染（仅 Node/无框架环境）');
    }
    // 行模板（档位/深度条/价格/数量文案）只有 Domain 一份，这里只落 innerHTML。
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
    // 中间价/买卖占比/深度条：Preact 槽位在位且真的挂载成功才交给它，否则用 Domain 的 chrome 视图兜底落笔。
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
      // 显隐判定（无持仓 = 整块隐藏）在 Domain，旧层只切 class。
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

  /** 交易区头部 + 图表段（顺序与原 renderPerpView 一致；盘口/票面/底部列表由表面层按序收尾）。 */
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
    // Preact 挂载端口返回 false = 当前环境没有真实 DOM（Node 单测桩），继续走文本兜底而不是静默留空。
    if (fw && typeof fw.mountPerpFundingCountdown === 'function'
      && fw.mountPerpFundingCountdown(el, { market }) !== false) return;
    const formatRate = h.perpDomainFn('formatFundingRate');
    const nextSettle = h.perpDomainFn('resolveNextFundingSettlement');
    const frText = formatRate ? formatRate(market && market.fundingRate, 4) : '--';
    const settlement = nextSettle ? nextSettle({ now: Date.now() }) : null;
    el.textContent = `${frText} / ${settlement ? settlement.label : '--'}`;
  }

  function getPerpRefreshRunner() {
    if (!_perpRefreshRunner) {
      const infra = h.getInfra();
      if (infra && typeof infra.createPerpRefreshRunner === 'function') _perpRefreshRunner = infra.createPerpRefreshRunner();
    }
    return _perpRefreshRunner;
  }

  function refreshPerpDataAsync(force = false) {
    const st = h.getState();
    const hl = h.getHyperliquid();
    const contracts = h.getContracts();
    const wallet = st.getActiveWallet();
    const runner = getPerpRefreshRunner();
    if (!hl || !contracts || !wallet || !runner) return Promise.resolve();
    const refreshWalletId = wallet.id;
    const isStale = () => { const cur = st.getActiveWallet(); return !cur || cur.id !== refreshWalletId; };
    const forceSeq = force ? ++_perpForceRefreshSeq : 0;
    const refreshBtns = force ? ['btn-perp-overview-refresh', 'btn-perp-trade-refresh'].map((id) => h.$(id)).filter(Boolean) : [];
    const prevBtnTexts = refreshBtns.map((b) => {
      if (!b.dataset) b.dataset = {};
      const raw = String(b.textContent || '').trim();
      if (!b.disabled && raw && raw !== '刷新中...' && raw !== 'Refreshing...') b.dataset.baseLabel = raw;
      return b.dataset.baseLabel || '';
    });
    const setBusy = (busy) => refreshBtns.forEach((b, i) => { b.disabled = busy; b.textContent = busy ? h.t('刷新中...', 'Refreshing...') : (prevBtnTexts[i] || h.t('刷新', 'Refresh')); });
    if (force) setBusy(true);

    const cachedAddr = contracts.resolveWalletEvmSender(wallet);
    if ((!st.perp.markets.length || !st.perp.account) && typeof st.loadCachedPerpSnapshot === 'function') {
      st.loadCachedPerpSnapshot(cachedAddr);
      h.peer('renderPerpView')?.();
    }
    const req = runner.run({
      walletId: refreshWalletId, address: cachedAddr, force,
      hasMarkets: Boolean(st.perp.markets.length), lastMarketSyncTs: st.perp.lastMarketSyncTs,
      resolveAddress: async () => { await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {}); return contracts.resolveWalletEvmSender(wallet); },
      fetchMarkets: () => hl.fetchHlMarkets(),
      fetchAccount: (addr) => hl.fetchHlAccountState(addr)
    });
    if (!force && req && req._perpWrapped) return req._perpWrapped;

    const out = req.then(async (res) => {
      if (!res || res.status !== 'ok' || isStale()) return;
      if (Array.isArray(res.markets) && res.markets.length > 0) { st.perp.markets = res.markets; st.perp.lastMarketSyncTs = Date.now(); }
      if (res.account) { st.perp.account = res.account; st.perp.lastAccountSyncTs = Date.now(); _lastHip3SyncAt = Date.now(); }
      if (typeof st.saveCachedPerpSnapshot === 'function') {
        st.saveCachedPerpSnapshot({ markets: Array.isArray(res.markets) && res.markets.length > 0 ? res.markets : undefined, account: res.account || undefined, accountAddr: res.address || cachedAddr });
      }
      await h.peer('refreshPerpOrderbookAndCandlesAsync')?.();
      if (!isStale() && force) h.showToast(h.t('合约数据已刷新', 'Perps synced'));
    }).catch((err) => {
      const describe = h.peer('formatPerpError');
      if (force && !isStale()) h.showToast(describe ? describe(err, '刷新合约数据失败，请稍后重试', 'Failed to refresh Perps. Please try again.') : h.t('刷新合约数据失败，请稍后重试', 'Failed to refresh Perps. Please try again.'));
    }).finally(() => { if (force && forceSeq === _perpForceRefreshSeq) setBusy(false); });
    if (!force && runner.inFlight === req) req._perpWrapped = out;
    return out;
  }

  function clearPerpPctDots(targetPct = null) {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('.perp-okx-pct-dots [data-pct]').forEach((dot) => {
      const dVal = Number(dot.getAttribute('data-pct'));
      dot.classList.toggle('active', Number.isFinite(targetPct) && targetPct > 0 && Number.isFinite(dVal) && Math.abs(dVal - targetPct) < 0.02);
    });
  }

  function applyPerpUiAction(action, extraCtx = {}) {
    const st = h.getState();
    const reduce = h.perpDomainFn('reducePerpUiState');
    if (!reduce) return null;
    const hl = h.getHyperliquid();
    const res = reduce(st.perp, action, {
      market: h.getSelectedPerpMarket(), account: st.perp.account,
      formatSize: hl && typeof hl.formatHlSize === 'function' ? hl.formatHlSize : null, ...extraCtx
    });
    if (res.toast) { h.showToast(h.t(res.toast.zh, res.toast.en)); return res; }
    if (res.error) return res;
    if (res.clearFields && res.clearFields.length) h.resetFormFields(res.clearFields, st.perp, res.patch);
    else if (res.patch) Object.assign(st.perp, res.patch);
    if (res.clearPctDots) h.clearPerpPctDots();
    if ('pctDots' in res) h.clearPerpPctDots(res.pctDots);
    (res.fields || []).forEach(([id, val]) => setInputValIfIdle(h.$(id), val));
    if (res.focusId) { const fEl = h.$(res.focusId); if (fEl && typeof fEl.focus === 'function') fEl.focus(); }
    return res;
  }

  function readPerpViewportScrollY() {
    if (typeof window === 'undefined') return 0;
    const winY = Number(window.scrollY ?? window.pageYOffset ?? 0);
    if (Number.isFinite(winY) && winY > 0) return winY;
    return Number((typeof document !== 'undefined' && ((document.documentElement && document.documentElement.scrollTop) || (document.body && document.body.scrollTop))) || 0) || 0;
  }

  function scrollPerpViewportTo(y) {
    const targetY = Math.max(0, Number(y) || 0);
    const apply = () => {
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') { try { window.scrollTo(0, targetY); } catch (_) {} }
      if (typeof document === 'undefined') return;
      if (document.documentElement) document.documentElement.scrollTop = targetY;
      if (document.body) document.body.scrollTop = targetY;
      [h.$('view-perp'), typeof document.querySelector === 'function' ? document.querySelector('.main-content') : null]
        .forEach((el) => { if (el && typeof el.scrollTop === 'number') el.scrollTop = targetY; });
    };
    apply();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
  }

  function resetPerpOrderForm(opts = {}) {
    applyPerpUiAction({ type: 'reset-order-form', ...opts });
    if (typeof h.updatePerpTpSlEstimateTooltip === 'function') h.updatePerpTpSlEstimateTooltip(null, false);
    if (typeof h.syncPerpInputUnitUI === 'function') h.syncPerpInputUnitUI();
  }

  /** 进入交易页：切币 / 双清表单 / 杠杆偏好 / 缓存 K 线（滚动、渲染、刷新、实时流由表面层按序接管）。 */
  function prepareTradeEntry(coin) {
    const st = h.getState();
    const nextCoin = coin ? String(coin) : (st.perp.selectedCoin || 'BTC');
    const changedCoin = nextCoin !== st.perp.selectedCoin;
    st.perp.selectedCoin = nextCoin;
    st.perp.subView = 'trade';
    resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true });
    const resolveEntry = h.perpDomainFn('resolvePerpTradeEntry');
    const entry = resolveEntry ? resolveEntry({ account: st.perp.account, markets: st.perp.markets, coin: nextCoin }) : null;
    if (entry && entry.leverage) st.perp.leverage = entry.leverage;
    if (entry && entry.marginMode) st.perp.marginMode = entry.marginMode;
    Object.assign(st.perp, { inspectedCandleIdx: null, chartOffsetFromEnd: 0, chartVisibleCount: 48, overviewSearch: '' });
    h.peer('stopPerpChartMotion')?.();
    if (h.$('perp-overview-search')) h.$('perp-overview-search').value = '';
    if (h.$('perp-overview-search-clear')) h.$('perp-overview-search-clear').classList.add('hidden');
    if (changedCoin) st.perp.orderbook = null;
    if (typeof st.getCachedPerpCandles === 'function') st.perp.candles = st.getCachedPerpCandles(nextCoin, st.perp.chartInterval || '15m') || [];
    else if (changedCoin) st.perp.candles = [];
    if (typeof st.loadCachedPerpSnapshot === 'function') st.loadCachedPerpSnapshot();
  }

  /** 回到合约首页列表（滚动位置恢复与重绘由表面层按序接管）。 */
  function resetToOverview() {
    const st = h.getState();
    st.perp.inspectedCandleIdx = null;
    st.perp.subView = 'overview';
    h.peer('stopPerpLiveFeed')?.();
  }

  function setPerpSide(side) { if (applyPerpUiAction({ type: 'select-side', side })) h.peer('renderPerpView')?.(); }
  function setPerpMarginMode(mode) { const r = applyPerpUiAction({ type: 'set-margin-mode', mode }); if (r && !r.toast) h.peer('renderPerpView')?.(); }
  function setPerpOrderType(orderType) { if (applyPerpUiAction({ type: 'set-order-type', orderType })) h.peer('renderPerpView')?.(); }
  function handlePerpOverviewSearch(val) { applyPerpUiAction({ type: 'overview-search', value: val }); renderPerpOverviewPanel(); }
  function clearPerpOverviewSearch() { applyPerpUiAction({ type: 'clear-overview-search' }); if (h.$('perp-overview-search-clear')) h.$('perp-overview-search-clear').classList.add('hidden'); renderPerpOverviewPanel(); }
  function clearPerpMarketSearch() { applyPerpUiAction({ type: 'clear-market-search' }); if (h.$('perp-market-search-clear')) h.$('perp-market-search-clear').classList.add('hidden'); h.peer('renderPerpMarketsSheet')?.(); }
  function setPerpOverviewCategory(category) { applyPerpUiAction({ type: 'overview-category', category }); renderPerpOverviewPanel(); }
  function togglePerpOverviewSort(key) { applyPerpUiAction({ type: 'toggle-overview-sort', key }); renderPerpOverviewPanel(); }
  function fillPerpBboPrice() { const r = applyPerpUiAction({ type: 'fill-bbo-price' }); if (r && !r.error) h.peer('renderPerpView')?.(); }
  function togglePerpReduceOnly(checked) { applyPerpUiAction({ type: 'toggle-reduce-only', checked }); evaluatePerpOrderUI(); }
  function setPerpLeverage(value) { applyPerpUiAction({ type: 'set-leverage', value }); if (h.$('perp-lev-val')) h.$('perp-lev-val').textContent = `${h.getState().perp.leverage}x`; evaluatePerpOrderUI(); }
  function handlePerpLimitPriceInput() { h.getState().perp.errorMsg = ''; evaluatePerpOrderUI(); }
  function setPerpMarginPercent(percent) { const r = applyPerpUiAction({ type: 'margin-percent', percent }); if (r && !r.toast && !r.error) evaluatePerpOrderUI(); }
  function fillPerpLimitPrice(px) { applyPerpUiAction({ type: 'fill-limit-price', px }); h.peer('renderPerpView')?.(); }
  function setPerpBottomTab(tab) { applyPerpUiAction({ type: 'bottom-tab', tab }); renderPerpBottomList(); }
  function setPerpMarketFilter(filter) { applyPerpUiAction({ type: 'market-filter', filter }); h.peer('renderPerpMarketsSheet')?.(); }

  return {
    renderPerpOrderbook,
    renderPerpBottomList,
    evaluatePerpOrderUI,
    renderPerpOverviewPanel,
    renderSurface,
    updatePerpFundingCountdown,
    refreshPerpDataAsync,
    clearPerpPctDots,
    applyPerpUiAction,
    readPerpViewportScrollY,
    scrollPerpViewportTo,
    resetPerpOrderForm,
    prepareTradeEntry,
    resetToOverview,
    setPerpSide,
    setPerpMarginMode,
    setPerpOrderType,
    handlePerpOverviewSearch,
    clearPerpOverviewSearch,
    clearPerpMarketSearch,
    setPerpOverviewCategory,
    togglePerpOverviewSort,
    fillPerpBboPrice,
    togglePerpReduceOnly,
    setPerpLeverage,
    handlePerpLimitPriceInput,
    setPerpMarginPercent,
    fillPerpLimitPrice,
    setPerpBottomTab,
    setPerpMarketFilter
  };
}
