  function setInputValIfIdle(el, val) {
    if (!el || (typeof document !== 'undefined' && document.activeElement === el)) return;
    if (el.value !== val) el.value = val;
  }

  function getPerpFramework() {
    return (typeof window !== 'undefined' && window.NearCAFramework)
      || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework)
      || null;
  }

  function applyPerpDomOps(ops) {
    if (!ops || typeof ops !== 'object') return;
    const each = (list, fn) => { if (list) for (let i = 0; i < list.length; i += 1) { const el = $(list[i][0]); if (el) fn(el, list[i]); } };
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

  let _perpLegacyOrderbookWarned = false;
  function renderPerpOrderbookLegacySide(el, ob, side, szDec) {
    if (!_perpLegacyOrderbookWarned) {
      _perpLegacyOrderbookWarned = true;
      console.warn('[perps] mountPerpOrderbookSide 不可用，盘口回退旧 innerHTML 渲染（仅 Node/无框架环境）');
    }
    const buildView = perpDomainFn('buildOrderbookSideView');
    const view = buildView ? buildView({ orderbook: ob, side, rows: 8, szDecimals: szDec }) : null;
    el.innerHTML = (view && view.rows.length)
      ? view.rows.map((r) => `<button type="button" class="perp-ob-row ${side}" data-action="fill-perp-ob-px" data-px="${escapeHtml(String(r.px))}"><div class="perp-ob-row-depth" style="transform:scaleX(${(r.depthPct / 100).toFixed(3)})"></div><span class="perp-ob-px">${escapeHtml(formatPerpPx(r.px))}</span><span>${escapeHtml(r.szText)}</span></button>`).join('')
      : '<div class="perp-ob-row"><span>--</span><span>--</span></div>';
  }

  function renderPerpOrderbook() {
    const st = getState();
    const ob = st.perp ? st.perp.orderbook : null;
    const market = getSelectedPerpMarket();
    const coin = (st.perp && st.perp.selectedCoin) || 'BTC';
    const szDec = market ? market.szDecimals : undefined;
    const fw = getPerpFramework();
    const bidsEl = $('perp-ob-bids');
    const asksEl = $('perp-ob-asks');
    if (!bidsEl || !asksEl) return;

    if (fw && typeof fw.mountPerpOrderbookSide === 'function') {
      fw.mountPerpOrderbookSide(bidsEl, { side: 'bid', orderbook: ob, szDecimals: szDec, formatPerpPx });
      fw.mountPerpOrderbookSide(asksEl, { side: 'ask', orderbook: ob, szDecimals: szDec, formatPerpPx });
    } else {
      renderPerpOrderbookLegacySide(bidsEl, ob, 'bid', szDec);
      renderPerpOrderbookLegacySide(asksEl, ob, 'ask', szDec);
    }

    const szHdrEl = $('perp-ob-bid-sz-hdr');
    const midWrapEl = $('perp-ob-mid-wrap');
    const powerWrapEl = $('perp-ob-power-wrap');
    if (fw && typeof fw.mountPerpOrderbookSizeLabel === 'function' && szHdrEl) fw.mountPerpOrderbookSizeLabel(szHdrEl, { coin, market });
    if (fw && typeof fw.mountPerpOrderbookMid === 'function' && midWrapEl) fw.mountPerpOrderbookMid(midWrapEl, { orderbook: ob, market, coin, formatPerpPx });
    if (fw && typeof fw.mountPerpOrderbookPower === 'function' && powerWrapEl) fw.mountPerpOrderbookPower(powerWrapEl, { orderbook: ob, market, coin, formatPerpPx });
    if (!fw || typeof fw.mountPerpOrderbookMid !== 'function' || typeof fw.mountPerpOrderbookPower !== 'function' || !midWrapEl || !powerWrapEl) {
      const chromeFn = perpDomainFn('buildPerpOrderbookChromeView');
      const chrome = chromeFn ? chromeFn({ orderbook: ob, market, coin, tr: t, formatPx: formatPerpPx }) : null;
      if (chrome) {
        if (szHdrEl && (!fw || typeof fw.mountPerpOrderbookSizeLabel !== 'function')) szHdrEl.textContent = chrome.sizeHeader;
        applyPerpDomOps(chrome.fallback);
      }
    }
  }

  function renderPerpBottomList() {
    const st = getState();
    const listEl = $('perp-bottom-list');
    if (!listEl) return;
    const tab = st.perp.bottomTab || 'positions';
    const acct = st.perp.account;
    const busyKey = (st.perp && st.perp.actionBusyKey) || '';
    const bottomChromeFn = perpDomainFn('buildPerpBottomChromeView');
    if (bottomChromeFn) applyPerpDomOps(bottomChromeFn({ perp: st.perp, tab, account: acct, tr: t }));
    const fw = getPerpFramework();
    if (!fw || typeof fw.mountPerpBottomList !== 'function') return;
    const buildFills = tab === 'fills' && acct ? perpDomainFn('buildPerpFillItemsView') : null;
    const items = buildFills ? buildFills({ fills: acct.fills, limit: 20, formatPair: formatPerpDisplayPair }) : undefined;
    fw.mountPerpBottomList(listEl, { account: acct, markets: st.perp.markets, tab, busyKey, items, formatPair: formatPerpDisplayPair, formatPerpPx });
  }

  function preactOwnsPerpTicket() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.__NEARCA_PREACT_PERP_TICKET__) return true;
      return Boolean(typeof window !== 'undefined' && window.NearCAFramework && window.NearCAFramework.__preactOwnsPerpTicket);
    } catch (_) { return false; }
  }

  function evaluatePerpOrderUI(syncFromDom = true) {
    const st = getState();
    const market = getSelectedPerpMarket();
    if (syncFromDom) {
      const marginEl = $('perp-margin-input');
      const limitEl = $('perp-limit-price-input');
      if (marginEl && marginEl.value !== undefined) st.perp.marginInput = marginEl.value;
      if (limitEl && limitEl.value !== undefined) st.perp.limitPriceInput = limitEl.value;
      st.perp.tpInput = ($('perp-tp-input')?.value || '').trim();
      st.perp.slInput = ($('perp-sl-input')?.value || '').trim();
    }
    const evalRes = evaluatePerpOrderState({ market });
    const metaFn = perpDomainFn('buildPerpTicketMetaView');
    if (metaFn) applyPerpDomOps(metaFn({ evalRes, perp: st.perp, market, tr: t, formatPx: formatPerpPx }));
    const tpslCodeFn = perpDomainFn('resolvePerpTpslErrorCode');
    const tpslCode = tpslCodeFn ? tpslCodeFn({ perp: st.perp, market }) : '';
    const tpslError = tpslCode
      ? (typeof tpslToastText === 'function' ? tpslToastText(tpslCode) : t('止盈止损校验暂不可用，请刷新页面重试', 'TP/SL validation unavailable; please reload'))
      : '';
    if (!preactOwnsPerpTicket()) {
      const fbFn = perpDomainFn('buildPerpTicketFallbackView');
      if (fbFn) applyPerpDomOps(fbFn({ evalRes, perp: st.perp, errText: st.perp.errorMsg || tpslError || evalRes.error || '', tr: t }));
    }
    if (typeof updatePerpTpSlEstimateTooltip === 'function') updatePerpTpSlEstimateTooltip(null, true);
    return { ...evalRes, error: tpslError || evalRes.error };
  }

  function renderPerpOverviewPanel() {
    const st = getState();
    const acct = st.perp.account;
    const fw = getPerpFramework();
    const posWrap = $('perp-overview-positions-wrap');
    if (posWrap) {
      const positions = acct && Array.isArray(acct.positions) ? acct.positions : [];
      posWrap.classList.toggle('hidden', positions.length === 0);
      if (fw && typeof fw.mountPerpOverviewPositionsPanel === 'function') {
        fw.mountPerpOverviewPositionsPanel(posWrap, {
          positions, formatPair: formatPerpDisplayPair, formatPerpPx,
          onSelectCoin: (coin) => { if (typeof openPerpTrade === 'function') openPerpTrade(coin); }
        });
      }
    }
    const favCoins = getPerpFavoriteCoins();
    const q = String($('perp-overview-search')?.value || st.perp.overviewSearch || '').trim().toUpperCase();
    st.perp.overviewSearch = q;
    const ovChromeFn = perpDomainFn('buildPerpOverviewChromeView');
    if (ovChromeFn) applyPerpDomOps(ovChromeFn({ perp: st.perp, favorites: favCoins, tr: t }));
    const listEl = $('perp-overview-list');
    if (!listEl || !fw || typeof fw.mountPerpOverview !== 'function') return;
    const mkts = Array.isArray(st.perp.markets) ? st.perp.markets : [];
    if (mkts.length === 0) {
      fw.mountPerpOverview(listEl, { rows: [], emptyText: t('正在加载 Hyperliquid 实时合约...', 'Loading Hyperliquid markets...'), formatPerpPx });
      return;
    }
    const rowsFn = perpDomainFn('buildPerpOverviewRowsView');
    const built = rowsFn
      ? rowsFn({ markets: mkts, query: q, category: st.perp.overviewCategory || 'crypto', favorites: favCoins, sortKey: st.perp.overviewSortKey || 'vol', sortDir: st.perp.overviewSortDir || 'desc', limit: 120, tr: t })
      : { rows: mkts.slice(0, 120) };
    fw.mountPerpOverview(listEl, { rows: built.rows, emptyText: t('暂无匹配合约', 'No matching contracts'), formatPerpPx });
  }

  function renderPerpView() {
    const st = getState();
    const tokens = getTokens();
    const market = getSelectedPerpMarket();
    const { maxLev, onlyIso } = resolvePerpMarginBounds(market);
    const surfaceFn = perpDomainFn('buildPerpTradingSurfaceView');
    const surface = surfaceFn ? surfaceFn({ perp: st.perp, market, account: st.perp.account, maxLev, onlyIso, tr: t, formatPx: formatPerpPx, formatCompact: formatCompactUsd }) : null;
    if (surface) applyPerpDomOps(surface);
    if (st.perp.subView !== 'trade') renderPerpOverviewPanel();

    const coinRaw = (surface && surface.iconSymbol) || (market ? market.name : (st.perp.selectedCoin || 'BTC'));
    const coinIconEl = $('perp-coin-icon');
    if (coinIconEl && tokens && typeof tokens.renderTokenIconWithBadge === 'function') coinIconEl.innerHTML = tokens.renderTokenIconWithBadge({ symbol: coinRaw, blockchain: 'hype' }, 20, false);
    const favBtn = $('btn-perp-fav-current');
    if (favBtn) { const isFav = getPerpFavoriteCoins().includes(coinRaw); favBtn.textContent = isFav ? '★' : '☆'; favBtn.style.color = isFav ? '#fbbf24' : 'var(--text-secondary)'; }
    updatePerpFundingCountdown();

    const curIv = st.perp.chartInterval || '15m';
    const pinnedIvs = Array.isArray(st.perp.pinnedIntervals) && st.perp.pinnedIntervals.length ? st.perp.pinnedIntervals : ['5m', '15m', '1h', '4h', '1d'];
    if (typeof document !== 'undefined') document.querySelectorAll('#perp-interval-pills [data-iv]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-iv') === curIv));
    const moreIvBtn = $('btn-perp-iv-more');
    if (moreIvBtn) {
      const isCustom = !pinnedIvs.includes(curIv);
      if (moreIvBtn.classList) moreIvBtn.classList.toggle('active', isCustom);
      moreIvBtn.textContent = `${isCustom ? (typeof getPerpIntervalLabel === 'function' ? getPerpIntervalLabel(curIv) : curIv) : t('更多', 'More')} ▾`;
    }
    const chartWrap = $('perp-chart-wrap');
    const chartSvgEl = $('perp-chart-svg');
    if (chartWrap) chartWrap.classList.remove('hidden');
    if (chartSvgEl && !(chartSvgEl.dataset && chartSvgEl.dataset.interacting === '1')) {
      const selIdx = Number.isInteger(st.perp.inspectedCandleIdx) ? st.perp.inspectedCandleIdx : null;
      if (typeof renderPerpChartHost === 'function') renderPerpChartHost(chartSvgEl, st.perp.candles, market, selIdx);
      else chartSvgEl.innerHTML = renderPerpCandleSvg(st.perp.candles, market, selIdx);
      bindPerpChartGestures();
      renderPerpCandleDetailBar(st.perp.candles, selIdx);
      if ($('perp-chart-hl')) $('perp-chart-hl').textContent = '';
    }
    renderPerpOrderbook();
    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
    evaluatePerpOrderUI(false);
    renderPerpBottomList();
  }

  function updatePerpFundingCountdown() {
    const el = $('perp-ob-funding-countdown');
    if (!el) return;
    const market = getSelectedPerpMarket();
    const fw = getPerpFramework();
    if (fw && typeof fw.mountPerpFundingCountdown === 'function') { fw.mountPerpFundingCountdown(el, { market }); return; }
    const formatRate = perpDomainFn('formatFundingRate');
    const nextSettle = perpDomainFn('resolveNextFundingSettlement');
    const frText = formatRate ? formatRate(market && market.fundingRate, 4) : '--';
    const settlement = nextSettle ? nextSettle({ now: Date.now() }) : null;
    el.textContent = `${frText} / ${settlement ? settlement.label : '--'}`;
  }

  let _perpRefreshRunner = null;
  let _perpForceRefreshSeq = 0;
  let _lastHip3SyncAt = 0;
  function getPerpRefreshRunner() {
    if (!_perpRefreshRunner) {
      const infra = getInfra();
      if (infra && typeof infra.createPerpRefreshRunner === 'function') _perpRefreshRunner = infra.createPerpRefreshRunner();
    }
    return _perpRefreshRunner;
  }

  function refreshPerpDataAsync(force = false) {
    const st = getState();
    const hl = getHyperliquid();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    const runner = getPerpRefreshRunner();
    if (!hl || !contracts || !wallet || !runner) return Promise.resolve();
    const refreshWalletId = wallet.id;
    const isStale = () => { const cur = st.getActiveWallet(); return !cur || cur.id !== refreshWalletId; };
    const forceSeq = force ? ++_perpForceRefreshSeq : 0;
    const refreshBtns = force ? ['btn-perp-overview-refresh', 'btn-perp-trade-refresh'].map((id) => $(id)).filter(Boolean) : [];
    const prevBtnTexts = refreshBtns.map((b) => {
      if (!b.dataset) b.dataset = {};
      const raw = String(b.textContent || '').trim();
      if (!b.disabled && raw && raw !== '刷新中...' && raw !== 'Refreshing...') b.dataset.baseLabel = raw;
      return b.dataset.baseLabel || '';
    });
    const setBusy = (busy) => refreshBtns.forEach((b, i) => { b.disabled = busy; b.textContent = busy ? t('刷新中...', 'Refreshing...') : (prevBtnTexts[i] || t('刷新', 'Refresh')); });
    if (force) setBusy(true);

    const cachedAddr = contracts.resolveWalletEvmSender(wallet);
    if ((!st.perp.markets.length || !st.perp.account) && typeof st.loadCachedPerpSnapshot === 'function') {
      st.loadCachedPerpSnapshot(cachedAddr);
      renderPerpView();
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
      await refreshPerpOrderbookAndCandlesAsync();
      if (!isStale() && force) showToast(t('合约数据已刷新', 'Perps synced'));
    }).catch((err) => {
      if (force && !isStale()) showToast(formatPerpError(err, '刷新合约数据失败，请稍后重试', 'Failed to refresh Perps. Please try again.'));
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
    const st = getState();
    const reduce = perpDomainFn('reducePerpUiState');
    if (!reduce) return null;
    const hl = getHyperliquid();
    const res = reduce(st.perp, action, {
      market: getSelectedPerpMarket(), account: st.perp.account,
      formatSize: hl && typeof hl.formatHlSize === 'function' ? hl.formatHlSize : null, ...extraCtx
    });
    if (res.toast) { showToast(t(res.toast.zh, res.toast.en)); return res; }
    if (res.error) return res;
    if (res.clearFields && res.clearFields.length) resetFormFields(res.clearFields, st.perp, res.patch);
    else if (res.patch) Object.assign(st.perp, res.patch);
    if (res.clearPctDots) clearPerpPctDots();
    if ('pctDots' in res) clearPerpPctDots(res.pctDots);
    (res.fields || []).forEach(([id, val]) => setInputValIfIdle($(id), val));
    if (res.focusId) { const fEl = $(res.focusId); if (fEl && typeof fEl.focus === 'function') fEl.focus(); }
    return res;
  }

  let _perpOverviewScrollY = 0;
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
      [$('view-perp'), typeof document.querySelector === 'function' ? document.querySelector('.main-content') : null]
        .forEach((el) => { if (el && typeof el.scrollTop === 'number') el.scrollTop = targetY; });
    };
    apply();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
  }

  function backToPerpOverview() {
    const st = getState();
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    st.perp.inspectedCandleIdx = null;
    st.perp.subView = 'overview';
    stopPerpLiveFeed();
    renderPerpView();
    scrollPerpViewportTo(_perpOverviewScrollY);
  }

  function resetPerpOrderForm(opts = {}) {
    applyPerpUiAction({ type: 'reset-order-form', ...opts });
    if (typeof updatePerpTpSlEstimateTooltip === 'function') updatePerpTpSlEstimateTooltip(null, false);
    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
  }

  function openPerpTradeScreen(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') _perpOverviewScrollY = readPerpViewportScrollY();
    const nextCoin = coin ? String(coin) : (st.perp.selectedCoin || 'BTC');
    const changedCoin = nextCoin !== st.perp.selectedCoin;
    st.perp.selectedCoin = nextCoin;
    st.perp.subView = 'trade';
    resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true });
    const resolveEntry = perpDomainFn('resolvePerpTradeEntry');
    const entry = resolveEntry ? resolveEntry({ account: st.perp.account, markets: st.perp.markets, coin: nextCoin }) : null;
    if (entry && entry.leverage) st.perp.leverage = entry.leverage;
    if (entry && entry.marginMode) st.perp.marginMode = entry.marginMode;
    Object.assign(st.perp, { inspectedCandleIdx: null, chartOffsetFromEnd: 0, chartVisibleCount: 48, overviewSearch: '' });
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    if ($('perp-overview-search')) $('perp-overview-search').value = '';
    if ($('perp-overview-search-clear')) $('perp-overview-search-clear').classList.add('hidden');
    if (changedCoin) st.perp.orderbook = null;
    if (typeof st.getCachedPerpCandles === 'function') st.perp.candles = st.getCachedPerpCandles(nextCoin, st.perp.chartInterval || '15m') || [];
    else if (changedCoin) st.perp.candles = [];
    if (typeof st.loadCachedPerpSnapshot === 'function') st.loadCachedPerpSnapshot();
    renderPerpView();
    scrollPerpViewportTo(0);
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
    startPerpLiveFeed();
  }

  function setPerpSide(side) { if (applyPerpUiAction({ type: 'select-side', side })) renderPerpView(); }
  function setPerpMarginMode(mode) { const r = applyPerpUiAction({ type: 'set-margin-mode', mode }); if (r && !r.toast) renderPerpView(); }
  function setPerpOrderType(orderType) { if (applyPerpUiAction({ type: 'set-order-type', orderType })) renderPerpView(); }
  function handlePerpOverviewSearch(val) { applyPerpUiAction({ type: 'overview-search', value: val }); renderPerpOverviewPanel(); }
  function clearPerpOverviewSearch() { applyPerpUiAction({ type: 'clear-overview-search' }); if ($('perp-overview-search-clear')) $('perp-overview-search-clear').classList.add('hidden'); renderPerpOverviewPanel(); }
  function clearPerpMarketSearch() { applyPerpUiAction({ type: 'clear-market-search' }); if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.add('hidden'); renderPerpMarketsSheet(); }
  function setPerpOverviewCategory(category) { applyPerpUiAction({ type: 'overview-category', category }); renderPerpOverviewPanel(); }
  function togglePerpOverviewSort(key) { applyPerpUiAction({ type: 'toggle-overview-sort', key }); renderPerpOverviewPanel(); }
  function fillPerpBboPrice() { const r = applyPerpUiAction({ type: 'fill-bbo-price' }); if (r && !r.error) renderPerpView(); }
  function togglePerpReduceOnly(checked) { applyPerpUiAction({ type: 'toggle-reduce-only', checked }); evaluatePerpOrderUI(); }
  function setPerpLeverage(value) { applyPerpUiAction({ type: 'set-leverage', value }); if ($('perp-lev-val')) $('perp-lev-val').textContent = `${getState().perp.leverage}x`; evaluatePerpOrderUI(); }
  function handlePerpMarginInput() { getState().perp.errorMsg = ''; clearPerpPctDots(); evaluatePerpOrderUI(); }
  function handlePerpLimitPriceInput() { getState().perp.errorMsg = ''; evaluatePerpOrderUI(); }
  function setPerpMarginPercent(percent) { const r = applyPerpUiAction({ type: 'margin-percent', percent }); if (r && !r.toast && !r.error) evaluatePerpOrderUI(); }
  function fillPerpLimitPrice(px) { applyPerpUiAction({ type: 'fill-limit-price', px }); renderPerpView(); }
  function setPerpBottomTab(tab) { applyPerpUiAction({ type: 'bottom-tab', tab }); renderPerpBottomList(); }
  function setPerpMarketFilter(filter) { applyPerpUiAction({ type: 'market-filter', filter }); renderPerpMarketsSheet(); }
