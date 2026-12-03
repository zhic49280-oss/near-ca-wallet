/**
 * 永续行情数据装载（Domain 层编排）：订单簿 + K 线的首次刷新与历史回补。
 *
 * 只决定「要不要增量、拉多长区间、合并到哪份缓存」，真正的网络请求走注入的 `hl` 端口，
 * 渲染与图表重绘走注入的 `render`/`renderChart`；不读 DOM、不读全局、不做国际化。
 *
 * 一个实例对应一个交易页会话，内部只保留三个「进行中」标记（请求序号 / 回补在途 / 已枯竭），
 * 与其他图表/账户状态无关，可随时整体丢弃。
 */

import { computePerpBackfillRange, shouldUsePerpIncrementalCandles } from './live-feed.ts';
import type { PerpCandle } from './chart.ts';

const CANDLE_PAGE = 200;
const INCREMENTAL_TAIL_BARS = 2;
const BACKFILL_BARS = 180;

/** 交易页状态（只声明本加载器读写的键）。 */
export interface PerpMarketDataState {
  perp: {
    selectedCoin?: string;
    chartInterval?: string;
    showChart?: boolean;
    candles?: unknown;
    orderbook?: unknown;
  };
  getCachedPerpCandles?: (coin: string, interval: string) => unknown;
  putCachedPerpCandles?: (coin: string, interval: string, candles: unknown, options: { merge: boolean }) => unknown;
  saveCachedPerpSnapshot?: (snapshot: { orderbook?: unknown; orderbookCoin: string }) => void;
  mergePerpCandles?: (older: unknown, candles: unknown) => unknown;
}

/** Hyperliquid 行情端口（由组合根注入）。 */
export interface PerpHlMarketPort {
  fetchHlOrderbook: (coin: string) => Promise<unknown>;
  fetchHlCandles: (coin: string, interval: string, page: number) => Promise<unknown>;
  fetchHlCandlesRange: (coin: string, interval: string, startTime: number, endTime: number) => Promise<unknown>;
  getHlCandleIntervalMs?: (interval: string) => number;
}

/** 行情装载器。 */
export interface PerpMarketDataLoader {
  refresh: () => Promise<boolean>;
  backfillOlder: () => Promise<boolean>;
  readonly requestSeq: number;
  isBackfillExhausted: (coin: string, interval: string) => boolean;
}

