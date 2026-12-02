// 原 src/parts/ui-controller/163-perps-trade.part.js（235 行）→ ESM 唯一实现。
// 渲染：Preact（PerpOrderTicketColumn / PerpBottomListPanel / PerpTpSlSheetPanel / 票面 meta 面板）。
// 编排：src/domain/perps/{live-controller,trade-actions,trade-preview,trade-exec,market-data}.mjs；
// 实时传输：src/infra/hyperliquid/perp-ws-feed.mjs。
// 本模块只留：state 写入、会话装配、全局入口实现与 Preact 刷新信号。

let _host = null;
let _perpLive = null;
let _perpTrade = null;
let _initialized = false;

const PERP_WS_URL = 'wss://api.hyperliquid.xyz/ws';

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindPerpsTradeHost(host) {
  _host = host && typeof host === 'object' ? host : null;
  _perpLive = null;
  _perpTrade = null;
  _initialized = false;
}

function host() {
  if (!_host) throw new Error('PERPS_TRADE_HOST_MISSING');
  return _host;
}

const unrefTimer = (tm) => { if (tm && typeof tm.unref === 'function') tm.unref(); return tm; };
const perpTimers = {
  setTimeout: (fn, ms) => unrefTimer(setTimeout(fn, ms)),
  clearTimeout: (handle) => clearTimeout(handle),
  setInterval: (fn, ms) => unrefTimer(setInterval(fn, ms)),
  clearInterval: (handle) => clearInterval(handle)
};

/** Domain 执行器：优先桥接出口（同 bundle 的 NearCAExecution.perps），桥缺该符号时回落直接模块（Node 单测）。 */
function perpFlowFn(name) {
  const viaBridge = host().perpDomainFn(name);
  if (viaBridge) return viaBridge;
  const safeRequire = host().safeRequire;
  const mod = typeof safeRequire === 'function' ? safeRequire('./domain/perps/index.mjs') : null;
  return mod && typeof mod[name] === 'function' ? mod[name] : null;
}

/** Preact 视图的刷新信号：框架契约事件 `nexus:state-updated`（useWalletState 的订阅源）。 */
export function notifyPerpPreact(topic = 'perp') {
  if (typeof window === 'undefined' || typeof CustomEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('nexus:state-updated', { detail: { topic, topics: [topic] } }));
  } catch (_) {}
}

export function isPerpTradeViewActive() {
  const h = host();
  const st = h.getState();
  if (!st || st.activeTab !== 'perp' || st.perp.subView !== 'trade') return false;
  if (typeof document !== 'undefined' && document.hidden) return false;
  return !(typeof h.isAppInBackground === 'function' && h.isAppInBackground());
}

/** 当前钱包的 Hyperliquid 地址（webData2 订阅与账户帧归属判定共用）。 */
export function perpEvmAddress(walletOverride) {
  const h = host();
  const wallet = walletOverride || h.getState().getActiveWallet();
  const contracts = h.getContracts();
  return wallet && contracts && typeof contracts.resolveWalletEvmSender === 'function'
    ? contracts.resolveWalletEvmSender(wallet)
    : '';
}

