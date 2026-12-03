/**
 * 永续交易页实时会话编排（Domain 层，传输由 Infra 注入）。
 *
 * 收拢旧分片 163 的实时链路：行情装载（订单簿/K 线增量+回补）、WS 事件 → state、
 * 最新价/盘口/K 线的渲染节流、周期切换重订阅、会话启停。
 *
 * 依赖全部由调用方注入（runtime）：state 读取、Domain 函数桥、Infra 会话/WS 工厂、
 * 图表与列表渲染端口、刷新与 toast 之外的信号。本模块不读写 DOM、不持有全局单例。
 */

import { HL_VALID_INTERVALS } from './format.ts';

/** 交易页 perp 状态切片（实时链路读写字段）。 */
export interface PerpLiveStateSlice {
  subView?: string;
  selectedCoin?: string;
  chartInterval?: string;
  candles?: unknown;
  orderbook?: unknown;
  showChart?: boolean;
  inspectedCandleIdx?: unknown;
  chartOffsetFromEnd?: number;
  marginInput?: unknown;
  limitPriceInput?: unknown;
  tpInput?: unknown;
  slInput?: unknown;
  reduceOnly?: unknown;
  side?: unknown;
  orderType?: unknown;
  inputUnit?: unknown;
  leverage?: unknown;
  [field: string]: unknown;
}

/** 应用状态（实时链路只读 activeTab + perp 切片与两个 K 线缓存端口）。 */
export interface PerpLiveState {
  activeTab?: string;
  perp: PerpLiveStateSlice;
  putCachedPerpCandles?: (coin: string, interval: string, bars: unknown, options: Record<string, unknown>) => unknown;
  getCachedPerpCandles?: (coin: string, interval: string) => unknown;
  [field: string]: unknown;
}

/** WS feed 端口（周期切换重订阅）。 */
export interface PerpLiveFeed {
  resubscribeCandles: (payload: { coin: string; interval: string }) => void;
}

/** 实时会话端口（由 Infra 提供）。 */
export interface PerpLiveSession {
  start: () => void;
  stop: () => void;
  isFeedOpen: () => boolean;
  getFeed: () => PerpLiveFeed;
}

/** Infra 端口（会话/WS 工厂）。 */
export interface PerpLiveInfra {
  createPerpLiveSession?: (options: Record<string, unknown>) => PerpLiveSession;
  createPerpWsFeed?: unknown;
  [field: string]: unknown;
}

/** 市场（只读最新价）。 */
export interface PerpLiveMarket {
  markPx?: unknown;
  [field: string]: unknown;
}

/** 行情装载器（domain/market-data 输出）。 */
export interface PerpMarketDataLoaderPort {
  refresh: () => Promise<boolean>;
  backfillOlder: () => Promise<boolean>;
}

/** 事件归约结果。 */
export interface PerpWsReduceResult {
  kind: string;
  bars?: unknown;
  syncAt?: unknown;
  [field: string]: unknown;
}

/** 实时控制器 runtime 注入。 */
export interface PerpLiveRuntime {
  getState: () => PerpLiveState;
  getHyperliquid: () => Record<string, unknown> | null;
  getInfra?: () => PerpLiveInfra | null;
  domainFn?: (name: string) => ((...args: unknown[]) => unknown) | null;
  isActive?: () => boolean;
  evmAddress: () => unknown;
  formatPx: (value: number) => string;
  notify?: () => void;
  renderView?: () => void;
  getMarket: () => PerpLiveMarket | null;
  renderChartCandles?: ((candles: unknown) => void) | null;
  getChartHost?: () => (HTMLElement & { dataset?: Record<string, string> }) | null;
  renderChart?: ((host: HTMLElement, candles: unknown, market: PerpLiveMarket | null, selIdx: number | null) => void) | null;
  renderCandleSvg?: ((candles: unknown, market: PerpLiveMarket | null, selIdx: number | null) => string) | null;
  renderCandleDetail?: ((candles: unknown, selIdx: number) => void) | null;
  refresh?: () => Promise<unknown>;
  renderBottom?: () => void;
  evaluateOrder?: (force?: boolean) => void;
  updateFunding?: () => void;
  stopChartMotion?: () => void;
  saveIntervalPrefs?: () => void;
  emit?: (channel: string) => void;
  renderOrderbook?: () => void;
  timers?: unknown;
  wsUrl?: string;
  WebSocketImpl?: unknown;
}

