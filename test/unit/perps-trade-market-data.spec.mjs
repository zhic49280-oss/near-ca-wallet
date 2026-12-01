import { describe, expect, it, vi } from 'vitest';
import { createPerpMarketDataLoader } from '../../src/domain/perps/market-data.mjs';

const IV = 900_000;
const bar = (t, c = 100) => ({ t, o: c - 1, h: c + 2, l: c - 3, c, v: 5 });

function makeState(bars) {
  return {
    perp: {
      selectedCoin: 'BTC',
      chartInterval: '15m',
      showChart: true,
      candles: bars,
      orderbook: null
    },
    getCachedPerpCandles: () => bars,
    putCachedPerpCandles: (coin, iv, incoming, opts) => {
      const merged = opts && opts.merge ? [...bars] : [];
      for (const next of incoming) {
        const idx = merged.findIndex((b) => b.t === next.t);
        if (idx >= 0) merged[idx] = next;
        else merged.push(next);
      }
      merged.sort((a, b) => a.t - b.t);
      return merged;
    },
    saveCachedPerpSnapshot: vi.fn()
  };
}

describe('perp market data loader (Domain)', () => {
  it('增量刷新只拉最新 2 根区间尾段，并把 bar 合并进缓存', async () => {
    const history = Array.from({ length: 20 }, (_, i) => bar(1_700_000_000_000 + i * IV));
    const newest = history[history.length - 1].t;
    const state = makeState(history);
    const rangeCalls = [];
    const hl = {
      getHlCandleIntervalMs: () => IV,
      fetchHlOrderbook: async () => ({ bids: [], asks: [] }),
      fetchHlCandlesRange: async (coin, iv, startTime, endTime) => {
        rangeCalls.push({ coin, iv, startTime, endTime });
        return [bar(newest + IV, 111)];
      },
      fetchHlCandles: vi.fn()
    };
    const render = vi.fn();
    const onOrderbook = vi.fn();
    const loader = createPerpMarketDataLoader({ state, hl, now: () => newest + IV, render, onOrderbook });

    expect(await loader.refresh()).toBe(true);
    expect(rangeCalls).toHaveLength(1);
    expect(rangeCalls[0].startTime).toBe(newest - 2 * IV);
    expect(hl.fetchHlCandles).not.toHaveBeenCalled();
    expect(state.perp.candles[state.perp.candles.length - 1].c).toBe(111);
    expect(render).toHaveBeenCalledTimes(1);
    expect(onOrderbook).toHaveBeenCalledTimes(1);
    expect(state.saveCachedPerpSnapshot).toHaveBeenCalledWith({ orderbook: { bids: [], asks: [] }, orderbookCoin: 'BTC' });
  });

  it('缓存不足时退回整页拉取；期间切币则丢弃过期结果', async () => {
    const state = makeState([bar(1)]);
    const hl = {
      getHlCandleIntervalMs: () => IV,
      fetchHlOrderbook: async () => ({ bids: [{ px: 1 }], asks: [] }),
      fetchHlCandles: vi.fn(async () => [bar(2)]),
      fetchHlCandlesRange: vi.fn()
    };
    const render = vi.fn();
    const loader = createPerpMarketDataLoader({ state, hl, now: () => 10_000, render });
    const pending = loader.refresh();
    state.perp.selectedCoin = 'ETH'; // 请求在途时切币
    expect(await pending).toBe(false);
    expect(render).not.toHaveBeenCalled();
    expect(state.perp.orderbook).toBeNull();

    state.perp.selectedCoin = 'BTC';
    const ok = await loader.refresh();
    expect(ok).toBe(true);
    // 第一次请求（已切币被丢弃）与第二次请求都走整页拉取
    expect(hl.fetchHlCandles).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('回补历史：窗口为 oldest-180 根，成功前置；空响应标记枯竭；瞬时失败不拉黑', async () => {
    const history = Array.from({ length: 4 }, (_, i) => bar(1_700_000_000_000 + i * IV));
    const oldest = history[0].t;
    const state = makeState(history);
    const calls = [];
    let mode = 'ok';
    const hl = {
      getHlCandleIntervalMs: () => IV,
      fetchHlCandlesRange: async (coin, iv, startTime, endTime) => {
        calls.push({ startTime, endTime });
        if (mode === 'ok') return [bar(oldest - IV, 90), bar(oldest - 2 * IV, 80)];
        if (mode === 'empty') return [];
        throw new Error('timeout');
      }
    };
    const renderChart = vi.fn();
    const loader = createPerpMarketDataLoader({ state, hl, renderChart });

    expect(await loader.backfillOlder()).toBe(true);
    expect(calls[0]).toEqual({ startTime: oldest - 180 * IV, endTime: oldest - 1 });
    expect(state.perp.candles[0].c).toBe(80);
    expect(renderChart).toHaveBeenCalledTimes(1);

    // 瞬时失败：不标记枯竭，下次仍会发请求
    mode = 'fail';
    expect(await loader.backfillOlder()).toBe(false);
    expect(calls).toHaveLength(2);
    expect(await loader.backfillOlder()).toBe(false);
    expect(calls).toHaveLength(3);

    // 空响应：标记枯竭，后续不再请求
    const fresh = makeState([...state.perp.candles]);
    const emptyCalls = [];
    const emptyLoader = createPerpMarketDataLoader({
      state: fresh,
      hl: { getHlCandleIntervalMs: () => IV, fetchHlCandlesRange: async () => { emptyCalls.push(1); return []; } }
    });
    expect(await emptyLoader.backfillOlder()).toBe(false);
    expect(await emptyLoader.backfillOlder()).toBe(false);
    expect(emptyCalls).toHaveLength(1);
    expect(emptyLoader.isBackfillExhausted('BTC', '15m')).toBe(true);
  });

  it('K 线不足 2 根或缺 hl 时直接返回 false', async () => {
    const one = createPerpMarketDataLoader({ state: makeState([bar(1)]), hl: { getHlCandleIntervalMs: () => IV } });
    expect(await one.backfillOlder()).toBe(false);
    const none = createPerpMarketDataLoader({ state: makeState([]), hl: null });
    expect(await none.refresh()).toBe(false);
    expect(await none.backfillOlder()).toBe(false);
  });
});
