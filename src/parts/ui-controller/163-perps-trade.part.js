  // ==================== 永续交易页接线层 ====================
  // 渲染：Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel）。
  // 解析与编排：src/domain/perps/{live-feed,market-data,trade-previews,trade-flow}.mjs；实时会话：src/infra/hyperliquid/perp-ws-feed.mjs。
  // 本分片只留：state 写入、少量旧节点文本、全局入口函数。

  const PERP_WS_URL = 'wss://api.hyperliquid.xyz/ws';
  let _perpDataLoader = null;
  let _perpSession = null;
  let _perpLastL2BookTs = 0;
  let _perpAccountSyncAt = 0;
  let _perpTradeActionBusy = false;
  let _perpBatchBusy = false;
  let _perpMidsRafId = 0;
  let _perpMidsTimer = null;
  let _perpMidsAt = 0;
  let _perpObRafId = 0;
  let _perpCandleRafId = 0;
  let _lastMidsEvalKey = '';

  const unrefTimer = (tm) => { if (tm && typeof tm.unref === 'function') tm.unref(); return tm; };
  const perpTimers = {
    setTimeout: (fn, ms) => unrefTimer(setTimeout(fn, ms)),
    clearTimeout: (handle) => clearTimeout(handle),
    setInterval: (fn, ms) => unrefTimer(setInterval(fn, ms)),
    clearInterval: (handle) => clearInterval(handle)
  };

  /** Domain 执行器：优先桥接出口（同 bundle 的 NearCAExecution.perps），桥缺该符号时回落直接模块（Node 单测）。 */
  function perpFlowFn(name) {
    const viaBridge = perpDomainFn(name);
    if (viaBridge) return viaBridge;
    const mod = typeof safeRequire === 'function' ? safeRequire('./domain/perps/index.mjs') : null;
    return mod && typeof mod[name] === 'function' ? mod[name] : null;
  }

  // Preact 视图的刷新信号：框架契约事件 `nexus:state-updated`（useWalletState 的订阅源）。
  // 旧层 emitStateTopic 依赖 NearCAFramework.notifyFrameworkState，而浏览器里那个全局是命名空间对象
  // （该影子挂在 default 上），所以这里直接派发同一契约事件，保证 TP/SL 弹窗由 state 重绘。
  function notifyPerpPreact(topic = 'perp') {
    if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topic, topics: [topic] } }));
    } catch (_) {}
  }

  // 语言切换后重绘 Preact 托管的票面/弹窗：浏览器全局 NearCAFramework 缺少 notifyFrameworkState，
  // 旧层 emitStateTopic 因此不会真正通知到 Preact，这里用 state 的语言监听补上这一跳。
  if (typeof getState === 'function' && typeof getState().onLanguageChange === 'function') {
    getState().onLanguageChange(() => notifyPerpPreact('perp'));
  }

  /** Infra 端口按名取用：缺桥时返回 null（不伪造实现）。 */
  function perpInfraFn(name) {
    const infra = typeof getInfra === 'function' ? getInfra() : null;
    return infra && typeof infra[name] === 'function' ? infra[name] : null;
  }

  function isPerpTradeViewActive() {
    const st = getState();
    if (!st || st.activeTab !== 'perp' || st.perp.subView !== 'trade') return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    return !(typeof isAppInBackground === 'function' && isAppInBackground());
  }

  /** 当前钱包的 Hyperliquid 地址（webData2 订阅与账户帧归属判定共用）。 */
  function perpEvmAddress(walletOverride) {
    const wallet = walletOverride || getState().getActiveWallet();
    const contracts = getContracts();
    return wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function'
      ? contracts.resolveWalletEvmSender(wallet)
      : '';
  }

  // ---------- 行情刷新：增量判定/回补区间/合并全在 Domain（market-data.mjs） ----------
  function perpDataLoader() {
    if (_perpDataLoader) return _perpDataLoader;
    const create = perpDomainFn('createPerpMarketDataLoader');
    if (!create) return null;
    _perpDataLoader = create({
      state: getState,
      hl: getHyperliquid,
      render: () => renderPerpView(),
      renderChart: (candles) => {
        const host = $('perp-chart-svg');
        if (!host || (host.dataset && host.dataset.interacting === '1') || typeof renderPerpChartHost !== 'function') return;
        renderPerpChartHost(host, candles, getSelectedPerpMarket(), getState().perp.inspectedCandleIdx);
      },
      onOrderbook: () => { _perpLastL2BookTs = Date.now(); }
    });
    return _perpDataLoader;
  }

  async function refreshPerpOrderbookAndCandlesAsync() {
    const loader = perpDataLoader();
    if (loader) await loader.refresh();
  }

  async function loadOlderPerpCandlesAsync() {
    const loader = perpDataLoader();
    if (loader) await loader.backfillOlder();
  }

  function setPerpChartInterval(interval) {
    const st = getState();
    const valid = (typeof HL_VALID_INTERVALS !== 'undefined' && Array.isArray(HL_VALID_INTERVALS)) ? HL_VALID_INTERVALS : [];
    const raw = String(interval || '');
    st.perp.chartInterval = valid.includes(raw) ? raw : '15m';
    st.perp.showChart = true;
    st.perp.inspectedCandleIdx = null;
    st.perp.chartOffsetFromEnd = 0;
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    if (typeof savePerpIntervalPrefs === 'function') savePerpIntervalPrefs();
    if (typeof st.getCachedPerpCandles === 'function') {
      st.perp.candles = st.getCachedPerpCandles(st.perp.selectedCoin || 'BTC', st.perp.chartInterval) || [];
    }
    resubscribePerpCandleWs(st.perp.chartInterval);
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
    renderPerpView();
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
  }

  function resubscribePerpCandleWs(nextIv) {
    const coin = (getState().perp && getState().perp.selectedCoin) || '';
    if (!_perpSession || !_perpSession.isFeedOpen() || !coin) return;
    _perpSession.getFeed().resubscribeCandles({ coin, interval: String(nextIv || '15m') });
  }

  function schedulePerpCandleLiveRedraw() {
    const apply = () => {
      const s = getState();
      const host = $('perp-chart-svg');
      if (!host || !s || !s.perp || (host.dataset && host.dataset.interacting === '1')) return;
      const selIdx = Number.isInteger(s.perp.inspectedCandleIdx) ? s.perp.inspectedCandleIdx : null;
      if (typeof renderPerpChartHost === 'function') renderPerpChartHost(host, s.perp.candles, getSelectedPerpMarket(), selIdx);
      else host.innerHTML = renderPerpCandleSvg(s.perp.candles, getSelectedPerpMarket(), selIdx);
      if (selIdx !== null && typeof renderPerpCandleDetailBar === 'function') renderPerpCandleDetailBar(s.perp.candles, selIdx);
    };
    if (typeof requestAnimationFrame !== 'function') { apply(); return; }
    if (_perpCandleRafId) return;
    _perpCandleRafId = requestAnimationFrame(() => { _perpCandleRafId = 0; apply(); });
  }

  // ---------- 实时流：一条事件 → state（Domain reducer）+ 渲染调度 ----------
  function handlePerpWsEvent(event, hlAddr) {
    const st = getState();
    if (st.activeTab !== 'perp' || st.perp.subView !== 'trade') { stopPerpLiveFeed(); return; }
    const reduce = perpDomainFn('applyPerpWsEventToState');
    if (!reduce) return;
    const res = reduce({
      state: st,
      event,
      hl: getHyperliquid(),
      currentAddress: perpEvmAddress(),
      expectedAddress: hlAddr,
      hip3SyncAt: _perpAccountSyncAt
    });
    if (!res || res.kind === 'noop') return;
    if (res.kind === 'orderbook') { _perpLastL2BookTs = Date.now(); scheduleThrottledOrderbookRender(); return; }
    if (res.kind === 'markPrice') { scheduleThrottledAllMidsRender(); return; }
    if (res.kind === 'candles') {
      if (typeof st.putCachedPerpCandles === 'function') {
        st.putCachedPerpCandles(st.perp.selectedCoin, st.perp.chartInterval || '15m', res.bars, { merge: true, lazy: true });
      }
      schedulePerpCandleLiveRedraw();
      return;
    }
    if (res.kind === 'account') {
      if (res.syncAt) { _perpAccountSyncAt = res.syncAt; refreshPerpDataAsync(false).catch(() => {}); }
      renderPerpBottomList();
      evaluatePerpOrderUI(false);
    }
  }

  // ---------- 实时流：启停（WS/心跳/兜底/轮询节奏在 Infra） ----------
  function startPerpLiveFeed() {
    stopPerpLiveFeed();
    const st = getState();
    if (!isPerpTradeViewActive()) return;
    const createSession = perpInfraFn('createPerpLiveSession');
    const parseMessage = perpDomainFn('parsePerpHlWsMessage');
    if (!createSession || !parseMessage) return;
    const hlAddr = perpEvmAddress();
    _perpSession = createSession({
      createFeed: perpInfraFn('createPerpWsFeed'),
      feedOptions: {
        WebSocketImpl: typeof WebSocket === 'function' ? WebSocket : null,
        url: PERP_WS_URL,
        parseMessage: (raw) => {
          const cur = getState();
          return parseMessage(raw, { coin: (cur.perp && cur.perp.selectedCoin) || 'BTC', interval: (cur.perp && cur.perp.chartInterval) || '15m' });
        },
        onMessage: (event) => handlePerpWsEvent(event, hlAddr),
        isActive: isPerpTradeViewActive,
        shouldPing: isPerpTradeViewActive
      },
      session: { coin: st.perp.selectedCoin || 'BTC', interval: st.perp.chartInterval || '15m', user: hlAddr },
      timers: perpTimers,
      isActive: isPerpTradeViewActive,
      onFundingTick: () => { if (typeof updatePerpFundingCountdown === 'function') updatePerpFundingCountdown(); },
      onPoll: () => refreshPerpDataAsync(false).catch(() => {}),
      fetchOrderbook: () => {
        const hl = getHyperliquid();
        return hl && typeof hl.fetchHlOrderbook === 'function'
          ? hl.fetchHlOrderbook(getState().perp.selectedCoin || 'BTC')
          : Promise.resolve(null);
      },
      applyOrderbook: (orderbook) => {
        const latestSt = getState();
        if (!orderbook || !latestSt.perp || latestSt.perp.selectedCoin !== (getState().perp.selectedCoin || 'BTC')) return;
        latestSt.perp.orderbook = orderbook;
        flushOrderbookRenderRaf();
      },
      getLastL2BookAt: () => _perpLastL2BookTs,
      markL2BookAt: (ts) => { _perpLastL2BookTs = ts || Date.now(); }
    });
    _perpSession.start();
  }

  function stopPerpLiveFeed() {
    if (_perpMidsTimer) { clearTimeout(_perpMidsTimer); _perpMidsTimer = null; }
    if (_perpObRafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(_perpObRafId); _perpObRafId = 0; }
    if (_perpCandleRafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(_perpCandleRafId); _perpCandleRafId = 0; }
    if (_perpMidsRafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(_perpMidsRafId); _perpMidsRafId = 0; }
    const session = _perpSession;
    _perpSession = null;
    _perpLastL2BookTs = 0;
    if (session) session.stop();
  }

  // 进入后台只需停实时流；恢复由 240-lifecycle 的 onResume 统一处理。
  function pausePerpRealtime() { stopPerpLiveFeed(); }

  // ---------- 最新价文本（#perp-mark-px / #perp-ob-mid-badge 仍是旧节点）+ 报价重算节流 ----------
  function flushAllMidsRender() {
    const market = getSelectedPerpMarket();
    const px = market && Number(market.markPx);
    if (!Number.isFinite(px) || px <= 0) return;
    const text = `$${formatPerpPx(px)}`;
    if ($('perp-mark-px')) $('perp-mark-px').textContent = text;
    if ($('perp-ob-mid-badge')) $('perp-ob-mid-badge').textContent = text;
    const p = getState().perp || {};
    const hasInput = p.marginInput || p.limitPriceInput || p.tpInput || p.slInput;
    const key = [p.selectedCoin, p.side, p.orderType, p.inputUnit, p.leverage, p.marginInput, p.limitPriceInput, p.tpInput, p.slInput, p.reduceOnly ? 1 : 0, hasInput ? text : ''].join('|');
    if (key === _lastMidsEvalKey) return;
    _lastMidsEvalKey = key;
    evaluatePerpOrderUI(false);
  }

  function scheduleThrottledAllMidsRender() {
    const frame = () => {
      if (typeof requestAnimationFrame !== 'function') { _perpMidsAt = Date.now(); flushAllMidsRender(); return; }
      if (_perpMidsRafId) return;
      _perpMidsRafId = requestAnimationFrame(() => { _perpMidsRafId = 0; _perpMidsAt = Date.now(); flushAllMidsRender(); });
    };
    const elapsed = Date.now() - _perpMidsAt;
    if (elapsed >= 150) {
      if (_perpMidsTimer) { clearTimeout(_perpMidsTimer); _perpMidsTimer = null; }
      frame();
      return;
    }
    if (_perpMidsTimer) return;
    _perpMidsTimer = setTimeout(() => { _perpMidsTimer = null; frame(); }, Math.max(20, 150 - elapsed));
  }

  function flushOrderbookRenderRaf() {
    if (typeof requestAnimationFrame !== 'function') { renderPerpOrderbook(); return; }
    if (_perpObRafId) return;
    _perpObRafId = requestAnimationFrame(() => { _perpObRafId = 0; renderPerpOrderbook(); });
  }

  const scheduleThrottledOrderbookRender = flushOrderbookRenderRaf;

  // ---------- 交易动作：忙碌锁 / 文案 / 端口 ----------
  function isPerpActionBusy() {
    const st = getState();
    return Boolean((st && st.perp && st.perp.submitting) || _perpTradeActionBusy || _perpBatchBusy);
  }

  function formatPerpError(err, fallbackZh = '操作失败，请稍后重试', fallbackEn = 'Operation failed. Please try again.') {
    const contracts = getContracts();
    const raw = contracts && typeof contracts.toUserFriendlyError === 'function'
      ? contracts.toUserFriendlyError(err, fallbackZh, fallbackEn)
      : t(fallbackZh, fallbackEn);
    const msg = String(raw || '').replace(/\bHyperliquid\s*(?:info\s*)?API\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    return msg || t(fallbackZh, fallbackEn);
  }

  // TP/SL 错误码 → 中英文案（Domain 只返回错误码，文案留在 UI 层）。
  function tpslToastText(code) {
    const resolve = perpDomainFn('resolvePerpTpSlErrorText');
    return resolve ? resolve(code, t) : t('止盈止损校验暂不可用，请刷新页面重试', 'TP/SL validation unavailable; please reload');
  }

  // 被本地校验阻断时的可见原因（AGENTS §4：禁止静默吞错）。
  function perpOrderBlockedToast(evalRes) {
    const st = getState();
    const market = getSelectedPerpMarket();
    const resolve = perpDomainFn('resolvePerpOrderBlockedReason');
    const args = {
      error: (evalRes && evalRes.error) || '',
      submitting: Boolean(st.perp.submitting),
      hasMarketPrice: Boolean(market && Number(market.markPx)),
      orderType: st.perp.orderType || 'market',
      limitPriceInput: st.perp.limitPriceInput,
      marginInput: st.perp.marginInput,
      tr: t
    };
    return resolve ? resolve(args) : (args.error || t('下单数量低于最小精度，请加大保证金', 'Order size is below the minimum step; increase margin'));
  }

  /** 交易动作端口：预览弹窗/生物识别/步骤条留在旧层，链上客户端与刷新走既有全局。 */
  function perpTradeContext() {
    const st = getState();
    const hl = getHyperliquid();
    const wallet = st.getActiveWallet();
    const market = getSelectedPerpMarket();
    return {
      state: st,
      hl,
      wallet,
      market,
      tr: (zh, en) => t(zh, en),
      formatPair: formatPerpDisplayPair,
      formatPx: formatPerpPx,
      baseSymbol: (coin) => getPerpBaseCoinSymbol(coin || (market && market.name)),
      formatBal,
      formatError: formatPerpError,
      toast: (msg) => showToast(msg),
      refresh: () => refreshPerpDataAsync(false).catch(() => {}),
      resetForm: () => { resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true }); renderPerpView(); },
      beginFlow: (preview, authLabel, stepperTitle, steps) => beginPerpTxFlow(wallet, preview, authLabel, stepperTitle, steps),
      auth: (targetWallet, label) => verifySecurityAuthAsync(targetWallet, label),
      confirm: (message, options) => (typeof showConfirmDialogAsync === 'function' ? showConfirmDialogAsync(message, options) : Promise.resolve(true)),
      ensureEthersLoaded,
      planExit: perpDomainFn('planPerpPositionExit'),
      summarizeBatch: perpDomainFn('summarizePerpBatchAction'),
      validatePositionTpSl: perpDomainFn('validatePerpPositionTpSl'),
      validateTpSlPrices: perpDomainFn('validatePerpTpSlPrices'),
      resolveTpSlRefPx: perpDomainFn('resolvePerpTpSlRefPx'),
      resolveLeverageUpdate: perpDomainFn('resolvePerpLeverageUpdate'),
      ensureMarket: (coin) => ensurePerpMarketForCoin(coin),
      ensureMarkets: async () => {
        const markets = await hl.fetchHlMarkets();
        st.perp.markets = markets;
        return markets;
      }
    };
  }

  // 合约市场元数据：先用已缓存的 markets，缺失时拉一次 /meta 并回填 state。
  async function ensurePerpMarketForCoin(coin) {
    const st = getState();
    const hl = getHyperliquid();
    let market = (st.perp.markets || []).find((m) => m.name === coin);
    if (!market && hl && typeof hl.fetchHlMarkets === 'function') {
      const mkts = await hl.fetchHlMarkets();
      st.perp.markets = mkts;
      market = mkts.find((m) => m.name === coin) || null;
    }
    return market;
  }

  // 合约「预览 → 生物识别 → 步骤条 → 载入签名库」前置流程（下单/平仓/反手/撤单/划转共用）。
  async function beginPerpTxFlow(wallet, preview, authLabel, stepperTitle, steps) {
    if (typeof openTxPreviewModalAsync === 'function' && !(await openTxPreviewModalAsync(preview))) return { ok: false, stepper: null };
    if (!(await verifySecurityAuthAsync(wallet, authLabel))) {
      if (typeof closeTxFlowModal === 'function') closeTxFlowModal();
      return { ok: false, stepper: null };
    }
    const stepper = typeof createTxStepperController === 'function' ? createTxStepperController(stepperTitle, steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    await ensureEthersLoaded();
    return { ok: true, stepper };
  }

  /** 统一忙碌态：置 actionBusyKey（按钮禁用来源）→ 跑 Domain 动作 → 复位并重绘持仓列表。 */
  async function runPerpFlowAction(busyKey, flowName, args = []) {
    const st = getState();
    st.perp.actionBusyKey = busyKey;
    renderPerpBottomList();
    try {
      const flow = perpFlowFn(flowName);
      if (!flow) return { ok: false, reason: 'no-domain' };
      return await flow(perpTradeContext(), ...args);
    } finally {
      if (st.perp.actionBusyKey === busyKey) st.perp.actionBusyKey = '';
      renderPerpBottomList();
    }
  }

  // ---------- 市场弹窗 / 切币 ----------
  // 合约 sheet 的行渲染由 Preact（PerpMarketsSheetPanel）单源完成；这里只同步搜索/筛选状态。
  function renderPerpMarketsSheet() {
    const st = getState();
    const listEl = $('perp-market-list');
    if (!listEl) return;
    const q = String($('perp-market-search')?.value || st.perp.marketSearch || '').trim().toUpperCase();
    st.perp.marketSearch = q;
    if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.toggle('hidden', q.length === 0);
    const activeFilter = st.perp.marketFilter || 'hot';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#perp-market-filters [data-mkt-filter]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-mkt-filter') === activeFilter);
      });
    }
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountPerpMarketsSheetPanel === 'function') fw.mountPerpMarketsSheetPanel(listEl, {});
    else if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
  }

  function openPerpMarketsSheet() {
    const st = getState();
    st.perp.marketSearch = '';
    if ($('perp-market-search')) $('perp-market-search').value = '';
    if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.add('hidden');
    renderPerpMarketsSheet();
    openSheet('sheet-perp-markets');
    if (!st.perp.markets.length) refreshPerpDataAsync(false).then(() => renderPerpMarketsSheet()).catch(() => {});
  }

  function selectPerpMarket(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') _perpOverviewScrollY = readPerpViewportScrollY();
    const nextCoin = String(coin || 'BTC');
    const changedCoin = nextCoin !== st.perp.selectedCoin;
    st.perp.selectedCoin = nextCoin;
    st.perp.subView = 'trade';
    resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true });
    Object.assign(st.perp, { inspectedCandleIdx: null, chartOffsetFromEnd: 0, chartVisibleCount: 48, marketSearch: '' });
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    if ($('perp-market-search')) $('perp-market-search').value = '';
    if ($('perp-market-search-clear')) $('perp-market-search-clear').classList.add('hidden');
    if (changedCoin) st.perp.orderbook = null;
    if (typeof st.getCachedPerpCandles === 'function') st.perp.candles = st.getCachedPerpCandles(nextCoin, st.perp.chartInterval || '15m') || [];
    else if (changedCoin) st.perp.candles = [];
    if (typeof st.loadCachedPerpSnapshot === 'function') st.loadCachedPerpSnapshot();
    const prefsOf = perpDomainFn('resolvePerpPositionLeveragePrefs');
    const position = st.perp.account && Array.isArray(st.perp.account.positions)
      ? st.perp.account.positions.find((p) => p.coin === nextCoin)
      : null;
    const prefs = prefsOf && position ? prefsOf(position) : null;
    if (prefs && prefs.marginMode) st.perp.marginMode = prefs.marginMode;
    if (prefs && prefs.leverage) st.perp.leverage = prefs.leverage;
    closeAllSheets();
    renderPerpView();
    scrollPerpViewportTo(0);
    startPerpLiveFeed();
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
  }

  // ---------- 下单 / 平仓 / 反手 / 撤单 / TP-SL / 批量 / 划转 ----------
  async function submitPerpOrderWithSide(side) {
    getState().perp.side = side === 'short' ? 'short' : 'long';
    evaluatePerpOrderUI(true);
    return executePerpOrderUI();
  }

  async function executePerpOrderUI() {
    if (isPerpActionBusy()) return;
    const st = getState();
    const ctx = perpTradeContext();
    if (!ctx.hl || !ctx.wallet || !ctx.market) return;
    const evalRes = evaluatePerpOrderUI();
    if (evalRes.disabled || !evalRes.sizeNum) {
      showToast(perpOrderBlockedToast(evalRes));
      return;
    }
    st.perp.submitting = true;
    st.perp.errorMsg = '';
    renderPerpView();
    try {
      const runOrder = perpFlowFn('runPerpOrderFlow');
      if (runOrder) await runOrder(Object.assign(ctx, { evalRes }));
    } finally {
      st.perp.submitting = false;
      renderPerpView();
    }
  }

  async function closePerpPositionUI(coin) {
    if (isPerpActionBusy()) return;
    _perpTradeActionBusy = true;
    try { await runPerpFlowAction(`close:${coin}`, 'runPerpClosePositionFlow', [coin]); }
    finally { _perpTradeActionBusy = false; }
  }

  async function reversePerpPositionUI(coin) {
    if (isPerpActionBusy()) return;
    _perpTradeActionBusy = true;
    try { await runPerpFlowAction(`reverse:${coin}`, 'runPerpReversePositionFlow', [coin]); }
    finally { _perpTradeActionBusy = false; }
  }

  async function cancelPerpOrderUI(coin, oid) {
    if (isPerpActionBusy()) return;
    _perpTradeActionBusy = true;
    try { await runPerpFlowAction(`cancel:${coin}:${oid}`, 'runPerpCancelOrderFlow', [coin, oid]); }
    finally { _perpTradeActionBusy = false; }
  }

  // TP/SL 弹窗内容由 Preact（PerpTpSlSheetPanel）按 state 渲染；这里只写草稿并开/关弹窗。
  function openPerpPositionTpSlSheet(coin) {
    const st = getState();
    const pos = st.perp.account && (st.perp.account.positions || []).find((p) => p.coin === coin);
    if (!pos) return;
    Object.assign(st.perp, {
      editingTpslCoin: pos.coin,
      tpDraft: pos.tpTriggerPx ? String(pos.tpTriggerPx) : '',
      slDraft: pos.slTriggerPx ? String(pos.slTriggerPx) : '',
      tpslSubmitting: false
    });
    notifyPerpPreact('perp');
    openSheet('sheet-perp-tpsl');
  }

  async function submitPerpPositionTpSlUI(clearOnly = false) {
    if (isPerpActionBusy()) return;
    const st = getState();
    _perpTradeActionBusy = true;
    st.perp.tpslSubmitting = true;
    notifyPerpPreact('perp');
    try {
      const flow = perpFlowFn('runPerpPositionTpSlFlow');
      const res = flow ? await flow(perpTradeContext(), { clearOnly: Boolean(clearOnly) }) : null;
      if (res && res.ok) {
        closeAllSheets();
        Object.assign(st.perp, { tpDraft: '', slDraft: '', editingTpslCoin: '' });
      }
    } finally {
      _perpTradeActionBusy = false;
      st.perp.tpslSubmitting = false;
      notifyPerpPreact('perp');
    }
  }

  async function executePerpBatchAction() {
    if (isPerpActionBusy()) return;
    _perpBatchBusy = true;
    try { await runPerpFlowAction('batch', 'runPerpBatchActionFlow'); }
    finally {
      _perpBatchBusy = false;
      getState().perp.actionBusyKey = '';
      renderPerpBottomList();
    }
  }

  async function quickTransferSpotToPerpUI(triggerEl = null) {
    if (isPerpActionBusy()) return;
    const st = getState();
    if (!st.perp.account) return;
    const amt = Number(st.perp.account.spotUsdc || 0);
    if (amt <= 0) return;
    const btns = triggerEl && typeof triggerEl.closest === 'function'
      ? [triggerEl.closest('button') || triggerEl]
      : (typeof document !== 'undefined' ? Array.from(document.querySelectorAll('#perp-spot-banner button, #perp-wd-spot-banner button')) : []);
    const prevStates = btns.map((b) => ({ el: b, text: b.textContent }));
    btns.forEach((b) => { b.disabled = true; b.textContent = t('划转中...', 'Moving...'); });
    _perpTradeActionBusy = true;
    try {
      const flow = perpFlowFn('runPerpSpotToPerpTransferFlow');
      if (flow) await flow(perpTradeContext(), { amount: amt });
    }
    finally {
      _perpTradeActionBusy = false;
      prevStates.forEach(({ el, text }) => { el.disabled = false; el.textContent = text; });
    }
  }
