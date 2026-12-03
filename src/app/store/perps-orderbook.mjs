// UI 层 · Perps 盘口 / 概览 / 票面适配（原 src/app/legacy/modules/perps-orderbook.mjs 的最终落点）。
import * as perpsDomain from '../../domain/perps/index.mjs';
import { createPerpOrderbookRenderers, setInputValIfIdle } from './perps-orderbook-render.mjs';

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
    openPerpTrade: typeof p.openPerpTrade === 'function' ? p.openPerpTrade : null,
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

  const renderers = createPerpOrderbookRenderers(h);
  const {
    renderPerpOrderbook,
    renderPerpBottomList,
    evaluatePerpOrderUI,
    renderPerpOverviewPanel,
    renderSurface,
    updatePerpFundingCountdown
  } = renderers;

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