/** 现货→合约划转按钮忙碌态：本模块负责 DOM，动作编排只发信号。 */
export function setPerpTransferBusy(triggerEl, busy, text = '') {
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
  const h = host();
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
    renderView: () => host().peer('renderPerpView')?.(),
    getMarket: h.getSelectedPerpMarket,
    getChartHost: () => h.$('perp-chart-svg'),
    renderChart: (chartHost, candles, market, selIdx) => { host().peer('renderPerpChartHost')?.(chartHost, candles, market, selIdx); },
    renderChartCandles: (candles) => {
      const chartHost = h.$('perp-chart-svg');
      if (!chartHost || (chartHost.dataset && chartHost.dataset.interacting === '1')) return;
      const renderHost = host().peer('renderPerpChartHost');
      if (!renderHost) return;
      renderHost(chartHost, candles, h.getSelectedPerpMarket(), h.getState().perp.inspectedCandleIdx);
    },
    renderCandleDetail: (candles, selIdx) => { host().peer('renderPerpCandleDetailBar')?.(candles, selIdx); },
    refresh: () => {
      const req = host().peer('refreshPerpDataAsync')?.(false);
      return req && typeof req.catch === 'function' ? req.catch(() => {}) : Promise.resolve();
    },
    renderBottom: () => host().peer('renderPerpBottomList')?.(),
    evaluateOrder: (sync) => host().peer('evaluatePerpOrderUI')?.(sync),
    updateFunding: () => { host().peer('updatePerpFundingCountdown')?.(); },
    stopChartMotion: () => { host().peer('stopPerpChartMotion')?.(); },
    saveIntervalPrefs: () => { host().peer('savePerpIntervalPrefs')?.(); },
    emit: (topic) => { const st = h.getState(); if (typeof st.emitStateTopic === 'function') st.emitStateTopic(topic); },
    renderOrderbook: () => host().peer('renderPerpOrderbook')?.(),
    timers: perpTimers,
    wsUrl: PERP_WS_URL,
    WebSocketImpl: typeof WebSocket === 'function' ? WebSocket : null
  });
  return _perpLive;
}

// ---------- 实时会话 + 行情装载（Domain 编排，传输走 Infra） ----------
export const refreshPerpOrderbookAndCandlesAsync = () => (getPerpLive() ? getPerpLive().refreshMarket() : Promise.resolve());
export const loadOlderPerpCandlesAsync = () => (getPerpLive() ? getPerpLive().backfillOlder() : Promise.resolve());
export const startPerpLiveFeed = () => { const live = getPerpLive(); if (live) live.start(); };
export const stopPerpLiveFeed = () => { const live = getPerpLive(); if (live) live.stop(); };
export const pausePerpRealtime = stopPerpLiveFeed;
export const setPerpChartInterval = (interval) => { const live = getPerpLive(); if (live) live.setChartInterval(interval); };

// ---------- 交易动作（Preview → 生物识别 → 链上提交的编排在 Domain） ----------
/** 合约市场元数据：先用已缓存的 markets，缺失时拉一次 /meta 并回填 state。 */
export async function ensurePerpMarketForCoin(coin) {
  const h = host();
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
  const h = host();
  const createPerpTradeActions = h.perpDomainFn('createPerpTradeActions');
  if (!createPerpTradeActions) return null;
  _perpTrade = createPerpTradeActions({
    getState: h.getState,
    flowFn: perpFlowFn,
    getMarket: h.getSelectedPerpMarket,
    getHyperliquid: h.getHyperliquid,
    t: h.t,
    toast: h.showToast,
    renderView: () => host().peer('renderPerpView')?.(),
    renderBottom: () => host().peer('renderPerpBottomList')?.(),
    notify: () => notifyPerpPreact('perp'),
    openSheet: h.openSheet,
    closeSheets: () => h.closeAllSheets(),
    resetForm: () => { host().peer('resetPerpOrderForm')?.({ clearPrice: true, clearMargin: true, clearTpSl: true }); host().peer('renderPerpView')?.(); },
    openTxPreview: typeof h.openTxPreviewModalAsync === 'function' ? h.openTxPreviewModalAsync : null,
    verifyAuth: (wallet, label) => h.verifySecurityAuthAsync(wallet, label),
    closeTxModal: () => { if (typeof h.closeTxFlowModal === 'function') h.closeTxFlowModal(); },
    createStepper: typeof h.createTxStepperController === 'function' ? h.createTxStepperController : null,
    ensureEthersLoaded: h.ensureEthersLoaded,
    confirm: typeof h.showConfirmDialogAsync === 'function' ? h.showConfirmDialogAsync : null,
    domainFn: (name) => h.perpDomainFn(name),
    ensureMarket: (coin) => ensurePerpMarketForCoin(coin),
    refresh: () => {
      const req = host().peer('refreshPerpDataAsync')?.(false);
      return req && typeof req.catch === 'function' ? req.catch(() => {}) : Promise.resolve();
    },
    friendlyError: (err, zh, en) => {
      const contracts = h.getContracts();
      return contracts && typeof contracts.toUserFriendlyError === 'function'
        ? contracts.toUserFriendlyError(err, zh, en)
        : h.t(zh, en);
    },
    evaluateOrder: (sync) => host().peer('evaluatePerpOrderUI')?.(sync),
    setTransferBusy: setPerpTransferBusy
  });
  return _perpTrade;
}