/** 实时控制器对外面。 */
export interface PerpLiveController {
  start: () => void;
  stop: () => void;
  pause: () => void;
  handleEvent: (event: unknown, hlAddr: unknown) => void;
  refreshMarket: () => Promise<void>;
  backfillOlder: () => Promise<void>;
  scheduleMidsRender: () => void;
  scheduleOrderbookRender: () => void;
  scheduleCandleRedraw: () => void;
  resubscribeCandles: (nextIv: unknown) => void;
  setChartInterval: (interval: unknown) => void;
}

export function createPerpLiveController(runtime: PerpLiveRuntime = {} as PerpLiveRuntime): PerpLiveController {
  const {
    getState,
    getHyperliquid,
    getInfra = () => null,
    domainFn = () => null,
    isActive,
    evmAddress,
    formatPx,
    notify = () => {},
    renderView = () => {},
    getMarket,
    renderChartCandles = null,
    getChartHost = () => null,
    renderChart = null,
    renderCandleSvg = null,
    renderCandleDetail = null,
    refresh = async () => {},
    renderBottom = () => {},
    evaluateOrder = () => {},
    updateFunding = () => {},
    stopChartMotion = () => {},
    saveIntervalPrefs = () => {},
    emit = () => {},
    renderOrderbook = () => {},
    timers,
    wsUrl,
    WebSocketImpl = null
  } = runtime;

  let session: PerpLiveSession | null = null;
  let loader: PerpMarketDataLoaderPort | null = null;
  let lastL2BookTs = 0;
  let accountSyncAt = 0;
  let midsRafId = 0;
  let midsTimer: ReturnType<typeof setTimeout> | null = null;
  let midsAt = 0;
  let obRafId = 0;
  let candleRafId = 0;
  let lastMidsEvalKey = '';
  let lastMidsText = '';

  function perpState(): PerpLiveState | null {
    const st = getState();
    return st && st.perp ? st : null;
  }

  // ---------- 行情装载：增量判定/回补区间/合并全在 market-data.ts ----------
  function getLoader(): PerpMarketDataLoaderPort | null {
    if (loader) return loader;
    const create = domainFn('createPerpMarketDataLoader') as ((options: Record<string, unknown>) => PerpMarketDataLoaderPort) | null;
    if (!create) return null;
    loader = create({
      state: getState,
      hl: getHyperliquid,
      render: renderView,
      renderChart: typeof renderChartCandles === 'function' ? renderChartCandles : null,
      onOrderbook: () => { lastL2BookTs = Date.now(); }
    });
    return loader;
  }

  async function refreshMarket(): Promise<void> {
    const inst = getLoader();
    if (inst) await inst.refresh();
  }

  async function backfillOlder(): Promise<void> {
    const inst = getLoader();
    if (inst) await inst.backfillOlder();
  }

  // ---------- 实时流：一条事件 → state（Domain reducer）+ 渲染调度 ----------
  function handleEvent(event: unknown, hlAddr: unknown): void {
    const st = getState();
    if (st.activeTab !== 'perp' || st.perp.subView !== 'trade') { stop(); return; }
    const reduce = domainFn('applyPerpWsEventToState') as ((payload: Record<string, unknown>) => PerpWsReduceResult | null | undefined) | null;
    if (!reduce) return;
    const res = reduce({
      state: st,
      event,
      hl: getHyperliquid(),
      currentAddress: evmAddress(),
      expectedAddress: hlAddr,
      hip3SyncAt: accountSyncAt
    });
    if (!res || res.kind === 'noop') return;
    if (res.kind === 'orderbook') { lastL2BookTs = Date.now(); scheduleOrderbookRender(); return; }
    if (res.kind === 'markPrice') { scheduleMidsRender(); return; }
    if (res.kind === 'candles') {
      if (typeof st.putCachedPerpCandles === 'function') {
        st.putCachedPerpCandles(st.perp.selectedCoin as string, st.perp.chartInterval || '15m', res.bars, { merge: true, lazy: true });
      }
      scheduleCandleRedraw();
      return;
    }
    if (res.kind === 'account') {
      if (res.syncAt) { accountSyncAt = res.syncAt as number; refresh().catch(() => {}); }
      renderBottom();
      evaluateOrder(false);
      notify();
    }
  }

  // ---------- 实时流：启停（WS/心跳/兜底/轮询节奏在 Infra） ----------
  function start(): void {
    stop();
    const st = getState();
    if (typeof isActive === 'function' && !isActive()) return;
    const infra = getInfra() || {};
    const createSession = typeof infra.createPerpLiveSession === 'function' ? infra.createPerpLiveSession : null;
    const parseMessage = domainFn('parsePerpHlWsMessage') as ((raw: unknown, options: { coin: string; interval: string }) => unknown) | null;
    if (!createSession || !parseMessage) return;
    const hlAddr = evmAddress();
    session = createSession({
      createFeed: typeof infra.createPerpWsFeed === 'function' ? infra.createPerpWsFeed : null,
      feedOptions: {
        WebSocketImpl,
        url: wsUrl,
        parseMessage: (raw: unknown) => {
          const cur = getState();
          return parseMessage(raw, { coin: (cur.perp && cur.perp.selectedCoin) || 'BTC', interval: (cur.perp && cur.perp.chartInterval) || '15m' });
        },
        onMessage: (event: unknown) => handleEvent(event, hlAddr),
        isActive,
        shouldPing: isActive
      },
      session: { coin: st.perp.selectedCoin || 'BTC', interval: st.perp.chartInterval || '15m', user: hlAddr },
      timers,
      isActive,
      onFundingTick: () => updateFunding(),
      onPoll: () => refresh().catch(() => {}),
      fetchOrderbook: () => {
        const hl = getHyperliquid();
        return hl && typeof hl.fetchHlOrderbook === 'function'
          ? (hl.fetchHlOrderbook as (coin: string) => Promise<unknown>)(getState().perp.selectedCoin || 'BTC')
          : Promise.resolve(null);
      },
      applyOrderbook: (orderbook: unknown) => {
        const latestSt = getState();
        if (!orderbook || !latestSt.perp || latestSt.perp.selectedCoin !== (getState().perp.selectedCoin || 'BTC')) return;
        latestSt.perp.orderbook = orderbook;
        scheduleOrderbookRender();
      },
      getLastL2BookAt: () => lastL2BookTs,
      markL2BookAt: (ts: unknown) => { lastL2BookTs = (ts as number) || Date.now(); }
    });
    session.start();
  }

  function stop(): void {
    if (midsTimer) { clearTimeout(midsTimer); midsTimer = null; }
    if (obRafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(obRafId); obRafId = 0; }
    if (candleRafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(candleRafId); candleRafId = 0; }
    if (midsRafId && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(midsRafId); midsRafId = 0; }
    const prev = session;
    session = null;
    lastL2BookTs = 0;
    if (prev) prev.stop();
  }

  // ---------- 最新价 → Preact（票面/盘口中间价）+ 报价重算节流 ----------
  function flushMids(): void {
    const market = getMarket();
    const px = market ? Number(market.markPx) : NaN;
    if (!Number.isFinite(px) || px <= 0) return;
    const text = `$${formatPx(px)}`;
    if (text !== lastMidsText) {
      lastMidsText = text;
      notify();
      // 盘口中间价组件（PerpOrderbookPanels.jsx）经由 162 的 mountPerpOrderbookMid 消费 props，
      // 必须同步触发一次 renderOrderbook() 才能把最新 markPx 推到盘口中间价徽标。
      renderOrderbook();
    }
    const p = (perpState() || {}).perp || {};
    const hasInput = p.marginInput || p.limitPriceInput || p.tpInput || p.slInput;
    const key = [p.selectedCoin, p.side, p.orderType, p.inputUnit, p.leverage, p.marginInput, p.limitPriceInput, p.tpInput, p.slInput, p.reduceOnly ? 1 : 0, hasInput ? text : ''].join('|');
    if (key === lastMidsEvalKey) return;
    lastMidsEvalKey = key;
    evaluateOrder(false);
  }

  function scheduleMidsRender(): void {
    const frame = () => {
      if (typeof requestAnimationFrame !== 'function') { midsAt = Date.now(); flushMids(); return; }
      if (midsRafId) return;
      midsRafId = requestAnimationFrame(() => { midsRafId = 0; midsAt = Date.now(); flushMids(); });
    };
    const elapsed = Date.now() - midsAt;
    if (elapsed >= 150) {
      if (midsTimer) { clearTimeout(midsTimer); midsTimer = null; }
      frame();
      return;
    }
    if (midsTimer) return;
    midsTimer = setTimeout(() => { midsTimer = null; frame(); }, Math.max(20, 150 - elapsed));
  }

  // 盘口渲染由旧层 renderPerpOrderbook（Preact 盘口面板）承担，经由 runtime 端口回调。
  function scheduleOrderbookRender(): void {
    if (typeof requestAnimationFrame !== 'function') { renderOrderbook(); return; }
    if (obRafId) return;
    obRafId = requestAnimationFrame(() => { obRafId = 0; renderOrderbook(); });
  }

  // ---------- K 线实时重绘 + 周期切换重订阅 ----------
  function scheduleCandleRedraw(): void {
    const apply = () => {
      const s = getState();
      const host = getChartHost();
      if (!host || !s || !s.perp || (host.dataset && host.dataset.interacting === '1')) return;
      const selIdx = Number.isInteger(s.perp.inspectedCandleIdx) ? s.perp.inspectedCandleIdx as number : null;
      if (typeof renderChart === 'function') renderChart(host, s.perp.candles, getMarket(), selIdx);
      else if (typeof renderCandleSvg === 'function') host.innerHTML = renderCandleSvg(s.perp.candles, getMarket(), selIdx);
      if (selIdx !== null && typeof renderCandleDetail === 'function') renderCandleDetail(s.perp.candles, selIdx);
    };
    if (typeof requestAnimationFrame !== 'function') { apply(); return; }
    if (candleRafId) return;
    candleRafId = requestAnimationFrame(() => { candleRafId = 0; apply(); });
  }

  function resubscribeCandles(nextIv: unknown): void {
    const coin = (getState().perp && getState().perp.selectedCoin) || '';
    if (!session || !session.isFeedOpen() || !coin) return;
    session.getFeed().resubscribeCandles({ coin, interval: String(nextIv || '15m') });
  }

  function setChartInterval(interval: unknown): void {
    const st = getState();
    const raw = String(interval || '');
    st.perp.chartInterval = HL_VALID_INTERVALS.includes(raw) ? raw : '15m';
    st.perp.showChart = true;
    st.perp.inspectedCandleIdx = null;
    st.perp.chartOffsetFromEnd = 0;
    stopChartMotion();
    saveIntervalPrefs();
    if (typeof st.getCachedPerpCandles === 'function') {
      st.perp.candles = st.getCachedPerpCandles(st.perp.selectedCoin || 'BTC', st.perp.chartInterval) || [];
    }
    resubscribeCandles(st.perp.chartInterval);
    emit('perp');
    renderView();
    refresh().catch(() => {});
  }

  return {
    start,
    stop,
    pause: stop,
    handleEvent,
    refreshMarket,
    backfillOlder,
    scheduleMidsRender,
    scheduleOrderbookRender,
    scheduleCandleRedraw,
    resubscribeCandles,
    setChartInterval
  };
}
