// UI 层 · Perps 交易页接线（原 src/app/legacy/modules/perps-trade.mjs 的最终落点）。
//
// 渲染：Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel / 票面 meta 面板）。
// 编排：../../domain/perps/{live-controller,trade-actions,trade-preview,trade-exec,market-data}.mjs；
// 实时传输：../../infra/hyperliquid/perp-ws-feed.mjs。
// 本模块只留：state 写入、会话装配、全局入口实现与 Preact 刷新信号。

import * as perpsDomain from '../../domain/perps/index.mjs';
import { mountPanel } from './mount-panel.mjs';
import { PerpMarketsSheetPanel } from '../components/PerpDetailPanels.jsx';
import { legacyHostPort } from './host-ports.mjs';

const PERP_WS_URL = 'wss://api.hyperliquid.xyz/ws';

const unrefTimer = (tm) => { if (tm && typeof tm.unref === 'function') tm.unref(); return tm; };
const perpTimers = {
  setTimeout: (fn, ms) => unrefTimer(setTimeout(fn, ms)),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (fn, ms) => unrefTimer(setInterval(fn, ms)),
  clearInterval: (handle) => clearInterval(handle)
};

/** Preact 视图的刷新信号：框架契约事件 `nexus:state-updated`（useWalletState 的订阅源）。 */
export function notifyPerpPreact(topic = 'perp') {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topic, topics: [topic] } }));
  } catch (_) {}
}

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
 * 装配 Perps 交易页接线层。
 * @param {object} ports $ / getState / t / showToast / formatPerpPx / getHyperliquid / getContracts /
 *   getInfra / getSelectedPerpMarket / isAppInBackground / openSheet / closeAllSheets /
 *   openTxPreviewModalAsync / verifySecurityAuthAsync / closeTxFlowModal / createTxStepperController /
 *   ensureEthersLoaded / showConfirmDialogAsync / resolveDomainFn(name) / peer(name)
 * @returns {object} 与迁移前 PERPS_TRADE_API 同名同形的业务入口（不含宿主注入入口）。
 */