export function createPerpMarketDataLoader({
  state,
  hl,
  now = () => Date.now(),
  render = null,
  renderChart = null,
  onOrderbook = null
}: {
  state: PerpMarketDataState | (() => PerpMarketDataState | null) | null;
  hl: PerpHlMarketPort | (() => PerpHlMarketPort | null) | null;
  now?: () => number;
  render?: (() => void) | null;
  renderChart?: ((candles: unknown) => void) | null;
  onOrderbook?: ((orderbook: unknown, coin: string) => void) | null;
} = {} as {
  state: PerpMarketDataState | (() => PerpMarketDataState | null) | null;
  hl: PerpHlMarketPort | (() => PerpHlMarketPort | null) | null;
}): PerpMarketDataLoader {
  let seq = 0;
  let backfillKey = '';
  const exhausted = new Set<string>();

  function perpState(): PerpMarketDataState | null {
    const st = typeof state === 'function' ? state() : state;
    return st && st.perp ? st : null;
  }

  function client(): PerpHlMarketPort | null {
    return typeof hl === 'function' ? hl() : hl;
  }

  function intervalMs(h: PerpHlMarketPort, iv: string): number {
    return h && typeof h.getHlCandleIntervalMs === 'function' ? h.getHlCandleIntervalMs(iv) : 900_000;
  }

  /** 刷新订单簿（+ 图表可见时的 K 线）。请求期间切币/切周期时丢弃过期结果。 */
  async function refresh(): Promise<boolean> {
    const st = perpState();
    const h = client();
    if (!st || !h) return false;
    const reqSeq = ++seq;
    const coin = st.perp.selectedCoin || 'BTC';
    const iv = st.perp.chartInterval || '15m';
    const cachedRaw = typeof st.getCachedPerpCandles === 'function' ? st.getCachedPerpCandles(coin, iv) : null;
    const cached: PerpCandle[] | null = Array.isArray(cachedRaw) ? cachedRaw as PerpCandle[] : null;
    if ((!Array.isArray(st.perp.candles) || (st.perp.candles as unknown[]).length === 0) && Array.isArray(cached) && cached.length > 0) {
      st.perp.candles = cached;
    }

    const ivMs = intervalMs(h, iv);
    const current = now();
    const newestT = Array.isArray(cached) && cached.length > 0 ? Number(cached[cached.length - 1].t || 0) : 0;
    const useIncremental = Boolean(
      shouldUsePerpIncrementalCandles({ cached, ivMs, now: current }) && typeof h.fetchHlCandlesRange === 'function'
    );
    const window = useIncremental ? computePerpBackfillRange({ oldestT: newestT, ivMs, bars: INCREMENTAL_TAIL_BARS }) : null;

    const tasks: Array<Promise<unknown>> = [h.fetchHlOrderbook(coin).catch(() => null)];
    if (st.perp.showChart) {
      tasks.push(
        (useIncremental && window
          ? h.fetchHlCandlesRange(coin, iv, window.startTime, current)
          : h.fetchHlCandles(coin, iv, CANDLE_PAGE)
        ).catch(() => null)
      );
    }
    const [orderbook, incoming] = await Promise.all(tasks);
    if (reqSeq !== seq) return false;
    const latest = perpState();
    if (!latest || latest.perp.selectedCoin !== coin) return false;
    const ivStillCurrent = (latest.perp.chartInterval || '15m') === iv;

    if (orderbook) {
      latest.perp.orderbook = orderbook;
      if (typeof onOrderbook === 'function') onOrderbook(orderbook, coin);
    }
    if (Array.isArray(incoming) && ivStillCurrent) {
      if (incoming.length > 0) {
        const stored = typeof latest.putCachedPerpCandles === 'function'
          ? latest.putCachedPerpCandles(coin, iv, incoming, { merge: useIncremental })
          : incoming;
        latest.perp.candles = stored || incoming;
      } else if ((!Array.isArray(latest.perp.candles) || (latest.perp.candles as unknown[]).length === 0) && Array.isArray(cached)) {
        latest.perp.candles = cached;
      }
    }
    if (typeof latest.saveCachedPerpSnapshot === 'function') {
      latest.saveCachedPerpSnapshot({ orderbook: orderbook || undefined, orderbookCoin: coin });
    }
    if (typeof render === 'function') render();
    return true;
  }

  /** 往前回补一页历史 K 线；已枯竭/在途/数据不足时直接跳过。 */
  async function backfillOlder(): Promise<boolean> {
    const st = perpState();
    const h = client();
    if (!st || !h || typeof h.fetchHlCandlesRange !== 'function') return false;
    const coin = st.perp.selectedCoin || 'BTC';
    const iv = st.perp.chartInterval || '15m';
    const key = `${coin}|${iv}`;
    if (exhausted.has(key) || backfillKey === key) return false;
    const list: PerpCandle[] = Array.isArray(st.perp.candles) ? st.perp.candles as PerpCandle[] : [];
    if (list.length < 2) return false;
    const oldestT = Number((list[0] && list[0].t) || 0);
    const window = computePerpBackfillRange({ oldestT, ivMs: intervalMs(h, iv), bars: BACKFILL_BARS });
    if (!window) return false;
    backfillKey = key;
    try {
      const older = await h.fetchHlCandlesRange(coin, iv, window.startTime, window.endTime).catch(() => null);
      const latest = perpState();
      if (!latest || latest.perp.selectedCoin !== coin || (latest.perp.chartInterval || '15m') !== iv) return false;
      if (!Array.isArray(older)) return false;
      if (older.length === 0 || Number(older[0].t) >= oldestT) {
        exhausted.add(key);
        return false;
      }
      const merged = typeof latest.putCachedPerpCandles === 'function'
        ? latest.putCachedPerpCandles(coin, iv, older, { merge: true })
        : (typeof latest.mergePerpCandles === 'function' ? latest.mergePerpCandles(older, latest.perp.candles) : [...older, ...(latest.perp.candles as PerpCandle[])]);
      if (!Array.isArray(merged) || merged.length <= list.length) return false;
      latest.perp.candles = merged;
      if (typeof renderChart === 'function') renderChart(merged);
      return true;
    } finally {
      if (backfillKey === key) backfillKey = '';
    }
  }

  return {
    refresh,
    backfillOlder,
    get requestSeq() { return seq; },
    isBackfillExhausted: (coin: string, iv: string) => exhausted.has(`${coin}|${iv}`)
  };
}
