  // ==================== Perpetual Futures (Hyperliquid) Controller (Thin Adapter) ====================
  // 核心编排（周期偏好/自选/杠杆边界/单位切换/下单校验/TP-SL 预估）已迁至 src/domain/perps/core-controller.mjs；
  // 本分片仅保留 Domain 桥解析、DOM 属性写入及向下兼容的函数转发。

  let _perpsReqCache;
  const _perpsDomainWarned = {};
  function getPerpsDomain() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const fw = host && host.NearCAFramework;
    if (fw && typeof fw.computePerpOrderQuote === 'function') return fw;
    const bridge = host && host.NearCAExecution && host.NearCAExecution.perps;
    if (bridge && typeof bridge.computePerpOrderQuote === 'function') return bridge;
    if (_perpsReqCache === undefined) {
      const mod = safeRequire('./domain/perps/index.mjs');
      _perpsReqCache = mod && typeof mod.computePerpOrderQuote === 'function' ? mod : null;
    }
    return _perpsReqCache;
  }
  function perpDomainFn(name) {
    const domain = getPerpsDomain();
    if (domain && typeof domain[name] === 'function') return domain[name];
    if (!_perpsDomainWarned[name]) { _perpsDomainWarned[name] = true; console.warn(`[perps] Domain ${name} unavailable`); }
    return null;
  }

  let _perpQuoteTimer = null;
  let _perpCoreCtrl = null;

  function applyPerpInputUnitView(view) {
    if (!view) return;
    const unitBtn = $('btn-perp-input-unit');
    if (unitBtn) unitBtn.textContent = view.btnText;
    const inp = $('perp-margin-input');
    if (inp) {
      if (view.placeholderI18nKey) inp.setAttribute('data-i18n-placeholder', view.placeholderI18nKey);
      else inp.removeAttribute('data-i18n-placeholder');
      inp.placeholder = view.placeholderText;
    }
  }

  function getPerpCoreCtrl() {
    if (_perpCoreCtrl) return _perpCoreCtrl;
    const createCtrl = perpDomainFn('createPerpCoreController') || safeRequire('./domain/perps/core-controller.mjs')?.createPerpCoreController;
    if (!createCtrl) throw Object.assign(new Error('Perps core controller unavailable'), { code: 'PERPS_CORE_UNAVAILABLE' });
    _perpCoreCtrl = createCtrl({
      getState,
      getHyperliquid,
      resolveDomainFn: perpDomainFn,
      getFavoritesApi: () => (typeof globalThis !== 'undefined' ? globalThis.NearCAFramework?.perpFavorites : null),
      t,
      readStorage: (k) => (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage.getItem(k) : null),
      writeStorage: (k, v) => { if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') localStorage.setItem(k, v); },
      openIntervalModal: () => openSheet('sheet-perp-intervals'),
      closeSheets: () => closeAllSheets(),
      setChartInterval: (iv) => { if (typeof setPerpChartInterval === 'function') setPerpChartInterval(iv); },
      renderPerpView: () => { if (typeof renderPerpView === 'function') renderPerpView(); },
      renderMarketsIfOpen: () => { if ($('sheet-perp-markets')?.classList?.contains('open') && typeof renderPerpMarketsSheet === 'function') renderPerpMarketsSheet(); },
      syncInputUnitUi: (view) => applyPerpInputUnitView(view),
      clearMarginInputUi: () => { const inp = $('perp-margin-input'); if (inp) inp.value = ''; },
      clearPctDotsUi: () => { if (typeof clearPerpPctDots === 'function') clearPerpPctDots(); },
      evaluateOrderUi: (f) => { if (typeof evaluatePerpOrderUI === 'function') evaluatePerpOrderUI(f); },
      readTpSlInputUi: (kind) => $(kind === 'tp' ? 'perp-tp-input' : 'perp-sl-input')?.value ?? '',
      showToast
    });
    return _perpCoreCtrl;
  }

  const sanitizePinnedIntervals = (list) => perpDomainFn('sanitizePinnedIntervals')?.(list) ?? ['5m', '15m', '1h', '4h', '1d'];
  const loadPerpIntervalPrefs = () => getPerpCoreCtrl().loadIntervalPrefs();
  const savePerpIntervalPrefs = () => getPerpCoreCtrl().saveIntervalPrefs();
  const getPerpIntervalLabel = (iv) => getPerpCoreCtrl().getIntervalLabel(iv);
  const openPerpIntervalSheet = () => getPerpCoreCtrl().openIntervalSheet();
  const togglePerpIntervalEditMode = () => getPerpCoreCtrl().toggleIntervalEditMode();
  const handlePerpIntervalPick = (interval) => getPerpCoreCtrl().handleIntervalPick(interval);
  const getPerpFavoriteCoins = () => getPerpCoreCtrl().getFavoriteCoins();
  const savePerpFavoriteCoins = (list) => getPerpCoreCtrl().saveFavoriteCoins(list);
  const togglePerpFavorite = (coin) => getPerpCoreCtrl().toggleFavorite(coin);
  const toggleCurrentPerpFavorite = () => getPerpCoreCtrl().toggleCurrentFavorite();
  const formatPerpDisplayPair = (coin) => getPerpCoreCtrl().formatDisplayPair(coin);
  const extractPerpDexBadge = (coin) => getPerpCoreCtrl().extractDexBadge(coin);
  const getSelectedPerpMarket = () => getPerpCoreCtrl().getSelectedMarket();
  const resolvePerpMarginBounds = (market) => getPerpCoreCtrl().resolveMarginBounds(market);
  const formatPerpPx = (val) => perpDomainFn('formatPerpPx')?.(val) ?? '--';
  const getPerpBaseCoinSymbol = (coin) => getPerpCoreCtrl().getBaseCoinSymbol(coin);
  const syncPerpInputUnitUI = () => applyPerpInputUnitView(getPerpCoreCtrl().getInputUnitView());
  const togglePerpInputUnit = () => getPerpCoreCtrl().toggleInputUnit();
  const evaluatePerpOrderState = (override = {}) => getPerpCoreCtrl().evaluateOrderState(override);
  const computePerpTpSlSideEstimate = (kind, side, triggerPx, entryPx, size, margin) => perpDomainFn('computePerpTpSlSideEstimate')?.(kind, side, triggerPx, entryPx, size, margin) ?? null;
  const formatCompactUsd = (val) => perpDomainFn('formatCompactUsd')?.(val) ?? '--';

  function updatePerpTpSlEstimateTooltip(kind, visible) {
    const tipEl = $('perp-tpsl-est-tooltip');
    const view = getPerpCoreCtrl().buildTpSlTooltipView(kind, visible);
    if (!tipEl || !view.visible) {
      if (tipEl) tipEl.classList.add('hidden');
      return;
    }
    tipEl.innerHTML = view.rows.map((r) =>
      `<div class="perp-tpsl-est-row"><span>${escapeHtml(r.sideLabel)} ${escapeHtml(r.pnlLabel)}</span><span class="mono ${r.cls}">${escapeHtml(r.valueText)}</span></div>`
    ).join('');
    tipEl.classList.remove('hidden');
  }