export function createPerpsTradeFeature(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  let _perpLive = null;
  let _perpTrade = null;
  let _initialized = false;

  const h = {
    $: typeof p.$ === 'function' ? p.$ : () => null,
    getState: typeof p.getState === 'function' ? p.getState : () => ({ perp: {} }),
    t: typeof p.t === 'function' ? p.t : (zh) => zh,
    showToast: typeof p.showToast === 'function' ? p.showToast : () => {},
    formatPerpPx: typeof p.formatPerpPx === 'function' ? p.formatPerpPx : (v) => String(v),
    getHyperliquid: typeof p.getHyperliquid === 'function' ? p.getHyperliquid : () => null,
    getContracts: typeof p.getContracts === 'function' ? p.getContracts : () => null,
    getInfra: typeof p.getInfra === 'function' ? p.getInfra : () => null,
    getSelectedPerpMarket: typeof p.getSelectedPerpMarket === 'function' ? p.getSelectedPerpMarket : () => null,
    isAppInBackground: typeof p.isAppInBackground === 'function' ? p.isAppInBackground : () => false,
    setOverviewScrollY: typeof p.setOverviewScrollY === 'function' ? p.setOverviewScrollY : () => {},
    openSheet: typeof p.openSheet === 'function' ? p.openSheet : () => {},
    closeAllSheets: typeof p.closeAllSheets === 'function' ? p.closeAllSheets : () => {},
    openTxPreviewModalAsync: typeof p.openTxPreviewModalAsync === 'function' ? p.openTxPreviewModalAsync : null,
    verifySecurityAuthAsync: typeof p.verifySecurityAuthAsync === 'function' ? p.verifySecurityAuthAsync : null,
    closeTxFlowModal: typeof p.closeTxFlowModal === 'function' ? p.closeTxFlowModal : null,
    createTxStepperController: typeof p.createTxStepperController === 'function' ? p.createTxStepperController : null,
    ensureEthersLoaded: typeof p.ensureEthersLoaded === 'function' ? p.ensureEthersLoaded : async () => {},
    showConfirmDialogAsync: typeof p.showConfirmDialogAsync === 'function' ? p.showConfirmDialogAsync : null,
    perpDomainFn: createDomainReader(p.resolveDomainFn),
    peer: (name) => (typeof p.peer === 'function' ? p.peer(name) : null)
  };

  /** Domain 执行器：优先过渡期覆盖门面，缺失时回落静态 import 的 Domain（与迁移前 perpFlowFn 一致）。 */
  function perpFlowFn(name) {
    const viaBridge = h.perpDomainFn(name);
    if (viaBridge) return viaBridge;
    const fn = perpsDomain[name];
    return typeof fn === 'function' ? fn : null;
  }

  function isPerpTradeViewActive() {
    const st = h.getState();
    if (!st || st.activeTab !== 'perp' || st.perp.subView !== 'trade') return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    return !(typeof h.isAppInBackground === 'function' && h.isAppInBackground());
  }

  /** 当前钱包的 Hyperliquid 地址（webData2 订阅与账户帧归属判定共用）。 */
  function perpEvmAddress(walletOverride) {
    const wallet = walletOverride || h.getState().getActiveWallet();
    const contracts = h.getContracts();
    return wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function'
      ? contracts.resolveWalletEvmSender(wallet)
      : '';
  }

  /** 现货→合约划转按钮忙碌态：本模块负责 DOM，动作编排只发信号。 */
  function setPerpTransferBusy(triggerEl, busy, text = '') {
    if (typeof document === 'undefined') return;
    const btns = triggerEl && typeof triggerEl.closest === 'function'
      ? [triggerEl.closest('button') || triggerEl]
      : Array.from(document.querySelectorAll('#perp-spot-banner button, #perp-wd-spot-banner button'));
    btns.forEach((b) => {
      if (busy) {
        if (b.dataset && b.dataset.perpPrevText === undefined) b.dataset.perpPrevText = b.textContent;
        b.disabled = true;
        b.textContent = text;
      } else {
        b.disabled = false;
        if (b.dataset && b.dataset.perpPrevText !== undefined) {
          b.textContent = b.dataset.perpPrevText;
          delete b.dataset.perpPrevText;
        }
      }
    });
  }

  function getPerpLive() {
    if (_perpLive) return _perpLive;
    const createPerpLive = h.perpDomainFn('createPerpLiveController');
    if (!createPerpLive) return null;
    _perpLive = createPerpLive({
      getState: h.getState,
      getHyperliquid: h.getHyperliquid,
      getInfra: h.getInfra,
      domainFn: (name) => h.perpDomainFn(name),
      isActive: isPerpTradeViewActive,
      evmAddress: perpEvmAddress,
      formatPx: h.formatPerpPx,
      notify: () => notifyPerpPreact('perp'),
      renderView: () => h.peer('renderPerpView')?.(),
      getMarket: h.getSelectedPerpMarket,
      getChartHost: () => h.$('perp-chart-svg'),
      renderChart: (chartHost, candles, market, selIdx) => { h.peer('renderPerpChartHost')?.(chartHost, candles, market, selIdx); },
      renderChartCandles: (candles) => {
        const chartHost = h.$('perp-chart-svg');
        if (!chartHost || (chartHost.dataset && chartHost.dataset.interacting === '1')) return;
        const renderHost = h.peer('renderPerpChartHost');
        if (!renderHost) return;
        renderHost(chartHost, candles, h.getSelectedPerpMarket(), h.getState().perp.inspectedCandleIdx);
      },
      renderCandleDetail: (candles, selIdx) => { h.peer('renderPerpCandleDetailBar')?.(candles, selIdx); },
      refresh: () => {
        const req = h.peer('refreshPerpDataAsync')?.(false);
        return req && typeof req.catch === 'function' ? req.catch(() => {}) : Promise.resolve();
      },
      renderBottom: () => h.peer('renderPerpBottomList')?.(),
      evaluateOrder: (sync) => h.peer('evaluatePerpOrderUI')?.(sync),
      updateFunding: () => { h.peer('updatePerpFundingCountdown')?.(); },
      stopChartMotion: () => { h.peer('stopPerpChartMotion')?.(); },
      saveIntervalPrefs: () => { h.peer('savePerpIntervalPrefs')?.(); },
      emit: (topic) => { const st = h.getState(); if (typeof st.emitStateTopic === 'function') st.emitStateTopic(topic); },
      renderOrderbook: () => h.peer('renderPerpOrderbook')?.(),
      timers: perpTimers,
      wsUrl: PERP_WS_URL,
      WebSocketImpl: typeof WebSocket === 'function' ? WebSocket : null
    });
    return _perpLive;
  }

  // ---------- 实时会话 + 行情装载（Domain 编排，传输走 Infra） ----------
  const refreshPerpOrderbookAndCandlesAsync = () => (getPerpLive() ? getPerpLive().refreshMarket() : Promise.resolve());
  const loadOlderPerpCandlesAsync = () => (getPerpLive() ? getPerpLive().backfillOlder() : Promise.resolve());
  const startPerpLiveFeed = () => { const live = getPerpLive(); if (live) live.start(); };
  const stopPerpLiveFeed = () => { const live = getPerpLive(); if (live) live.stop(); };
  const pausePerpRealtime = stopPerpLiveFeed;
  const setPerpChartInterval = (interval) => { const live = getPerpLive(); if (live) live.setChartInterval(interval); };

  // ---------- 交易动作（Preview → 生物识别 → 链上提交的编排在 Domain） ----------
  /** 合约市场元数据：先用已缓存的 markets，缺失时拉一次 /meta 并回填 state。 */
  async function ensurePerpMarketForCoin(coin) {
    const st = h.getState();
    const hl = h.getHyperliquid();
    let market = (st.perp.markets || []).find((m) => m.name === coin);
    if (!market && hl && typeof hl.fetchHlMarkets === 'function') {
      const mkts = await hl.fetchHlMarkets();
      st.perp.markets = mkts;
      market = mkts.find((m) => m.name === coin) || null;
    }
    return market;
  }

  function getPerpTrade() {
    if (_perpTrade) return _perpTrade;
    const createPerpTradeActions = h.perpDomainFn('createPerpTradeActions');
    if (!createPerpTradeActions) return null;
    _perpTrade = createPerpTradeActions({
      getState: h.getState,
      flowFn: perpFlowFn,
      getMarket: h.getSelectedPerpMarket,
      getHyperliquid: h.getHyperliquid,
      t: h.t,
      toast: h.showToast,
      renderView: () => h.peer('renderPerpView')?.(),
      renderBottom: () => h.peer('renderPerpBottomList')?.(),
      notify: () => notifyPerpPreact('perp'),
      openSheet: h.openSheet,
      closeSheets: () => h.closeAllSheets(),
      resetForm: () => { h.peer('resetPerpOrderForm')?.({ clearPrice: true, clearMargin: true, clearTpSl: true }); h.peer('renderPerpView')?.(); },
      openTxPreview: h.openTxPreviewModalAsync,
      verifyAuth: (wallet, label) => h.verifySecurityAuthAsync(wallet, label),
      closeTxModal: () => { if (typeof h.closeTxFlowModal === 'function') h.closeTxFlowModal(); },
      createStepper: h.createTxStepperController,
      ensureEthersLoaded: h.ensureEthersLoaded,
      confirm: h.showConfirmDialogAsync,
      domainFn: (name) => h.perpDomainFn(name),
      ensureMarket: (coin) => ensurePerpMarketForCoin(coin),
      refresh: () => {
        const req = h.peer('refreshPerpDataAsync')?.(false);
        return req && typeof req.catch === 'function' ? req.catch(() => {}) : Promise.resolve();
      },
      friendlyError: (err, zh, en) => {
        const contracts = h.getContracts();
        return contracts && typeof contracts.toUserFriendlyError === 'function'
          ? contracts.toUserFriendlyError(err, zh, en)
          : h.t(zh, en);
      },
      evaluateOrder: (sync) => h.peer('evaluatePerpOrderUI')?.(sync),
      setTransferBusy: setPerpTransferBusy
    });
    return _perpTrade;
  }

  const tradeFn = (name) => (...args) => {
    const trade = getPerpTrade();
    return trade && typeof trade[name] === 'function' ? trade[name](...args) : undefined;
  };

  const executePerpOrderUI = tradeFn('executePerpOrderUI');
  const submitPerpOrderWithSide = tradeFn('submitPerpOrderWithSide');
  const closePerpPositionUI = tradeFn('closePerpPositionUI');
  const reversePerpPositionUI = tradeFn('reversePerpPositionUI');
  const cancelPerpOrderUI = tradeFn('cancelPerpOrderUI');
  const openPerpPositionTpSlSheet = tradeFn('openPerpPositionTpSlSheet');
  const submitPerpPositionTpSlUI = tradeFn('submitPerpPositionTpSlUI');
  const executePerpBatchAction = tradeFn('executePerpBatchAction');
  const quickTransferSpotToPerpUI = tradeFn('quickTransferSpotToPerpUI');

  function formatPerpError(err, zh, en) {
    const trade = getPerpTrade();
    return trade && typeof trade.formatPerpError === 'function' ? trade.formatPerpError(err, zh, en) : h.t(zh, en);
  }

  function tpslToastText(code) {
    const trade = getPerpTrade();
    return trade && typeof trade.tpslToastText === 'function' ? trade.tpslToastText(code) : '';
  }

  // ---------- 市场弹窗 / 切币 ----------
  // 合约 sheet 的行渲染由 Preact（PerpMarketsSheetPanel）单源完成；这里只同步搜索/筛选状态。
  function renderPerpMarketsSheet() {
    const st = h.getState();
    const listEl = h.$('perp-market-list');
    if (!listEl) return;
    const q = String(h.$('perp-market-search')?.value || st.perp.marketSearch || '').trim().toUpperCase();
    st.perp.marketSearch = q;
    if (h.$('perp-market-search-clear')) h.$('perp-market-search-clear').classList.toggle('hidden', q.length === 0);
    const activeFilter = st.perp.marketFilter || 'hot';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#perp-market-filters [data-mkt-filter]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-mkt-filter') === activeFilter);
      });
    }
    const customMount = legacyHostPort('testHooks.perpFramework')?.mountPerpMarketsSheetPanel
      || legacyHostPort('testHooks.framework')?.mountPerpMarketsSheetPanel;
    const mounted = typeof customMount === 'function'
      ? customMount(listEl, {})
      : mountPanel(listEl, PerpMarketsSheetPanel, {});
    if (!mounted && typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
  }

  function openPerpMarketsSheet() {
    const st = h.getState();
    st.perp.marketSearch = '';
    if (h.$('perp-market-search')) h.$('perp-market-search').value = '';
    if (h.$('perp-market-search-clear')) h.$('perp-market-search-clear').classList.add('hidden');
    renderPerpMarketsSheet();
    h.openSheet('sheet-perp-markets');
    if (!st.perp.markets.length) {
      const req = h.peer('refreshPerpDataAsync')?.(false);
      if (req && typeof req.then === 'function') req.then(() => renderPerpMarketsSheet()).catch(() => {});
    }
  }

  function selectPerpMarket(coin) {
    const st = h.getState();
    if (st.perp.subView !== 'trade') {
      const readScroll = h.peer('readPerpViewportScrollY');
      if (readScroll && typeof h.setOverviewScrollY === 'function') h.setOverviewScrollY(readScroll());
    }
    const nextCoin = String(coin || 'BTC');
    const changedCoin = nextCoin !== st.perp.selectedCoin;
    st.perp.selectedCoin = nextCoin;
    st.perp.subView = 'trade';
    h.peer('resetPerpOrderForm')?.({ clearPrice: true, clearMargin: true, clearTpSl: true });
    Object.assign(st.perp, { inspectedCandleIdx: null, chartOffsetFromEnd: 0, chartVisibleCount: 48, marketSearch: '' });
    h.peer('stopPerpChartMotion')?.();
    if (h.$('perp-market-search')) h.$('perp-market-search').value = '';
    if (h.$('perp-market-search-clear')) h.$('perp-market-search-clear').classList.add('hidden');
    if (changedCoin) st.perp.orderbook = null;
    if (typeof st.getCachedPerpCandles === 'function') st.perp.candles = st.getCachedPerpCandles(nextCoin, st.perp.chartInterval || '15m') || [];
    else if (changedCoin) st.perp.candles = [];
    if (typeof st.loadCachedPerpSnapshot === 'function') st.loadCachedPerpSnapshot();
    const prefsOf = h.perpDomainFn('resolvePerpPositionLeveragePrefs');
    const position = st.perp.account && Array.isArray(st.perp.account.positions)
      ? st.perp.account.positions.find((p) => p.coin === nextCoin)
      : null;
    const prefs = prefsOf && position ? prefsOf(position) : null;
    if (prefs && prefs.marginMode) st.perp.marginMode = prefs.marginMode;
    if (prefs && prefs.leverage) st.perp.leverage = prefs.leverage;
    h.closeAllSheets();
    h.peer('renderPerpView')?.();
    h.peer('scrollPerpViewportTo')?.(0);
    startPerpLiveFeed();
    notifyPerpPreact('perp');
    const req = h.peer('refreshPerpOrderbookAndCandlesAsync')?.();
    if (req && typeof req.catch === 'function') req.catch(() => {});
  }

  /** 会话装配：语言监听 + 首帧 Preact 刷新信号（表面层求值时调用；Domain 缺失时安静降级）。 */
  function initializePerpTradeSession() {
    if (_initialized) return;
    _initialized = true;
    try {
      const st = h.getState();
      if (typeof st.onLanguageChange === 'function') st.onLanguageChange(() => notifyPerpPreact('perp'));
      getPerpLive();
      getPerpTrade();
    } catch (err) {
      if (typeof console !== 'undefined' && console.warn) console.warn('[perps] trade session init degraded:', err && err.message);
    }
    // 启动时通知一次：框架 bundle 先于旧层加载，Preact 的票面 meta 需要这次 state 信号补齐数值。
    notifyPerpPreact('perp');
  }

  return {
    initializePerpTradeSession,
    notifyPerpPreact,
    isPerpTradeViewActive,
    perpEvmAddress,
    setPerpTransferBusy,
    ensurePerpMarketForCoin,
    refreshPerpOrderbookAndCandlesAsync,
    loadOlderPerpCandlesAsync,
    startPerpLiveFeed,
    stopPerpLiveFeed,
    pausePerpRealtime,
    setPerpChartInterval,
    executePerpOrderUI,
    submitPerpOrderWithSide,
    closePerpPositionUI,
    reversePerpPositionUI,
    cancelPerpOrderUI,
    openPerpPositionTpSlSheet,
    submitPerpPositionTpSlUI,
    executePerpBatchAction,
    quickTransferSpotToPerpUI,
    formatPerpError,
    tpslToastText,
    renderPerpMarketsSheet,
    openPerpMarketsSheet,
    selectPerpMarket
  };
}