const tradeFn = (name) => (...args) => {
  const trade = getPerpTrade();
  return trade && typeof trade[name] === 'function' ? trade[name](...args) : undefined;
};

export const executePerpOrderUI = tradeFn('executePerpOrderUI');
export const submitPerpOrderWithSide = tradeFn('submitPerpOrderWithSide');
export const closePerpPositionUI = tradeFn('closePerpPositionUI');
export const reversePerpPositionUI = tradeFn('reversePerpPositionUI');
export const cancelPerpOrderUI = tradeFn('cancelPerpOrderUI');
export const openPerpPositionTpSlSheet = tradeFn('openPerpPositionTpSlSheet');
export const submitPerpPositionTpSlUI = tradeFn('submitPerpPositionTpSlUI');
export const executePerpBatchAction = tradeFn('executePerpBatchAction');
export const quickTransferSpotToPerpUI = tradeFn('quickTransferSpotToPerpUI');

export function formatPerpError(err, zh, en) {
  const trade = getPerpTrade();
  return trade && typeof trade.formatPerpError === 'function' ? trade.formatPerpError(err, zh, en) : host().t(zh, en);
}

export function tpslToastText(code) {
  const trade = getPerpTrade();
  return trade && typeof trade.tpslToastText === 'function' ? trade.tpslToastText(code) : '';
}

// ---------- 市场弹窗 / 切币 ----------
// 合约 sheet 的行渲染由 Preact（PerpMarketsSheetPanel）单源完成；这里只同步搜索/筛选状态。
export function renderPerpMarketsSheet() {
  const h = host();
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
  const scope = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null);
  const fw = scope ? scope['Near' + 'CAFramework'] : null;
  if (fw && typeof fw.mountPerpMarketsSheetPanel === 'function') fw.mountPerpMarketsSheetPanel(listEl, {});
  else if (typeof st.emitStateTopic === 'function') st.emitStateTopic('perp');
}

export function openPerpMarketsSheet() {
  const h = host();
  const st = h.getState();
  st.perp.marketSearch = '';
  if (h.$('perp-market-search')) h.$('perp-market-search').value = '';
  if (h.$('perp-market-search-clear')) h.$('perp-market-search-clear').classList.add('hidden');
  renderPerpMarketsSheet();
  h.openSheet('sheet-perp-markets');
  if (!st.perp.markets.length) {
    const req = host().peer('refreshPerpDataAsync')?.(false);
    if (req && typeof req.then === 'function') req.then(() => renderPerpMarketsSheet()).catch(() => {});
  }
}

export function selectPerpMarket(coin) {
  const h = host();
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
  host().peer('renderPerpView')?.();
  h.peer('scrollPerpViewportTo')?.(0);
  startPerpLiveFeed();
  notifyPerpPreact('perp');
  const req = host().peer('refreshPerpOrderbookAndCandlesAsync')?.();
  if (req && typeof req.catch === 'function') req.catch(() => {});
}

/** 会话装配：语言监听 + 首帧 Preact 刷新信号（旧分片求值时调用；Domain 缺失时安静降级）。 */
export function initializePerpTradeSession() {
  if (_initialized) return;
  _initialized = true;
  const h = host();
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

export const PERPS_TRADE_API = {
  bindPerpsTradeHost,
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

const BRIDGE_KEY = 'Near' + 'CAPerps' + 'Trade';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = PERPS_TRADE_API;
}
